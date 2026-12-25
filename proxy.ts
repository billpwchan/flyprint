import { NextResponse, type NextRequest } from "next/server";
import { LOCALE_HEADER, PATH_HEADER, localeParam } from "./app/lib/locale-address";
import { MOVED_HEADER, formerHosts, hostOf } from "./app/lib/server/address";

// Pages learn their own path (for hreflang links) and any language named in
// the address. Headers a client sends under these names are dropped.
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete(MOVED_HEADER);
  // A page opened at an address the site had before. One already open there
  // goes on asking for its parts (sec-fetch-dest: empty), and is answered.
  if (formerHosts().has(hostOf(request)) && /^(GET|HEAD)$/.test(request.method) && (request.headers.get("sec-fetch-dest") ?? "document") === "document") {
    headers.set(MOVED_HEADER, request.nextUrl.pathname + request.nextUrl.search);
    return NextResponse.rewrite(new URL("/api/move", request.url), { request: { headers } });
  }
  headers.set(PATH_HEADER, request.nextUrl.pathname);
  const named = localeParam(request.nextUrl.searchParams.get("hl"));
  if (named) headers.set(LOCALE_HEADER, named);
  else headers.delete(LOCALE_HEADER);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/((?!api/|_next/|assets/|.*\\.[A-Za-z0-9]+$).*)"] };
