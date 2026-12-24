"use client";

import { useEffect, useRef } from "react";

// What a reader without a pointer, or without the screen, needs from every page.

const STOPS = "a[href], button:not([disabled]), input:not([disabled]):not([hidden]), select:not([disabled]), textarea:not([disabled]), video[controls], [tabindex]:not([tabindex='-1'])";
const stopsIn = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>(STOPS)].filter((stop) => stop.tabIndex >= 0 && stop.getClientRects().length > 0);

// The arrow keys belong to whatever has the focus: they turn the page only when nothing there wants them.
export const arrowsTaken = (target: EventTarget | null) => !!(target as HTMLElement | null)?.closest?.("form, input, textarea, select, video, [contenteditable], [role=dialog], [role=radiogroup], [role=menu], [role=listbox], [aria-haspopup=menu]");

// Up and down, or left and right, through the members of a menu or a set of
// choices. press: the one arrived at is chosen, as in a set of radio buttons.
export function stepThrough(event: React.KeyboardEvent<HTMLElement>, members: string, press = false) {
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>(members)].filter((member) => !(member as HTMLButtonElement).disabled);
  const at = all.indexOf(document.activeElement as HTMLElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? all.length - 1
    : event.key === "ArrowDown" || event.key === "ArrowRight" ? (at + 1) % all.length
    : event.key === "ArrowUp" || event.key === "ArrowLeft" ? (at <= 0 ? all.length : at) - 1 : -1;
  if (!all[next]) return;
  event.preventDefault();
  event.stopPropagation();
  all[next].focus();
  if (press) all[next].click();
}

// Escape closes what was opened in place, when the focus is in it and nothing smaller took the key.
export function useEscape(root: React.RefObject<HTMLElement | null>, close: (() => void) | null) {
  const latest = useRef(close);
  useEffect(() => { latest.current = close; });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || !latest.current || !root.current?.contains(event.target as Node)) return;
      event.preventDefault();
      latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [root]);
}

// Tab goes round inside a window that covers the page.
export function keepInside(event: KeyboardEvent, root: HTMLElement | null) {
  if (event.key !== "Tab" || !root) return;
  const stops = stopsIn(root), at = stops.indexOf(document.activeElement as HTMLElement);
  const next = stops[(at + (event.shiftKey ? -1 : 1) + stops.length) % stops.length] ?? root;
  event.preventDefault();
  next.focus();
}

// Read aloud once, by a screen reader only.
const REGION = "said";
let turn = 0;
export function say(words: string) {
  const region = document.getElementById(REGION);
  if (!region) return;
  region.textContent = "";
  const mine = ++turn;
  window.setTimeout(() => { if (mine === turn) region.textContent = words; }, 60);
}

// Three things every screen would otherwise have to see to by itself. When
// what held the focus is replaced (a form saved, a file read), the focus goes to
// the heading of what came in its place rather than nowhere. A button that was
// off while it worked has the focus again when it is done. And one that answers
// by changing its own words ("Copied", "Press again to delete") has them read out.
export function useFollowingFocus() {
  useEffect(() => {
    let held: { element: HTMLElement; above: HTMLElement[]; path: string; words: string } | null = null;
    const wordsOf = (element: HTMLElement) => element.tagName === "BUTTON" ? element.innerText.trim() : "";
    const idle = () => !document.activeElement || document.activeElement === document.body;
    const onFocus = (event: FocusEvent) => {
      const element = event.target as HTMLElement, above: HTMLElement[] = [];
      for (let up = element.parentElement; up && up !== document.body; up = up.parentElement) above.push(up);
      held = { element, above, path: window.location.pathname, words: wordsOf(element) };
    };
    // Left on purpose, with a press somewhere else, it is not looked after any longer.
    const onPress = (event: Event) => { if (held && !held.element.contains(event.target as Node)) held = null; };
    const follow = () => {
      if (!held) return;
      const { element, above, path, words } = held;
      if (element.isConnected) {
        if (idle() && document.hasFocus() && !(element as HTMLButtonElement).disabled) element.focus({ preventScroll: true });
        if (document.activeElement !== element) return;
        const now = wordsOf(element);
        if (now && now !== words) say(now);
        held.words = now;
        return;
      }
      const place = path === window.location.pathname && idle() ? above.find((up) => up.isConnected) : null;
      if (!place) { held = null; return; }
      // Nothing to land on yet, while what comes next is loading: the next change is looked at too.
      const next = place.querySelector<HTMLElement>("[data-landing], h1, h2, h3") ?? stopsIn(place)[0];
      if (!next) return;
      held = null;
      if (next.tabIndex < 0) next.tabIndex = -1;
      next.focus({ preventScroll: true });
    };
    const watch = new MutationObserver(follow);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("pointerdown", onPress, true);
    watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["disabled"] });
    return () => { watch.disconnect(); document.removeEventListener("focusin", onFocus); document.removeEventListener("pointerdown", onPress, true); };
  }, []);
}
