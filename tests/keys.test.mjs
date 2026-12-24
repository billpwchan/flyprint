import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { startProdServer } from "vinext/server/prod-server";

// Two model keys against a stand-in for the API: `broken` says which keys it
// refuses and how, `asked` which keys were tried, in order.
const asked = [];
let broken = {};
let origin = "";
let server;
let model;

const EMPTY = [400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API."];
const REVOKED = [401, "authentication_error", "invalid x-api-key"];
const BUSY = [404, "not_found_error", "model: not found"];
const FLIGHT = { date: "2025-03-12", flight: "BA432", airline: "BA", origin: "LHR", originName: "", destination: "AMS", destinationName: "", depart: "10:30", arrive: "12:50", arrivalDate: "", seat: "14A", cabin: "", aircraft: "", registration: "", passenger: "", status: "flown", sure: true };

before(async () => {
  model = createServer((request, response) => {
    request.resume().on("end", () => {
      const key = request.headers["x-api-key"] ?? request.headers.authorization?.replace("Bearer ", "");
      asked.push(key);
      if (broken[key]) {
        const [status, type, message] = broken[key];
        response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type, message } }));
        return;
      }
      response.writeHead(200, { "content-type": "text/event-stream" });
      const send = (event) => response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      send({ type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "stand-in", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      send({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
      send({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: JSON.stringify({ flights: [FLIGHT] }) } });
      send({ type: "content_block_stop", index: 0 });
      send({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } });
      send({ type: "message_stop" });
      response.end();
    });
  });
  await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
  process.env.FLYPRINT_DATA_DIR = await mkdtemp(join(tmpdir(), "flyprint-keys-"));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${model.address().port}`;
  process.env.ANTHROPIC_API_KEY = "first";
  process.env.ANTHROPIC_API_KEY_BACKUP = "backup";
  const started = await startProdServer({ port: 0, host: "127.0.0.1", outDir: fileURLToPath(new URL("../dist", import.meta.url)), silent: true });
  server = started.server;
  origin = `http://127.0.0.1:${started.port}`;
});
after(() => { server?.close(); model?.close(); });

async function read(cookie = "") {
  asked.length = 0;
  const form = new FormData();
  form.append("text", "On 12 March 2025 I flew from Heathrow to Amsterdam on BA 432.");
  const started = await fetch(`${origin}/api/imports`, { method: "POST", headers: { origin, cookie }, body: form });
  assert.equal(started.status, 202);
  const session = cookie || started.headers.get("set-cookie").split(";")[0];
  const { id } = await started.json();
  for (let attempt = 0; attempt < 60; attempt++) {
    const draft = await (await fetch(`${origin}/api/imports/${id}`, { headers: { cookie: session } })).json();
    if (draft.status !== "reading") return { session, rows: draft.rows.length, error: draft.sources[0].error, asked: [...asked] };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("import did not finish");
}
const callsToday = () => {
  const db = new DatabaseSync(join(process.env.FLYPRINT_DATA_DIR, "waypoint.db"), { readOnly: true });
  const { calls } = db.prepare("SELECT calls FROM usage WHERE scope = 'all'").get();
  db.close();
  return calls;
};

test("the backup key reads when the first is out of credit, and the first gets another try later", async (t) => {
  const first = await read();
  assert.deepEqual([first.rows, first.error, first.asked], [1, null, ["first"]]);
  const { session } = first;

  // A fault that is not the key's own does not move on to the other key.
  broken = { first: BUSY };
  const other = await read(session);
  assert.deepEqual([other.rows, other.error, other.asked], [0, "model_failed", ["first"]]);

  broken = { first: EMPTY };
  const switched = await read(session);
  assert.deepEqual([switched.rows, switched.error, switched.asked], [1, null, ["first", "backup"]]);
  const resting = await read(session);
  assert.deepEqual([resting.rows, resting.asked], [1, ["backup"]]);

  broken = { first: EMPTY, backup: REVOKED };
  const neither = await read(session);
  assert.deepEqual([neither.rows, neither.error, neither.asked], [0, "model_unavailable", ["backup"]]);
  const before = callsToday();
  const skipped = await read(session);
  assert.deepEqual([skipped.error, skipped.asked], ["model_unavailable", []]);
  assert.equal(callsToday(), before, "a read nobody can do is not counted");

  broken = {};
  const real = Date.now;
  t.after(() => { Date.now = real; });
  Date.now = () => real() + 11 * 60_000;
  const back = await read(session);
  assert.deepEqual([back.rows, back.error, back.asked], [1, null, ["first"]]);
});
