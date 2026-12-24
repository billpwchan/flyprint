import { serviceState } from "../../lib/server/health";
import { json } from "../../lib/server/http";

// For the uptime check: 200 while everything a reader needs works, 503 naming
// what does not. It says nothing about anyone's data.
export function GET() {
  const state = serviceState();
  return json(state, state.ok ? 200 : 503);
}
