import type { Atlas, ClashKind, Flight, Person } from "./data";

// What the admin pages draw from. Shared by the server that gathers it and
// the pages that show it.

// A flight as stored, with whose it is and how it got there.
export type Held = Flight & { owner: string; lands: number; importId: string | null; createdAt: number; updatedAt: number };
export type Owner = Person & { email: string; guest: boolean };

// kept: which of its files are still here. asked: when its owner asked for a look, with what they wrote.
export type Outcome = "saved" | "failed" | "draft" | "dropped" | "undone" | "reading";
export type Source = { name: string; size: number; format: string; flights: number; error: string | null };
export type Run = { id: string; owner: string; at: number; byAdmin: boolean; outcome: Outcome; sources: Source[]; found: number; added: number; updated: number; removed: number; kept: number[]; asked: number | null; note: string };

// Two flights of one person that cannot both be right, and why: one route
// twice in a day, one flight on two days running, two at once, or no time to
// get from one to the other.
export type Join = { a: string; b: string; kind: ClashKind; minutes: number; km: number };
export type KeyState = { name: string; set: boolean; okAt: number | null; faultAt: number | null; fault: string | null };
export type OldFile = { name: string; bytes: number };

export type Finding = { key: string } & (
  | { kind: "key"; state: KeyState; covered: boolean }
  | { kind: "backup"; at: number | null }
  | { kind: "disk"; free: number }
  | { kind: "ask"; owner: string; run: Run }
  | { kind: "stuck"; owner: string; runs: Run[] }
  | { kind: "clash"; owner: string; flights: Held[]; joins: Join[]; before: Held | null; after: Held | null }
  | { kind: "speed"; owner: string; flights: Held[] }
  | { kind: "twins"; flights: [Held, Held] }
  | { kind: "km"; flights: Held[]; right: number[] }
  | { kind: "drafts"; runs: Run[] }
  | { kind: "probes"; refs: { ref: string; visits: number }[] }
  | { kind: "files"; files: OldFile[] }
  | { kind: "sessions"; owner: string; count: number }
);
export type Group = "service" | "people" | "flights" | "tidy";
export const groupOf: Record<Finding["kind"], Group> = {
  key: "service", backup: "service", disk: "service", ask: "people", stuck: "people", clash: "flights", speed: "flights", twins: "flights", km: "flights",
  drafts: "tidy", probes: "tidy", files: "tidy", sessions: "tidy",
};
// The service speaks until it is put right; the rest can be marked as fine.
export const canSetAside = (kind: Finding["kind"]) => groupOf[kind] !== "service";
export const GROUPS: Group[] = ["service", "people", "flights", "tidy"];

export type Inbox = { findings: Finding[]; checked: number; owners: Owner[]; atlas: Atlas; asOf: number };

// One day of one person on the site: flights added from files or by hand,
// reads that failed, drafts left unsaved.
export type Day = { day: string; added: number; failed: number; left: number };
export type Account = Owner & { createdAt: number; seenAt: number | null; flights: number; ahead: number; links: number; share: string | null; days: Day[] };
export type Accounts = { accounts: Account[]; today: string; asOf: number };

export type Visit = { day: string; visits: number; trials: number; signups: number };
export type Referrer = { ref: string; days: Visit[]; visits: number; trials: number; signups: number };

export type Device = { id: string; name: string; createdAt: number; seenAt: number; here: boolean };
export type TableInfo = { name: string; rows: number; bytes: number | null };
export type Storage = {
  disk: { free: number; total: number };
  parts: { key: "db" | "originals" | "backups" | "imagery" | "weather" | "flown" | "old"; bytes: number; files: number }[];
  tables: TableInfo[];
  backups: { day: string; bytes: number }[];
  keys: KeyState[];
  usage: { day: string; calls: number }[];
  quota: number;
  // Lookups of what really flew: how many a day, and what is held.
  flown: { set: boolean; daily: number; days: { day: string; legs: number; tracks: number; failed: number }[]; flights: number; tracks: number };
  devices: Device[];
  old: OldFile[];
  today: string;
};

export type Sheet = { flights: Held[]; total: number; atlas: Atlas };
// Which flights a sheet shows.
export const STATES = ["all", "ahead", "untimed", "unnumbered", "hand"] as const;
export type State = (typeof STATES)[number];

export type LogEntry = { id: number; at: number; owner: string | null; name: string; action: string; detail: Record<string, unknown>; lines: LogLine[]; more: number; can: boolean; undoneAt: number | null };
// A change to a flight in the log: the flight, and the fields that moved.
export type LogLine = { kind: "added" | "removed" | "changed"; date: string; flight: string; origin: string; destination: string; fields: { field: string; from: string; to: string }[] };

export type Profile = { account: Account; runs: Run[]; sessions: { createdAt: number; seenAt: number | null }[]; linked: (Person & { shares: string })[]; years: { year: number; days: { at: number; id: string; wrong: boolean }[] }[] };
