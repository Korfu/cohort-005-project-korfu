import { afterEach, describe, expect, it, vi } from "vitest";
import { NotificationWorkflow, type Notification } from "~/lib/notifications";
import {
  recordingNotifier,
  sendNotifications,
  type Notifier,
} from "./notifier.server";

const knockClient = vi.hoisted(() => vi.fn());
vi.mock("~/lib/knock.server", () => ({ knockClient }));

function reply(commentId: number): Notification {
  return {
    workflow: NotificationWorkflow.DiscussionReply,
    recipientUserIds: [7],
    actorUserId: 3,
    idempotencyKey: `discussion-reply:${commentId}`,
    data: {
      actorName: "Test Instructor",
      subjectTitle: "Closures",
      detail: "A function that remembers its scope.",
      url: "/courses/test-course/lessons/1",
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("sendNotifications", () => {
  it("hands every Notification to the recording notifier when there is no Knock key", async () => {
    const notifier = recordingNotifier();

    await sendNotifications([reply(1), reply(2)], notifier);

    expect(notifier.sent).toEqual([reply(1), reply(2)]);
  });

  it("logs a failing Notification with its workflow and key, and never throws", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing: Notifier = {
      async trigger() {
        throw new Error("Knock is down");
      },
    };

    await expect(
      sendNotifications([reply(9)], failing)
    ).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledWith(
      "Notification failed",
      expect.objectContaining({
        workflow: "discussion-reply",
        idempotencyKey: "discussion-reply:9",
      })
    );
  });

  it("still sends the rest when one Notification fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const recorder = recordingNotifier();
    const flaky: Notifier = {
      async trigger(notification) {
        if (notification.idempotencyKey === "discussion-reply:1") {
          throw new Error("Knock is down");
        }
        await recorder.trigger(notification);
      },
    };

    await sendNotifications([reply(1), reply(2)], flaky);

    expect(recorder.sent).toEqual([reply(2)]);
  });

  it("never throws, even when the default notifier can't be built", async () => {
    knockClient.mockImplementation(() => {
      throw new Error("Bad Knock key");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(sendNotifications([reply(5)])).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledWith(
      "Notifier unavailable",
      expect.objectContaining({ idempotencyKeys: ["discussion-reply:5"] })
    );
  });
});
