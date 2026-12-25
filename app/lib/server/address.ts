// The address this site has now (FLYPRINT_ORIGIN), and those it had before
// (FLYPRINT_FORMER_HOSTS, host names with commas between). Pages asked for at
// a former one are sent on by /api/move; everything else is still answered
// there, for apps and open pages that know no other.
export const MOVED_HEADER = "x-flyprint-moved";

export function newOrigin() {
  try { return new URL(process.env.FLYPRINT_ORIGIN ?? "").origin; } catch { return null; }
}

export function formerHosts() {
  const now = newOrigin();
  return new Set((process.env.FLYPRINT_FORMER_HOSTS ?? "").split(",").map((host) => host.trim().toLowerCase()).filter((host) => host && now && host !== new URL(now).host));
}

export const hostOf = (request: Request) => (request.headers.get("x-forwarded-host")?.split(",")[0].trim() || request.headers.get("host") || "").toLowerCase();
