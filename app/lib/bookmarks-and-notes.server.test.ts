import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import {
  getNote,
  isBookmarked,
  listBookmarks,
  listNotes,
  saveNote,
  toggleBookmark,
} from "./bookmarks-and-notes.server";
import { MAX_NOTE_LENGTH } from "./notes";

type TestDb = ReturnType<typeof createTestDb>;

const EARLIER = new Date(2026, 9, 6, 12, 0, 0);
const LATER = new Date(2026, 9, 7, 12, 0, 0);

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let lessonId: number;
let otherLessonId: number;
let otherStudentId: number;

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
    .values({ moduleId: module.id, title: "Lesson 1", position: 1 })
    .returning()
    .get().id;

  otherLessonId = db
    .insert(schema.lessons)
    .values({ moduleId: module.id, title: "Lesson 2", position: 2 })
    .returning()
    .get().id;

  otherStudentId = db
    .insert(schema.users)
    .values({
      name: "Other Student",
      email: "other@example.com",
      role: schema.UserRole.Student,
    })
    .returning()
    .get().id;
});

describe("toggling a Bookmark", () => {
  it("bookmarks a Lesson, then removes the Bookmark on the second toggle", () => {
    expect(toggleBookmark(db, base.user.id, lessonId, EARLIER)).toBe(true);
    expect(isBookmarked(db, base.user.id, lessonId)).toBe(true);

    expect(toggleBookmark(db, base.user.id, lessonId, LATER)).toBe(false);
    expect(isBookmarked(db, base.user.id, lessonId)).toBe(false);
  });

  it("never leaves a Student with two Bookmarks on one Lesson", () => {
    toggleBookmark(db, base.user.id, lessonId, EARLIER);
    toggleBookmark(db, base.user.id, lessonId, EARLIER);
    toggleBookmark(db, base.user.id, lessonId, LATER);

    expect(db.select().from(schema.bookmarks).all()).toHaveLength(1);
  });

  it("only affects the Student who toggled it", () => {
    toggleBookmark(db, base.user.id, lessonId, EARLIER);

    expect(isBookmarked(db, otherStudentId, lessonId)).toBe(false);
  });
});

describe("saving a Note", () => {
  it("creates the Note, then replaces the body and moves the last-edited time on", () => {
    saveNote(db, base.user.id, lessonId, "First thought", EARLIER);
    saveNote(db, base.user.id, lessonId, "Second thought", LATER);

    expect(getNote(db, base.user.id, lessonId)).toMatchObject({
      body: "Second thought",
      createdAt: EARLIER.toISOString(),
      updatedAt: LATER.toISOString(),
    });
    expect(db.select().from(schema.notes).all()).toHaveLength(1);
  });

  it("trims the body", () => {
    expect(
      saveNote(db, base.user.id, lessonId, "  Spaced out  ", EARLIER)
    ).toMatchObject({ ok: true, note: { body: "Spaced out" } });
  });

  it("refuses a body that is empty once trimmed, and keeps the existing Note", () => {
    saveNote(db, base.user.id, lessonId, "Keep me", EARLIER);

    expect(saveNote(db, base.user.id, lessonId, "   ", LATER)).toEqual({
      ok: false,
      error: "Write something before saving your note",
    });
    expect(getNote(db, base.user.id, lessonId)?.body).toBe("Keep me");
  });

  it(`accepts exactly ${MAX_NOTE_LENGTH} characters and refuses one more`, () => {
    expect(
      saveNote(db, base.user.id, lessonId, "x".repeat(MAX_NOTE_LENGTH), EARLIER)
    ).toMatchObject({ ok: true });

    expect(
      saveNote(
        db,
        base.user.id,
        otherLessonId,
        "x".repeat(MAX_NOTE_LENGTH + 1),
        EARLIER
      )
    ).toEqual({
      ok: false,
      error: `Note must be ${MAX_NOTE_LENGTH.toLocaleString("en-US")} characters or fewer`,
    });
    expect(getNote(db, base.user.id, otherLessonId)).toBeUndefined();
  });

  it("keeps each Student's Note to themselves", () => {
    saveNote(db, base.user.id, lessonId, "Mine", EARLIER);

    expect(getNote(db, otherStudentId, lessonId)).toBeUndefined();
  });
});

describe("listing a Student's Bookmarks and Notes", () => {
  it("lists Bookmarks newest first, with where each Lesson sits", () => {
    toggleBookmark(db, base.user.id, lessonId, EARLIER);
    toggleBookmark(db, base.user.id, otherLessonId, LATER);
    toggleBookmark(db, otherStudentId, lessonId, LATER);

    expect(listBookmarks(db, base.user.id)).toEqual([
      expect.objectContaining({
        lessonId: otherLessonId,
        lessonTitle: "Lesson 2",
        moduleTitle: "Basics",
        courseTitle: "Test Course",
        courseSlug: "test-course",
      }),
      expect.objectContaining({ lessonId, lessonTitle: "Lesson 1" }),
    ]);
  });

  it("lists Notes most recently edited first", () => {
    saveNote(db, base.user.id, lessonId, "Older", EARLIER);
    saveNote(db, base.user.id, otherLessonId, "Newer", LATER);
    saveNote(db, otherStudentId, lessonId, "Not mine", LATER);

    expect(listNotes(db, base.user.id)).toEqual([
      expect.objectContaining({ body: "Newer", lessonTitle: "Lesson 2" }),
      expect.objectContaining({
        body: "Older",
        lessonTitle: "Lesson 1",
        moduleTitle: "Basics",
        courseSlug: "test-course",
      }),
    ]);
  });
});
