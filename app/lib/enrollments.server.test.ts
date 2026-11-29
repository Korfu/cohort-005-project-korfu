import { eq } from "drizzle-orm";
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
import { NotificationWorkflow } from "~/lib/notifications";
import { claimSeat } from "./enrollments.server";

type TestDb = ReturnType<typeof createTestDb>;

const COUNTRY = "NL";

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let teamAdmin: typeof schema.users.$inferSelect;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  teamAdmin = addUser("Tess Admin");
});

function addUser(name: string) {
  return db
    .insert(schema.users)
    .values({
      name,
      email: `${name.toLowerCase().replace(" ", ".")}@example.com`,
      role: UserRole.Student,
    })
    .returning()
    .get();
}

function buySeats(buyerId: number, seats: number) {
  const team = db.insert(schema.teams).values({}).returning().get();
  const purchase = db
    .insert(schema.purchases)
    .values({
      userId: buyerId,
      courseId: base.course.id,
      amountPaid: 7900 * seats,
      country: COUNTRY,
    })
    .returning()
    .get();
  const codes = Array.from({ length: seats }, (_, i) => {
    const code = `SEAT-${purchase.id}-${i}`;
    db.insert(schema.coupons)
      .values({
        teamId: team.id,
        courseId: base.course.id,
        code,
        purchaseId: purchase.id,
      })
      .run();
    return code;
  });
  return { purchase, codes };
}

function seatByCode(code: string) {
  return db
    .select()
    .from(schema.coupons)
    .where(eq(schema.coupons.code, code))
    .get();
}

describe("claimSeat", () => {
  it("enrols the Student and notifies the Team Admin", () => {
    const { codes } = buySeats(teamAdmin.id, 3);

    const result = claimSeat(db, codes[0], base.user.id, COUNTRY);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.enrollment).toMatchObject({
      userId: base.user.id,
      courseId: base.course.id,
    });
    const seat = seatByCode(codes[0]);
    expect(result.notifications).toEqual([
      {
        workflow: NotificationWorkflow.SeatClaimed,
        recipientUserIds: [teamAdmin.id],
        actorUserId: base.user.id,
        idempotencyKey: `seat-claimed:${seat?.id}`,
        data: {
          actorName: "Test User",
          subjectTitle: "Test Course",
          detail: "2 Seats left",
          url: "/team",
        },
      },
    ]);
  });

  it("counts down the Seats left with each claim", () => {
    const { codes } = buySeats(teamAdmin.id, 2);
    const second = addUser("Sam Second");

    const first = claimSeat(db, codes[0], base.user.id, COUNTRY);
    const last = claimSeat(db, codes[1], second.id, COUNTRY);

    expect(first.ok && first.notifications[0].data.detail).toBe("1 Seat left");
    expect(last.ok && last.notifications[0].data.detail).toBe("No Seats left");
    expect(last.ok && last.notifications[0].data.actorName).toBe("Sam Second");
  });

  it("only counts the Seats of the same Team Licence", () => {
    const { codes } = buySeats(teamAdmin.id, 2);
    buySeats(teamAdmin.id, 5);

    const result = claimSeat(db, codes[0], base.user.id, COUNTRY);

    expect(result.ok && result.notifications[0].data.detail).toBe(
      "1 Seat left"
    );
  });

  it("doesn't notify a Team Admin who claims their own Seat", () => {
    const { codes } = buySeats(teamAdmin.id, 2);

    const result = claimSeat(db, codes[0], teamAdmin.id, COUNTRY);

    expect(result.ok).toBe(true);
    expect(result.ok && result.notifications).toEqual([]);
  });

  describe("refuses the claim and notifies nobody", () => {
    it("when the code doesn't exist", () => {
      expect(claimSeat(db, "NOPE", base.user.id, COUNTRY)).toEqual({
        ok: false,
        error: "Coupon not found",
      });
    });

    it("when the Seat is already claimed", () => {
      const { codes } = buySeats(teamAdmin.id, 2);
      claimSeat(db, codes[0], base.user.id, COUNTRY);

      const result = claimSeat(db, codes[0], addUser("Late Lou").id, COUNTRY);

      expect(result).toEqual({
        ok: false,
        error: "Coupon has already been redeemed",
      });
    });

    it("when the Student is already enrolled", () => {
      const { codes } = buySeats(teamAdmin.id, 2);
      claimSeat(db, codes[0], base.user.id, COUNTRY);

      const result = claimSeat(db, codes[1], base.user.id, COUNTRY);

      expect(result).toEqual({
        ok: false,
        error: "You are already enrolled in this course",
      });
      expect(seatByCode(codes[1])?.redeemedByUserId).toBeNull();
    });

    it("when the Team Licence has an Open Refund Request", () => {
      const { purchase, codes } = buySeats(teamAdmin.id, 2);
      db.insert(schema.refunds)
        .values({ purchaseId: purchase.id, reason: "Changed plans" })
        .run();

      const result = claimSeat(db, codes[0], base.user.id, COUNTRY);

      expect(result.ok).toBe(false);
      expect(seatByCode(codes[0])?.redeemedByUserId).toBeNull();
    });

    it("when the Student is in another country", () => {
      const { codes } = buySeats(teamAdmin.id, 2);

      const result = claimSeat(db, codes[0], base.user.id, "SE");

      expect(result).toEqual({
        ok: false,
        error:
          "This coupon can only be redeemed from the same country as the purchaser",
      });
    });
  });
});
