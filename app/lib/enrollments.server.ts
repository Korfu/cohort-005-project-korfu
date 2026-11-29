import { and, eq, isNull } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import { coupons, courses, enrollments, purchases, users } from "~/db/schema";
import {
  idempotencyKeyFor,
  NotificationWorkflow,
  type Notification,
} from "~/lib/notifications";
import { getSeatAvailability } from "~/lib/refunds.server";

// ─── Enrollments ───
// Creating Enrollments, and the Notifications they produce. See GLOSSARY.md.
//
// Each function does its inserts and returns the Notifications the event
// produces. The route sends them with `sendNotifications` once it returns.

export type Db = BetterSQLite3Database<typeof schema>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Queryable = Db | Tx;

type Enrollment = typeof enrollments.$inferSelect;
type Seat = typeof coupons.$inferSelect;
type Purchase = typeof purchases.$inferSelect;

/** Where a Team Admin manages their Team Licences and Seats. */
export const TEAM_URL = "/team";

export const SEAT_ON_HOLD =
  "This seat can't be claimed right now. Ask the person who shared it with you.";
export const SEAT_REFUNDED =
  "This seat is no longer available. Ask the person who shared it with you.";
const SEAT_NOT_FOUND = "Coupon not found";
const SEAT_ALREADY_CLAIMED = "Coupon has already been redeemed";
const ALREADY_ENROLLED = "You are already enrolled in this course";
const WRONG_COUNTRY =
  "This coupon can only be redeemed from the same country as the purchaser";

export type ClaimSeatResult =
  | { ok: true; enrollment: Enrollment; notifications: Notification[] }
  | { ok: false; error: string };

function findEnrollment(db: Queryable, userId: number, courseId: number) {
  return db
    .select()
    .from(enrollments)
    .where(
      and(eq(enrollments.userId, userId), eq(enrollments.courseId, courseId))
    )
    .get();
}

/** Why the Seat can't be claimed by this Student, or null when it can. */
function refusalReason(
  db: Queryable,
  seat: Seat,
  purchase: Purchase | undefined,
  userId: number,
  userCountry: string
): string | null {
  if (seat.redeemedByUserId !== null) return SEAT_ALREADY_CLAIMED;

  const availability = getSeatAvailability(db, seat);
  if (availability === "on_hold") return SEAT_ON_HOLD;
  if (availability === "refunded") return SEAT_REFUNDED;

  if (findEnrollment(db, userId, seat.courseId)) return ALREADY_ENROLLED;
  if (purchase?.country && purchase.country !== userCountry) {
    return WRONG_COUNTRY;
  }
  return null;
}

/** Seats on the Team Licence that can still be claimed. */
function countSeatsLeft(db: Queryable, purchaseId: number): number {
  return db
    .select({ id: coupons.id })
    .from(coupons)
    .where(
      and(
        eq(coupons.purchaseId, purchaseId),
        isNull(coupons.redeemedByUserId),
        isNull(coupons.refundedAt)
      )
    )
    .all().length;
}

export function seatsLeftText(seatsLeft: number): string {
  if (seatsLeft === 0) return "No Seats left";
  return seatsLeft === 1 ? "1 Seat left" : `${seatsLeft} Seats left`;
}

function getName(db: Queryable, userId: number): string | null {
  return (
    db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .get()?.name ?? null
  );
}

function getCourseTitle(db: Queryable, courseId: number): string {
  return (
    db
      .select({ title: courses.title })
      .from(courses)
      .where(eq(courses.id, courseId))
      .get()?.title ?? ""
  );
}

/**
 * `seat-claimed` for the Team Admin who bought the Team Licence, or null when
 * the Team Admin claimed the Seat themselves.
 */
function seatClaimedNotification(
  db: Queryable,
  seat: Seat,
  purchase: Purchase,
  claimerId: number
): Notification | null {
  if (purchase.userId === claimerId) return null;

  return {
    workflow: NotificationWorkflow.SeatClaimed,
    recipientUserIds: [purchase.userId],
    actorUserId: claimerId,
    // A claim inserts no team-member row, so the Seat is the source row.
    idempotencyKey: idempotencyKeyFor(
      NotificationWorkflow.SeatClaimed,
      seat.id
    ),
    data: {
      actorName: getName(db, claimerId),
      subjectTitle: getCourseTitle(db, seat.courseId),
      detail: seatsLeftText(countSeatsLeft(db, purchase.id)),
      url: TEAM_URL,
    },
  };
}

/**
 * Claims the Seat with this redeem code for the Student: marks it claimed,
 * creates their Enrollment, and returns the Notifications the claim produces.
 * A refused claim changes nothing and produces no Notifications.
 */
export function claimSeat(
  db: Db,
  code: string,
  userId: number,
  userCountry: string,
  now: Date = new Date()
): ClaimSeatResult {
  return db.transaction((tx): ClaimSeatResult => {
    const seat = tx.select().from(coupons).where(eq(coupons.code, code)).get();
    if (!seat) return { ok: false, error: SEAT_NOT_FOUND };

    const purchase = tx
      .select()
      .from(purchases)
      .where(eq(purchases.id, seat.purchaseId))
      .get();

    const refusal = refusalReason(tx, seat, purchase, userId, userCountry);
    if (refusal) return { ok: false, error: refusal };

    tx.update(coupons)
      .set({ redeemedByUserId: userId, redeemedAt: now.toISOString() })
      .where(eq(coupons.id, seat.id))
      .run();

    const enrollment = tx
      .insert(enrollments)
      .values({ userId, courseId: seat.courseId })
      .returning()
      .get();

    const notifications: Notification[] = [];
    const seatClaimed = purchase
      ? seatClaimedNotification(tx, seat, purchase, userId)
      : null;
    if (seatClaimed) notifications.push(seatClaimed);

    return { ok: true, enrollment, notifications };
  });
}
