import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
import { NotificationWorkflow } from "~/lib/notifications";
import { postComment } from "./discussions.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let lessonId: number;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);

  const module = db
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Basics", position: 1 })
    .returning()
    .get();

  lessonId = db
    .insert(schema.lessons)
    .values({ moduleId: module.id, title: "Closures", position: 1 })
    .returning()
    .get().id;
});

function addLearner(name: string) {
  return db
    .insert(schema.users)
    .values({
      name,
      email: `${name.toLowerCase()}@example.com`,
      role: UserRole.Student,
    })
    .returning()
    .get();
}

function askQuestion(userId: number) {
  return postComment(db, userId, lessonId, null, "What is a closure?").comment;
}

describe("postComment: Discussion Reply", () => {
  it("notifies the Discussion Question's author", () => {
    const question = askQuestion(base.user.id);

    const { comment, notifications } = postComment(
      db,
      base.instructor.id,
      lessonId,
      question.id,
      "  A function that remembers its scope.  "
    );

    expect(comment.body).toBe("A function that remembers its scope.");
    expect(notifications).toEqual([
      {
        workflow: NotificationWorkflow.DiscussionReply,
        recipientUserIds: [base.user.id],
        actorUserId: base.instructor.id,
        idempotencyKey: `discussion-reply:${comment.id}`,
        data: {
          actorName: "Test Instructor",
          subjectTitle: "Closures",
          detail: "A function that remembers its scope.",
          url: `/courses/test-course/lessons/${lessonId}`,
        },
      },
    ]);
  });

  it("produces no Notification when the author replies in their own thread", () => {
    const question = askQuestion(base.user.id);

    const { notifications } = postComment(
      db,
      base.user.id,
      lessonId,
      question.id,
      "Never mind, I found it."
    );

    expect(notifications).toEqual([]);
  });

  it("notifies the author when another Student replies", () => {
    const question = askQuestion(base.user.id);
    const ada = addLearner("Ada");

    const { notifications } = postComment(
      db,
      ada.id,
      lessonId,
      question.id,
      "It captures variables."
    );

    expect(notifications).toHaveLength(1);
    expect(notifications[0].recipientUserIds).toEqual([base.user.id]);
    expect(notifications[0].data.actorName).toBe("Ada");
  });

  it("shortens a long reply to a snippet on a word boundary", () => {
    const question = askQuestion(base.user.id);
    const longReply = `${"word ".repeat(60)}end`;

    const { notifications } = postComment(
      db,
      base.instructor.id,
      lessonId,
      question.id,
      longReply
    );

    const detail = notifications[0].data.detail ?? "";
    expect(detail.length).toBeLessThanOrEqual(141);
    expect(detail.endsWith("word…")).toBe(true);
  });

  it("collapses line breaks in the snippet", () => {
    const question = askQuestion(base.user.id);

    const { notifications } = postComment(
      db,
      base.instructor.id,
      lessonId,
      question.id,
      "First line.\n\n  Second line."
    );

    expect(notifications[0].data.detail).toBe("First line. Second line.");
  });

  it("still refuses an empty reply", () => {
    const question = askQuestion(base.user.id);

    expect(() =>
      postComment(db, base.instructor.id, lessonId, question.id, "   ")
    ).toThrow("Comment cannot be empty");
  });

  it("still refuses a reply to a reply", () => {
    const question = askQuestion(base.user.id);
    const reply = postComment(
      db,
      base.instructor.id,
      lessonId,
      question.id,
      "Answer"
    ).comment;

    expect(() =>
      postComment(db, base.user.id, lessonId, reply.id, "Nested")
    ).toThrow("Replies can only be one level deep");
  });
});

describe("postComment: Discussion Question", () => {
  it("notifies the course's Instructor", () => {
    const { comment, notifications } = postComment(
      db,
      base.user.id,
      lessonId,
      null,
      "  What is a closure?  "
    );

    expect(notifications).toEqual([
      {
        workflow: NotificationWorkflow.DiscussionQuestion,
        recipientUserIds: [base.instructor.id],
        actorUserId: base.user.id,
        idempotencyKey: `discussion-question:${comment.id}`,
        data: {
          actorName: "Test User",
          subjectTitle: "Closures",
          detail: "What is a closure?",
          url: `/courses/test-course/lessons/${lessonId}`,
        },
      },
    ]);
  });

  it("produces no Notification when the Instructor asks on their own course", () => {
    const { notifications } = postComment(
      db,
      base.instructor.id,
      lessonId,
      null,
      "Any questions so far?"
    );

    expect(notifications).toEqual([]);
  });

  it("notifies the Instructor when a Platform Admin asks", () => {
    const admin = db
      .insert(schema.users)
      .values({
        name: "Pat Admin",
        email: "pat.admin@example.com",
        role: UserRole.Admin,
      })
      .returning()
      .get();

    const { notifications } = postComment(
      db,
      admin.id,
      lessonId,
      null,
      "Is this lesson up to date?"
    );

    expect(notifications).toHaveLength(1);
    expect(notifications[0].workflow).toBe(
      NotificationWorkflow.DiscussionQuestion
    );
    expect(notifications[0].recipientUserIds).toEqual([base.instructor.id]);
    expect(notifications[0].data.actorName).toBe("Pat Admin");
  });

  it("shortens a long question to a snippet", () => {
    const { notifications } = postComment(
      db,
      base.user.id,
      lessonId,
      null,
      `${"word ".repeat(60)}end`
    );

    expect(notifications[0].data.detail?.endsWith("word…")).toBe(true);
  });
});
