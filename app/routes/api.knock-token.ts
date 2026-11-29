import { data } from "react-router";
import type { Route } from "./+types/api.knock-token";
import { requireUserId } from "~/lib/access.server";
import { signFeedToken } from "~/lib/knock-session.server";

// A fresh Knock user token for the session user, asked for by the Notification
// Feed shortly before its current token expires.
export async function loader({ request }: Route.LoaderArgs) {
  const userId = await requireUserId(request);

  const token = await signFeedToken(userId);
  if (!token) {
    throw data("Notifications are not configured.", { status: 503 });
  }

  return { token };
}
