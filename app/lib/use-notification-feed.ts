import Knock, {
  NetworkStatus,
  type Feed,
  type FeedItem,
  type FeedStoreState,
} from "@knocklabs/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { toFeedRow, type FeedRow } from "~/lib/notification-feed";

// ─── Notification Feed state ───
// Reads the session user's feed with Knock's headless client: one page of the
// latest items, then live updates over Knock's socket (no polling). Knock's
// client updates its store optimistically for seen/read changes, which also
// covers the asynchronous bulk "mark all as read".

/** What the layout loader hands the browser (see knock-session.server.ts). */
export type KnockSessionProps = {
  knockUserId: string;
  token: string;
  publicKey: string;
  feedChannelId: string;
};

export enum FeedStatus {
  Loading = "loading",
  Ready = "ready",
  /** Knock is unreachable or refused us: the bell stays quiet. */
  Unavailable = "unavailable",
}

/** The popover shows the latest page only; there's no history page. */
export const FEED_PAGE_SIZE = 50;

/** Ask for a fresh user token this long before the current one expires. */
const TOKEN_REFRESH_LEAD_MS = 5 * 60_000;
const TOKEN_ENDPOINT = "/api/knock-token";
const IDENTIFY_SKIP = "skip";
/** `feed.fetch()` resolves with this status when Knock refused the request. */
const FETCH_FAILED = "error";

const tokenResponseSchema = z.object({ token: z.string() });

async function fetchFreshToken(): Promise<string> {
  const response = await fetch(TOKEN_ENDPOINT, { credentials: "same-origin" });
  if (!response.ok) {
    throw new Error(`Token refresh failed with ${response.status}`);
  }
  return tokenResponseSchema.parse(await response.json()).token;
}

type Snapshot = Pick<FeedStoreState, "items" | "metadata" | "networkStatus">;

export type NotificationFeed = {
  rows: FeedRow[];
  unseenCount: number;
  unreadCount: number;
  status: FeedStatus;
  markAllSeen: () => void;
  markRead: (rowId: string) => void;
  markAllRead: () => void;
};

function statusOf(snapshot: Snapshot | null, failed: boolean): FeedStatus {
  if (failed || snapshot?.networkStatus === NetworkStatus.error) {
    return FeedStatus.Unavailable;
  }
  if (!snapshot || snapshot.networkStatus === NetworkStatus.loading) {
    return FeedStatus.Loading;
  }
  return FeedStatus.Ready;
}

function logFeedError(error: unknown) {
  console.error("Notification Feed unavailable", error);
}

/**
 * The session user's Notification Feed. Pass null when the server couldn't set
 * up a Knock session, and the feed reports itself unavailable.
 *
 * The feed is set up once per Knock user. The layout re-signs the token on
 * every navigation; later tokens are ignored, and the client asks
 * `/api/knock-token` for a new one before the first expires.
 */
export function useNotificationFeed(
  session: KnockSessionProps | null
): NotificationFeed {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [failed, setFailed] = useState(session === null);
  const feedRef = useRef<Feed | null>(null);
  const tokenRef = useRef(session?.token);

  const knockUserId = session?.knockUserId;
  const publicKey = session?.publicKey;
  const feedChannelId = session?.feedChannelId;

  useEffect(() => {
    const token = tokenRef.current;
    if (!knockUserId || !publicKey || !feedChannelId || !token) return;

    let knock: Knock | null = null;
    let unsubscribe: (() => void) | null = null;
    try {
      knock = new Knock(publicKey);
      knock.authenticate({ id: knockUserId }, token, {
        identificationStrategy: IDENTIFY_SKIP,
        onUserTokenExpiring: fetchFreshToken,
        timeBeforeExpirationInMs: TOKEN_REFRESH_LEAD_MS,
      });
      const feed = knock.feeds.initialize(feedChannelId, {
        page_size: FEED_PAGE_SIZE,
      });
      feedRef.current = feed;
      unsubscribe = feed.store.subscribe(setSnapshot);
      feed.listenForUpdates();
      feed
        .fetch()
        .then((result) => {
          if (!result || result.status === FETCH_FAILED) setFailed(true);
        })
        .catch((error: unknown) => {
          logFeedError(error);
          setFailed(true);
        });
    } catch (error) {
      logFeedError(error);
      setFailed(true);
    }

    return () => {
      unsubscribe?.();
      feedRef.current?.dispose();
      feedRef.current = null;
      knock?.teardown();
    };
  }, [knockUserId, publicKey, feedChannelId]);

  const itemsById = useMemo(
    () => new Map<string, FeedItem>(snapshot?.items.map((i) => [i.id, i])),
    [snapshot?.items]
  );

  const rows = useMemo(() => {
    const now = new Date();
    return (snapshot?.items ?? []).flatMap((item) => {
      const row = toFeedRow(
        {
          id: item.id,
          workflow: item.source.key,
          data: item.data,
          insertedAt: item.inserted_at,
          readAt: item.read_at,
        },
        now
      );
      return row ? [row] : [];
    });
  }, [snapshot?.items]);

  const markAllSeen = useCallback(() => {
    feedRef.current?.markAllAsSeen().catch(logFeedError);
  }, []);

  const markRead = useCallback(
    (rowId: string) => {
      const item = itemsById.get(rowId);
      if (item) feedRef.current?.markAsRead(item).catch(logFeedError);
    },
    [itemsById]
  );

  const markAllRead = useCallback(() => {
    feedRef.current?.markAllAsRead().catch(logFeedError);
  }, []);

  return {
    rows,
    unseenCount: snapshot?.metadata.unseen_count ?? 0,
    unreadCount: snapshot?.metadata.unread_count ?? 0,
    status: statusOf(snapshot, failed),
    markAllSeen,
    markRead,
    markAllRead,
  };
}
