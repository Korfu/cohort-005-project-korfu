import { eq } from "drizzle-orm";
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
import { NotificationWorkflow } from "~/lib/notifications";
import {
  approveRefundRequest,
  raiseRefundRequest,
} from "~/lib/refunds.server";
import {
  claimSeat,
  purchaseCourse,
  purchaseTeamLicence,
} from "./enrollments.server";

type TestDb = ReturnType<typeof createTestDb>;

const COUNTRY = "NL";
const PRICE = 7900;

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
    expect(result.notifications[0]).toEqual(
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
      }
    );
  });

  it("notifies the Instructor of the new Enrollment", () => {
    const { codes } = buySeats(teamAdmin.id, 3);

    const result = claimSeat(db, codes[0], base.user.id, COUNTRY);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.notifications).toContainEqual({
      workflow: NotificationWorkflow.NewEnrollment,
      recipientUserIds: [base.instructor.id],
      actorUserId: base.user.id,
      idempotencyKey: `new-enrollment:${result.enrollment.id}`,
      data: {
        actorName: "Test User",
        subjectTitle: "Test Course",
        detail: "From a Claimed Seat",
        url: `/instructor/${base.course.id}/students`,
      },
    });
  });

  it("doesn't notify an Instructor who claims a Seat on their own course", () => {
    const { codes } = buySeats(teamAdmin.id, 2);

    const result = claimSeat(db, codes[0], base.instructor.id, COUNTRY);

    expect(result.ok).toBe(true);
    expect(
      result.ok &&
        result.notifications.map((notification) => notification.workflow)
    ).toEqual([NotificationWorkflow.SeatClaimed]);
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

  it("doesn't tell a Team Admin who claims their own Seat", () => {
    const { codes } = buySeats(teamAdmin.id, 2);

    const result = claimSeat(db, codes[0], teamAdmin.id, COUNTRY);

    expect(result.ok).toBe(true);
    expect(
      result.ok &&
        result.notifications.map((notification) => notification.workflow)
    ).toEqual([NotificationWorkflow.NewEnrollment]);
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

describe("purchaseCourse", () => {
  it("enrols the buyer and notifies the Instructor", () => {
    const result = purchaseCourse(
      db,
      base.user.id,
      base.course.id,
      PRICE,
      COUNTRY
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.purchase).toMatchObject({
      userId: base.user.id,
      courseId: base.course.id,
      amountPaid: PRICE,
      country: COUNTRY,
    });
    expect(result.enrollment).toMatchObject({
      userId: base.user.id,
      courseId: base.course.id,
    });
    expect(result.notifications).toEqual([
      {
        workflow: NotificationWorkflow.NewEnrollment,
        recipientUserIds: [base.instructor.id],
        actorUserId: base.user.id,
        idempotencyKey: `new-enrollment:${result.enrollment.id}`,
        data: {
          actorName: "Test User",
          subjectTitle: "Test Course",
          detail: "From an Individual Purchase",
          url: `/instructor/${base.course.id}/students`,
        },
      },
    ]);
  });

  it("notifies nobody when the Instructor buys their own course", () => {
    const result = purchaseCourse(
      db,
      base.instructor.id,
      base.course.id,
      PRICE,
      COUNTRY
    );

    expect(result.ok).toBe(true);
    expect(result.ok && result.notifications).toEqual([]);
  });

  it("refuses a Student who is already enrolled", () => {
    purchaseCourse(db, base.user.id, base.course.id, PRICE, COUNTRY);

    const result = purchaseCourse(
      db,
      base.user.id,
      base.course.id,
      PRICE,
      COUNTRY
    );

    expect(result).toEqual({
      ok: false,
      error: "You are already enrolled in this course",
    });
  });

  it("counts a Lapsed Student enrolling again as a new Enrollment", () => {
    const platformAdmin = db
      .insert(schema.users)
      .values({
        name: "Pat Admin",
        email: "pat@example.com",
        role: UserRole.Admin,
      })
      .returning()
      .get();
    const first = purchaseCourse(
      db,
      base.user.id,
      base.course.id,
      PRICE,
      COUNTRY
    );
    if (!first.ok) throw new Error(first.error);
    const now = new Date();
    const raised = raiseRefundRequest(
      db,
      first.purchase.id,
      base.user.id,
      "Not for me.",
      now
    );
    if (!raised.ok) throw new Error(raised.error);
    const approved = approveRefundRequest(
      db,
      raised.refundRequestId,
      platformAdmin.id,
      null,
      now
    );
    if (!approved.ok) throw new Error(approved.error);

    const again = purchaseCourse(
      db,
      base.user.id,
      base.course.id,
      PRICE,
      COUNTRY
    );

    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.notifications.map((n) => n.idempotencyKey)).toEqual([
      `new-enrollment:${again.enrollment.id}`,
    ]);
    expect(again.enrollment.id).not.toBe(first.enrollment.id);
  });
});

describe("purchaseTeamLicence", () => {
  it("grants Seats without an Enrollment and notifies nobody", () => {
    const result = purchaseTeamLicence(
      db,
      teamAdmin.id,
      base.course.id,
      PRICE * 3,
      COUNTRY,
      3
    );

    expect(result.seats).toHaveLength(3);
    expect(result.notifications).toEqual([]);
    const enrollmentsForCourse = db
      .select()
      .from(schema.enrollments)
      .where(eq(schema.enrollments.userId, teamAdmin.id))
      .all();
    expect(enrollmentsForCourse).toEqual([]);
  });
});
