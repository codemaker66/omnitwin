# T-1145: the shared types and their tests, without what is said or asked twice

- Status: In review, in the pull request that adds this file.
- Impact: 1. Effort: small. Dependencies: none. No change to what the site shows or does, no migration, no setting. One address of the API,
  `GET /calendar/layout-timeline`, no longer takes a form that no page sends.
- Source: the reading of the whole code from 24 to 26 December 2026, a later step after T-1131. The owner said yes on 28 December to taking out what it proved
  is not needed, in small steps, with the site looking and working the same.

## What went: 1,058 lines, in 64 files

Counted net: 1,167 lines out, 109 written in their place. Of the 1,058, 855 are lines of tests, and 910 stand in `packages/types`; the rest is the
timeline's route, its reader in the website, and their tests.

1. `ed19fe0b386`, 848 lines. **Nothing that runs is different**: the five product files in it lose comments and types only. Cases and lines of tests that
   another case asks at least as strictly, that ask the library or the compiler instead of our own words, or that compare a constant with itself; a second
   staff sign-in in tests of the cockpit's bottom bar; the types `DiaryCommandKind` and `SuggestedCompetitor`; banners.
2. `b2521bd31d7`, 37 lines. Code that nobody calls: `sentencesOf`, `ROTA_DAY_MS`, a passed-on name in `furniture.ts`.
3. `beb116f7c23`, 36 lines. Checks and labels said twice: the labels of two digests, the check for a known room of Trades Hall, a check for an empty list, two
   refusals that another refusal always joins, a second pattern in the test settings. One case is new: the refusal that stays for a file made by a
   processing step, which no test had asked before.
4. `3d2668eb756`, 137 lines. The free from and to range of a room's timeline, with its half of the answer, of the page's hook and of the tests.

Three checks moved, because their old place went: a room's name to `space.test.ts`, the imports of the event name's module to `enquiry-module-imports.test.ts`,
and how a sentence of a draft ends into a case that asks the filter itself.

## What an older stored record still gives

A name that an older stored plan, sheet or draft holds stays readable. Every place of this step that touches a schema or reads stored things:

| Place | What passes through it | Shown |
| --- | --- | --- |
| `omnitwin-foundry.ts`, one refusal fewer | stored manifests of scans | The Grand Hall's manifest of 19 July (310 files) gives the same value. 3,100 changed copies, 2,790 of them refused before: the same verdict and the same value each time. |
| `runtime-composition-decision.ts`, one refusal fewer | stored decisions which pieces of a scan are shown | The decision of the tests gives the same value; 3,150 changed copies, 3,120 of them refused before: the same verdict and value each time. |
| `capture-control.ts`, the room check of `asset-version.ts` | stored records of capture control | The Reception Room's report of 16 June gives the same value; 39 pairs of venue and room give the same answer with the same words. |
| `omnitwin-foundry-intake-admission.ts`, two labels | digests of reviews and results that are stored | The labels are the same letters, so a stored digest is worked out as before. |
| `event-sheet-rendering.ts` | the access needs of an event, from its stored details | 360 sets of needs: the same callouts. The schema that reads the details is not touched. |
| `competitor-watch.ts`, a type | nothing stored: ten suggestions in the code | The same ten. |
| `room-layout-timeline.ts` | nothing stored: the request and the answer are made and read at once | A day and a week give the same value as before. |

No list of stored words loses or gains a word.

## The timeline's free range

The request had two forms since the first day: a day or a week with a date, or any range of up to eight days. The website's one caller has sent the first form
since its first version of 1 September. Now the second is refused like any other wrong request, and the tests of the route ask it. The answer's outer `from` and `to` stay, although they repeat the
inner ones: today's page demands them, the API goes live some minutes before the website, and a tab can stay open for days.

## Left in, and why

Of the 82 places that the reading named, 46 went whole and 14 in part. Nine wait, because what becomes of their whole files is a question of its
own. 13 stay:

- Three are out of date or wrong: helpers that have a caller by now or are used on a branch that is being built (`diarySpeaksForEvent`, `isEndedEventStatus`,
  `isPipelineEventStatus`, `isOpenOpportunityStage`), and the outer range of the timeline's answer.
- One is about a stock adjustment that arrives twice. The page can send it twice, after a lost answer, so the code for the second time stays.
- Four touch what this work leaves alone: an access rule, the register of scan releases, the guard that keeps private links out of the logs, and limits.
- Four hold a rule through a test that nothing else holds: the public calendar never calls a day "free", a turned corner is right to the last
  bit, the six words of a bill stand together in one place, and the drawn floors are checked with a stricter geometry than the product's own.
- One needs its comment written anew. This step only takes out.

In the 14 that went in part, what stays is named in the review: the refusals without which nobody would notice that a list takes any word, the three numbers of
days in `booking.ts`, the round trip of a booking's states, a promise about people's food needs, and the reason why a confirmed booking never goes back to a
hold.

## Test cases

| Test files changed here | Cases before | After |
| --- | --- | --- |
| `packages/types`, 41 files | 2,499 | 2,367 |
| `packages/web`, 3 files | 151 | 148 |
| `packages/api`, one file | 13 | 13 |

The suite `phase-layout-snapshot-postgres.test.ts` changes in two requests and one expected range and keeps its cases.

Counted from the test runner's own result, every row of a table as a case. The 13 of the API's file before are read from its text.

## Checked

THE CHECKS ARE STILL TO COME

It lands as one commit; going back is a plain revert of that one.
