// Calls to the site's own API from the browser: JSON in and out, an error
// code instead of a throw, so a screen can say what went wrong in its language.

// log: what the admin log wrote this change down as, to undo it by.
export type Result<T> = { ok: true; data: T; log: string } | { ok: false; error: string; status: number };

// Set by the shell in the admin's browser only: whose archive this tab shows,
// so that what is done here stays with them even after another tab has moved
// on to someone else.
let page: string | null = null;
export const showing = (id: string | null) => { page = id; };

export async function call<T>(path: string, init: { method?: string; body?: unknown; form?: FormData; owner?: string } = {}): Promise<Result<T>> {
  try {
    const response = await fetch(path, {
      method: init.method ?? (init.body || init.form ? "POST" : "GET"),
      // owner: the account the admin is changing, when it is not their own.
      headers: { ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...(init.owner ? { "x-flyprint-for": init.owner } : {}), ...(page ? { "x-flyprint-page": page } : {}) },
      body: init.form ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
      credentials: "same-origin",
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: (data as { error?: string }).error ?? "server", status: response.status };
    return { ok: true, data: data as T, log: response.headers.get("x-flyprint-log") ?? "" };
  } catch {
    return { ok: false, error: "network", status: 0 };
  }
}

// After signing in or out the whole page loads again, so every screen reads
// the new reader's flights.
export const reload = (to = "/") => window.location.assign(to);
