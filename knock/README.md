# Knock configuration

Cadence's Notifications are delivered by [Knock](https://knock.app/) (ADR 0013).
The workflows live here as files, one directory per workflow, in the
[Knock CLI](https://docs.knock.app/cli) format:

```
knock/workflows/<workflow-key>/workflow.json
```

The keys match `NotificationWorkflow` and the categories match
`NotificationCategory` in `app/lib/notifications.ts`. Each workflow has one
step, the In-app feed step on the Cadence feed channel (key `knock`). Cadence renders every
row from the trigger `data` (`actorName`, `subjectTitle`, `detail`, `url`), so
the step's template is only a fallback for Knock's own message log.

| Workflow | Category | Override recipient preferences |
|---|---|---|
| `discussion-question` | `discussion-questions` | no |
| `discussion-reply` | `discussion-replies` | no |
| `refund-request-approved` | `refund-decisions` | **yes** |
| `refund-request-declined` | `refund-decisions` | **yes** |
| `refund-request-opened` | `open-refund-requests` | yes |
| `seat-claimed` | `seat-claims` | no |
| `new-enrollment` | `enrollments` | no (off by default, see Preferences) |

## Pushing the files to Knock (human step)

Nothing in the repo pushes these files: it needs a Knock **service token**,
which agents don't have.

1. In the Knock dashboard, create a service token (account settings → Service
   tokens) and put it in `.env` as `KNOCK_SERVICE_TOKEN`. Don't commit it.
2. The Cadence feed's channel key is `knock` (`channel_type: "in_app_feed"`).
   Every `workflow.json` uses it.
3. Every category a workflow uses must exist in Knock's **preference category
   catalog** before a push, or Knock rejects the push. The CLI can't create
   categories, so add them in the dashboard: `refund-decisions`,
   `open-refund-requests`, `seat-claims`, `enrollments`, `discussion-questions`
   and `discussion-replies`.
4. Push to Development and commit:
   ```bash
   npx @knocklabs/cli workflow push --all --workflows-dir knock/workflows \
     --commit -m "Sync Cadence workflows"
   ```
   The spike made `discussion-reply` by hand with category `discussions`. The
   push replaces it with `discussion-replies`.
5. Promote to Production:
   ```bash
   npx @knocklabs/cli commit promote --to production
   ```
6. Check in the Development message log that a Discussion Reply posted through
   the app reaches recipient `cadence-<authorId>`.
7. Check that a refund decision made on `/admin/refunds` reaches the buyer
   (`cadence-<buyerId>`) even after that buyer has turned Refund Request
   decisions off with a token: the refund workflows override recipient
   preferences.

## Preferences

The settings page's Notifications card reads and writes each user's `default`
preference set on the server (`app/lib/notification-preferences.server.ts`),
one `in_app_feed` switch per category. A category with no stored value is
shown with `DEFAULT_CATEGORY_PREFERENCES` from
`app/lib/notification-preferences.ts`: every category on except
`enrollments`. Knock must use the same defaults. Nothing is written per user.

The environment-wide default preference set (Preferences → Defaults, set
`default`) is:

```json
{ "categories": { "enrollments": false } }
```

Every category not listed is on. This is what makes `new-enrollment` off by
default: an Instructor gets nothing until they opt in.

| Environment | Default preference set |
|---|---|
| Development | **Done** (`enrollments` off) |
| Production | **Human step**: set it in the dashboard, then commit |

The CLI can't push this set, so it's dashboard only:

1. In Production, open Preferences → Defaults and turn the `enrollments`
   category off, leaving every other category on. Commit.
2. Check by hand in Development that an Instructor with default preferences
   gets nothing when a Student buys their course or claims a Seat on it.
3. Opt that Instructor in (the settings page's Notifications card, or
   `PUT /v1/users/cadence-<id>/preferences/default` with
   `{"categories":{"enrollments":{"channel_types":{"in_app_feed":true}}}}`),
   then enrol another Student. The next Enrollment must arrive in their feed.
4. Check that a DevUI Instructor who never saved the card sees Enrollments
   off, and that saving the card shows up in Knock under recipient
   `cadence-<id>`.

## Environment variables

See `.env.example`. Locally, use the Development keys (`pk_test_…` /
`sk_test_…`) and the Development signing key. Never put Production keys in
`.env`.
