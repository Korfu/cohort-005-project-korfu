import { z } from "zod";
import { NotificationWorkflow } from "~/lib/notifications";

// ─── Notification Feed rows ───
// Turns a Knock feed item into the row the bell shows. Cadence writes every
// word from the trigger `data` (a snapshot taken when the Notification was
// sent); Knock's in-app templates are never used. Pure and browser-safe.
//
// Adding a kind of Notification: give it a FeedRowIcon and an entry in
// ROW_COPY. Anything without an entry is left out of the feed.

/** The icon a row shows for its kind. The bell maps each to a lucide icon. */
export enum FeedRowIcon {
  RefundApproved = "refund-approved",
  RefundDeclined = "refund-declined",
  OpenRefundRequest = "open-refund-request",
  SeatClaimed = "seat-claimed",
  NewEnrollment = "new-enrollment",
  DiscussionQuestion = "discussion-question",
  DiscussionReply = "discussion-reply",
}

/** What the bell knows about a feed item, read off Knock's `FeedItem`. */
export type FeedEntry = {
  id: string;
  /** The Knock workflow key (`source.key`). */
  workflow: string;
  data: unknown;
  insertedAt: string;
  readAt: string | null;
};

export type FeedRow = {
  id: string;
  icon: FeedRowIcon;
  /** The sentence is `actor action subject`. */
  actor: string;
  action: string;
  subject: string;
  detail?: string;
  url: string;
  time: string;
  unread: boolean;
};

type RowCopy = {
  icon: FeedRowIcon;
  action: string;
  /** A fixed sentence added after the detail line. */
  detailSuffix?: string;
};

const ROW_COPY: Partial<Record<NotificationWorkflow, RowCopy>> = {
  [NotificationWorkflow.RefundRequestOpened]: {
    icon: FeedRowIcon.OpenRefundRequest,
    action: "raised a Refund Request for",
  },
  [NotificationWorkflow.RefundRequestApproved]: {
    icon: FeedRowIcon.RefundApproved,
    action: "approved your Refund Request for",
  },
  [NotificationWorkflow.RefundRequestDeclined]: {
    icon: FeedRowIcon.RefundDeclined,
    action: "declined your Refund Request for",
    detailSuffix: "You can raise a new Refund Request.",
  },
  [NotificationWorkflow.DiscussionReply]: {
    icon: FeedRowIcon.DiscussionReply,
    action: "replied to your Discussion Question in",
  },
  [NotificationWorkflow.DiscussionQuestion]: {
    icon: FeedRowIcon.DiscussionQuestion,
    action: "asked a Discussion Question in",
  },
  [NotificationWorkflow.SeatClaimed]: {
    icon: FeedRowIcon.SeatClaimed,
    action: "claimed a Seat on",
  },
  [NotificationWorkflow.NewEnrollment]: {
    icon: FeedRowIcon.NewEnrollment,
    action: "enrolled in",
  },
};

const UNKNOWN_ACTOR = "Someone";

/** A path inside Cadence: one leading slash, never `//host` or a scheme. */
const IN_APP_PATH = /^\/(?!\/)/;

const rowDataSchema = z.object({
  actorName: z.string().nullable(),
  subjectTitle: z.string(),
  detail: z.string().optional(),
  url: z.string().regex(IN_APP_PATH),
});

function isKnownWorkflow(key: string): key is NotificationWorkflow {
  return Object.values<string>(NotificationWorkflow).includes(key);
}

/**
 * The row for a feed item, or null when Cadence can't show it safely: an
 * unknown workflow, data that doesn't match the Notification snapshot, or a
 * URL that leaves Cadence.
 */
export function toFeedRow(entry: FeedEntry, now: Date): FeedRow | null {
  if (!isKnownWorkflow(entry.workflow)) return null;
  const copy = ROW_COPY[entry.workflow];
  if (!copy) return null;

  const parsed = rowDataSchema.safeParse(entry.data);
  if (!parsed.success) return null;
  const data = parsed.data;
  const detail = [data.detail, copy.detailSuffix].filter(Boolean).join(" ");

  return {
    id: entry.id,
    icon: copy.icon,
    actor: data.actorName ?? UNKNOWN_ACTOR,
    action: copy.action,
    subject: data.subjectTitle,
    ...(detail ? { detail } : {}),
    url: data.url,
    time: relativeTime(entry.insertedAt, now),
    unread: entry.readAt === null,
  };
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** "just now", "5m ago", "3h ago" or "2d ago". */
export function relativeTime(iso: string, now: Date): string {
  const diff = now.getTime() - new Date(iso).getTime();
  if (diff < MINUTE_MS) return "just now";
  if (diff < HOUR_MS) return `${Math.floor(diff / MINUTE_MS)}m ago`;
  if (diff < DAY_MS) return `${Math.floor(diff / HOUR_MS)}h ago`;
  return `${Math.floor(diff / DAY_MS)}d ago`;
}

/** The unseen badge stops counting here and shows "9+". */
export const BADGE_CAP = 9;

export function badgeText(unseenCount: number): string {
  return unseenCount > BADGE_CAP ? `${BADGE_CAP}+` : String(unseenCount);
}
