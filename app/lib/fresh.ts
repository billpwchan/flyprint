// Code loaded on first use, from a tab that may have been open since before a
// release: the file it asks for is gone by then. The page loads again, once,
// and `resume` is what it should open when it is back.
const RELOADED = "flyprint-reloaded", RESUME = "flyprint-resume";
const PAUSE = 60_000;

const kept = (key: string) => { try { return sessionStorage.getItem(key); } catch { return null; } };
const keep = (key: string, value: string | null) => { try { if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value); } catch { /* private mode: nothing to come back to */ } };

const missingCode = (error: unknown) => /dynamically imported module|importing a module script failed|error loading dynamically|failed to load module script|unable to preload/i.test(error instanceof Error ? error.message : String(error));

// Loads the page again if that is what this error needs: false when it is
// another kind, it was just tried, or the network is off.
export function reopen(error: unknown, resume?: string) {
  if (!missingCode(error) || !navigator.onLine || Date.now() - Number(kept(RELOADED) ?? 0) < PAUSE) return false;
  keep(RELOADED, String(Date.now()));
  // Without somewhere to note the reload, it could go round for ever.
  if (!kept(RELOADED)) return false;
  if (resume) keep(RESUME, resume);
  window.location.reload();
  return true;
}

// Whether this is what the page was reloaded to open; asked once.
export function resumed(what: string) {
  if (kept(RESUME) !== what) return false;
  keep(RESUME, null);
  return Date.now() - Number(kept(RELOADED) ?? 0) < PAUSE;
}
