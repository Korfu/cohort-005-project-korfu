import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import { comments, courses, lessons, modules, users } from "~/db/schema";
import { MAX_COMMENT_LENGTH, MIN_COMMENT_LENGTH } from "~/lib/comments";
import {
  idempotencyKeyFor,
  NotificationWorkflow,
  toSnippet,
  type Notification,
} from "~/lib/notifications";

// ─── Discussions ───
// Posting a Discussion Question or a Discussion Reply on a lesson, and the
// Notifications it produces. See GLOSSARY.md.
//
// Validation failures throw a plain `Error` whose message is safe to show; the
// routes turn it into `{ ok: false, error }`.

export type Db = BetterSQLite3Database<typeof schema>;

type Comment = typeof comments.$inferSelect;

export type PostCommentResult = {
  comment: Comment;
  notifications: Notification[];
};

export function lessonUrl(courseSlug: string, lessonId: number): string {
  return `/courses/${courseSlug}/lessons/${lessonId}`;
}

function getLessonContext(db: Db, lessonId: number) {
  return db
    .select({
      lessonTitle: lessons.title,
      courseSlug: courses.slug,
      instructorId: courses.instructorId,
    })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .innerJoin(courses, eq(modules.courseId, courses.id))
    .where(eq(lessons.id, lessonId))
    .get();
}

function assertValidBody(body: string): string {
  const trimmed = body.trim();
  if (trimmed.length < MIN_COMMENT_LENGTH) {
    throw new Error("Comment cannot be empty");
  }
  if (trimmed.length > MAX_COMMENT_LENGTH) {
    throw new Error(
      `Comment must be ${MAX_COMMENT_LENGTH} characters or fewer`
    );
  }
  return trimmed;
}

/**
 * Posts a Discussion Question (`parentId` null) or a Discussion Reply to the
 * question `parentId`, and returns the Notifications it produces. Send them
 * with `sendNotifications` once this returns.
 */
export function postComment(
  db: Db,
  userId: number,
  lessonId: number,
  parentId: number | null,
  body: string
): PostCommentResult {
  const trimmed = assertValidBody(body);

  const lesson = getLessonContext(db, lessonId);
  if (!lesson) {
    throw new Error("Lesson not found");
  }

  const question =
    parentId === null
      ? null
      : db.select().from(comments).where(eq(comments.id, parentId)).get();

  if (parentId !== null) {
    if (!question) {
      throw new Error("Parent comment not found");
    }
    if (question.lessonId !== lessonId) {
      throw new Error("Parent comment belongs to a different lesson");
    }
    if (question.parentId !== null) {
      throw new Error("Replies can only be one level deep");
    }
  }

  const comment = db
    .insert(comments)
    .values({ userId, lessonId, parentId, body: trimmed })
    .returning()
    .get();

  // A Discussion Question tells the course's Instructor; a Discussion Reply
  // tells the question's author. Never tell people about their own actions.
  const [workflow, recipientUserId] = question
    ? [NotificationWorkflow.DiscussionReply, question.userId]
    : [NotificationWorkflow.DiscussionQuestion, lesson.instructorId];

  const notifications: Notification[] = [];

  if (recipientUserId !== userId) {
    const actor = db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .get();

    notifications.push({
      workflow,
      recipientUserIds: [recipientUserId],
      actorUserId: userId,
      idempotencyKey: idempotencyKeyFor(workflow, comment.id),
      data: {
        actorName: actor?.name ?? null,
        subjectTitle: lesson.lessonTitle,
        detail: toSnippet(trimmed),
        url: lessonUrl(lesson.courseSlug, lessonId),
      },
    });
  }

  return { comment, notifications };
}
