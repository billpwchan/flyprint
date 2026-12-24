"use client";

import { useEffect, useState } from "react";
import type { Names } from "../../lib/data";

export type End = { code: string; city: Names; name: Names };
export type Suggested = { flight: string; legs: { origin: End; destination: End }[]; lead: boolean; sure: boolean };

const NUMBER = /^(?:[A-Z][A-Z0-9]|[0-9][A-Z]|[A-Z]{3})\s?\d{1,4}[A-Z]?$/i;

// Where the flight number being typed goes on that day, once it reads as one.
export function useRoutes(flight: string, date: string): Suggested | null {
  const typed = flight.trim();
  const asked = NUMBER.test(typed) ? `${typed.toUpperCase()}|${date}` : "";
  const [answer, setAnswer] = useState<{ asked: string; routes: Suggested } | null>(null);
  useEffect(() => {
    if (!asked) return;
    const controller = new AbortController();
    const [number, day] = asked.split("|");
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/routes?${new URLSearchParams({ flight: number, date: day })}`, { signal: controller.signal, credentials: "same-origin" });
        if (response.ok) setAnswer({ asked, routes: await response.json() as Suggested });
      } catch { /* the two airports can still be typed */ }
    }, 220);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [asked]);
  return answer && answer.asked === asked ? answer.routes : null;
}
