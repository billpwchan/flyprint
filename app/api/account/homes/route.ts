import { body, fail, json, signedIn } from "../../../lib/server/http";
import { setHomes, statedHomes } from "../../../lib/server/homes";

export const GET = signedIn((_request, user) => json({ homes: statedHomes(user.id) }), { write: false, acting: "read" });

// homes: the places in order with the day each began, or null to go back to
// reading them from the flights.
export const PUT = signedIn(async (request, user) => {
  const input = await body<{ homes: unknown }>(request);
  const problem = setHomes(user.id, input.homes ?? null);
  return problem ? fail(problem) : json({ homes: statedHomes(user.id) });
});
