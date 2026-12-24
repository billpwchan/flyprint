import { allowAttempt } from "../../lib/server/auth";
import { accept, cancelInvitation, decline, invite, inviteToken, join, seen, setSharing, unlink } from "../../lib/server/links";
import { body, fail, json, signedIn, text } from "../../lib/server/http";

// invite { email } · accept { from } · decline { from } · cancel { to } ·
// unlink { with } · seen { with } · share { with, shares } · token { shares } · join { token, shares, name }
export const POST = signedIn(async (request, user) => {
  const input = await body<{ action: string; email: string; from: string; to: string; with: string; shares: string; token: string; name: string }>(request);
  // A trial can accept an invite link and run the page it opens; asking others takes an account.
  if (user.guest && !["join", "share", "unlink"].includes(text(input.action, 20))) return fail("guest", 403);
  switch (input.action) {
    case "invite": {
      // An answer says whether an address has an account; asking costs time.
      if (!allowAttempt([[`invite:${user.id}`, 20]], 60 * 60_000)) return fail("throttled", 429);
      const result = invite(user.id, text(input.email, 254));
      return result === "invited" || result === "linked" ? json({ ok: true, result }) : fail(result);
    }
    case "accept": {
      const accepted = accept(user.id, text(input.from, 40));
      return accepted === "linked" ? json({ ok: true, result: accepted }) : fail(accepted);
    }
    case "decline": decline(user.id, text(input.from, 40)); return json({ ok: true });
    case "cancel": cancelInvitation(user.id, text(input.to, 40)); return json({ ok: true });
    case "unlink": unlink(user.id, text(input.with, 40)); return json({ ok: true });
    case "seen": seen(user.id, text(input.with, 40)); return json({ ok: true });
    case "share": {
      const shares = input.shares === "all" ? "all" : input.shares === "together" ? "together" : null;
      if (!shares) return fail("action");
      return setSharing(user.id, text(input.with, 40), shares) ? json({ ok: true }) : fail("gone");
    }
    case "token": return json({ ok: true, token: inviteToken(user.id, input.shares === "all" ? "all" : "together") });
    case "join": {
      if (!allowAttempt([[`join:${user.id}`, 20]], 60 * 60_000)) return fail("throttled", 429);
      const joined = join(user, text(input.token, 100), input.shares === "all" ? "all" : "together", text(input.name, 80));
      return "with" in joined ? json({ ok: true, ...joined }) : fail(joined.result);
    }
    default: return fail("action");
  }
});
