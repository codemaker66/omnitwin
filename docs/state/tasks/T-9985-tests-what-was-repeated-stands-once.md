# T-9985: what several test files repeated stands once

- Status: In review, in the pull request that adds this file.
- Impact: 1. Effort: small. Dependencies: none. Tests only: what the site and the API do stays the same; no migration, no setting. The API is built and started anew after the landing, with the same
  program.
- Source: the reading of the whole code from 24 to 26 December 2026, which named the same lines written several times as one kind of thing to take out. The owner said yes on 28 December to taking out, in
  small steps, what it proved is not needed, with the site looking and working the same.

## What changed: 1,330 lines net, in 20 files

2,021 lines go and 691 come. 17 test files change and three small helper files are new.

| Where | What was repeated | Where it stands now | Lines net |
| --- | --- | --- | --- |
| `packages/types`: `configuration`, `space`, `venue`, `booking` | a whole valid record in each case, to change one field of it; cases that differ in one value | a function at the top of each file fills in the valid rest; rows of a table, each with the title it had | 881 |
| `packages/api`: `uploads` | the same request, written out field by field 22 times | one function; each case says who asks and what it changes, and seven requests that differ in kind stay written out | 120 |
| `packages/api`: `escalation-scheduler-context`, `escalation-sweep-failure`, `jobs-sentry-scope-postgres`, `sentry-timing-records`, `web-vitals-tracing`, `sentry-capture-path` | a small stand-in for the service that takes the error reports, and the reading of its envelopes | `helpers/sentry-ingest.ts` | 114 |
| `packages/web`: `day-board-css`, `guest-paper-css` | a reader that takes a style sheet apart into its rules | `test/stylesheet-rules.ts` | 44 |
| `packages/web/e2e`: `twin-tour`, `twin-tour-responsive`, `twin-visual`, `twin-walk` | the answers to the page's requests for the tour's files, a viewpoint of a made-up plan, the list of errors, the check of the page's width | `support/twin-bundle.ts` | 171 |

## The rules it keeps

- No case goes and none is skipped; every case has the title it had. A table has one case for each value.
- What a case is about stands in the case: the field, its value and the answer. The shared function fills in the rest.
- No expected value is worked out, and none is taken from the product where it was typed out before. A number repeated on purpose stays typed.
- No product file changes, and no product file imports a helper.

## How it was shown that every case asks the same

- The old and the new form of each file ran side by side on one machine with the same product code: 13 files with 387 cases, and the tour's four browser files with 52. Every case is green in both forms and has the same title. In `configuration`, `space` and `venue` they stand in another order, because a table gathers them.
- Then 41 mistakes were planted in the product, one at a time. 40 are noticed by both forms, each time by the same cases. One is noticed by neither: it takes one step out of the cleaning of an error report, and the library's own filter still holds. `observability-redact.test.ts` asks that step by itself.
- What the cases hand over was compared too. `uploads` sends the same 28 requests in both forms. The four files of shared types ask the same values and expect the same answers, but for the two fillers named below.
- Somebody who had not made the change compared old and new with tools of their own, and found nothing else.

## What differs, all of it in what no case asks

- Two fillers in `booking` that no case asks about: in the case with a booking and a phase, the booking has another id and another day (16 September, 12:00 to 16:00, for 18 September, 18:00 to 23:00); in the case with an empty title, a check's text is "All gaps covered." for "Checked".
- Three things are asked more strictly. Six cases in `booking` also ask that a field an older server leaves out is really absent. The cases about defaults and extra keys fail when the record is refused, where they used to skip their checks. `uploads` asks once that an answer is none of 400, 401 and 403, where it asked three times.
- Words in a failure: `twin-walk` says "the tour" for "the twin" when the page is too wide, and both style-sheet files say "the stylesheet" when braces don't match.
- The stand-in for the report service closes at once when it was never opened; two old copies would have waited for ever. The proxy settings are emptied a moment earlier. In `web-vitals-tracing` a report without a name counts as an empty name, where it was left out.
- `guest-paper-css` reads a selector with its white space drawn together, as `day-board-css` did. No selector of that sheet changes by it.
- Some comments and headings are gone, and the long story of one rule about other hosts is short now.
- Resting on reading alone: two lines of the tour's list of errors, for a request that fails and for one to another host. Its lines for an error in the console and for one that is thrown were shown by a planted mistake each.

## Left as it was, and why

- `SetupKeptWords` and `OnboardingView`, two files about signing up a venue: their cases ask words and states that a shared record would have held.
- `phase-layout-snapshot-postgres`, the layout suite with the database: most of what it repeats belongs to today's planner, which leaves once the new one can do its work.
- The guards that read the API's own source, and the stand-ins for a page's sound: waiting changes touch the files that the shared lines would come from.
- `guest-list-css`: its reader of a style sheet works in another way.
- `twin-performance.spec.ts`: its bytes are pinned for the check on a real graphics card, so it keeps its own copy.
- Two places where the finding would have taken a case away: the headings of three README files, and names of columns written out again.

## Checked

- `bash scripts/check.sh` on a Linux machine: lint, types and the tests the change touches, every check passed. The browser tests' own types too.
- The side-by-side runs and the planted mistakes ran on the same kind of machine; the suite with the database had its own throwaway PostgreSQL. CI runs the rest on the request.

Going back: a plain revert. To see a file as it was: `git show <the commit before this one>:<path>`.
