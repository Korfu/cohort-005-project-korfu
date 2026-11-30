import { UserRole } from "~/db/schema";
import { NotificationCategory } from "~/lib/notifications";

// ─── Notification preferences ───
// Which categories a person can mute, and what the Notifications card says
// about each one. No server-only imports: the settings page renders from this.

/**
 * Refund categories can't be muted, because they're about money. Knock
 * enforces this with "Override recipient preferences" on their workflows; the
 * settings action refuses writes to them too.
 */
const LOCKED_CATEGORIES: ReadonlySet<NotificationCategory> = new Set([
  NotificationCategory.RefundDecisions,
  NotificationCategory.OpenRefundRequests,
]);

export function isLockedCategory(category: NotificationCategory): boolean {
  return LOCKED_CATEGORIES.has(category);
}

/**
 * Mirrors Knock's environment-wide default preference set: every category on,
 * except `enrollments`. Used when Knock has no stored value for a category.
 */
export const DEFAULT_CATEGORY_PREFERENCES: Record<
  NotificationCategory,
  boolean
> = {
  [NotificationCategory.RefundDecisions]: true,
  [NotificationCategory.OpenRefundRequests]: true,
  [NotificationCategory.SeatClaims]: true,
  [NotificationCategory.Enrollments]: false,
  [NotificationCategory.DiscussionQuestions]: true,
  [NotificationCategory.DiscussionReplies]: true,
};

/** The categories whose Notifications can reach a person, in card order. */
export function visibleCategories(
  role: UserRole,
  ownsTeamLicence: boolean
): NotificationCategory[] {
  switch (role) {
    case UserRole.Student:
      return [
        NotificationCategory.RefundDecisions,
        ...(ownsTeamLicence ? [NotificationCategory.SeatClaims] : []),
        NotificationCategory.DiscussionReplies,
      ];
    case UserRole.Instructor:
      return [
        NotificationCategory.Enrollments,
        NotificationCategory.DiscussionQuestions,
        NotificationCategory.DiscussionReplies,
      ];
    case UserRole.Admin:
      return [
        NotificationCategory.OpenRefundRequests,
        NotificationCategory.DiscussionReplies,
      ];
  }
}

/** Whether the Notifications card could read the person's preferences. */
export enum PreferencesViewStatus {
  Ok = "ok",
  Unavailable = "unavailable",
}

/** The switch label and help line for each category on the card. */
export const CATEGORY_COPY: Record<
  NotificationCategory,
  { label: string; description: string }
> = {
  [NotificationCategory.RefundDecisions]: {
    label: "Refund Request decisions",
    description: "When a Platform Admin approves or declines your Refund Request.",
  },
  [NotificationCategory.OpenRefundRequests]: {
    label: "Open Refund Requests",
    description: "When a buyer raises a Refund Request.",
  },
  [NotificationCategory.SeatClaims]: {
    label: "Seat claims",
    description: "When someone claims a Seat on your Team Licence.",
  },
  [NotificationCategory.Enrollments]: {
    label: "Enrollments",
    description: "When someone enrolls in one of your courses.",
  },
  [NotificationCategory.DiscussionQuestions]: {
    label: "Discussion Questions",
    description: "When someone asks a Discussion Question on your lessons.",
  },
  [NotificationCategory.DiscussionReplies]: {
    label: "Discussion Replies",
    description: "When someone replies to your Discussion Question.",
  },
};

export const LOCKED_CATEGORY_EXPLANATION = "Refund updates are always sent.";
