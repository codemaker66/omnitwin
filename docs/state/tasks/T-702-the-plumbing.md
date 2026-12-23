# T-702: the plumbing: a list in the database of jobs and sends still to do

- Status: in-progress. Stage 1, the job list, merged on 7 December 2026 (#437) and is live with its worker switched off. The plan for email through the list merged on 9 December 2026 (#565). Its first pull request (#675), which readies the list for email, stands on master as of 23 December 2026 and is in review. Stages 2 to 4 are not started.
- Impact: 5. Effort: TBD. Dependencies: T-665.
- Source: the owner's decision of 13 November 2026 to build the plumbing, and the owner's approval of its design the same day. The task's row in `docs/state/tasks.md` holds its history up to 9 December 2026; nothing new is added there.

## Where things are

- The design: [the plumbing](../../superpowers/specs/2026-11-13-the-plumbing-design.md).
- How the list works, for whoever adds a kind or is on call: [the job list](../../engineering/the-job-list.md).
- The plan for email: [email through the list](../../superpowers/plans/2026-12-09-email-through-the-list.md), eighteen tasks in six pull requests.

## Email through the list, pull request by pull request

| Pull request | Tasks of the plan | State on 23 December 2026 |
|---|---|---|
| 1. What the list owes first (#675) | 1 to 4 | Built, each task reviewed, then the whole branch; joined with master and read against it on 23 December; in review |
| 2. Today's path gives the provider the key | 5, 6 | Not started |
| 3. The provider by a plain request, and the rehearsal's script | 7 | Not started |
| 4. The outbox and the kind | 8 to 13 | Not started |
| 5. Senders move | 14, 15 | Not started |
| 6. The invitation, the boundary, the notes | 16, 17 | Not started |

Task 18 is the owner's: the rehearsal against the provider, the worker, the alert rule, then the email switch. Each step that reads or changes production needs the owner's yes at that moment.

## Sending an email from other work, before the list sends

Decided on 19 December 2026, because other tasks now need to send email from the product.

- New code does not call `queueEmail` until the list sends in production. A send written to the list while the worker is off waits, and nobody is told.
- New code calls the plan's two doors, `withEmailOutbox` and `handOverEmail` (Task 10). Until the switch is set they take today's path, so a send through them is what a send is today: tried a few times within seconds, and lost if the server stops between the commit and the send. When the switch is set, the same calls write the send with the work that causes it, with no change to the caller.
- So the doors' today's-path half is built as a small pull request of its own, ahead of pull request 2. The list's half follows in pull request 4.
- Work that cannot accept today's guarantees for a send (one that must not be lost, or must not go twice) waits for the list, or shows the person the outcome, as the team invitation does.

## Decisions since the plan merged

- 10 December 2026, in pull request 1: the public `/health/worker` body does not say when the worker last finished a pass, which the design's section 5.7 names; and a handler's statement that failed with no code from the server has words of its own. Both are in the plan as decisions 18 and 19.
- 10 December 2026: each pull request corrects the sentences of the engineering note that its own change makes false. That is not left to the plan's last task.
- 19 December 2026: master changed on 9 December (#559, T-798) what a stored enquiry and a plan review do when their email cannot be prepared, or the venue's name cannot be read. That overlaps Tasks 14 and 15 of the plan, which were read against an older master. Both are read again against master before they are built.

## Pull request 1 joined with master, 23 December 2026

Two weeks of master (230 commits) were read against what this pull request leans on. Only `packages/api/src/index.ts` had changed on both sides, in different places. What met it, and what was done:

- **The inventory of pool work after a commit** (`pool-work-after-a-commit.test.ts`, new on master) named a call in `abandonDeadJob` that this pull request had moved inside its transaction. Git saw no conflict, and the test failed on the plain join. The line is gone from the inventory.
- **A stray rejection no longer ends the server** (T-986). The note and two comments in the worker said that it does; they now say what a kind's author still loses by one.
- **A request refused for want of a database connection** (503, new on master) ends "Try again in a moment.", which on Stuck work is the name of the button that runs the job. The page words that refusal itself.
- **The rule for a save that may have been stored** now has a file of its own (`lib/may-have-landed.ts`). The page asks it, so a request that timed out on the way (408) counts as no answer. It had read as a refusal.
- **The rate limits** moved out of the server's start (T-963). `/health/worker` is still among the routes they leave free.

The refusals were then held against every state they can arrive in, on the page, which is where they are read:

- `JOB_BUSY` said that something else was changing the job. That is false when the server ended a statement that ran too long, and its "Try again" named the wrong button beside a refused Close. It now says that the server could not finish in time and that nothing was changed.
- A job that gave up again between the press and the read after it was said to be back on the list. It has words of its own.
- "Someone has already closed this job." could be told to the person who closed it, by a press whose answer they never saw. The words name nobody.
- An answer that never came, or that the server failed on, was shown as a network or server error, as if nothing had been done. The page now says that the server did not say, and what the list showed when it was read afterwards.
- What stands under a job's row did not wrap, so a sentence ran off a phone's screen. It wraps, keeps to the part of the table that shows, and stands clear of the buttons above it.

A lost claim's alert stays grouped by its job, as before. No test said so: a planted fault that grouped it by the kind passed them all. One says so now.

Left as they are: `JOB_KIND_UNREADABLE` says that this server can no longer run a kind, which would be wrong for the minutes in which an older server answers for a kind only the newer one has. The rule that the code which reads a new shape goes out before the code that writes it keeps such a job from being on the list by then. And the page sets no time limit of its own on an action.

Checked on 23 December 2026, joined with master's `5b3ac80d4`, in hosted run 51397687470: the 142 API cases and 88 page cases in the files this pull request adds or edits, and every other test file that reaches a changed API or web module, on a throwaway PostgreSQL where a file needs one. The 118 API files that read only the shared types were left to the pull request's own checks. The 142 and the 88 also ran ten times beside three busy processes, with no failure. 39 planted faults, one decision each, were all caught. In Chromium, against a stand-in server, the page was looked at on a phone's and a desk's screen with no answer, with `JOB_BUSY` and with a 503, and while the server worked.

An independent reading of the whole pull request found nothing serious. Its follow-ups, all to be done before the worker is switched on, since until then Stuck work lists no job:

- The list read again and the self-test still show a 503 for want of a connection in the server's own words, which end "Try again in a moment.". The page words that refusal itself only for its two row actions.
- Stuck work does not say why a worker is unwell when a handler is stuck or a wake was missed. Both are only in the answer of `GET /admin/jobs/stuck`.
- "If the job is still listed in a moment, do it again": the page reads the list after an action and not on a timer, so the job goes on looking listed until the page is opened again. And with more than 200 stuck jobs, one that has left the newest 200 is said to be no longer stuck.
- No test reads the style rules that keep the words under a job on a phone's screen; the browser run that showed them was made by hand.
- The list of what is cleared by hand when a person is erased (`docs/operations/erasure-requests.md`) does not name the note of a Close.

## Not yet proved

- The worker has not run in production. The engineering note's steps to switch it on are the owner's.
- `JOB_BUSY`, the answer when something else holds a stuck job, rests on production's database driver passing the server's code with its severity. That was read in the driver's source, not run against production's pooled connection. The note's switch-on steps include the check.
- That a refused first try does not use up the provider's key. The provider's documentation says so; the owner's rehearsal confirms it before the email switch.
