import { randomBytes } from "node:crypto";
import type { Sharing } from "../data";
import { digest, guestDaysLeft, normalizeEmail } from "./auth";
import { database, now, transaction } from "./db";

// Two accounts can link: one invites the other by email or with a one-time
// address, the other accepts. Each account keeps only its own flights; a link
// adds a page of the flights both logged, and each side chooses whether the
// other may also see the rest of their routes. Either side can unlink.

type Person = { id: string; name: string; label: string; email: string; tone: number };
// daysLeft: set while the other is still on a trial, after which the link goes with it.
export type Linked = Person & { mine: Sharing; theirs: Sharing; daysLeft?: number };

// Links and unanswered invitations one account may hold.
const MAX_LINKS = 20;
const INVITE_DAYS = 7;

export function linksOf(userId: string): Linked[] {
  const rows = database().prepare(
    `SELECT u.id, u.name, u.label, u.email, u.tone, u.guest, u.created_at, mine.shares AS mine, theirs.shares AS theirs
     FROM companions mine
     JOIN companions theirs ON theirs.user_id = mine.companion_id AND theirs.companion_id = mine.user_id AND theirs.status = 'linked'
     JOIN users u ON u.id = mine.companion_id
     WHERE mine.user_id = ? AND mine.status = 'linked'
     ORDER BY mine.created_at, u.id`,
  ).all(userId) as (Linked & { guest: number; created_at: number })[];
  // A trial has no address of its own, only a stand-in nobody should be shown.
  return rows.map(({ guest, created_at, ...link }) => guest ? { ...link, email: "", daysLeft: guestDaysLeft({ created_at }) } : link);
}

export const linkBetween = (userId: string, otherId: string) => linksOf(userId).find((link) => link.id === otherId) ?? null;

// Invitations this reader sent and has not had answered, and ones waiting for them.
export function invitations(userId: string) {
  const db = database();
  const sent = db.prepare("SELECT u.id, u.name, u.label, u.email, u.tone FROM companions c JOIN users u ON u.id = c.companion_id WHERE c.user_id = ? AND c.status = 'invited' ORDER BY c.created_at").all(userId) as Person[];
  const received = db.prepare("SELECT u.id, u.name, u.label, u.email, u.tone FROM companions c JOIN users u ON u.id = c.user_id WHERE c.companion_id = ? AND c.status = 'invited' ORDER BY c.created_at").all(userId) as Person[];
  return { sent, received };
}

export const waitingFor = (userId: string) => (database().prepare("SELECT COUNT(*) AS count FROM companions WHERE companion_id = ? AND status = 'invited'").get(userId) as { count: number }).count;

const held = (userId: string) => (database().prepare("SELECT COUNT(*) AS count FROM companions WHERE user_id = ?").get(userId) as { count: number }).count;
const linked = (a: string, b: string) => !!database().prepare("SELECT 1 FROM companions WHERE user_id = ? AND companion_id = ? AND status = 'linked'").get(a, b);

// a invited and b answered, so b has the page already; a is told of it unless seen.
function link(a: string, b: string, shares: { a: Sharing; b: Sharing } = { a: "together", b: "together" }, seen = false) {
  const db = database();
  db.prepare("DELETE FROM companions WHERE (user_id = ? AND companion_id = ?) OR (user_id = ? AND companion_id = ?)").run(a, b, b, a);
  const time = now();
  db.prepare("INSERT INTO companions (user_id, companion_id, status, shares, created_at, seen_at) VALUES (?, ?, 'linked', ?, ?, ?), (?, ?, 'linked', ?, ?, ?)").run(a, b, shares.a, time, seen ? time : null, b, a, shares.b, time, time);
}

// Who took up this reader's invitations and has not been looked at since, newest first.
export const answeredFor = (userId: string) => (database().prepare("SELECT companion_id AS id FROM companions WHERE user_id = ? AND status = 'linked' AND seen_at IS NULL ORDER BY created_at DESC").all(userId) as { id: string }[]).map((row) => row.id);
export const seen = (userId: string, otherId: string) => void database().prepare("UPDATE companions SET seen_at = ? WHERE user_id = ? AND companion_id = ? AND status = 'linked' AND seen_at IS NULL").run(now(), userId, otherId);
const hasSeen = (userId: string, otherId: string) => !!database().prepare("SELECT 1 FROM companions WHERE user_id = ? AND companion_id = ? AND seen_at IS NOT NULL").get(userId, otherId);

export type InviteResult = "invited" | "linked" | "self" | "unknown" | "already" | "full";

export function invite(userId: string, email: string): InviteResult {
  return transaction((db) => {
    const other = db.prepare("SELECT id FROM users WHERE email = ? AND guest = 0").get(normalizeEmail(email)) as { id: string } | undefined;
    if (!other) return "unknown";
    if (other.id === userId) return "self";
    if (linked(userId, other.id)) return "already";
    // They asked first: inviting back is accepting.
    if (db.prepare("SELECT 1 FROM companions WHERE user_id = ? AND companion_id = ? AND status = 'invited'").get(other.id, userId)) {
      if (held(userId) >= MAX_LINKS) return "full";
      link(other.id, userId);
      return "linked";
    }
    if (held(userId) >= MAX_LINKS) return "full";
    db.prepare("INSERT OR IGNORE INTO companions (user_id, companion_id, status, created_at) VALUES (?, ?, 'invited', ?)").run(userId, other.id, now());
    return "invited";
  });
}

export function accept(userId: string, inviterId: string): "linked" | "gone" | "full" {
  return transaction((db) => {
    const invitation = db.prepare("SELECT 1 FROM companions WHERE user_id = ? AND companion_id = ? AND status = 'invited'").get(inviterId, userId);
    if (!invitation) return "gone";
    if (held(userId) >= MAX_LINKS) return "full";
    link(inviterId, userId);
    return "linked";
  });
}

export function decline(userId: string, inviterId: string) {
  database().prepare("DELETE FROM companions WHERE user_id = ? AND companion_id = ? AND status = 'invited'").run(inviterId, userId);
}

export function cancelInvitation(userId: string, otherId: string) {
  database().prepare("DELETE FROM companions WHERE user_id = ? AND companion_id = ? AND status = 'invited'").run(userId, otherId);
}

export function unlink(userId: string, otherId: string) {
  database().prepare("DELETE FROM companions WHERE (user_id = ? AND companion_id = ?) OR (user_id = ? AND companion_id = ?)").run(userId, otherId, otherId, userId);
}

export function setSharing(userId: string, otherId: string, shares: Sharing) {
  return database().prepare("UPDATE companions SET shares = ? WHERE user_id = ? AND companion_id = ? AND status = 'linked'").run(shares, userId, otherId).changes > 0;
}

// An address to send to someone, signed up or not. It works once, for a week;
// making a new one retires the last. Only its hash is stored. shares: what the
// sender lets the person who accepts see.
export function inviteToken(userId: string, shares: Sharing = "together") {
  const token = randomBytes(24).toString("base64url");
  const time = now();
  transaction((db) => {
    db.prepare("DELETE FROM invites WHERE (user_id = ? AND used_by IS NULL) OR expires_at < ?").run(userId, time);
    db.prepare("INSERT INTO invites (token, user_id, created_at, expires_at, shares) VALUES (?, ?, ?, ?, ?)").run(digest(token), userId, time, time + INVITE_DAYS * 86_400_000, shares);
  });
  return token;
}

export type Inviter = { id: string; name: string; shares: Sharing };
export function inviterOf(token: string): Inviter | null {
  if (!token || token.length > 100) return null;
  const row = database().prepare("SELECT u.id, u.name, i.expires_at, i.shares FROM invites i JOIN users u ON u.id = i.user_id WHERE i.token = ? AND i.used_by IS NULL").get(digest(token)) as (Inviter & { expires_at: number }) | undefined;
  return row && row.expires_at > now() ? { id: row.id, name: row.name, shares: row.shares } : null;
}

// The other person, for either of the two a used link brought together.
export function broughtTogether(token: string, userId: string): string | null {
  if (!token || token.length > 100) return null;
  const row = database().prepare("SELECT user_id, used_by FROM invites WHERE token = ? AND used_by IS NOT NULL").get(digest(token)) as { user_id: string; used_by: string } | undefined;
  const other = row && (row.used_by === userId ? row.user_id : row.user_id === userId ? row.used_by : null);
  return other && linked(userId, other) ? other : null;
}

export type JoinResult = { result: "linked" | "already"; with: string } | { result: "self" | "gone" | "full" | "name" };

// Accepting an invite link. shares: what the one accepting lets the sender
// see. A trial can accept too, once it says what to call it; the link lasts as
// long as the trial does, or for good once it is kept.
export function join(user: { id: string; name: string; guest: boolean }, token: string, shares: Sharing = "together", name = ""): JoinResult {
  const userId = user.id;
  return transaction((db) => {
    const inviter = inviterOf(token);
    if (!inviter) return { result: "gone" };
    if (inviter.id === userId) return { result: "self" };
    if (linked(userId, inviter.id)) return { result: "already", with: inviter.id };
    if (held(userId) >= MAX_LINKS || held(inviter.id) >= MAX_LINKS) return { result: "full" };
    if (user.guest && !user.name) {
      const called = name.trim().slice(0, 40);
      if (!called) return { result: "name" };
      db.prepare("UPDATE users SET name = ?, label = ? WHERE id = ? AND guest = 1").run(called, Array.from(called)[0].toUpperCase(), userId);
    }
    link(inviter.id, userId, { a: inviter.shares, b: shares });
    db.prepare("UPDATE invites SET used_by = ? WHERE token = ?").run(userId, digest(token));
    return { result: "linked", with: inviter.id };
  });
}

// A trial's links go to the account it signs in to; one the account already
// has, or one to itself, stays as it was. The account may hold far more than
// the trial did, so it starts by sharing only what both logged.
export function moveLinks(fromId: string, toId: string) {
  for (const other of linksOf(fromId)) if (other.id !== toId && !linked(toId, other.id) && held(toId) < MAX_LINKS) link(other.id, toId, { a: other.theirs, b: "together" }, hasSeen(other.id, fromId));
  database().prepare("UPDATE invites SET used_by = ? WHERE used_by = ?").run(toId, fromId);
}

// Used by the first-run seed, which links two accounts it just created.
export const linkAccounts = (a: string, b: string) => transaction(() => link(a, b, undefined, true));
