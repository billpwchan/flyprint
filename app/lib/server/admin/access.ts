import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { digest, userById, type User } from "../auth";
import { database, now, transaction, whenOpened } from "../db";
import { sendMail } from "../mail";

// Who may open the admin pages: the account FLYPRINT_ADMIN names (its id or
// its email), from a browser that has redeemed a one-time link. The password
// alone is not enough, because these pages hold everyone's flights. The first
// link is printed in the server's log, which only whoever runs the server
// reads; later ones come from the pages themselves.

export const ADMIN_COOKIE = "flyprint_admin";
export const ACTING_COOKIE = "flyprint_as";
const LINK_HOURS = 24;
const DEVICE_DAYS = 180;
const SEEN_EVERY = 3_600_000;

export function adminAccount(): string | null {
  const named = process.env.FLYPRINT_ADMIN?.trim();
  if (!named) return null;
  const row = database().prepare("SELECT id FROM users WHERE guest = 0 AND (id = ? OR email = ?)").get(named, named.toLowerCase()) as { id: string } | undefined;
  return row?.id ?? null;
}
export const isAdminAccount = (user: User | null) => !!user && !user.guest && adminAccount() === user.id;

// Someone asked for help with an import. No names or files: those are on the page.
export async function tellAdmin(key: string) {
  const id = adminAccount(), admin = id ? userById(id) : null;
  if (admin) await sendMail({ to: admin.email, subject: "航迹：有人请你看一次导入 · Someone asked you to look at an import", text: `${process.env.FLYPRINT_ORIGIN}/admin?at=${encodeURIComponent(key)}` });
}

type Cookies = (name: string) => string | null | undefined;

// The reader, when this browser may open the admin pages.
export function adminOf(user: User | null, cookie: Cookies): User | null {
  const token = cookie(ADMIN_COOKIE);
  if (!token || token.length > 100 || !isAdminAccount(user)) return null;
  const db = database(), key = digest(token);
  const device = db.prepare("SELECT created_at, seen_at FROM admin_devices WHERE token = ? AND user_id = ?").get(key, user!.id) as { created_at: number; seen_at: number } | undefined;
  if (!device) return null;
  if (device.created_at + DEVICE_DAYS * 86_400_000 < now()) { db.prepare("DELETE FROM admin_devices WHERE token = ?").run(key); return null; }
  if (now() - device.seen_at > SEEN_EVERY) db.prepare("UPDATE admin_devices SET seen_at = ? WHERE token = ?").run(now(), key);
  return user;
}

// The account the admin has open as if it were their own, to see what its
// owner sees and to log flights for them.
export function actingFor(admin: User | null, cookie: Cookies): User | null {
  const id = admin ? cookie(ACTING_COOKIE) : null;
  const other = id && /^u_[a-z0-9]{1,40}$/.test(id) ? userById(id) : null;
  return other && other.id !== admin!.id ? other : null;
}

// For server components.
export async function pageCookies(): Promise<Cookies> {
  const jar = await cookies();
  return (name) => jar.get(name)?.value;
}

const flags = (secure: boolean) => `Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
export const adminCookie = (token: string, secure: boolean) => `${ADMIN_COOKIE}=${token}; Max-Age=${DEVICE_DAYS * 86_400}; ${flags(secure)}`;
// Left open, someone else's archive closes by itself after two hours.
export const actingCookie = (id: string, secure: boolean) => `${ACTING_COOKIE}=${id}; Max-Age=${id ? 7200 : 0}; ${flags(secure)}`;

export function makeLink(userId: string) {
  const token = randomBytes(24).toString("base64url");
  const db = database();
  db.prepare("DELETE FROM admin_links WHERE expires_at < ?").run(now());
  db.prepare("INSERT INTO admin_links (token, user_id, expires_at) VALUES (?, ?, ?)").run(digest(token), userId, now() + LINK_HOURS * 3_600_000);
  return `/admin/open/${token}`;
}

export const linkWorks = (token: string, userId: string) =>
  token.length <= 100 && !!database().prepare("SELECT 1 FROM admin_links WHERE token = ? AND user_id = ? AND expires_at > ?").get(digest(token), userId, now());

// Redeems a link once and returns the browser's own token.
export function openDevice(link: string, userId: string, name: string): string | null {
  return transaction((db) => {
    if (!linkWorks(link, userId)) return null;
    db.prepare("DELETE FROM admin_links WHERE token = ?").run(digest(link));
    const token = randomBytes(32).toString("base64url");
    db.prepare("INSERT INTO admin_devices (token, user_id, name, created_at, seen_at) VALUES (?, ?, ?, ?, ?)").run(digest(token), userId, name, now(), now());
    return token;
  });
}

// "Chrome · macOS" from a user agent: enough to tell one's own browsers apart.
export function browserName(agent: string) {
  const browser = /Edg\//.test(agent) ? "Edge" : /Firefox\//.test(agent) ? "Firefox" : /Chrome\/|CriOS\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "";
  const system = /iPhone/.test(agent) ? "iPhone" : /iPad/.test(agent) ? "iPad" : /Android/.test(agent) ? "Android" : /Mac OS X/.test(agent) ? "macOS" : /Windows/.test(agent) ? "Windows" : /Linux/.test(agent) ? "Linux" : "";
  return [browser, system].filter(Boolean).join(" · ") || "?";
}

export function printLink(userId: string) {
  console.log(`Admin link, works once within ${LINK_HOURS} hours: ${(process.env.FLYPRINT_ORIGIN ?? "").replace(/\/+$/, "")}${makeLink(userId)}`);
}

whenOpened(() => {
  const id = adminAccount();
  if (id && !database().prepare("SELECT 1 FROM admin_devices WHERE user_id = ?").get(id)) printLink(id);
});
