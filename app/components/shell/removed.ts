"use client";

import { useSyncExternalStore } from "react";

// Flights just deleted: gone from every list at once, whatever the page has
// loaded, and one press from coming back while the notice stands.

export type Notice = { id: string; name: string; back: boolean };
type State = { gone: ReadonlySet<string>; notice: Notice | null };

const EMPTY: State = { gone: new Set(), notice: null };
const STANDS = 15_000;
let state = EMPTY;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const set = (next: State) => { state = next; for (const run of listeners) run(); };

function show(notice: Notice, gone: ReadonlySet<string>) {
  clearTimeout(timer);
  timer = setTimeout(() => set({ ...state, notice: null }), notice.back ? 4000 : STANDS);
  set({ gone, notice });
}
export const flightRemoved = (id: string, name: string) => show({ id, name, back: false }, new Set([...state.gone, id]));
export const flightRestored = (id: string, name: string) => show({ id, name, back: true }, new Set([...state.gone].filter((other) => other !== id)));

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useRemoved = () => useSyncExternalStore(subscribe, () => state, () => EMPTY);
