# A Note is private plain text that only its Student reads

A Student's Note is read in two places and nowhere else: their own Lesson page and their own Saved page. No Instructor view, Platform Admin view, export or report reads Note bodies. A Note is stored and shown as the plain text the Student typed, never passed through the Markdown renderer.

The note box tells the Student "Only you can read this." A Note is addressed to nobody, unlike a Comment, so a Student writes things there they would not say to their Instructor. Showing it to anyone else, once, breaks that promise for every Note already written.

## Considered Options

- **Show Instructors their Students' Notes, to see where Students get stuck.** The first version of the feature did this, on the Instructor's student list. Rejected: it contradicts the promise above. Where Students get stuck is what a Discussion Question is for.
- **Render Notes as Markdown, like Comments.** Rejected: a Student should see exactly what they typed, including `#` and `*`.

## Consequences

A Platform Admin investigating a problem can't see Note bodies through the app. Anyone building a new screen that lists a Student's activity leaves Notes out.
