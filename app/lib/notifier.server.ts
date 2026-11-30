import type { Knock } from "@knocklabs/node";
import { inArray } from "drizzle-orm";
import { db as appDb } from "~/db";
import type { Db } from "~/db/types";
import { users } from "~/db/schema";
import { knockClient } from "~/lib/knock.server";
import { knockUserId, type Notification } from "~/lib/notifications";

// ─── Sending Notifications ───
// Mirrors the mailer's transport. Knock delivers every Notification when
// KNOCK_API_KEY is set. Without it (local dev without keys, tests) the
// recording notifier keeps them in memory and logs them, so nothing is sent.

export interface Notifier {
  trigger(notification: Notification): Promise<void>;
}

export interface RecordingNotifier extends Notifier {
  readonly sent: Notification[];
}

/**
 * Triggers the Notification's Knock workflow. Recipients and the actor are
 * identified inline (name and email from Cadence's database), and the
 * idempotency key makes Knock drop a repeated trigger.
 */
export function knockNotifier(knock: Knock, db: Db): Notifier {
  return {
    async trigger(notification) {
      const ids = [...notification.recipientUserIds];
      if (notification.actorUserId !== null) ids.push(notification.actorUserId);

      const people = db
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(inArray(users.id, ids))
        .all();
      const byId = new Map(people.map((person) => [person.id, person]));

      const identify = (userId: number) => {
        const person = byId.get(userId);
        return person
          ? { id: knockUserId(userId), name: person.name, email: person.email }
          : { id: knockUserId(userId) };
      };

      await knock.workflows.trigger(
        notification.workflow,
        {
          recipients: notification.recipientUserIds.map(identify),
          actor:
            notification.actorUserId === null
              ? null
              : identify(notification.actorUserId),
          data: notification.data,
        },
        { idempotencyKey: notification.idempotencyKey }
      );
    },
  };
}

export function recordingNotifier({ log = false } = {}): RecordingNotifier {
  const sent: Notification[] = [];
  return {
    sent,
    async trigger(notification) {
      sent.push(notification);
      if (log) {
        console.info("Notification recorded (no KNOCK_API_KEY)", {
          workflow: notification.workflow,
          idempotencyKey: notification.idempotencyKey,
          recipientUserIds: notification.recipientUserIds,
        });
      }
    },
  };
}

export function defaultNotifier(): Notifier {
  const knock = knockClient();
  return knock ? knockNotifier(knock, appDb) : recordingNotifier({ log: true });
}

/**
 * Sends Notifications after the database transaction has committed. Best
 * effort: a failure, including failing to build the default notifier, is
 * logged and never thrown, so the user's action always succeeds.
 */
export async function sendNotifications(
  notifications: Notification[],
  notifier?: Notifier
): Promise<void> {
  let sender: Notifier;
  try {
    sender = notifier ?? defaultNotifier();
  } catch (error) {
    console.error("Notifier unavailable", {
      workflows: notifications.map((notification) => notification.workflow),
      idempotencyKeys: notifications.map(
        (notification) => notification.idempotencyKey
      ),
      error,
    });
    return;
  }

  for (const notification of notifications) {
    try {
      await sender.trigger(notification);
    } catch (error) {
      console.error("Notification failed", {
        workflow: notification.workflow,
        idempotencyKey: notification.idempotencyKey,
        error,
      });
    }
  }
}
