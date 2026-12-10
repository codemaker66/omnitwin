# Email through the list (plan 2 of the plumbing's stage 1, T-702) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every email the API sends is written on the job list with the work that causes it, tried until the
provider takes it or a person is told, and never sent twice by a retry.

**Architecture:** A send's row in `email_sends` and its job are written together by `queueEmail(tx, …)`, with the
exact words, the sender and a time limit fixed on the row. One kind, `email.send`, carries the send's id, calls
the provider with a key the provider remembers, and reads the provider's answer as one of eight things. Callers
reach it through two doors that behave like today's path while one switch is off, so each caller moves in code
first and production moves by the switch, the emails to a venue's own team before the rest. Nothing in this plan
changes a table: migration 0111 already added the columns.

**Tech Stack:** TypeScript strict, Fastify, PostgreSQL through Drizzle, Zod, Vitest on real PostgreSQL, Node's own
`fetch` and `node:http` (a stand-in provider for tests), React for two small changes to existing pages.

**Spec:** `docs/superpowers/specs/2026-11-13-the-plumbing-design.md` (sections 5.2, 5.3, 5.7, 6, 7 and 8). Read
it with this plan, and `docs/engineering/the-job-list.md`, whose "Before the next stage" list this plan works
through; what it leaves on that list is named below.

**Not in this plan.** The hold-reminder pass, which stays on today's path until its own piece moves it, and the
escalation's email, which moves in plan 3 with its wake (decision 8). The escalation wake and the clean-up as
kinds (plan 3). A sender for each venue, mail in, the provider's delivery notices, and keys (the spec's stages 2
to 4). The alert that the allowance is nearly used, and the test of a notice that arrives before the provider's
answer is recorded: both need the counts and the door of the spec's section 5.5. Three things the engineering
note lists under "the sends": how long a send's row is kept (its recipient and subject, as today), the Close
note's place in erasure, and a venue with sends, which cannot be deleted. Removing today's path and the switch
(see What comes after this plan). Any screen for venue staff.

## Decisions this plan makes

Each goes beyond the spec's words, departs from them, or settles something the spec left to the builder. A
reviewer should check these first.

1. **The key the provider is given is a hash, not the send's own key.** `vv1-` and the SHA-256 of the send's
   key, its epoch, and the exact sender, recipient, subject, words and reply address. The provider takes keys of
   1 to 256 characters and the send's key is unbounded text; and the provider refuses a key that comes back with
   other contents, which today's path could do on a replay (it rewrites the recipient and subject). On the list
   the words are fixed on the row, so this is the same as keying by the send.
2. **Today's path is given the key first, as the spec has it** (Task 6). The spec leaves one thing to a
   rehearsal against the provider itself: whether a refused try uses the key up. The provider's documentation
   answers it: "A failed request isn't stored, so you can retry it with the same key" (the `Idempotency-Key`
   header in its API reference, and `resend.com/docs/dashboard/emails/idempotency-keys`; read on 9 December
   2026). So one key on today's quick tries cannot make them useless, and giving it first guards today's
   replays against a double send soonest. The owner's rehearsal (Task 18) then confirms the documented
   behaviour before the switch, where it would otherwise have had to discover it. Today's quick tries share
   one key; a later replay that takes over a `failed` row starts a new epoch, as today, where a replay is a new
   send. Today's path also learns the one new answer a key brings: "another request with this key is in
   progress" is a try to repeat, not a refusal.
3. **On the list a send keeps one key for all its tries.** That rests on the same documentation. Should the
   rehearsal show the opposite, that a refused try does use the key up, the rule to add on both paths is the
   spec's: a try after a plain refusal carries a fresh key, and only a try whose outcome is unknown repeats
   the same one (the row already says which it was, decision 13). It is a guard the rehearsal is expected not
   to trigger, and it is not built.
4. **The list path calls the provider with a plain request.** The installed library (6.12.2) takes the key but
   no stop signal, and the list's rule is that a handler passes its signal to every outside call. Today's path
   keeps the library.
5. **Not sent on a send always comes with a dead job.** The two are written in two steps, so a run that finds
   its send already Not sent, whoever wrote that, ends dead with the stored reason. The send is then on Stuck
   work with Try again, and it raises the alert. That is who "a person is told" means until a venue screen
   exists.
6. **A send's time limit is one column.** `expires_at` is when no further try is made: a day after it was
   written by default, a caller's shorter time if it gives one, and never more than 23 hours after the first
   try. A send first tried late gets fewer tries, not a later limit. Two things follow. The daily job says Not
   sent for a queued send past its limit whose job is no longer live. And the daily check counts a queued send
   as stuck by this limit, an hour past it, where the spec says "more than a day old": a send with a shorter
   time is caught sooner, and none is counted while it may still be tried. One more consequence: a send first
   tried in the 65 minutes after midnight UTC cannot wait for a day's allowance to reset, because the reset
   then falls after its 23 hours.
7. **Try again keeps the provider's key while the provider still remembers it** (under 23 hours since the first
   try), so a message that did go cannot arrive twice. After that it takes a new key and a new day, and only
   when the request says the person was shown that risk and confirmed it: the server decides again at the
   press, and refuses a page that is out of date. Try again is a person's decision, so it gives the send fresh
   time whatever its caller first allowed, and does not ask the send limit again.
8. **Six of the nine senders move.** The hold-reminder pass is left as it is, because the spec gives that code
   to its own piece and its schedule is off. The escalation's two passes are left for plan 3: on the list a try
   can come long after the pass that asked for it, and only a job of the escalation's own kind can read the
   request again before it sends. `sendEmail` therefore stays for those; `sendEmailAsync` is called only by the
   outbox's direct branch.
9. **Three senders are written in the transaction that causes them** (the enquiry's decision, and the public
   enquiry's two kinds of email). Plan reviews and the team invitation are handed over just after their commit,
   in a transaction of their own: a crash in between loses that email as it does today, and once written it
   survives. No plan moves those two inside their transactions; it is done when either route is next changed.
10. **An email never loses a lead.** A public enquiry whose email cannot be rendered, or cannot be written, is
    stored without that email; each is written in a savepoint of its own, and the log says which was left out,
    at error level. Nothing else tells a person. A decision whose email cannot be rendered or written is not
    recorded at all, so it is never decided and silently not told.
11. **Dead jobs are one alert group for each kind,** not one for each job, so one cause that stops many sends is
    one issue. The alert rule must then tell a person about each event, not only about a new issue (Task 18).
12. **A send's words are kept only while it may still be sent.** `html` is removed when the send is sent, is
    never stored for a suppressed one, and is removed from a Not sent one once its job has been closed. Today's
    path stores no words at all; this keeps a message's body out of the table except while the list needs it,
    which is this plan's answer to the engineering note's "erasure and retention" item for `html`. A send linked
    to an enquiry is deleted whole by an erasure, whatever its key. The spec's piece F puts the exact words on
    the send's row: when it is built, it decides whether its own sends keep them longer.
13. **"It may have gone."** A try the provider answered with nothing, or with "still working on an earlier
    try", may have reached the recipient; so may a try that began and whose answer was never recorded. Every
    reason stored after it under the same key carries that note. The
    spec says "in progress" is never Not sent: here it is tried again 30 seconds later, but each such try is one
    of the six, and when tries or time run out the send says Not sent, with the note.
14. **The switch has a middle position.** `EMAIL_THROUGH_LIST` is `off`, `team` or `on`. `team` moves only the
    emails that go to the venue's own team (the new enquiry notice, a plan sent for review, the approved plan
    notice); `on` moves the rest. This is how the spec's "a few at a time" is kept with the switch set last:
    the first email the list sends in production is one to the team.
15. **The way back's command uses the list's own try, not today's path** as the spec's table has it. Today's
    path does nothing for a queued row, by design (it is the second of the spec's three guards). So the command
    makes the one try the worker would make, with the same key, without the worker.
16. **Try again shows what kind of email it is and whether it leaves the team, not who it goes to.** The
    engineering note asked that it name who is emailed. Stuck work's rule is that no response carries a
    person's name or address, and the kind and the audience are what the decision needs.
17. **With no provider key a send is recorded as `dev_mode`, as on today's path,** and its job ends quietly:
    that is how a developer's machine and a test run behave. In production it would lose email with nobody
    told. So the server refuses to start in production with the switch at `team` or `on` and no key, and the
    way back's command refuses to send without one.
18. **The public `/health/worker` body does not say when the worker last finished a pass.** The spec's 5.7 names
    that time. On a public route it would move with every enquiry once email runs on the list, so anyone polling
    the route could count and time a venue's enquiries. The status code still says when passes have stopped or a
    handler is stuck, and a platform administrator reads the time on Stuck work.
19. **A handler's failed statement is worded in one place, by a rule of its own.** `handlerFailureText` decides
    directly: the server's code; else, for a statement that failed with no code, "A statement of the handler's
    failed without a code from the server."; else the error's own text. The worker's words for its own faults
    ("the database connection was ended") are true of its own statements and can be false of a handler's, and
    `ranOwnStatement` was not needed.

## Global Constraints

- **Nothing in this plan changes a table.** No task edits `schema.ts`, a migration or the journal.
- **A send never fails its caller's work by accident.** `queueEmail` refuses bad input before it sends a
  statement, and writes with `ON CONFLICT DO NOTHING`. A caller whose email is secondary to its work adds it
  with `tryAdd`, in a savepoint. A caller that must not act without its email uses `add`, and a failure there
  fails the work on purpose.
- **The words, the sender and the reply address are fixed when the row is written,** and never changed after.
  The words are removed, never rewritten, once the send can no longer be tried (decision 12).
- **States the list writes on a send:** `queued`, `sent`, `not_sent`, `suppressed`, `dev_mode`. It never writes
  `failed` or `pending`: `failed` is the only state today's path takes over.
- **The database's clock decides** every time limit. No comparison uses `Date.now()`.
- **The handler follows the list's seven rules** (`docs/engineering/the-job-list.md`): ids only in the payload,
  safe to repeat, 15 seconds at most, outside any transaction, no personal data in a log or an alert. Its
  budget inside the 15 seconds: 3 to begin a try, 8 for the provider, 3 to record the answer.
- **No address, name or subject in a log, an alert or a job's `last_error`.** Reasons are the fixed words this
  plan gives, or text that has been through `jobErrorText`.
- **Time limits, exact:** a day (86,400 seconds) to start by default; a caller may give 60 to 86,400 seconds;
  no try more than 23 hours after the first; "still in progress" waits 30 seconds; an allowance used up waits
  for its reset and 300 seconds more; six tries.
- **Tests run on real PostgreSQL, on an explicit throwaway target.** Each new database suite uses
  `VENVIEWER_JOBS_TEST_DATABASE_URL`, through `__tests__/helpers/jobs-db.ts`, and is added to
  `REQUIRED_POSTGRES_TEST_FILES` in that group. An existing suite this plan extends keeps the throwaway target
  it already names. Never `DATABASE_URL`, never `.env`.
- **No test reaches the real provider.** Tests use the stand-in of Task 7. Only the rehearsal's script does,
  when the owner runs it (Task 18), with a key of a rehearsal account, to the provider's own test recipient.
- **Addresses in tests** are on reserved example domains only (`example.com`, `example.org`, a name ending
  `.test`).
- **TypeScript strict, no `any`.** Relative imports carry `.js`. Tests live in `packages/api/src/__tests__/`, and
  a database suite's name ends `-postgres.test.ts`.
- **`services/email-outbox.ts` and the kind touch the exports of `services/email.js` only inside functions.**
  Eleven suites replace that module with a few of its exports and must still load.
- **Every visible loading state uses** `packages/web/src/components/shared/Activity.tsx`.
- **The repository is public.** No real address, local path, session id or venue-private fact in code, tests,
  logs, commit messages or pull request text.
- **Commits** name their files explicitly and end with the project's co-author line.
- **Another lane's file.** `services/people-erasure.ts` has an owner: tell them before Task 11 starts, and merge
  master first.

## Review Focus

Inputs and failures the spec implies but does not test, most likely first. Each has its test in the task that
owns the code.

1. **The switch at `team` or `on` and no worker running.** Email would queue and nobody would know. The server
   refuses to start with either unless `JOBS_WORKER=on`. (Task 10.)
2. **A person erased, or an enquiry removed, while its email waits.** The job finds no row, ends quietly and
   raises nothing; a link from a send never leaves a send behind a removed enquiry. (Tasks 9 and 11.)
3. **Words the table cannot hold, or far too many of them:** half an emoji left by a field's length limit, a
   null character, a megabyte of markup. Half a pair is repaired. The others are refused for that email alone,
   before any statement. Either way the enquiry is stored, and the log says which email was left out. (Tasks 8,
   10 and 14.)
4. **An answer from the provider nobody listed:** a new error name, a proxy's HTML page under any status, a 200
   that is not the provider's JSON. It is read as "no answer", never as accepted, refused or a crash, and the
   same key is used again. So is a 200 that carries no message id. (Task 7.)
5. **The same email asked for twice at the same moment** by two requests. One row, one job, and neither
   request's transaction fails. (Task 8.)

---

## File Structure

| File | Responsibility |
|---|---|
| `packages/api/src/services/jobs/failure-text.ts` | An error's text by rule: the server's code or fixed words for a failed statement |
| `packages/api/src/services/jobs/alerts.ts` | Dead jobs grouped by kind; the alert that the provider needs us |
| `packages/api/src/services/jobs/health.ts` | `/health/worker`'s public body |
| `packages/api/src/services/jobs/kinds.ts` | What Try again was asked, and a kind's own refusal of it |
| `packages/api/src/services/jobs/store.ts` | Try again and Close: bounded and recorded; Stuck work's read names an email |
| `packages/api/src/services/email-provider-key.ts` | The key the provider is given |
| `packages/api/src/services/email-provider.ts` | The provider by a plain request; what each answer means |
| `packages/api/src/__tests__/helpers/provider-stand-in.ts` | A local provider that keeps the documented rules for keys |
| `packages/api/src/scripts/rehearse-email-provider.ts` | The rehearsal against the provider itself |
| `packages/api/src/services/email-outbox.ts` | `queueEmail`, the two doors, the switch, a send's outcome, sends past their time |
| `packages/api/src/services/email-purposes.ts` | What kind of email a key names, and whether it leaves the team |
| `packages/api/src/services/jobs/kinds/email-send.ts` | The `email.send` kind and its handler |
| `packages/api/src/scripts/send-queued-email.ts` | The way back's command: what is queued, sent without the worker |
| `packages/api/src/services/public-enquiry-emails.ts` | A public enquiry's emails, read and rendered before it is stored, never failing it |
| `packages/api/src/routes/enquiries.ts`, `public-enquiries.ts`, `configuration-reviews.ts`, `venue-team.ts` | The senders that move |
| `packages/api/src/services/email.ts` | Today's path: the provider's key (Task 6); one helper exported (Task 8) |
| `packages/types/src/jobs.ts`, `venue-team.ts` | Stuck work's row and Try again's body; the invitation's fourth outcome |
| `packages/web/src/components/dashboard/StuckJobRow.tsx`, `TeamView.tsx` | The confirmation; the one new phrase |
| `docs/engineering/the-job-list.md` | Email on the list: states, key, times, switch, way back |

## The order: six pull requests

Each is shippable alone. No email changes path in production until the switch is set; pull request 2 changes
what today's path sends with each email, and nothing else.

| Pull request | Tasks | What it changes in production when merged |
|---|---|---|
| 1. What the list owes first | 1 to 4 | Alert grouping; stored reasons; Try again and Close bounded and recorded; `/health/worker`'s body |
| 2. Today's path gives the provider the key | 5, 6 | Today's sends carry a key: a retry after a lost answer no longer sends twice |
| 3. The provider by a plain request, and the rehearsal's script | 7 | Nothing: new modules and a script that nothing calls |
| 4. The outbox and the kind | 8 to 13 | No email changes path. The daily job settles sends and counts stale ones by their own limit; an erasure also deletes sends by their enquiry link; Stuck work's response gains one member |
| 5. Senders move | 14, 15 | With the switch unset every sender takes today's path. Two differences either way: a public enquiry whose email cannot be rendered, or whose venue or recipients cannot be read, is stored and answered 201, where today it is stored and answered 500; a decision whose email cannot be rendered, or whose room or venue cannot be read, is refused before it is recorded, where today it is recorded and answered 500. And a public enquiry's emails start when it is stored, before its in-app notice is written, where today they follow it |
| 6. The invitation, the boundary, the notes | 16, 17 | Nothing with the switch unset. With it `on`, the invitation's reply may say "on its way" |

Task 18 is the owner's: the rehearsal (any time after pull request 3), then the worker, then the switch.

---

## Part 1: what the list owes before email relies on it

### Task 1: A dead job's alert is grouped by its kind

**Files:**
- Modify: `packages/api/src/services/jobs/alerts.ts` (`deadReport`, and the two comments that say alerts group
  by the job's id)
- Test: `packages/api/src/__tests__/jobs-alerts.test.ts`

**Interfaces:**
- Produces: `job.dead` reports with `fingerprint: ["job.dead", job.kind]`. Tags are unchanged, so the job's id
  is still on each event.

- [ ] **Step 1: Write the failing test**

```ts
it("groups dead jobs of one kind together and keeps each job's id as a tag", () => {
  // Two jobDead calls for kind "email.send" with different ids, one for "jobs.selftest".
  // Captured through sentryJobAlerts with a recording client.
  expect(first.fingerprint).toEqual(["job.dead", "email.send"]);
  expect(second.fingerprint).toEqual(first.fingerprint);
  expect(other.fingerprint).toEqual(["job.dead", "jobs.selftest"]);
  expect(first.tags["job.id"]).not.toBe(second.tags["job.id"]);
});
```

- [ ] **Step 2: Run it.** `pnpm --filter @omnitwin/api exec vitest run src/__tests__/jobs-alerts.test.ts`.
  Expected: FAIL, the fingerprint holds the job's id.
- [ ] **Step 3: Change `deadReport`'s fingerprint,** and the comments. `job.claim-lost` keeps its grouping.
- [ ] **Step 4: Run it again.** Expected: PASS, and every other case in the file still passes.
- [ ] **Step 5: Commit** `alerts.ts` and the test.

### Task 2: A handler's failed statement is stored by rule, never as the statement

**Files:**
- Create: `packages/api/src/services/jobs/failure-text.ts`
- Modify: `packages/api/src/services/jobs/worker.ts` (remove its private `serverCodeOn`, `databaseFailure`,
  `SQLSTATE_SHAPE` and `MAX_CAUSE_DEPTH`; import them; `#failFor` and the warning for an abandoned handler that
  failed, the two places where a handler's error becomes text)
- Test: `packages/api/src/__tests__/jobs-failure-text.test.ts`, `jobs-worker-postgres.test.ts`

**Interfaces:**
- Produces:

```ts
/** The server's SQLSTATE anywhere in the error's cause chain, by the worker's rule (a code with a severity). */
export function serverCodeOf(error: unknown): string | null;
/** The worker's `databaseFailure`, moved unchanged: the code, or fixed words, or `jobErrorText`. */
export function databaseFailureText(what: string, error: unknown): string;
/** True when the chain holds a `DrizzleQueryError` or a server code: a statement ran and failed. */
export function ranOwnStatement(error: unknown): boolean;
/** What the worker stores, logs and alerts for a handler's error. */
export function handlerFailureText(error: unknown): string;
// ranOwnStatement(error) ? databaseFailureText("A statement of the handler's", error) : jobErrorText(error)
```

  As built: see decision 19.

- [ ] **Step 1: Write the failing tests.** Unit: `handlerFailureText(new Error("plain"))` is `"plain"`; an error
  whose `cause` carries `{ code: "42P01", severity: "ERROR" }` gives
  `"A statement of the handler's failed (SQLSTATE 42P01)."`; a socket error `{ code: "EPIPE" }` with no severity
  is not taken for a code. Database, through a real worker:

```ts
it("stores a handler's failed statement as the server's code, not as the statement", async () => {
  // A kind whose handler runs: SELECT * FROM a_table_that_is_not_there WHERE note = ${"a guest's words"}
  // Run it once; read the job and the recorded alert.
  expect(job.last_error).toBe("A statement of the handler's failed (SQLSTATE 42P01).");
  expect(job.last_error).not.toContain("a_table_that_is_not_there");
  expect(JSON.stringify(alerts.calls)).not.toContain("Failed query");
});
it("warns of an abandoned handler's failed statement by the same rule", async () => {
  // A kind with a 50 ms limit whose handler waits 200 ms and then runs that statement. The warning's `error` is
  // "A statement of the handler's failed (SQLSTATE 42P01)."
});
```

- [ ] **Step 2: Run them.** Expected: FAIL; the module does not exist and `last_error` begins "Failed query".
- [ ] **Step 3: Move the two functions and their constants into `failure-text.ts`,** add the three new ones, and
  use `handlerFailureText` in `#failFor` and in the abandoned handler's warning. The worker's own faults keep
  calling `databaseFailureText`.
- [ ] **Step 4: Run both files.** Expected: PASS, with every existing worker case unchanged.
- [ ] **Step 5: Commit** the three files and the tests.

### Task 3: Try again and Close are bounded and recorded, and a kind can refuse Try again

**Files:**
- Modify: `packages/api/src/services/jobs/kinds.ts` (the address pattern as a function; `ManualRetryAsk`;
  `ManualRetryRefused`; `onManualRetry`'s third argument, in `JobKind` and `defineJobKind`),
  `packages/api/src/services/jobs/store.ts` (`retryDeadJob`, `abandonDeadJob`, `JobRetryPreparationError`),
  `packages/api/src/routes/admin-jobs.ts`, `packages/types/src/jobs.ts`
- Test: `packages/api/src/__tests__/admin-jobs-postgres.test.ts`

**Interfaces:**
- Consumes: `inBoundedTransaction`, `serverCodeOf` and `handlerFailureText` (Task 2), the `general_audit_log`
  table.
- Produces:

```ts
// kinds.ts
/** Every email address replaced with "[email address]". */
export function withoutEmailAddresses(text: string): string;
/** What the person who pressed Try again had been shown and confirmed. */
export interface ManualRetryAsk { readonly confirmedSecondSend: boolean }
/** Thrown by a kind's onManualRetry to refuse Try again, with words for the person. The job stays dead. */
export class ManualRetryRefused extends Error { constructor(readonly code: string, message: string); }
// onManualRetry becomes (tx, payload, asked: ManualRetryAsk) => Promise<void>
// store.ts
export const MANUAL_ACTION_LIMIT_MS = 10_000;
export async function retryDeadJob(db: Database, registry: JobRegistry, id: string, byUserId: string,
  asked?: ManualRetryAsk): Promise<RetryOutcome>;                       // default { confirmedSecondSend: false }
// JobRetryPreparationError gains `readonly serverCode: string | null`: serverCodeOf(cause), read before the
// cause is turned into text. Its text is handlerFailureText(cause).
// packages/types/src/jobs.ts
export const RetryStuckJobSchema = z.object({ confirmedSecondSend: z.boolean().optional() }).strict();
```

  `retryDeadJob` and `abandonDeadJob` keep their results. Each now runs in
  `inBoundedTransaction(db, MANUAL_ACTION_LIMIT_MS, …)` and, when it changed the job, inserts one
  `general_audit_log` row in that transaction: `action` `"job.retried"` or `"job.closed"`, `targetType` `"job"`,
  `targetId` the job's id, `actorUserId` the person, `summary` `"Tried a stuck job again (<kind>)"` or
  `"Closed a stuck job (<kind>)"`, `metadata` `{ kind, venueId }`. The note is not copied there.
  `abandonDeadJob` stores `withoutEmailAddresses(note)`. A `ManualRetryRefused` thrown by the kind's preparation
  passes through `retryDeadJob` unwrapped; the transaction rolls back and the job stays dead.

  The retry route reads its body (`request.body ?? {}`) with `RetryStuckJobSchema`, answering 400 as Close does
  for a bad one, and passes it on. Both routes answer 409
  `{ error: "Something else is changing this job. Try again in a moment.", code: "JOB_BUSY" }` when the server's
  code is `"55P03"` or `"57014"`, whether it came from the transaction's own statement (`serverCodeOf(error)`)
  or from the kind's preparation (`error.serverCode`). The retry route answers 409
  `{ error: refused.message, code: refused.code }` for a `ManualRetryRefused`. Any other failed preparation is
  500, as now.

- [ ] **Step 1: Write the failing tests**

```ts
it("records who tried a job again and who closed one", async () => { /* two audit rows; action, targetId, actorUserId as above; neither summary holds the note */ });
it("answers 409 JOB_BUSY while another transaction holds the job, and the job stays dead", async () => {
  // A second connection: BEGIN; SELECT 1 FROM jobs WHERE id = $1 FOR UPDATE. POST retry answers 409 within
  // 8 seconds. After that connection rolls back, POST retry answers 200.
});
it("answers 409 JOB_BUSY when the kind's own preparation is refused a lock", async () => {
  // A kind whose onManualRetry updates a row a second connection holds. 409, the job dead, no audit row.
});
it("answers 409 with the kind's own code and words when it refuses", async () => {
  // onManualRetry throws new ManualRetryRefused("TEST_REFUSED", "Not like this."): 409, that body, job dead, no audit row
});
it("passes what the person confirmed to the kind's preparation", async () => {
  // no body: { confirmedSecondSend: false }; { confirmedSecondSend: true }: true; { confirmedSecondSend: "yes" }: 400
});
it("stores a note without the address typed into it", async () => { /* a note holding an email address is stored with "[email address]" in its place */ });
it("writes no audit row when a kind's own preparation fails", async () => { /* onManualRetry throws: 500, job dead, no row */ });
```

- [ ] **Step 2: Run the file.** Expected: FAIL on all seven.
- [ ] **Step 3: Implement,** as the Interfaces block says. `abandonDeadJob` becomes one bounded transaction of
  the update and the insert; its "not found or not dead" read stays inside it.
- [ ] **Step 4: Run the file.** Expected: PASS, with every existing case unchanged.
- [ ] **Step 5: Commit** the four source files and the test.

### Task 4: `/health/worker` says less to the public

**Files:**
- Modify: `packages/api/src/services/jobs/health.ts`, `packages/types/src/jobs.ts`
- Test: `packages/api/src/__tests__/jobs-health.test.ts`, and any case in `jobs-runtime-postgres.test.ts` that
  reads the route's body

**Interfaces:**
- Produces:

```ts
export const PublicWorkerHealthSchema = z.union([
  z.object({ worker: z.literal("off") }).strict(),
  z.object({ worker: z.literal("on"), started: z.boolean(), well: z.boolean() }).strict(),
]);
export type PublicWorkerHealth = z.infer<typeof PublicWorkerHealthSchema>;   // packages/types/src/jobs.ts
export function workerHealth(status: JobWorkerStatus | null, nowMs: number): { readonly statusCode: 200 | 503; readonly body: PublicWorkerHealth };
```

  The rule for 200 and 503 is unchanged; `well` is `statusCode === 200`. The full status stays where a platform
  administrator reads it, in `GET /admin/jobs/stuck`.

  As built: see decision 18.

- [ ] **Step 1: Write the failing test**

```ts
it("tells the public only whether the worker is on, started and well", () => {
  const { statusCode, body } = workerHealth(statusWithACurrentJobAndAFault, now);
  expect(statusCode).toBe(503);
  expect(body).toEqual({ worker: "on", started: true, well: false });
});
```

- [ ] **Step 2: Run it.** Expected: FAIL, the body is the whole status.
- [ ] **Step 3: Implement.** Then search for every reader of the route's body
  (`grep -rn "health/worker" packages .github docs`) and bring each in line; the production receipt reads the
  status code only, so it needs no change.
- [ ] **Step 4: Run both test files.** Expected: PASS.
- [ ] **Step 5: Commit.** Then open pull request 1 as a draft (see Task 17 for what every pull request states).

---

## Part 2: the provider: its key, today's path, a plain request, and the rehearsal's script

Task 6 changes what production sends with each email. Tasks 5 and 7 are called by nothing yet.

### Task 5: The key the provider is given

**Files:**
- Create: `packages/api/src/services/email-provider-key.ts`
- Test: `packages/api/src/__tests__/email-provider-key.test.ts`

**Interfaces:**
- Produces:

```ts
export interface ProviderKeyParts {
  readonly sendKey: string; readonly epoch: number; readonly from: string; readonly to: string;
  readonly subject: string; readonly html: string; readonly replyTo: string | null;
}
/** "vv1-" and the SHA-256, in hex, of JSON.stringify([sendKey, epoch, from, to, subject, html, replyTo]). 68 characters. */
export function providerIdempotencyKey(parts: ProviderKeyParts): string;
```

- [ ] **Step 1: Write the failing tests**

```ts
it("is vv1- and 64 hex digits", () => { expect(providerIdempotencyKey(parts)).toMatch(/^vv1-[0-9a-f]{64}$/u); });
it.each(["sendKey", "epoch", "from", "to", "subject", "html", "replyTo"] as const)("changes when %s changes", …);
it("tells no reply address from an empty one", …);          // replyTo null and "" give different keys
it("does not hold the send's own key", …);                  // the key does not contain the enquiry's id
```

- [ ] **Step 2: Run the file.** Expected: FAIL, the module is missing.
- [ ] **Step 3: Implement.** `node:crypto`'s `createHash("sha256")`.
- [ ] **Step 4: Run the file.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 6: Today's path gives the provider the key

This is the first of the spec's three guards between the two paths, and it also ends today's rare double send:
a retry after a lost answer is answered with the first result. The quick tries of one run can share one key
because the provider documents that a failed request is not stored (decision 2).

**Files:**
- Modify: `packages/api/src/services/email.ts` (`recordSend`, `reclaimFailedSend`, `isTransientError`, the call
  to `client.emails.send`)
- Test: `packages/api/src/__tests__/email.test.ts` (its mock of the library records the second argument)

**Interfaces:**
- Consumes: `providerIdempotencyKey` (Task 5).
- Produces: `recordSend` and `reclaimFailedSend` return the row's epoch with its status: 0 for a first write;
  `reclaimFailedSend` sets `attempt_epoch = attempt_epoch + 1` in its own UPDATE and returns the new value.
  Every provider call in one run of `sendEmail` passes `{ idempotencyKey: providerIdempotencyKey({ … }) }` as
  the library's second argument. A 409 whose error name is `concurrent_idempotent_requests` is a try to repeat;
  every other 4xx but 429 stays final, as now.

- [ ] **Step 1: Write the failing tests**

```ts
it("gives every try of one run the same key", …);           // two 500s then accepted: three calls, one key
it("gives a replay that takes over a failed send a new key", …);
it("repeats a try the provider says is still in progress, and records sent when it then answers", …);
  // The first call's answer is lost after the provider took it; the second is 409 concurrent_idempotent_requests;
  // the third is accepted with the first id. One row, "sent".
it("still records any other 4xx as failed at once", …);
```

- [ ] **Step 2: Run the file.** Expected: FAIL; the library is called with one argument, and a 409 is final.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the file, then the suites that run today's path on a database**
  (`venue-team-postgres.test.ts`, `requests-postgres.test.ts`). Expected: PASS.
- [ ] **Step 5: Commit,** and open pull request 2 as a draft. It says that it changes what production sends
  with each email, and how to undo it: revert it, and today's path sends no key, as now.

### Task 7: The provider by a plain request, what its answers mean, and the rehearsal's script

**Files:**
- Create: `packages/api/src/services/email-provider.ts`,
  `packages/api/src/__tests__/helpers/provider-stand-in.ts`,
  `packages/api/src/scripts/rehearse-email-provider.ts`
- Test: `packages/api/src/__tests__/email-provider.test.ts`, `rehearse-email-provider.test.ts`

**Interfaces:**
- Produces:

```ts
export type ProviderAnswer =
  | { readonly kind: "accepted"; readonly messageId: string }
  | { readonly kind: "in-progress" }
  | { readonly kind: "different-contents" }
  | { readonly kind: "refused"; readonly detail: string }
  | { readonly kind: "busy" }
  | { readonly kind: "allowance-used"; readonly period: "day" | "month" }
  | { readonly kind: "ours-to-fix"; readonly detail: string }
  | { readonly kind: "unknown"; readonly detail: string };
export interface ProviderMessage {
  readonly from: string; readonly to: string; readonly subject: string; readonly html: string; readonly replyTo: string | null;
}
export interface EmailProvider {
  /** Never throws: a request that fails, is aborted or cannot be read is "unknown". */
  send(message: ProviderMessage, options: { readonly idempotencyKey: string; readonly signal: AbortSignal }): Promise<ProviderAnswer>;
}
/** Pure. `body` is the answer's parsed JSON, or undefined when it was not JSON or there was none. The provider's
 *  error name is `body.name` when that is a string. Every `detail` is through jobErrorText and cut to 300
 *  characters, so a reason built from it still fits a job's `last_error` with the note of decision 13. */
export function classifyProviderAnswer(status: number | null, body: unknown): ProviderAnswer;
export function resendProvider(config: {
  readonly apiKey: string; readonly baseUrl: string; readonly fetch?: typeof fetch;
  /** Called once for each request with what came back: the status and the provider's error name, nothing else. */
  readonly observe?: (seen: { readonly status: number | null; readonly name: string | null }) => void;
}): EmailProvider;
/** The base URL the installed library uses by default; read it in the library's installed source. */
export const RESEND_API_BASE: string;
```

  The request is `POST <baseUrl>/emails` with `Authorization: Bearer <apiKey>`, `Content-Type: application/json`,
  a `User-Agent` (the provider refuses a request without one), `Idempotency-Key`, and the body
  `{ from, to, subject, html }` plus `reply_to` only when `replyTo` is not null.

  What each answer is, in this order. The rule under the table: an answer that does not carry the provider's
  own error name is never read as the provider's refusal.

  | Status | The body | Answer |
  |---|---|---|
  | 2xx | a JSON object whose `id` is a string | `accepted`, with that id |
  | 2xx | anything else | `unknown` |
  | no status, or a request that threw | none | `unknown` |
  | any other status | no provider error name | `unknown` |
  | 409 | `concurrent_idempotent_requests` | `in-progress` |
  | 409 | `invalid_idempotent_request` | `different-contents` |
  | 429 | `daily_quota_exceeded` | `allowance-used`, `day` |
  | 429 | `monthly_quota_exceeded` | `allowance-used`, `month` |
  | 429 | any other name | `busy` |
  | any 4xx | `invalid_api_key`, `missing_api_key`, `restricted_api_key`, `invalid_access`, `invalid_from_address`, `invalid_region`, `invalid_idempotency_key`, `method_not_allowed` or `not_found` | `ours-to-fix` |
  | 401 or 403 | any name | `ours-to-fix` |
  | 408 or 5xx | any name | `unknown` |
  | any other 4xx | any name | `refused` |
  | anything else | any | `unknown` |

- Produces, for tests only:

```ts
export type StandInStep = "accept" | "accept-then-drop" | "hang" | { readonly status: number; readonly name: string | null; readonly message?: string };
export async function startProviderStandIn(options?: { readonly rememberRefusals?: boolean }): Promise<{
  readonly baseUrl: string;                                        // loopback, a free port
  readonly requests: readonly { readonly key: string | null; readonly headers: Record<string, string>; readonly body: unknown }[];
  readonly accepted: readonly { readonly key: string | null; readonly id: string }[];   // one for each message it "sent"
  next(...steps: StandInStep[]): void;                             // answers for the next requests; "accept" when none is queued
  close(): Promise<void>;
}>;
```

  The stand-in keeps the rules the provider documents: a key seen on an accepted request is remembered with a
  hash of its body; the same key and body is answered with the first id and adds nothing to `accepted`; the same
  key with another body is 409 `invalid_idempotent_request`. A scripted refusal is not remembered, unless
  `rememberRefusals` is set: then the same key is answered with that refusal again, which is the behaviour the
  rehearsal exists to rule out. A step whose `name` is null answers with an HTML body. `accept-then-drop`
  records the message as accepted and closes the socket without answering. `hang` never answers.

- Produces, the rehearsal's script: it reads its key only from `REHEARSAL_RESEND_API_KEY` and its sender only
  from `REHEARSAL_EMAIL_FROM` (an address the rehearsal account may send from), refuses to run when either is
  unset or the key equals `RESEND_API_KEY`, sends only to the provider's own documented test recipient, uses no
  database, and writes one JSON record of what it saw (through `observe`), with no key in it. `--base-url`
  exists for its test. The cases, each recorded as passed or failed with the status and error name seen:

  1. The same key and body twice: one message, the same id both times.
  2. The same key with another body: 409 `invalid_idempotent_request`.
  3. **The spec's open question.** A burst well above the provider's documented rate limit (read the limit on
     its page that day), each request with its own key, until at least one is refused as too many. Two seconds
     later, that same key and body again: it must be accepted.
  4. A request aborted before its answer, then the same key again: one message.

- [ ] **Step 1: Write the failing tests for the provider.** One `it.each` over every row of the table above for
  `classifyProviderAnswer`. Through the stand-in: the four headers arrive; `reply_to` is absent when `replyTo`
  is null; the same key and body twice is one entry in `accepted` and the same `messageId`;
  `accept-then-drop` answers `unknown`; `hang` with the signal aborted answers `unknown` within a second; a 502
  and a 400 whose bodies are HTML both answer `unknown`; a 200 whose body is HTML, and one whose JSON has no id,
  answer `unknown`; a 422 named `validation_error` answers `refused`, and one named `invalid_from_address`
  answers `ours-to-fix`; a detail of 2,000 characters comes back as 300.
- [ ] **Step 2: Run the file.** Expected: FAIL, neither module exists.
- [ ] **Step 3: Implement** the stand-in with `node:http`, then the provider.
- [ ] **Step 4: Run the file.** Expected: PASS.
- [ ] **Step 5: Commit** the three files.
- [ ] **Step 6: Write the script's test against the stand-in:** all four cases pass against a stand-in as it
  comes; case 3 is recorded as failed against one started with `rememberRefusals`; the script refuses to run
  with no rehearsal key, with one equal to `RESEND_API_KEY`, and with no sender; its record holds no key. Run
  it: FAIL.
- [ ] **Step 7: Implement the script.** Run the file: PASS. Commit, and open pull request 3 as a draft.

---

## Part 3: the outbox and the kind, with the switch unset

### Task 8: `queueEmail`: a send and its job, written together

**Files:**
- Create: `packages/api/src/services/email-outbox.ts`, `packages/api/src/services/jobs/kinds/email-send.ts`
- Modify: `packages/api/src/services/email.ts` (export `decidedUnder`; nothing else in it changes),
  `packages/api/src/scripts/check-required-postgres-suites.ts`
- Test: `packages/api/src/__tests__/email-outbox-postgres.test.ts`

**Interfaces:**
- Consumes: `enqueueJob`, `decidedUnder(limit, tx)`, `resolveEmailFrom()`, `resolveEmailReplyTo()`.
- Produces:

```ts
// kinds/email-send.ts
export const EMAIL_SEND_KIND = "email.send";
export const EMAIL_SEND_MAX_ATTEMPTS = 6;
export interface EmailSendPayload { readonly sendId: string }           // z.object({ sendId: z.uuid() }).strict()
export interface EmailSendDeps { /* Task 9 */ }
/** scope "venue", version 1, timeoutMs 15_000, maxAttempts EMAIL_SEND_MAX_ATTEMPTS. With null it can be written, not run. */
export function emailSendKind(deps: EmailSendDeps | null): JobKind<EmailSendPayload>;
export const emailSendWrite: JobKind<EmailSendPayload>;                 // emailSendKind(null)

// email-outbox.ts
/** Its message names the field and the rule it broke, never a value. */
export class EmailInputError extends Error {}
/** Half of a surrogate pair becomes U+FFFD, which is what the driver would store. A helper of this file's own:
 *  the project's `lib` is ES2022, which has no `toWellFormed`. */
export function wellFormed(text: string): string;
export interface OutgoingEmail extends EmailPayload {
  readonly idempotencyKey: string;
  readonly venueId: string;
  readonly enquiryId?: string;
  readonly limit?: SendLimit;
  /** Seconds from now after which no try is made: 60 to 86,400. Default 86,400. */
  readonly sendWithinSeconds?: number;
}
export type QueueOutcome =
  | { readonly outcome: "queued"; readonly sendId: string; readonly jobId: string }
  | { readonly outcome: "suppressed"; readonly sendId: string }
  | { readonly outcome: "exists"; readonly sendId: string };
export async function queueEmail(tx: EmailTransaction, email: OutgoingEmail): Promise<QueueOutcome>;
```

  A send's link to an event is not here: no sender in this plan has one, and plan 3 adds it with its first.

  `queueEmail` first passes `subject` and `html` through `wellFormed`, so the row, the key's hash and the
  provider's request hold the same words. It then throws `EmailInputError`, before any statement, when: `to`,
  `subject`, `html` or the key is empty; any of them holds U+0000, which a `text` column cannot hold; `to` or
  the key is changed by `wellFormed`; the key is over
  300 characters; `html` is over 500,000 characters; an id is not shaped like one; `sendWithinSeconds` is not a
  whole number from 60 to 86,400. Then, in order, in `tx`:

  1. With a limit, `decidedUnder(limit, tx)`: the status is `queued` when it answers `pending` (its word for
     "may go"), and `suppressed` when it refuses.
  2. `INSERT … ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`, with the recipient, the subject, the
     status, the venue and the enquiry link, `from_header` and `reply_to` as resolved now, `html` (NULL for a
     suppressed send), and `expires_at = now() + make_interval(secs => …)`.
  3. If that wrote nothing: one UPDATE that takes over a row `WHERE idempotency_key = … AND status = 'failed'`,
     setting everything step 2 sets and `attempt_epoch = attempt_epoch + 1`, `attempt_count = 0`,
     `first_tried_at = NULL`, `last_error = NULL`.
  4. If that changed nothing: read the row's id and answer `exists`. Nothing else is touched. No row now (it
     was removed between the two statements): start again at step 2, three times at most, then throw.
  5. When the status is `queued`: `enqueueJob(tx, emailSendWrite, { key: sendId, venueId, payload: { sendId } })`.

  One refusal it cannot make: a venue or enquiry that does not exist, or an enquiry of another venue, fails the
  table's key, and that failed statement aborts the transaction it ran in. A caller passes ids it read in that
  transaction, and a caller whose own work must survive uses `tryAdd` (Task 10).

- [ ] **Step 1: Write the failing tests**

```ts
it("writes the send and its job together, with the words, the sender and a day to send it", …);
  // status "queued"; html, from_header, reply_to, venue_id, enquiry_id as given; expires_at - created_at = 1 day;
  // one job: kind "email.send", key = the send's id, payload exactly { sendId }, max_attempts 6
it("leaves neither when the transaction rolls back", …);
it("makes one send and one job from twenty writers of one key, and fails none of them", …);
it("changes nothing and says exists for a key already written", …);            // the first words stand
it("takes over a send today's path left failed", …);                           // same row, queued, attempt_epoch 1, one job
it.each(["pending", "sent", "queued", "not_sent", "suppressed", "dev_mode"])("leaves a %s row alone", …);
it("records suppressed, with no words and no job, when the limit refuses", …);
it("decides two sends under one limit one after the other", …);                // the second sees the first's row
it("repairs half an emoji in the words, and stores what it hashed", …);
  // html ending String.fromCharCode(0xd83d): queued; the row's html ends with U+FFFD, and the key from the row is the same twice
it.each([/* a null character in html; an empty subject; a 301-character key; sendWithinSeconds 59; a venue id that is not an id; html of 500,001 characters */])
  ("refuses %s before any statement, and the caller's own insert still commits when it catches the refusal", …);
it("cannot refuse an enquiry of another venue: the database does, and the transaction fails", …);
```

- [ ] **Step 2: Run the file.** Expected: FAIL, the modules do not exist.
- [ ] **Step 3: Implement.** `emailSendKind(null)`'s handler throws `PermanentJobError`: Task 9 gives it its
  handler.
- [ ] **Step 4: Run the file.** Expected: PASS. Add it to `REQUIRED_POSTGRES_TEST_FILES`.
- [ ] **Step 5: Commit.**

### Task 9: The `email.send` kind

**Files:**
- Modify: `packages/api/src/services/jobs/kinds/email-send.ts`, `packages/api/src/services/jobs/alerts.ts`,
  `packages/api/src/__tests__/fixtures/job-worker-child.ts` (it builds a `JobAlerts` of its own),
  `packages/api/src/scripts/check-required-postgres-suites.ts`
- Test: `packages/api/src/__tests__/email-send-job-postgres.test.ts`, `jobs-alerts.test.ts`

**Interfaces:**
- Consumes: `EmailProvider` and `ProviderAnswer` (Task 7), `providerIdempotencyKey` (Task 5),
  `ManualRetryAsk` and `ManualRetryRefused` (Task 3), `inBoundedTransaction`, `RETRY_SECONDS`,
  `PermanentJobError`, `RetryJobIn`, `JobLogger`.
- Produces:

```ts
export interface EmailSendDeps {
  /** Null when this deployment has no provider key: the send is recorded as "dev_mode". */
  readonly provider: () => EmailProvider | null;
  readonly alerts: Pick<JobAlerts, "providerNeedsUs">;
}
/** One try of one queued send: steps 1 to 5 below. The handler and the way back's command (Task 12) share it. */
export interface TryResult {
  /** "not_queued": the send is sent, suppressed or dev_mode already, or is a row of today's path. Nothing to do. */
  readonly outcome: "sent" | "dev_mode" | "waiting" | "not_sent" | "not_queued" | "gone";
  /** The words stored for a try that did not send; null otherwise. */
  readonly reason: string | null;
  /** For "waiting": the seconds to the next try when the answer names its own wait; null for the usual one. */
  readonly retryInSeconds: number | null;
}
export async function tryQueuedSend(db: Database, sendId: string, deps: EmailSendDeps,
  options: { readonly signal: AbortSignal; readonly attempt: number; readonly logger: JobLogger; readonly jobId: string | null }): Promise<TryResult>;
/** Ends every reason stored after a try that got no clear answer (decision 13). */
export const MAY_HAVE_GONE = " A try got no clear answer, so it may have gone.";
// alerts.ts: a new member of JobAlerts, in every implementation: the two reporters, recordingJobAlerts, and the
// worker's child fixture
readonly providerNeedsUs: (what: "allowance-day" | "allowance-month" | "sender-refused", detail: string) => void;
// name "email.provider-needs-us", level "error", fingerprint ["email.provider-needs-us", what], tag { "email.need": what }
```

  The handler calls `tryQueuedSend` with `ctx.signal`, `ctx.attempt`, `ctx.logger` and `ctx.jobId`, and turns
  its result into the job's: `sent`, `dev_mode`, `not_queued` and `gone` return, so the job is done; `waiting`
  throws `RetryJobIn(retryInSeconds, reason)` when it names a wait and `new Error(reason)` otherwise;
  `not_sent` throws `PermanentJobError(reason)`, so a send that says Not sent always has a dead job
  (decision 5). The handler does not use `completeIn`: the send's own row is what makes a repeat harmless.

  `tryQueuedSend`, each database step in a transaction of its own from `inBoundedTransaction(db, 3_000, …)`:

  1. **No provider:** set `status = 'dev_mode'`, `sent_at = now()`, `html = NULL` where the row is `queued`.
     The outcome is `dev_mode`.
  2. **Begin the try,** one statement:

     ```sql
     UPDATE email_sends SET attempt_count = attempt_count + 1,
       first_tried_at = coalesce(first_tried_at, now()),
       expires_at = LEAST(expires_at, coalesce(first_tried_at, now()) + interval '23 hours'),
       updated_at = now()
     WHERE id = $1 AND status = 'queued' AND now() < expires_at AND html IS NOT NULL
     RETURNING idempotency_key, recipient, subject, html, from_header, reply_to, attempt_epoch
     ```

     The same statement stores the note, because a try that began may reach the recipient even if nothing
     more is ever recorded (the server dies, or the write of the answer fails): `last_error` becomes the
     reason already there, or "A try began and its answer was not recorded.", ending with `MAY_HAVE_GONE`. It
     also returns whether the note was there before this try; read the old value in the same statement, with a
     CTE that locks the row.

  3. **Call the provider** with the row's words, the key from `providerIdempotencyKey`, and
     `AbortSignal.any([options.signal, AbortSignal.timeout(8_000)])`.
  4. **Read the answer:**

     | Answer | The send | The reason stored |
     |---|---|---|
     | `accepted` | `sent`, `provider_message_id`, `sent_at = now()`, `html = NULL`, `last_error = NULL`, where it is `queued` or `not_sent` | none |
     | `in-progress` | waits, with 30 seconds as its next wait | "The provider is still working on an earlier try." |
     | `different-contents` | gives up | "The provider was given this key with different contents." |
     | `refused` | gives up | "The provider refused this message: " and the detail |
     | `busy` | waits | "The provider is busy." |
     | `allowance-used` | waits, with its next wait read from the database: the seconds to the next midnight UTC for `day`, to the first of the next month UTC for `month`, and 300 more | "The provider's daily allowance is used up." or "The provider's monthly allowance is used up." |
     | `ours-to-fix` | waits | "The provider refused our sender or key: " and the detail |
     | `unknown` | waits | "The provider gave no answer." |

     **Waits** is one statement, `WHERE id = $1 AND status = 'queued'`, that stores the reason and decides, by
     the database's clock, whether a next try can happen. The next wait is the answer's own when the table
     gives one, and otherwise `RETRY_SECONDS[options.attempt - 1]` (the last one after that). `status` becomes
     `not_sent` when this was the last try (`options.attempt >= EMAIL_SEND_MAX_ATTEMPTS`) or when `now()` plus
     the next wait is at or past `expires_at`; otherwise it stays `queued`. The outcome is `not_sent`, or
     `waiting` with `retryInSeconds` set only for an answer's own wait. A month's allowance therefore says Not
     sent at once unless the month ends inside the send's time. The first of the month is this plan's reading
     of when the provider's monthly allowance resets; a wrong one costs a try, never a late send.
     **Gives up** sets `status = 'not_sent'` and the reason, `WHERE id = $1 AND status = 'queued'`; the outcome
     is `not_sent`.
     **The note.** `unknown` and `in-progress` store their reason ending with `MAY_HAVE_GONE`. An answer that
     says the provider did not take this try (`refused`, `different-contents`, `busy`, `allowance-used`,
     `ours-to-fix`) stores its reason with the note only if the note was there before this try began. Only a
     new epoch or an accepted send clears it.
     **A worker that is stopping.** When `options.signal` is already aborted as the answer is read, the send
     stays `queued` whatever the try's number: the reason is stored and the outcome is `waiting`.
     **An accepted answer that cannot be recorded.** Log `email.sent_unrecorded` at error level with the
     send's id, the job's id and the provider's message id, then throw. The next try repeats the key and is
     answered with the first result.
  5. **When a statement of steps 1, 2 or 4 changes no row,** another try of this send, or a person, settled it
     first, and nothing is overwritten. One read of the send's status, its reason and `now() >= expires_at`
     says what to answer: no row, `gone`; `not_sent`, `not_sent` with the stored reason ("It could not be
     sent." when it has none); `queued` and past its time, give up with "It could not be sent in time." (kept
     with the note when the row's reason carries it); `queued` with no words, give up with "Its words are no
     longer kept."; `queued` and in time, `waiting` on the usual wait with "The send changed while this try
     began."; any other status, `not_queued`. A `queued` row with no `expires_at` is past its time. "No
     words" cannot arise from this plan's own rules; it is a guard. A give-up made here is conditional like
     every other: if it changes no row, read once more and answer from the status, writing nothing. This read
     and give-up are outside the 3 + 8 + 3 seconds; the worker's own limit covers an overrun.
  6. **The alert.** `allowance-used` and `ours-to-fix` raise `providerNeedsUs` once for each `what` in a
     process's life, and again only after a send has since been `accepted`. Its `detail` is the stored reason.

  `onManualRetry(tx, { sendId }, asked)`, for a row that is `queued` or `not_sent`, at most two statements:

  - never tried: `status = 'queued'`, `last_error = NULL`, `expires_at = now() + interval '1 day'`;
  - first tried under 23 hours ago: `status = 'queued'`, `expires_at = first_tried_at + interval '23 hours'`,
    and `last_error` keeps only the note (trimmed) when it carried it, else NULL. The key is kept;
  - first tried 23 hours ago or more, and `asked.confirmedSecondSend`: `status = 'queued'`,
    `attempt_epoch + 1`, `attempt_count = 0`, `first_tried_at = NULL`, `last_error = NULL`,
    `expires_at = now() + interval '1 day'`;
  - first tried 23 hours ago or more, and not confirmed: nothing is changed, and it throws
    `new ManualRetryRefused("EMAIL_SECOND_SEND_NOT_CONFIRMED", "This email was first tried more than 23 hours ago, so trying again may send it a second time. Read the question again and confirm.")`.

  A row that has gone, or is in any other state, needs no preparation: the job runs and ends as step 5 says.

  Log lines carry the event's name, the send's id, its key and the job's id when there is one, never the
  recipient or the subject: `email.sent`, `email.try_failed`, `email.not_sent`, `email.send_gone`.

- [ ] **Step 1: Write the failing tests.** Each runs a real `JobWorker` (built as `jobs-worker-postgres.test.ts`
  builds one, with `recordingJobAlerts()` and a registry of this one kind) against the stand-in, and writes its
  send with `queueEmail`. To run a job's next try, set its `run_at` to `now()` and poke.

```ts
it("sends once, says sent, and keeps the words no longer", …);
  // the header key equals providerIdempotencyKey of the row as it was before the try; html is null after
it("sends once when the provider took it and the answer was lost", …);
  // accept-then-drop, then run again: two requests with one key, accepted.length === 1, status "sent"
it("sends once when the server died after the provider took it", …);
  // The test plays the dead server: it begins the try, gives the stand-in the message under the row's key, and
  // records nothing. The job's claim runs out; a worker takes it. One entry in accepted, status "sent".
it("tries again 30 seconds after the provider is still working on an earlier try", …);   // run_at about 30 seconds on; the reason ends with the note
it("says not sent, with the note, when the provider is still working at the last try", …);
it("says not sent at once, with its reason, when the key came back with other contents", …);   // job dead, one jobDead
it("says not sent at once for a message the provider refuses by name", …);                    // 422 with an error name: one try, job dead
it("waits, and does not give up, on a 400 that is not the provider's own", …);                // an HTML body: job queued
it("tries again on the usual times when the provider is busy or gives no answer", …);          // run_at about 60 seconds on
it("waits for five minutes past midnight UTC when the day's allowance is used up, alerts once for two sends, and sends after the reset", …);
it("says not sent when the reset comes after its time, for the day's allowance and for the month's", …);
  // The allowance cases fix the send's own times and never rely on the hour or the day they run. "Waits": the
  // send is written with first_tried_at two hours ahead and expires_at two days ahead, so the begin statement
  // leaves 25 hours and the day's reset is inside its time at any hour. "Not sent": expires_at one minute ahead.
it("keeps the note when a try began and nothing more was recorded", …);
  // The dead server of the case above, and no later try succeeds: the daily settle says not sent, and the reason
  // ends with the note.
it("logs email.sent_unrecorded, with the provider's id, when an accepted answer cannot be recorded", …);
it("drops the note when the provider plainly refuses a first try", …);   // a 422 by name on try 1: the reason has no note
it("two workers on one list send twenty queued sends once each", …);     // accepted.length === 20; every status "sent"
it("leaves the send queued when the worker is stopping as the last try's answer is read", …);
it("alerts once and keeps trying when the provider refuses our sender", …);
it("does not send late", …);                             // expires_at a second ago: no request, not_sent, job dead
it("makes no try more than 23 hours after the first", …);
  // after a first try, expires_at <= first_tried_at + 23 hours; with first_tried_at 23 hours 1 minute ago: no request
it("says not sent on the last try that fails", …);       // attempt 6, a 500
it("says not sent now when the next wait would pass its time", …);   // 30 seconds left, busy on the first try
it("keeps the note on a later give-up under the same key", …);       // no answer, then busy to the last try: the reason ends with the note
it("ends quietly when the send's row has gone", …);      // job done, no alert, no request
it("sends nothing for a send already sent", …);
it.each([/* written by the way back's command; by a handler the worker had stopped waiting for; before a claim that was then put back */])
  ("ends dead, with the stored reason, when it finds its send already not sent: %s", …);   // one jobDead; on Stuck work
it("does not overwrite a send that another try settled", …);
  // Two tries of one send in flight: the first is accepted, the second is told it is still in progress.
  // The row stays "sent", with no reason.
it("records dev_mode when the deployment has no provider key", …);
it("ends a provider that never answers as no answer, inside the handler's 15 seconds", …);   // hang: last_error set, job queued
it("keeps the key on Try again within 23 hours", …);
it("refuses Try again after 23 hours unless the person confirmed, and then takes a new key and a new day", …);
it("names no recipient and no subject in any log line or alert", …);
```

- [ ] **Step 2: Run the file.** Expected: FAIL, the kind has no handler.
- [ ] **Step 3: Implement** the alert's new member (with its `jobs-alerts.test.ts` case), then the handler.
- [ ] **Step 4: Run both files, and `jobs-worker-postgres.test.ts`** (it uses the child fixture). Expected: PASS.
  Add the new suite to `REQUIRED_POSTGRES_TEST_FILES`.
- [ ] **Step 5: Commit.**

### Task 10: The switch, the two doors, and the kind in the registry

**Files:**
- Create: `packages/api/src/services/email-purposes.ts`
- Modify: `packages/api/src/env.ts`, `packages/api/src/services/jobs/runtime.ts`,
  `packages/api/src/services/email-outbox.ts`, `packages/api/src/scripts/check-required-postgres-suites.ts`
- Test: `packages/api/src/__tests__/env.test.ts`, `email-purposes.test.ts`, `email-outbox-direct.test.ts`,
  `email-two-paths-postgres.test.ts`, `jobs-runtime-postgres.test.ts`

**Interfaces:**
- Consumes: `queueEmail` (Task 8), `emailSendKind` (Task 9), `resendProvider` and `RESEND_API_BASE` (Task 7),
  `handlerFailureText` (Task 2), `sendEmail` and `sendEmailAsync` as they are today.
- Produces:

```ts
// email-purposes.ts: by the text of a send's key before its first ":"
export type EmailAudience = "outside" | "team";
export function emailPurpose(idempotencyKey: string): { readonly label: string; readonly audience: EmailAudience };
// env.ts: EMAIL_THROUGH_LIST: z.enum(["off", "team", "on"]).optional(), and in the schema's superRefine:
//   "team" or "on" with JOBS_WORKER not "on" is an issue on EMAIL_THROUGH_LIST: "EMAIL_THROUGH_LIST needs JOBS_WORKER=on"
//   "team" or "on" with NODE_ENV "production" and no RESEND_API_KEY is an issue on EMAIL_THROUGH_LIST:
//   "EMAIL_THROUGH_LIST needs RESEND_API_KEY in production" (decision 17)
// runtime.ts
export function buildJobKinds(alerts: JobAlerts, options?: { readonly emailProvider?: () => EmailProvider | null }): { … };
//   adds emailSendKind({ provider, alerts }); the default provider is resendProvider with RESEND_API_KEY and
//   RESEND_API_BASE, or null when the key is unset, read when a job runs
// email-outbox.ts
export type EmailRoute = "list" | "direct";
/** By process.env.EMAIL_THROUGH_LIST, read at each call as today's path reads its settings: "on" is the list;
 *  "team" is the list for an email whose purpose's audience is "team"; anything else is direct. */
export function emailRoute(idempotencyKey: string): EmailRoute;
export interface EmailOutbox {
  /** Fails the caller's work when the email cannot be written. */
  add(email: OutgoingEmail): Promise<void>;
  /** Never fails the caller's work: false when the email was left out. */
  tryAdd(email: OutgoingEmail): Promise<boolean>;
}
export async function withEmailOutbox<T>(db: Database, logger: EmailLogger | undefined,
  work: (tx: EmailTransaction, outbox: EmailOutbox) => Promise<T>): Promise<T>;
export async function handOverEmail(db: Database, email: OutgoingEmail, logger?: EmailLogger): Promise<boolean>;
export function handOverEmailAsync(db: Database, email: OutgoingEmail, logger?: EmailLogger): void;
export type SendOutcome = "sent" | "not_sent" | "on_its_way" | "not_configured";
/** One statement: the send by its key and its job. Null when no send has the key. `sent`; `not_configured` for
 *  dev_mode; `on_its_way` for a queued send whose job is queued or running; `not_sent` for everything else. */
export async function readSendOutcome(db: Database, idempotencyKey: string): Promise<SendOutcome | null>;
```

  | Key begins | Label | Audience |
  |---|---|---|
  | `enquiry-acknowledged` | enquiry acknowledgement | outside |
  | `enquiry-approved` | enquiry approved | outside |
  | `enquiry-rejected` | enquiry declined | outside |
  | `enquiry-new` | new enquiry notice | team |
  | `venue-team-invitation` | team invitation | outside |
  | `config-submitted` | plan sent for review | team |
  | `hallkeeper-notified` | approved plan notice | team |
  | `config-approved` | plan approved | outside |
  | `config-rejected` | plan declined | outside |
  | `config-changes-requested` | changes asked for | outside |
  | `request-escalation` | request still waiting | team |
  | `hold-reminder` | hold reminder | team |
  | anything else | email | outside |

  Each door decides by `emailRoute` of each email's own key, so at `team` one caller can use both paths.

  - **`withEmailOutbox`** runs `work` in one transaction. For an email on the list, `add` is
    `queueEmail(tx, …)`, and `tryAdd` is the same inside a savepoint (`tx.transaction`): anything it throws
    rolls back to the savepoint, is logged as `email.queue_failed` with the send's key and
    `handlerFailureText` of the error, never the words or the recipient, and answers false. For a direct
    email, both keep it and answer at once. After the commit the worker is poked if anything was queued, and
    each kept email goes through `sendEmailAsync(payload, { db, idempotencyKey, logger, limit })`: today's
    call, argument for argument. Nothing goes if `work` throws.
  - **`handOverEmail`** is for after a commit. List: a transaction of its own around `queueEmail`, then a poke;
    true when written or already there. Direct: `sendEmail` with today's two arguments, and its answer. It
    never throws: a failure is logged as `email.queue_failed` and answers false.
  - **`handOverEmailAsync`** drops the result. List: `handOverEmail` on the next tick. Direct:
    `sendEmailAsync(payload, options)` itself, so a suite that replaces `services/email.js` with
    `sendEmailAsync` alone still sees today's call.

- [ ] **Step 1: Write the failing tests**

```ts
// env.test.ts
it.each(["team", "on"])("refuses EMAIL_THROUGH_LIST=%s unless JOBS_WORKER is on", …);   // unset and "off" both refused; with "on" it parses
it.each(["team", "on"])("refuses EMAIL_THROUGH_LIST=%s in production with no provider key, and allows it in development", …);
// email-purposes.test.ts
it.each([/* every row of the table */])("names %s", …);
// email-outbox-direct.test.ts: vi.mock("../services/email.js", () => ({ sendEmailAsync: email })), as four suites do
it("loads, and hands over through sendEmailAsync with today's two arguments, when that is the module's only export", …);
// email-two-paths-postgres.test.ts (today's path pointed at the stand-in by the library's own base-URL setting,
// set before the library is first imported)
it.each(["queued", "not_sent"])("today's path sends nothing for a key the list holds as %s", …);   // no request; row unchanged
it("today's path and the list give the provider the same key for the same send", …);
  // The same key, words and settings through each path (Task 6 and Task 9), against one stand-in: one entry in accepted.
it("direct: sends through today's path after the commit, and nothing when the work throws", …);
it("list: writes the send and its job in the caller's transaction, and a running worker sends it without waiting", …);
it("list: leaves no send when the work throws", …);
it("list: add of an email the outbox refuses fails the work", …);
it("list: tryAdd of an email the outbox refuses answers false, logs once, and the caller's own insert commits", …);
it("list: tryAdd whose statement fails is rolled back alone", …);   // an enquiry of another venue: false; the caller's insert commits
it("team: from one transaction, the team's email is queued and the guest's goes by today's path", …);
it("handOverEmail answers true when written, true when already there, and false with one log line when the write fails", …);
it.each([/* sent, dev_mode, queued with a queued job, queued with a dead job, not_sent, no row */])("reads %s as %s", …);
// jobs-runtime-postgres.test.ts
it("lists email.send in the registry with the worker off and on", …);
```

- [ ] **Step 2: Run the five files.** Expected: FAIL.
- [ ] **Step 3: Implement.** `index.ts` already passes `env` to `startJobs`; nothing else is wired.
- [ ] **Step 4: Run the five files.** Expected: PASS. Add the new database suite to
  `REQUIRED_POSTGRES_TEST_FILES`.
- [ ] **Step 5: Commit.**

### Task 11: Sends past their time, words no longer needed, the daily check, and erasure by link

**Files:**
- Modify: `packages/api/src/services/email-outbox.ts`, `packages/api/src/services/jobs/kinds/daily.ts`,
  `packages/api/src/services/jobs/invariant.ts`, `packages/api/src/services/people-erasure.ts` (`receiptsFor`)
- Test: `packages/api/src/__tests__/email-settle-postgres.test.ts`, `jobs-repeating-postgres.test.ts` (the daily
  run), `people-erasure-postgres.test.ts`

**Interfaces:**
- Produces:

```ts
/** Two statements, each at most 1,000 rows, SKIP LOCKED.
 *  First: a send that is queued, past expires_at, with no queued or running job becomes not_sent, keeping its
 *  reason or taking "It could not be sent in time.".
 *  Second: a not_sent send that still holds words, whose job is abandoned, done or gone, loses them (html = NULL). */
export async function settleLateSends(db: Database): Promise<{ readonly notSent: number; readonly wordsRemoved: number }>;
```

  `jobs.daily` calls it before it reads the invariant. The invariant's `staleQueuedSends` becomes: `queued`
  sends whose `coalesce(expires_at, created_at + interval '1 day')` passed more than an hour ago (decision 6).
  `receiptsFor(enquiryIds)` also matches a send whose `enquiry_id` is one of them, whatever its key.

- [ ] **Step 1: Tell the erasure code's owner** what changes in `receiptsFor` and why, and merge master. Ask
  them one thing: whether an erasure holds each enquiry's row (`FOR UPDATE`) before `receiptsFor` runs. A
  decision's transaction updates the enquiry's row before it links a send, so with that lock no send can
  appear in between. Without it, an erasure that meets a decision in flight fails on the link and changes
  nothing; it never leaves a send behind. Task 14, where a decision first links a send, pins whichever is true.
- [ ] **Step 2: Write the failing tests**

```ts
it("says not sent for a queued send past its time whose job is dead", …);
it.each([/* its job still queued; not yet past its time; a pending row of today's path */])("leaves %s alone", …);
it("removes the words of a not-sent send once its job is closed, and keeps them while its job is dead", …);
it("counts a queued send as stale by its own time limit, not its age", …);   // 25 hours old, limit ahead: 0; limit 2 hours past: 1
it("removes a send linked to an erased enquiry whatever its key, and the enquiry's removal succeeds", …);
```

- [ ] **Step 3: Run the three files.** Expected: FAIL.
- [ ] **Step 4: Implement,** and run them. Expected: PASS. Add the new suite to `REQUIRED_POSTGRES_TEST_FILES`.
- [ ] **Step 5: Commit.**

### Task 12: The command that sends what is queued without the worker

The spec's way back for this stage has two parts: the switch, and, when the worker itself is at fault, a command
that sends what is queued with the same keys. This is the command (decision 15).

**Files:**
- Create: `packages/api/src/scripts/send-queued-email.ts`
- Modify: `packages/api/src/scripts/check-required-postgres-suites.ts`
- Test: `packages/api/src/__tests__/send-queued-email-postgres.test.ts`

**Interfaces:**
- Consumes: `tryQueuedSend` and `EmailSendDeps` (Task 9), `resendProvider` and `RESEND_API_BASE` (Task 7).
- Produces:

```ts
export interface QueuedSendReport {
  readonly queued: number; readonly pastTheirTime: number;
  readonly sent: number; readonly notSent: number; readonly stillQueued: number;
  /** Sends another try, or a person, settled while this ran. */
  readonly settledElsewhere: number;
}
/** With `send` false it only counts. With it true: each queued send not past its time whose job has not been
 *  closed (`abandoned`), oldest first, at most `limit` (default 100), gets one tryQueuedSend (attempt 1, no job
 *  id, a signal of 14 seconds). With `send` true and no provider (`deps.provider()` is null) it throws before
 *  any statement: with no provider a try would record every send as dev_mode and remove its words. */
export async function sendQueuedEmail(db: Database, deps: EmailSendDeps,
  options: { readonly send: boolean; readonly limit?: number; readonly logger: JobLogger }): Promise<QueuedSendReport>;
```

  The script reads its database as `check-job-list-invariant.ts` does and the provider's key from
  `RESEND_API_KEY`, as the server does. It counts by default, sends only with `--send`, prints the report as one
  line of JSON, and exits 1 when a send is still queued after `--send`. With `--send` and no provider key it
  changes nothing, says the key is not set, and exits 2 (decision 17). It is
  safe beside a running worker: both use the row's own key, so the provider takes a message once, and neither
  overwrites what the other settled (Task 9, step 5). A send it could not send says Not sent, and its job ends
  dead, on Stuck work, when a worker next runs it. Running it against production needs the owner's approval,
  as any such script does.

- [ ] **Step 1: Write the failing tests**

```ts
it("only counts without send", …);                                               // no request, no row changed
it("refuses to send without a provider key, and changes no row", …);             // every send still queued, with its words
it("leaves alone a queued send whose job a person closed", …);
it("sends each queued send once, with the key the worker would have used", …);
  // the header key equals providerIdempotencyKey of the row as it was before the try
it("leaves a send past its time unsent", …);
it("afterwards a worker ends quietly the job of each send it sent", …);          // done, no request, no alert
it("afterwards a worker ends dead, on Stuck work, the job of a send it could not send", …);   // a refused message: one jobDead
```

- [ ] **Step 2: Run the file.** Expected: FAIL, the script does not exist.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it.** Expected: PASS. Add the suite to `REQUIRED_POSTGRES_TEST_FILES`.
- [ ] **Step 5: Commit.**

### Task 13: Stuck work names an email, and asks before a send that could be a second one

**Files:**
- Modify: `packages/types/src/jobs.ts` (`StuckJobSchema`), `packages/api/src/services/jobs/store.ts`
  (`listStuckWork`), `packages/web/src/components/dashboard/StuckJobRow.tsx`,
  `packages/web/src/components/dashboard/StuckWork.tsx` (`runRowAction`, where a 409 is read), and
  `packages/web/src/api/jobs.ts` (`retryStuckJob`, which posts no body today)
- Test: `packages/api/src/__tests__/admin-jobs-postgres.test.ts`,
  `packages/web/src/components/dashboard/__tests__/StuckWork.test.tsx`

**Interfaces:**
- Consumes: `emailPurpose` (Task 10), `RetryStuckJobSchema` and the retry route's 409s (Task 3), the kind's
  refusal `EMAIL_SECOND_SEND_NOT_CONFIRMED` (Task 9).
- Produces:

```ts
// packages/types/src/jobs.ts, a new member of StuckJobSchema. nullish, not nullable: a page of this release may
// meet an API of the one before, which sends no such member.
email: z.object({
  label: z.string(), audience: z.enum(["outside", "team"]), remembered: z.boolean(),
  /** True when the send is no longer queued or not sent: it went, by another try, after this job died. */
  settled: z.boolean(),
}).nullish(),
```

  `listStuckWork` joins an `email.send` job to its send with
  `LEFT JOIN email_sends s ON j.kind = 'email.send' AND s.id::text = j.key`: the send's id as text against the
  key, never the key cast to an id, because other kinds' keys are not ids. (The join reads `email_sends`
  without its key's index, which is fine for at most `STUCK_JOBS_LIMIT` jobs at this table's size.) It fills
  `email`; `settled` is true when the send is neither `queued` nor `not_sent`; `remembered` is
  true when `first_tried_at` is null or under 23 hours old by the database's clock. Every other kind, and an
  `email.send` job whose send has gone, has `email: null`. No address, name or subject is returned
  (decision 16).

  The page, for a row with `email`: the kind's line reads "Email to someone outside the team: <label>" or
  "Email to the venue's team: <label>". Try again first asks, in the row, when the email goes outside the team
  or when `remembered` is false; a `team` email that is still remembered, and every other kind, try again at
  once, as now. The question's heading is "Send this email again?" and its buttons are "Send it" and "Not
  now". Its body:

  | The email | Body |
  |---|---|
  | outside, remembered | "It goes to someone outside the venue's team. The email provider still remembers this message, so it cannot arrive twice." |
  | outside, not remembered | "It goes to someone outside the venue's team. It was first tried more than 23 hours ago. If that try did arrive, this sends it a second time." |
  | team, not remembered | "It goes to the venue's team. It was first tried more than 23 hours ago. If that try did arrive, this sends it a second time." |

  A row whose email is `settled` asks nothing. Its line reads "This email has since been sent. Try again
  clears this row.", and Try again goes at once: the job runs, finds nothing to do and ends.

  "Send it" posts `{ confirmedSecondSend: true }` when the body shown was one of the last two, and `{}`
  otherwise. The page reads the list only when it opens and after an action, so what it shows can be a day
  old: when the API answers 409 `EMAIL_SECOND_SEND_NOT_CONFIRMED`, nothing has been sent; the page reads the
  list again and asks with the body that is now true.

- [ ] **Step 1: Write the failing tests.** API: a dead `email.send` job is listed with its label, audience and
  `remembered`, and the response holds neither the recipient nor the subject; a dead self-test, whose key is
  not an id, is listed beside it with `email: null`; a dead job whose send has since been sent is listed with
  `settled: true`; Try again on an email first tried over 23 hours ago
  answers 409 `EMAIL_SECOND_SEND_NOT_CONFIRMED` with no body and 200 with `{ confirmedSecondSend: true }`, and
  after the 409 the job is still dead and the send unchanged. Page: an `outside` row shows the question and
  sends nothing until "Send it"; "Not now" leaves the row as it was; the three bodies; a `team` row that is
  remembered tries again at once; a `settled` row says so and asks nothing; a row with no `email` member at
  all renders as any other kind; after a 409
  `EMAIL_SECOND_SEND_NOT_CONFIRMED` the list is read again and the second-send body is shown; the question is
  reachable and operable by keyboard, and focus returns to Try again after "Not now".
- [ ] **Step 2: Run both files.** Expected: FAIL.
- [ ] **Step 3: Implement.** Follow the row's existing Close form for layout, focus and the working state.
- [ ] **Step 4: Run both files, and the web package's typecheck and lint.** Expected: PASS.
- [ ] **Step 5: Look at it in a browser** at 1366x641 and 1920x953, in the rendered flow, and keep the captures
  for the pull request. Commit, and open pull request 4 as a draft.

---

## Part 4: the senders move

Every sender keeps its key, its words and its recipient. With the switch unset each takes today's path, through
the new doors.

### Task 14: The enquiry's decision and the public enquiry write their email with their own change

**Files:**
- Create: `packages/api/src/services/public-enquiry-emails.ts`
- Modify: `packages/api/src/routes/enquiries.ts` (the transition route's transaction and the block after it),
  `packages/api/src/routes/public-enquiries.ts` (the block from the venue's name to the last send, and
  `oneAcknowledgementADay`), `packages/api/src/scripts/check-required-postgres-suites.ts`
- Test: `packages/api/src/__tests__/public-enquiry-emails.test.ts` and `email-callers-postgres.test.ts` (both
  new; the second on the jobs test database), and the existing suites named in step 4

**Interfaces:**
- Consumes: `withEmailOutbox`, `OutgoingEmail` (Tasks 8 and 10).
- Produces:

```ts
// public-enquiry-emails.ts
export interface EnquiryEmailInput {
  readonly venueId: string; readonly trapped: boolean; readonly accessRequest: boolean; readonly pricingEnquiry: boolean;
  /** What enquiryAcknowledgement takes today, but for the venue's name, which this reads. */
  readonly acknowledgement: Omit<Parameters<typeof enquiryAcknowledgement>[0], "venueName">;
  /** What newEnquiryNotification takes today. */
  readonly notice: Parameters<typeof newEnquiryNotification>[0];
}
export interface PreparedEnquiryEmails {
  /** "our venue" when the venue's name could not be read, as the route says today for a venue with no row. */
  readonly venueName: string;
  readonly acknowledgement: { readonly subject: string; readonly html: string } | null;
  readonly notices: readonly { readonly recipientId: string; readonly to: string; readonly subject: string; readonly html: string }[];
  /** False when the recipients could not be read: the route must not then log that there is nobody to tell. */
  readonly recipientsRead: boolean;
}
/** Never throws, and never waits long: each read and each render is tried alone and given 5 seconds, because
 *  the enquiry is not stored until this returns. One that fails or has not settled is logged at error level and left out:
 *  "enquiry.email_setup_failed" (the venue's id and which read) or "enquiry.email_render_failed" (the venue's id
 *  and which email). The recipients are read as the route reads them today: the venue's users in
 *  ENQUIRY_EMAIL_ROLES, one for each inbox, or ENQUIRY_FALLBACK_EMAIL (with the id "fallback") when there is none. */
export async function prepareEnquiryEmails(db: Database, input: EnquiryEmailInput, logger: EmailLogger): Promise<PreparedEnquiryEmails>;
```

**The decision** (`enquiries.ts`). Before the transaction: the two reads of the room's and the venue's names,
and the render of the approved or declined email. A render that throws ends the request before anything is
decided. The transaction becomes `withEmailOutbox(db, request.log, …)` with the same statements; when the
conditional update moved the row and the status is approved or declined, it ends with
`outbox.add({ to, subject, html, idempotencyKey, venueId: enquiry.venueId, enquiryId: enquiry.id })`. `add`,
not `tryAdd`: an email the outbox cannot write fails the decision too (decision 10). The keys stay
`enquiry-approved:<id>` and `enquiry-rejected:<id>`. A move that lost the race still answers 409 and adds
nothing.

**The public enquiry** (`public-enquiries.ts`). Everything its two kinds of email read is known before the
storing transaction except the enquiry's id, which only their keys use. So, before it, the route calls
`prepareEnquiryEmails`: the venue's name; the acknowledgement (when it is neither an access request nor a
pricing enquiry); and, when the trap was not hit, the recipients and each one's notice, with today's fallback
address when the venue has no recipient. Today those reads and renders come after the enquiry is stored, and
one that fails answers 500 for an enquiry that was kept; moved first and left to throw, it would lose the
lead. That is why each is tried alone and none can fail the request.

The storing transaction becomes `withEmailOutbox(…)`. As its last statements, after the engagement's
savepoint, it `tryAdd`s the acknowledgement, with `limit` exactly as today (`oneAcknowledgementADay`, or
`heldBack` of it when the trap was hit), then each notice. Each carries `venueId` and `enquiryId`. `tryAdd`,
not `add`: an email that cannot be written is left out and logged, and the enquiry is stored. The limit's lock
is taken after the guest lead's lock, in that order in every request. The in-app notification (with the
prepared venue's name), the log lines and the "stored but NOT announced" error stay where they are, the last
only when `recipientsRead` is true. `oneAcknowledgementADay` stops counting a `not_sent` acknowledgement, as
it already does not count a `failed` one.

- [ ] **Step 1: Write the failing tests.** `public-enquiry-emails.test.ts`, with a stand-in for `db` whose reads
  can be made to throw and templates that can be made to throw:

```ts
it("prepares the acknowledgement and one notice for each inbox", …);
it("uses the fallback name, and prepares everything else, when the venue's name cannot be read", …);
it("prepares no notice, and says the recipients were not read, when they cannot be read", …);
it("leaves out only the email whose render throws, and logs which", …);
it("leaves out a render that has not settled after 5 seconds, and returns", …);   // fake timers
it("prepares no acknowledgement for an access request or a pricing enquiry, and no notice when the trap was hit", …);
```

  `email-callers-postgres.test.ts`: the routes built on the jobs test database with `EMAIL_THROUGH_LIST=on`, a
  worker, and the stand-in.

```ts
it("a decision and its email commit together", …);          // one queued send linked to the enquiry, one job
it("a decision that lost the race writes no send", …);      // 409, no row
it("a decision whose email cannot be rendered is not recorded", …);
it("a public enquiry and its emails commit together", …);   // the acknowledgement and one notice for each inbox, all linked
it("holds back every email of an enquiry that hit the trap", …);         // acknowledgement suppressed, no notice, no job
it("sends one acknowledgement a day to one address", …);    // the second is suppressed
it("does not count an acknowledgement that was not sent", …);
it("stores the enquiry when an email cannot be rendered, and says which", …);
it("stores the enquiry and queues its emails when the guest's message ends in half an emoji", …);
it("with a worker running, every one of them is sent once", …);          // accepted.length equals the sends
it("at team, queues the notices with the enquiry and sends the acknowledgement by today's path after it", …);
it("an erasure and a decision on one enquiry, started together, leave no send behind a removed enquiry", …);
  // Either the erasure succeeds, no send names the enquiry and the decision answers 404 or 409;
  // or the erasure fails whole and the enquiry and its send are both still there. Never anything between.
```

- [ ] **Step 2: Run both.** Expected: FAIL.
- [ ] **Step 3: Implement** the service, then both routes. No existing replacement of `services/email.js` is
  changed: with the switch unset both routes reach today's path through that module's `sendEmailAsync`, with
  today's two arguments.
- [ ] **Step 4: Run the new suites, then the existing ones that cover these two routes.** Locally:
  `enquiries.test.ts`, `enquiries-acknowledgement-postgres.test.ts`, `email-integration.test.ts`. In CI only,
  where they have their own databases (never run that gate on a shared machine):
  `public-enquiry-intake-postgres.test.ts`, `public-enquiry-trap-postgres.test.ts`,
  `public-enquiry-venue-slug-postgres.test.ts`, `guest-lead-tenancy-postgres.test.ts`,
  `people-enquiry-link-postgres.test.ts`, `people-enquiry-link-failure-postgres.test.ts`,
  `people-merge-postgres.test.ts`. Expected: PASS, unedited, with the switch unset in every existing suite.
  Other suites post to these routes as well: the whole API run in CI is the check, not this list, and no head
  is sent on until CI shows it green. Add the new database suite to `REQUIRED_POSTGRES_TEST_FILES`.
- [ ] **Step 5: Commit.**

### Task 15: Plan reviews hand their email over after the commit

**Files:**
- Modify: `packages/api/src/routes/configuration-reviews.ts` (`fireEmail` and its five callers)
- Test: `packages/api/src/__tests__/email-callers-postgres.test.ts`, and the existing
  `configuration-review-loop-postgres.test.ts`, `internal-demo-review-postgres.test.ts`,
  `hallkeeper-long-notes-postgres.test.ts` and `placed-object-batch-postgres.test.ts`, unedited

**Interfaces:**
- Consumes: `handOverEmailAsync`, `OutgoingEmail` (Task 10).

  `fireEmail` takes the configuration's venue with the recipient and the key, and calls
  `handOverEmailAsync(db, { to, subject, html, idempotencyKey, venueId }, logger)`. A payload that rejects (a
  template that throws) is caught and logged as `config_review.email_render_failed` with the key; today
  nothing catches it. The five keys and their recipients are unchanged.

  The hold-reminder pass and the escalation's two passes are not changed (decision 8).

- [ ] **Step 1: Write the failing tests** in `email-callers-postgres.test.ts`: with the switch `on`, each of the
  five sends is written with its configuration's venue; at `team`, the plan sent for review and the approved
  plan notice are queued and the three that go to the planner take today's path; a template that throws is
  logged and nothing is queued.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it, and the four existing suites** (in CI, where each has its own database). Each replaces
  `services/email.js` with
  `sendEmailAsync` alone, and one counts its calls: they must pass unedited. If one fails, the direct branch is
  wrong, not the suite.
- [ ] **Step 5: Commit,** and open pull request 5 as a draft.

### Task 16: The team invitation says "on its way"

**Files:**
- Modify: `packages/types/src/venue-team.ts` (`VENUE_TEAM_EMAIL_DELIVERIES`),
  `packages/api/src/routes/venue-team.ts` (`deliverInvitation`),
  `packages/web/src/components/dashboard/TeamView.tsx` (`OUTCOME_REASON`, `InviteOutcome`)
- Test: `packages/api/src/__tests__/venue-team-postgres.test.ts`, `email-callers-postgres.test.ts`,
  `packages/web/src/components/dashboard/__tests__/TeamView.test.tsx`

**Interfaces:**
- Consumes: `handOverEmail`, `readSendOutcome`, `emailRoute` (Task 10).
- Produces: `VENUE_TEAM_EMAIL_DELIVERIES = ["sent", "not_sent", "not_configured", "on_its_way"]`.

  `deliverInvitation` renders as now, then calls `handOverEmail` with the invitation's venue and the key
  `venue-team-invitation:<id>`, and goes by `emailRoute` of that key. Direct: today's answers from today's
  send (`not_configured` when no delivery is configured, else `sent` or `not_sent`). List: an answer of false
  is `not_sent`; otherwise it reads `readSendOutcome` after each of 100, 200, 400, 800, 1,500 and 2,000 ms,
  stopping at the first answer that is not `on_its_way`, and returns that answer (no send with that key is
  `not_sent`). It still never throws.

  The page's line for `on_its_way`, in full: "Access is recorded for **<address>**. The invitation email is on
  its way and is still being tried. They join by signing up with that address." Its tone is `settled`, and the
  sign-up link is offered as it is for an email that did not go.

  A page loaded before this release cannot read `on_its_way`: it shows its own failure line although access
  was recorded. So the switch is set to `on` no sooner than a day after this pull request is live (Task 18).

- [ ] **Step 1: Write the failing tests.** API, with the switch `on`: a worker and an accepting stand-in answer
  `sent`; a stand-in that hangs answers `on_its_way` within six seconds and the send is `queued`; a refused
  message answers `not_sent`; no provider key answers `not_configured`. At `team` the invitation takes today's
  path. Page: the new line, read out through the existing status region.
- [ ] **Step 2: Run the files.** Expected: FAIL.
- [ ] **Step 3: Implement.** `OUTCOME_REASON` keeps its two entries (its key type now leaves out `on_its_way`
  as well as `sent`); the new line is its own branch.
- [ ] **Step 4: Run the files, the types package's build, and both packages' typecheck.** Expected: PASS.
- [ ] **Step 5: Look at the four outcomes in a browser** at 1366x641 and 1920x953, keep the captures for the
  pull request, and commit.

### Task 17: No route reaches the provider; the notes; the whole check

**Files:**
- Create: `packages/api/src/__tests__/email-provider-boundary.test.ts`
- Modify: `docs/engineering/the-job-list.md`, `docs/state/tasks.md` (the T-702 row), the day's
  `docs/sessions/` log

- [ ] **Step 1: Write the boundary test,** which reads every non-test `.ts` file under `packages/api/src`:

```ts
it("imports the provider's library in services/email.ts and nowhere else", …);
it("imports sendEmailAsync only in services/email-outbox.ts", …);
it("imports sendEmail only in services/email-outbox.ts, services/hold-reminders.ts and services/requests.ts", …);
it("imports nothing from services/email-provider.ts under routes/ or ws/", …);
```

  Run it. Expected: PASS after Tasks 14 to 16; if it fails, a sender was missed.
- [ ] **Step 2: Write the notes.** In `the-job-list.md`: a section "Email on the list" (the states, the key and
  its epoch, the time limits, what each of the provider's answers does, the note that it may have gone, when a
  send's words are removed, the switch and its three positions, the two doors, what Try again does to an
  email, and the way back). Bring "Before the next stage" in line: what this plan settled goes; what it did
  not stays, which is the repeating-kind item, the hand-built test tables, and of "the sends" the three things
  this plan's header names. Update "Read `/health/worker`", "Alerts" and "Not yet proved". The T-702 row and
  the session log say what merged and what is not yet proved. Check every link and every path named.
- [ ] **Step 3: The whole check on the branch.** `pnpm --filter @omnitwin/types build`, then for the API
  `typecheck`, `lint` and `test`; for the web `typecheck`, `lint` and the two pages' tests. Expected: all pass,
  and the required-suites check names every suite this plan added. Commit, and open pull request 6 as a draft.
- [ ] **Step 4: Every pull request of this plan states:** what it changes in production when merged (the table
  under The order); what was tested and on what; what was not; that no table changes; and how to undo it. Send
  each tested head to the merge coordinator and the release lead. Do not push again. Do not merge.

---

## Part 5: the owner's steps

### Task 18: The rehearsal against the provider itself, then the switch

No code. Each step is the owner's decision, in this order.

- [ ] **Step 1 (the owner): the rehearsal.** Any time after pull request 3 has merged. With a rehearsal
  account's key and sender in the environment, run `rehearse-email-provider.ts` once and keep its record (it
  holds no key) in the day's session log. It is expected to pass: it confirms, against the provider itself,
  what the provider's documentation says (decision 2). If case 3 fails, stop here: pull request 2 is reverted,
  and decision 3's rule is designed and reviewed, for both paths, before any switch.
- [ ] **Step 2 (the owner): switch the worker on,** by the five steps of `the-job-list.md`. Email cannot move
  before the list runs in production.
- [ ] **Step 3 (the owner): the alert rule.** Dead jobs are one group for each kind (decision 11), so a rule
  that tells a person only about a new issue would tell them about the first email Not sent and no later one.
  Before the switch, the rule for `job.dead` notifies on every event, or at least once an hour while events
  arrive. Check it with one alert raised on purpose.
- [ ] **Step 4 (the owner, with the release lead): set `EMAIL_THROUGH_LIST=team`.** After the restart and the
  next enquiry or plan review: its notice to the team arrives once; Stuck work lists no email; the next
  morning the daily check found nothing stuck.
- [ ] **Step 5 (the owner, with the release lead): set `EMAIL_THROUGH_LIST=on`,** no sooner than a day after
  pull request 6 is live (Task 16). After the restart: invite an address the owner controls and see "sent" on
  the page and one email arrive; Stuck work lists no email; the next morning the daily check found nothing
  stuck.

## The way back

Set `EMAIL_THROUGH_LIST` back to `team`, or unset it, and restart. Every sender it covered takes today's path
again, and the worker finishes what is already queued; a replay through today's path of a key the list holds
sends nothing. If the worker itself is at fault, `send-queued-email.ts` (Task 12) sends what is queued without
it, with the same keys; a send it could not send is on Stuck work when the worker next runs. Turn the switch
off before the worker, and before rolling back to a release that does not know `email.send`: such a release
leaves queued sends waiting, and the daily check reports them. Pull request 2 is undone by reverting it: today's
path then sends no key, as now. Nothing needs to be dropped.

## What comes after this plan

- **Plan 3:** the escalation wake and the clean-up passes as kinds. The escalation's email moves then: written
  in its claim's own transaction, by a kind that reads the request again before it sends. It brings a send's
  link to an event, and with it the erasure of sends linked to an event.
- **The hold-reminder pass** moves with its own piece, as a daily kind.
- **After the switch has been `on` for a time the owner agrees:** remove `sendEmailAsync`, the direct branch of
  the two doors and the switch; then today's in-request retries, once hold reminders and the escalation have
  moved. The two suites that build their own tables (`__tests__/fixtures/public-enquiry-postgres.sql` and
  `onboarding-postgres.sql`) have neither `jobs` nor `email_sends`: they need both before the direct branch
  goes.
- **The provider's notices** (delivered, bounced, marked as spam) arrive with mail in, in the spec's stage 3;
  the states exist already.
- **Still open from the engineering note's list:** how long a send's row is kept, the Close note's place in
  erasure, and a venue with sends. Two more of this plan's own: a Not sent send keeps its words for as long as
  its job stays dead, with no limit; and a send with no enquiry link (a plan review's, an invitation's) is not
  reached by an erasure, as today. They belong with the keeping-and-deleting piece.
- The spec's "done when" has two halves. With this plan an email travels through the list once, with two
  servers in the tests; the watched rehearsal of a reminder comes with the reminders' own piece, and a reply
  landing on its event with stage 3.
