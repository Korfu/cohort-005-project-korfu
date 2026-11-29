import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
import { NotificationCategory } from "~/lib/notifications";
import {
  categoryPreferencesFromKnock,
  loadNotificationPreferences,
  memoryPreferenceStore,
  ownsTeamLicence,
  saveNotificationPreferences,
  type PreferenceStore,
} from "./notification-preferences.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let platformAdmin: typeof schema.users.$inferSelect;
let store: PreferenceStore;

const unreachableStore: PreferenceStore = {
  async read() {
    throw new Error("connect ECONNREFUSED");
  },
  async write() {
    throw new Error("connect ECONNREFUSED");
  },
};

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  platformAdmin = db
    .insert(schema.users)
    .values({ name: "Pat Admin", email: "pat@example.com", role: UserRole.Admin })
    .returning()
    .get();
  store = memoryPreferenceStore();
});

function buySeats(userId: number, seats: number) {
  const team = db.insert(schema.teams).values({}).returning().get();
  const purchase = db
    .insert(schema.purchases)
    .values({ userId, courseId: base.course.id, amountPaid: 7900 * seats })
    .returning()
    .get();
  for (let i = 0; i < seats; i++) {
    db.insert(schema.coupons)
      .values({
        teamId: team.id,
        courseId: base.course.id,
        code: `SEAT-${purchase.id}-${i}`,
        purchaseId: purchase.id,
      })
      .run();
  }
}

function buyForSelf(userId: number) {
  db.insert(schema.purchases)
    .values({ userId, courseId: base.course.id, amountPaid: 7900 })
    .run();
}

describe("ownsTeamLicence", () => {
  it("is false for a Student with no Purchases", () => {
    expect(ownsTeamLicence(db, base.user.id)).toBe(false);
  });

  it("is false for a Student with only an Individual Purchase", () => {
    buyForSelf(base.user.id);
    expect(ownsTeamLicence(db, base.user.id)).toBe(false);
  });

  it("is true for the buyer of a Team Licence", () => {
    buySeats(base.user.id, 3);
    expect(ownsTeamLicence(db, base.user.id)).toBe(true);
  });
});

describe("loadNotificationPreferences", () => {
  it("shows a Student their refund decisions locked on and Discussion Replies on by default", async () => {
    const view = await loadNotificationPreferences(db, store, base.user.id);

    expect(view).toEqual({
      status: "ok",
      switches: [
        { category: NotificationCategory.RefundDecisions, enabled: true, locked: true },
        { category: NotificationCategory.DiscussionReplies, enabled: true, locked: false },
      ],
    });
  });

  it("adds Seat claims for a Student who owns a Team Licence", async () => {
    buySeats(base.user.id, 2);

    const view = await loadNotificationPreferences(db, store, base.user.id);

    expect(view.status === "ok" && view.switches.map((s) => s.category)).toEqual([
      NotificationCategory.RefundDecisions,
      NotificationCategory.SeatClaims,
      NotificationCategory.DiscussionReplies,
    ]);
  });

  it("shows an Instructor Enrollments off by default", async () => {
    const view = await loadNotificationPreferences(db, store, base.instructor.id);

    expect(view).toEqual({
      status: "ok",
      switches: [
        { category: NotificationCategory.Enrollments, enabled: false, locked: false },
        { category: NotificationCategory.DiscussionQuestions, enabled: true, locked: false },
        { category: NotificationCategory.DiscussionReplies, enabled: true, locked: false },
      ],
    });
  });

  it("shows a Platform Admin Open Refund Requests locked on, even if muted in Knock", async () => {
    await store.write(platformAdmin.id, {
      [NotificationCategory.OpenRefundRequests]: false,
    });

    const view = await loadNotificationPreferences(db, store, platformAdmin.id);

    expect(view).toEqual({
      status: "ok",
      switches: [
        { category: NotificationCategory.OpenRefundRequests, enabled: true, locked: true },
        { category: NotificationCategory.DiscussionReplies, enabled: true, locked: false },
      ],
    });
  });

  it("reports the preferences as unavailable when Knock can't be reached", async () => {
    const view = await loadNotificationPreferences(db, unreachableStore, base.user.id);

    expect(view).toEqual({ status: "unavailable" });
  });
});

describe("saveNotificationPreferences", () => {
  it("persists a mutable switch, and the next load shows it", async () => {
    const result = await saveNotificationPreferences(db, store, base.instructor.id, {
      [NotificationCategory.Enrollments]: true,
      [NotificationCategory.DiscussionQuestions]: false,
      [NotificationCategory.DiscussionReplies]: true,
    });

    expect(result).toEqual({ ok: true });
    const view = await loadNotificationPreferences(db, store, base.instructor.id);
    expect(view).toEqual({
      status: "ok",
      switches: [
        { category: NotificationCategory.Enrollments, enabled: true, locked: false },
        { category: NotificationCategory.DiscussionQuestions, enabled: false, locked: false },
        { category: NotificationCategory.DiscussionReplies, enabled: true, locked: false },
      ],
    });
  });

  it("refuses a write to a locked refund category and writes nothing", async () => {
    const result = await saveNotificationPreferences(db, store, base.user.id, {
      [NotificationCategory.RefundDecisions]: false,
      [NotificationCategory.DiscussionReplies]: false,
    });

    expect(result).toEqual({
      ok: false,
      status: 403,
      error: "Refund updates are always sent.",
    });
    expect(await store.read(base.user.id)).toEqual({});
  });

  it("refuses a write to a category that can't reach the person", async () => {
    const result = await saveNotificationPreferences(db, store, base.user.id, {
      [NotificationCategory.Enrollments]: true,
    });

    expect(result).toMatchObject({ ok: false, status: 403 });
    expect(await store.read(base.user.id)).toEqual({});
  });

  it("reports a failure when Knock can't be reached", async () => {
    const result = await saveNotificationPreferences(db, unreachableStore, base.user.id, {
      [NotificationCategory.DiscussionReplies]: false,
    });

    expect(result).toMatchObject({ ok: false, status: 503 });
  });
});

describe("categoryPreferencesFromKnock", () => {
  it("reads the in-app feed switch of each known category and skips the rest", () => {
    expect(
      categoryPreferencesFromKnock({
        id: "default",
        categories: {
          [NotificationCategory.Enrollments]: false,
          [NotificationCategory.DiscussionReplies]: {
            channel_types: { in_app_feed: false },
          },
          [NotificationCategory.DiscussionQuestions]: {
            channel_types: { in_app_feed: true },
          },
          [NotificationCategory.SeatClaims]: { channel_types: {} },
          marketing: false,
        },
      })
    ).toEqual({
      [NotificationCategory.Enrollments]: false,
      [NotificationCategory.DiscussionReplies]: false,
      [NotificationCategory.DiscussionQuestions]: true,
      [NotificationCategory.SeatClaims]: true,
    });
  });

  it("returns nothing for a preference set with no categories", () => {
    expect(categoryPreferencesFromKnock({ id: "default", categories: null })).toEqual({});
  });
});
