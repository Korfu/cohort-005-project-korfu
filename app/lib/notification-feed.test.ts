import { describe, expect, it } from "vitest";
import {
  FeedRowIcon,
  badgeText,
  relativeTime,
  toFeedRow,
} from "./notification-feed";
import { NotificationWorkflow } from "./notifications";

const NOW = new Date("2026-11-29T12:00:00Z");

function entry(overrides: Partial<Parameters<typeof toFeedRow>[0]> = {}) {
  return {
    id: "msg_1",
    workflow: NotificationWorkflow.DiscussionReply,
    data: {
      actorName: "Bea Replier",
      subjectTitle: "Intro to Hooks",
      detail: "Try useEffect with a cleanup.",
      url: "/courses/react/lessons/7",
    },
    insertedAt: "2026-11-29T11:55:00Z",
    readAt: null,
    ...overrides,
  };
}

describe("toFeedRow", () => {
  it("builds a Discussion Reply row from the trigger data", () => {
    expect(toFeedRow(entry(), NOW)).toEqual({
      id: "msg_1",
      icon: FeedRowIcon.DiscussionReply,
      actor: "Bea Replier",
      action: "replied to your Discussion Question in",
      subject: "Intro to Hooks",
      detail: "Try useEffect with a cleanup.",
      url: "/courses/react/lessons/7",
      time: "5m ago",
      unread: true,
    });
  });

  it("builds a Discussion Question row from the trigger data", () => {
    const row = toFeedRow(
      entry({
        workflow: NotificationWorkflow.DiscussionQuestion,
        data: {
          actorName: "Sam Student",
          subjectTitle: "Closures",
          detail: "What is a closure?",
          url: "/courses/js/lessons/3",
        },
      }),
      NOW
    );

    expect(row).toEqual({
      id: "msg_1",
      icon: FeedRowIcon.DiscussionQuestion,
      actor: "Sam Student",
      action: "asked a Discussion Question in",
      subject: "Closures",
      detail: "What is a closure?",
      url: "/courses/js/lessons/3",
      time: "5m ago",
      unread: true,
    });
  });

  it("builds an Open Refund Request row with the amount and reason", () => {
    const row = toFeedRow(
      entry({
        workflow: NotificationWorkflow.RefundRequestOpened,
        data: {
          actorName: "Sam Buyer",
          subjectTitle: "React Basics",
          detail: "$79.00 · Too basic for me.",
          url: "/admin/refunds",
        },
      }),
      NOW
    );

    expect(row).toEqual({
      id: "msg_1",
      icon: FeedRowIcon.OpenRefundRequest,
      actor: "Sam Buyer",
      action: "raised a Refund Request for",
      subject: "React Basics",
      detail: "$79.00 · Too basic for me.",
      url: "/admin/refunds",
      time: "5m ago",
      unread: true,
    });
  });

  it("builds a Seat claimed row from the trigger data", () => {
    const row = toFeedRow(
      entry({
        workflow: NotificationWorkflow.SeatClaimed,
        data: {
          actorName: "Sam Student",
          subjectTitle: "React Basics",
          detail: "2 Seats left",
          url: "/team",
        },
      }),
      NOW
    );

    expect(row).toEqual({
      id: "msg_1",
      icon: FeedRowIcon.SeatClaimed,
      actor: "Sam Student",
      action: "claimed a Seat on",
      subject: "React Basics",
      detail: "2 Seats left",
      url: "/team",
      time: "5m ago",
      unread: true,
    });
  });

  it("builds a New Enrollment row from the trigger data", () => {
    const row = toFeedRow(
      entry({
        workflow: NotificationWorkflow.NewEnrollment,
        data: {
          actorName: "Ana Souza",
          subjectTitle: "Closures and scope",
          detail: "From a Claimed Seat",
          url: "/instructor/4/students",
        },
      }),
      NOW
    );

    expect(row).toEqual({
      id: "msg_1",
      icon: FeedRowIcon.NewEnrollment,
      actor: "Ana Souza",
      action: "enrolled in",
      subject: "Closures and scope",
      detail: "From a Claimed Seat",
      url: "/instructor/4/students",
      time: "5m ago",
      unread: true,
    });
  });

  it("marks a row read once Knock has a read time", () => {
    const row = toFeedRow(entry({ readAt: "2026-11-29T11:58:00Z" }), NOW);
    expect(row?.unread).toBe(false);
  });

  it("names an unknown actor 'Someone'", () => {
    const row = toFeedRow(
      entry({
        data: {
          actorName: null,
          subjectTitle: "Intro to Hooks",
          url: "/courses/react/lessons/7",
        },
      }),
      NOW
    );
    expect(row?.actor).toBe("Someone");
    expect(row?.detail).toBeUndefined();
  });

  it("skips a workflow Cadence doesn't know", () => {
    expect(toFeedRow(entry({ workflow: "carrier-pigeon" }), NOW)).toBeNull();
  });

  it("skips a row whose data is missing or malformed", () => {
    expect(toFeedRow(entry({ data: null }), NOW)).toBeNull();
    expect(
      toFeedRow(entry({ data: { actorName: "Bea", url: "/x" } }), NOW)
    ).toBeNull();
  });

  it("refuses a URL that leaves Cadence", () => {
    for (const url of [
      "https://evil.example/phish",
      "//evil.example",
      "javascript:alert(1)",
    ]) {
      const data = { actorName: "Bea", subjectTitle: "Intro", url };
      expect(toFeedRow(entry({ data }), NOW)).toBeNull();
    }
  });
});

describe("toFeedRow for Refund Request decisions", () => {
  const decision = {
    actorName: "Pat Admin",
    subjectTitle: "Test Course",
    detail: "Sorry it wasn't a fit.",
    url: "/settings",
  };

  it("builds an approved row with the decision note", () => {
    const row = toFeedRow(
      entry({
        workflow: NotificationWorkflow.RefundRequestApproved,
        data: decision,
      }),
      NOW
    );
    expect(row).toMatchObject({
      icon: FeedRowIcon.RefundApproved,
      actor: "Pat Admin",
      action: "approved your Refund Request for",
      subject: "Test Course",
      detail: "Sorry it wasn't a fit.",
      url: "/settings",
    });
  });

  it("leaves the detail out of an approved row without a note", () => {
    const { detail: _, ...withoutNote } = decision;
    const row = toFeedRow(
      entry({
        workflow: NotificationWorkflow.RefundRequestApproved,
        data: { ...withoutNote, url: "/team" },
      }),
      NOW
    );
    expect(row?.detail).toBeUndefined();
    expect(row?.url).toBe("/team");
  });

  it("builds a declined row that says they can ask again", () => {
    const row = toFeedRow(
      entry({
        workflow: NotificationWorkflow.RefundRequestDeclined,
        data: { ...decision, detail: "You finished the course." },
      }),
      NOW
    );
    expect(row).toMatchObject({
      icon: FeedRowIcon.RefundDeclined,
      actor: "Pat Admin",
      action: "declined your Refund Request for",
      subject: "Test Course",
      detail: "You finished the course. You can raise a new Refund Request.",
      url: "/settings",
    });
  });
});

describe("relativeTime", () => {
  it.each([
    ["2026-11-29T11:59:30Z", "just now"],
    ["2026-11-29T11:15:00Z", "45m ago"],
    ["2026-11-29T09:00:00Z", "3h ago"],
    ["2026-11-27T12:00:00Z", "2d ago"],
  ])("%s reads as %s", (iso, expected) => {
    expect(relativeTime(iso, NOW)).toBe(expected);
  });
});

describe("badgeText", () => {
  it.each([
    [1, "1"],
    [9, "9"],
    [10, "9+"],
    [42, "9+"],
  ])("%i unseen shows %s", (count, expected) => {
    expect(badgeText(count)).toBe(expected);
  });
});
