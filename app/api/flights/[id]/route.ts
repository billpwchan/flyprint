import { updateFlight, type FlightInput } from "../../../lib/server/edits";
import { deleteFlight, restoreFlight } from "../../../lib/server/flights";
import { body, fail, json, signedIn } from "../../../lib/server/http";

export const PATCH = signedIn(async (request, user, { params }, { change }) => {
  const { id } = await params, input = await body<FlightInput>(request);
  const result = change(() => updateFlight(user.id, id, input));
  if ("error" in result) {
    const status = result.error === "not_found" ? 404 : result.error === "duplicate" || result.error === "conflict" ? 409 : 400;
    return json({ error: result.error, ...(result.id ? { id: result.id } : {}) }, status);
  }
  return json(result);
}, { acting: "flight.edit" });

// Puts back a flight deleted within the last month.
export const POST = signedIn(async (_request, user, { params }, { change }) => {
  const { id } = await params;
  const done = change(() => restoreFlight(user.id, id));
  return done === "ok" ? json({ id }) : fail(done, done === "duplicate" ? 409 : 404);
}, { acting: "flight.add" });

export const DELETE = signedIn(async (_request, user, { params }, { change }) => {
  const { id } = await params;
  return change(() => deleteFlight(user.id, id)) ? json({ ok: true }) : fail("not_found", 404);
}, { acting: "flight.delete" });
