"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Flight, Track } from "../../lib/data";
import { call } from "../account/api";
import { readsAsNumber } from "../../lib/flightNumber";
import type { End } from "./useRoutes";

export type FlownLeg = { origin: End; destination: End; depart: string; arrive: string; aircraft: string; registration: string };

// What flew under the number being typed, on that day. Asked once the typing
// has stopped: CA15 on the way to CA1501 is nobody's flight.
export function useFlownLegs(flight: string, date: string): FlownLeg[] | null {
  const typed = flight.trim();
  const asked = readsAsNumber(typed) && /\d{2}/.test(typed) && /^20\d\d-\d\d-\d\d$/.test(date) ? `${typed.toUpperCase()}|${date}` : "";
  const [answer, setAnswer] = useState<{ asked: string; legs: FlownLeg[] } | null>(null);
  useEffect(() => {
    if (!asked) return;
    let live = true;
    const [number, day] = asked.split("|");
    const timer = setTimeout(async () => {
      const result = await call<{ legs: FlownLeg[] }>(`/api/flown?${new URLSearchParams({ flight: number, date: day })}`);
      if (live && result.ok) setAnswer({ asked, legs: result.data.legs });
    }, 900);
    return () => { live = false; clearTimeout(timer); };
  }, [asked]);
  return answer && answer.asked === asked ? answer.legs : null;
}

// The path a flight took. first: what the server already had when it drew the
// page; the rest is asked for now, and the archive read again if it brought news.
const known = new Map<string, Track | null>();
export function useTrack(flight: Flight | null, first: Track | null, ask: boolean): Track | null {
  const router = useRouter();
  const id = flight?.id ?? "";
  const [track, setTrack] = useState<Track | null>(first ?? known.get(id) ?? null);
  useEffect(() => {
    if (!id || first || !ask || known.has(id)) return;
    let live = true;
    void call<{ news: boolean; track: Track | null }>(`/api/flights/${encodeURIComponent(id)}/flown`).then((result) => {
      if (!result.ok) return;
      // Nothing yet is asked again on the next visit; a path does not change.
      if (result.data.track) known.set(id, result.data.track);
      if (!live) return;
      setTrack(result.data.track);
      if (result.data.news) router.refresh();
    });
    return () => { live = false; };
  }, [id, first, ask, router]);
  return track;
}
