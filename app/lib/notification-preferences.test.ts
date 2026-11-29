import { describe, it, expect } from "vitest";
import { UserRole } from "~/db/schema";
import { NotificationCategory } from "~/lib/notifications";
import { isLockedCategory, visibleCategories } from "./notification-preferences";

describe("visibleCategories", () => {
  it.each([
    {
      role: UserRole.Student,
      ownsTeamLicence: false,
      expected: [
        NotificationCategory.RefundDecisions,
        NotificationCategory.DiscussionReplies,
      ],
    },
    {
      role: UserRole.Student,
      ownsTeamLicence: true,
      expected: [
        NotificationCategory.RefundDecisions,
        NotificationCategory.SeatClaims,
        NotificationCategory.DiscussionReplies,
      ],
    },
    {
      role: UserRole.Instructor,
      ownsTeamLicence: false,
      expected: [
        NotificationCategory.Enrollments,
        NotificationCategory.DiscussionQuestions,
        NotificationCategory.DiscussionReplies,
      ],
    },
    {
      role: UserRole.Instructor,
      ownsTeamLicence: true,
      expected: [
        NotificationCategory.Enrollments,
        NotificationCategory.DiscussionQuestions,
        NotificationCategory.DiscussionReplies,
      ],
    },
    {
      role: UserRole.Admin,
      ownsTeamLicence: false,
      expected: [
        NotificationCategory.OpenRefundRequests,
        NotificationCategory.DiscussionReplies,
      ],
    },
    {
      role: UserRole.Admin,
      ownsTeamLicence: true,
      expected: [
        NotificationCategory.OpenRefundRequests,
        NotificationCategory.DiscussionReplies,
      ],
    },
  ])(
    "$role (owns a Team Licence: $ownsTeamLicence) sees $expected",
    ({ role, ownsTeamLicence, expected }) => {
      expect(visibleCategories(role, ownsTeamLicence)).toEqual(expected);
    }
  );
});

describe("isLockedCategory", () => {
  it.each([
    [NotificationCategory.RefundDecisions, true],
    [NotificationCategory.OpenRefundRequests, true],
    [NotificationCategory.SeatClaims, false],
    [NotificationCategory.Enrollments, false],
    [NotificationCategory.DiscussionQuestions, false],
    [NotificationCategory.DiscussionReplies, false],
  ])("%s locked: %s", (category, locked) => {
    expect(isLockedCategory(category)).toBe(locked);
  });
});
