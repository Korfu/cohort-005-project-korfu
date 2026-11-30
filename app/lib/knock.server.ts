import { Knock } from "@knocklabs/node";

// ─── The server's Knock client ───
// One place builds the Knock client from KNOCK_API_KEY. Without the key (local
// runs without keys, tests) there is no client, and callers fall back to their
// in-memory stand-ins.

/** The Knock client, or null when KNOCK_API_KEY isn't set. */
export function knockClient(): Knock | null {
  const apiKey = process.env.KNOCK_API_KEY;
  return apiKey ? new Knock({ apiKey }) : null;
}
