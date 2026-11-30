import { signUserToken } from "@knocklabs/node";
import { knockClient } from "~/lib/knock.server";
import { knockUserId } from "~/lib/notifications";

// ─── The browser's Knock session ───
// The Notification Feed reads Knock straight from the browser, so every
// request carries a user token signed here (enhanced security is on in every
// Knock environment). The token's `sub` is the session user's Knock id, which
// is what stops anyone reading someone else's feed.

/** Everything the bell needs to read the session user's feed. */
export type KnockSession = {
  knockUserId: string;
  token: string;
  publicKey: string;
  feedChannelId: string;
};

/** Short-lived: the layout re-signs on every navigation, and the bell asks
 * for a fresh token before this one runs out. */
export const USER_TOKEN_TTL_SECONDS = 60 * 60;

type SessionUser = { id: number; name: string; email: string };

/** Signs a user token for the session user, or null when Knock isn't set up. */
export async function signFeedToken(userId: number): Promise<string | null> {
  const signingKey = process.env.KNOCK_SIGNING_KEY;
  if (!signingKey) return null;
  return signUserToken(knockUserId(userId), {
    signingKey,
    expiresInSeconds: USER_TOKEN_TTL_SECONDS,
  });
}

/**
 * The session user's Knock session, or null when Knock isn't configured or the
 * token can't be signed. Never throws: a broken key must not break the page,
 * the bell just stays quiet.
 */
export async function getKnockSession(
  user: SessionUser
): Promise<KnockSession | null> {
  const publicKey = process.env.KNOCK_PUBLIC_API_KEY;
  const feedChannelId = process.env.KNOCK_FEED_CHANNEL_ID;
  if (!publicKey || !feedChannelId) return null;

  try {
    const token = await signFeedToken(user.id);
    if (!token) return null;
    identifyRecipient(user);
    return { knockUserId: knockUserId(user.id), token, publicKey, feedChannelId };
  } catch (error) {
    console.error("Could not sign the Knock user token", {
      userId: user.id,
      error,
    });
    return null;
  }
}

// The layout loader runs on every navigation. Only tell Knock about a user
// when their name or email changed since this process last did.
const identified = new Map<number, string>();

/** Best effort and not awaited: the page never waits on Knock. */
function identifyRecipient(user: SessionUser): void {
  const knock = knockClient();
  const fingerprint = `${user.name}\n${user.email}`;
  if (!knock || identified.get(user.id) === fingerprint) return;

  identified.set(user.id, fingerprint);
  knock.users
    .update(knockUserId(user.id), { name: user.name, email: user.email })
    .catch((error: unknown) => {
      identified.delete(user.id);
      console.error("Could not identify the Knock recipient", {
        userId: user.id,
        error,
      });
    });
}
