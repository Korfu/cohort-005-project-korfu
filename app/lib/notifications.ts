// ─── Notifications ───
// The catalogue of Notifications Cadence sends, and the descriptor every
// event-producing domain function returns. Delivery is Knock's job (ADR 0013);
// see `notifier.server.ts`. This module has no server-only imports, so the
// browser can share the keys and `knockUserId`.

/** Knock workflow keys, one per kind of Notification. */
export enum NotificationWorkflow {
  RefundRequestApproved = "refund-request-approved",
  RefundRequestDeclined = "refund-request-declined",
  RefundRequestOpened = "refund-request-opened",
  SeatClaimed = "seat-claimed",
  NewEnrollment = "new-enrollment",
  DiscussionQuestion = "discussion-question",
  DiscussionReply = "discussion-reply",
}

/** Knock preference categories. Each workflow belongs to exactly one. */
export enum NotificationCategory {
  RefundDecisions = "refund-decisions",
  OpenRefundRequests = "open-refund-requests",
  SeatClaims = "seat-claims",
  Enrollments = "enrollments",
  DiscussionQuestions = "discussion-questions",
  DiscussionReplies = "discussion-replies",
}

export const WORKFLOW_CATEGORY: Record<
  NotificationWorkflow,
  NotificationCategory
> = {
  [NotificationWorkflow.RefundRequestApproved]:
    NotificationCategory.RefundDecisions,
  [NotificationWorkflow.RefundRequestDeclined]:
    NotificationCategory.RefundDecisions,
  [NotificationWorkflow.RefundRequestOpened]:
    NotificationCategory.OpenRefundRequests,
  [NotificationWorkflow.SeatClaimed]: NotificationCategory.SeatClaims,
  [NotificationWorkflow.NewEnrollment]: NotificationCategory.Enrollments,
  [NotificationWorkflow.DiscussionQuestion]:
    NotificationCategory.DiscussionQuestions,
  [NotificationWorkflow.DiscussionReply]:
    NotificationCategory.DiscussionReplies,
};

/** What the feed renders. A snapshot taken when the Notification is sent. */
export type NotificationData = {
  actorName: string | null;
  /** The course or lesson title. */
  subjectTitle: string;
  /** A reply snippet, decision note, amount or Seats left. */
  detail?: string;
  /** Where clicking the row goes. */
  url: string;
};

export type Notification = {
  workflow: NotificationWorkflow;
  /** Cadence user ids. Never includes the actor. */
  recipientUserIds: number[];
  /** Null for system-caused events. */
  actorUserId: number | null;
  /** `<workflow>:<source row id>`, so retries and double submits collapse. */
  idempotencyKey: string;
  data: NotificationData;
};

export function idempotencyKeyFor(
  workflow: NotificationWorkflow,
  sourceRowId: number
): string {
  return `${workflow}:${sourceRowId}`;
}

const KNOCK_USER_ID_PREFIX = "cadence-";

/** The Knock recipient id for a Cadence user. */
export function knockUserId(userId: number): string {
  return `${KNOCK_USER_ID_PREFIX}${userId}`;
}

/** Longest snippet of user-written text a Notification carries. */
export const SNIPPET_LENGTH = 140;
const ELLIPSIS = "…";

/**
 * Collapses whitespace and cuts the text to `SNIPPET_LENGTH`, on a word
 * boundary when there is one, adding an ellipsis when it was cut.
 */
export function toSnippet(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= SNIPPET_LENGTH) return flat;

  const cut = flat.slice(0, SNIPPET_LENGTH);
  const lastSpace = cut.lastIndexOf(" ");
  const onWord = lastSpace > 0 ? cut.slice(0, lastSpace) : cut;
  return `${onWord.trimEnd()}${ELLIPSIS}`;
}
