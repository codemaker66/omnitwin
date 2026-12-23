# 23 · The house behind the room: every finding fixed, every job finished

Written Saturday 19 December 2026, at the founder's request for a goal he can
run. Task **T-924** (an umbrella: each slice takes its own number, pull request
and record file from the merges chat). Status: running since 19 December 2026.
Written against origin/master `7edffc10f`.

That day the founder gave one direction to two chats: fix everything that has
been found, build the rest of the events platform on top of the Studio planner,
and do it as fast as sound work allows.
Goal 22 (`22-the-platform-on-studio.md`, T-923) makes Studio the planner, joins
it to the platform and fixes the planner's own findings. This goal is everything
behind that join. He asked for the platform from the start; the December review
spent its weight on finding, and this goal turns that round. It finds nothing
new on purpose. It fixes, builds and ships.

## The /goal block

```text
/goal Read goals/23-the-house-behind-the-room.md, then deliver it end to end under AGENTS.md and .claude/conventions/shipping-changes.md, as task T-924. Outcome: every finding of the December review is fixed or closed, and every everyday job of a venue office finishes inside Venviewer, so that the Studio planner (goal 22) has a whole platform behind it: one a venue team runs a booking on from the first call to the close of the night.
Work in this order and ship as you go: (1) land the fixes that are already built; (2) fix every remaining finding, worst harm first (lost work, wrong money, privacy, a blocked job, wrong information, friction, polish), in batches by area and not one pull request per finding; (3) build the missing admin and back-end jobs until all twenty everyday jobs finish inside the product at or under their targets; (4) bring every staff page to the house standard. Run independent slices side by side in separate worktrees cut from origin/master, never the shared checkout.
The bar for anything a person sees is .claude/conventions/product-experience.md: make everyone's life easier. Nothing may look like hard work or daunt someone who uses it eight hours a day. People should feel capable and productive because the tool is finished, calm and clear. Encouragement lives in design and colour, never in praise copy. The founder judges the look, from real frames.
Goal 22 owns the plan up to and including its frozen snapshot: Studio, the bridge to it, the routes and types a plan is stored, sent, locked and frozen through, and every screen inside the planner. This goal owns everything that uses a snapshot or an event. Build no second bridge, change none of those routes or types, build no screen inside the planner and touch none of Studio's files. A desk calls goal 22's routes and never writes a plan itself. Before anything a plan passes through, read the shared log goal 22 keeps with Codex and write there what you are about to touch.
Two tracks: full proof (a failing-first test, planted faults, an independent review) for anything that can lose, expose or misreport someone's work or money; themed batches with proof in proportion for the rest. Never merge your own work: PASSED before every merge, then deploy and check the changed flow live. Nothing private goes into the public repository. No test runs against production data. Real money, messages to real people and deletions of real records need the founder's yes. Start no new whole-repository reading. Ask the founder only by button and only what blocks, and keep working on everything else meanwhile.
Done when the scoreboard command has been run and its output printed in this conversation with every line met: (1) FIX: 0 findings open, each one fixed and checked live, ruled out with its reason, taken by goal 22 with its lead's acknowledgement, or named on the founder's list; (2) JOBS: 20 of 20 journeys passing inside their targets; (3) STANDARD: the page walk finds no staff page failing contrast, with text under 12 px or without a visible focus ring; (4) the production route pass is green on the deployed commit. Until then keep working, taking the next unmet line. If every unmet line waits on a button already put to the founder, print the scoreboard, say what waits, and stop. Print the scoreboard at the end of every slice.
```

The block can be pasted again in a new chat at any time: the scoreboard says
which line is next.

## Where the two goals meet

They meet at a plan's frozen snapshot. Goal 22 owns the plan up to and
including that snapshot. This goal owns everything that uses a snapshot or an
event. Both goal files say so in the same words.

| Thing | Owner |
|---|---|
| Studio and everything in it | Codex |
| The plan up to and including its frozen snapshot: Studio as the planner, the bridge and its contract, the plan records in the shared types, the placed-object and configuration routes, plan codes, sending a plan, locking and freezing it, every screen inside the planner, the planner's own findings (T-817), the cut-over | Goal 22 (T-923) |
| Everything that uses a snapshot or an event: the enquiries and staff desks; prices, quotes, proposals and deposits; the Diary and the Day Board; the hallkeeper's sheet and its compiler; event-day tools; guest records; stock records; people; sending documents; keeping and deleting; the house standard on staff pages; the December review's findings outside the planner | This goal (T-924) |
| The December review's findings in the planner's folders, or in the routes and types a plan passes through | Passed to goal 22 as one list (slice S0). Fixes already built still land |
| The shared types package | Plan records are goal 22's, the rest this goal's. A change to a file both use is announced in the shared log first |
| The shared log with Codex | Goal 22 keeps one. This goal writes there before touching anything a plan passes through, and keeps no second log |

The two goals meet at three written things: the snapshot's schema; a set of
real Studio plans kept as fixtures, which the sheet and the prices built here
are tested against; and the address by which a desk opens a plan in the room. A
desk's buttons call goal 22's routes. A desk never writes a plan itself. The
planner shows stock limits and a room's booked time by reading this goal's
records.

Goal 22's four job scripts cross the line. The organiser's and the returning
client's are goal 22's end to end. The desk and sheet legs of the venue
professional's and the hallkeeper's are built here. The staff session with
venue people is one session for both goals.

## Where we are (measured 19 December 2026)

**The findings.** The December review read 51 areas of the code and recorded
1,985 findings. Their state:

| State | Findings |
|---|---:|
| Fixed and live | 72 |
| Partly fixed and live | 12 |
| Fix in review (8 open pull requests) | 47 |
| Fix built, no pull request yet | 49 |
| Confirmed, waiting | 1,354 |
| Reported by one reader, not yet double-checked | 451 |

| Harm | All | Fixed or partly | In review | Built | Confirmed, waiting | Not double-checked |
|---|---:|---:|---:|---:|---:|---:|
| Lost work | 180 | 35 | 12 | 4 | 123 | 6 |
| Wrong money | 44 | 3 | 0 | 0 | 41 | 0 |
| Privacy | 83 | 9 | 0 | 0 | 67 | 7 |
| A blocked job | 212 | 9 | 7 | 5 | 145 | 46 |
| Wrong information | 642 | 15 | 22 | 7 | 347 | 251 |
| Friction | 418 | 6 | 3 | 16 | 296 | 97 |
| Polish | 373 | 2 | 3 | 15 | 310 | 43 |
| Other | 33 | 5 | 0 | 2 | 25 | 1 |

By rating after checks: 13 critical (7 fixed, 5 in review, 1 not double-checked),
178 high, 593 medium, 1,191 low, 10 unrated. By kind: 1,241 broken,
386 inconsistent, 117 inefficient, 133 no longer needed, 108 other.

Three facts shape the order of work:

- Over 300 open findings sit in the present planner's own folders (its editor,
  chrome, HUD, scene and floor code). Studio replaces part of that code and its
  2D side is built from another part, so these are not fixed here by folder.
  They go to goal 22 as one list. Any of them that harms a person on the live
  planner today (work lost, another person's details shown, a safety claim
  misstated) is marked on the list and fixed in the present planner at once, on
  the full-proof track, by goal 22. It does not wait for the cut-over. If goal
  22 has no chat when the list is written, the marked rows go straight to the
  lane that holds the present planner's fixes (T-817), and goal 22 takes them
  over when it starts. The rows that are not marked wait for goal 22's
  acknowledgement.
- Five are filed against things that are not files of this repository (the
  review's own test lab, a dependency's code, the database project). They are
  fixed in place or closed, with no pull request. The first count put about 160
  here; the scoreboard's first run showed those to be ordinary files of the
  repository recorded under another folder's name, and they are fixed with the
  rest.
- Unchecked ratings run high. When 200 serious first-reader claims were checked
  on 16 December, 28 were not defects or were already repaired, and none of the
  105 first rated critical stayed critical. A finding that has not been
  double-checked is checked against current master before anyone fixes it.

**What is live.** Sixteen fixes from the review are in the live build: pull
requests 539, 541, 557, 559, 568, 581, 604, 620, 621, 631, 632, 638, 641, 648,
659 and 661. Open and in review: 618, 625, 630, 643, 645, 649, 660 and 665. About
ten more fixes are built on branches with no pull request.

**The jobs.** The November plan (the replacement-map design of 18 October and
its second edition, ledger rows T-702 to T-720) names twenty everyday jobs of a
venue office and a target for each, counted in clicks and typed fields. On
13 November, 8 could be finished inside the product, 7 partly and 5 not at all.
A person cannot log a phone enquiry, record a deposit, raise an invoice or close
out an event. Every personal send is pasted into the person's own email. One
occasion lives as six records. Slice S0 reads the twenty again on current master.

**The staff pages.** The December page walk (89 pages at four sizes) found
5 pages that fail contrast and 46 with text under 12 px.

## Decided

- **D1. The plan is goal 22's, up to and including its frozen snapshot.** This
  goal builds no bridge, changes no route or type a plan is stored, sent, locked
  or frozen through, builds no screen inside the planner and touches no Studio
  file. It asks, in the shared log.
- **D2. Fix by harm, build by job.** The order of fixes is the harm a person
  meets. The order of building is the November plan's, measured by the twenty
  jobs. The two run side by side from the first day.
- **D3. Two tracks.** Anything that can lose, expose or misreport someone's work
  or money gets full proof: a failing-first test, planted faults and an
  independent review. Everything else ships in themed batches, by desk or by
  job, with proof in proportion: a regression test for each behaviour, the
  normal gates, one browser pass at desk and phone sizes and one independent
  read of the batch. This is the founder's decision of 19 December for planner
  fixes (goal 22, D7), applied here to the same end.
- **D4. Landing is one at a time, after PASSED.** Building runs in several
  lanes. Batches are shaped so the release lead can review each one quickly,
  and never split to avoid a review a change should have.
- **D5. No new finding phase.** A defect met while building is recorded as a
  finding and fixed in its band. Nobody reads the whole repository again.
- **D6. Lanes with work in flight are finished with their owners.** The
  December review's chat lands its own open pull requests and branches. The
  spine (T-704), the plumbing (T-702) and the hallkeeper's sheet (T-696) have
  pull requests or unpushed work: their owners land it or hand it over in
  writing. Nothing is redone.
- **D7. Nothing daunts.** Each new surface starts from the person's next step,
  shows one clear action in the same place, says the real consequence before
  acting and uses plain factual words. It is built to the house reference (the
  Enquiries desk) and shown to the founder as real frames. He is asked once, by
  button, and building continues on everything his answer does not touch.

## Slices

Each is shippable alone. S0 comes first. After it the F slices and the J
slices run side by side, each lane in its own worktree with its own files.

| | Slice | Done when |
|---|---|---|
| S0 | **Stand up.** The record file and a worktree. The scoreboard command (below). The twenty jobs read again on current master. The planner findings written as one list for goal 22: one row for each distinct problem, with its file, line, harm, state and this goal's own id for it, and a mark on any that harms a person on the live planner today. The lanes told what changes for them, in the founder's own words. H1 asked. | The scoreboard prints the tables above before any state changes (a difference is explained in the record, never adjusted to fit); the list is where goal 22's run sheet expects it, and every marked row has an owner who has been told. |
| F1 | **Land what is already built.** The review's eight open pull requests and its built branches cover 96 findings. Each built repair is pushed once, reviewed, merged and read on the live site. | Each is merged and read live, or closed with its reason. |
| F2 | **Lost work, wrong money, privacy** (full proof). Platform code first. A finding never double-checked is checked on master before it is fixed. | No finding in these three bands is open outside the founder's list. |
| F3 | **A blocked job and wrong information.** Themed batches by desk. | The same, for these two bands. |
| F4 | **Friction, polish, inefficient, no longer needed.** Themed batches by desk and by package. Dead code leaves with the proof that nothing reads it. | The scoreboard's FIX line is met. |
| J1 | **The plumbing.** A list in the database of jobs and sends still to do, so reminders, sends, payments and deletions happen later, exactly once, and survive a restart. Mail out in the venue's name and mail in, to the edge of H3. | A reminder goes out once with two servers running; a reply lands on its event (on a test domain until H3). |
| J2 | **The spine and the event page.** Proposals, agreements and payments tied to their event. One page per event that grows with it, and the Events list. An owner on every enquiry and event. Numbers shown with their sources, never 0 as a fact. | A check that runs on every change finds no live proposal, agreement or deposit request without its event; from any part of an occasion one step shows the rest. |
| J3 | **Enquiries and people.** A phone or walk-in enquiry from one sentence. The reply drafted with the date checked and the price from the rate list. The People list and a person's page with one timeline. A call or note from anywhere. Last year's event as this year's draft. | Jobs 1, 2, 10, 11 and 18 pass. |
| J4 | **The Diary's whole book.** Series for regular hirers, rooms sold together, set-up and breakdown, lapsing holds with the next in line told, reminders on. The old diary's forward dates brought in, to the edge of H4. | Jobs 3, 4, 5 and 16 pass; a real term of weekly bookings is entered once. |
| J5 | **The yes that confirms.** A yes given by phone, the client's signature, a deposit by card, by bank or recorded by hand (test mode until H5), and one tap by a named person that confirms the date. | Jobs 7, 8 and 9 pass: accept, sign, pay, one tap, and nobody re-types anything. |
| J6 | **Send from here.** The proposal, agreement, deposit request and supplier's pass sent from the product in the venue's name, with the exact words shown first. Replies land on the event. (Sending a plan to the venue is goal 22's.) | Jobs 6 and 15 pass with no pasted link. |
| J7 | **One number and the sheet's lines.** Guaranteed, expected and set-for numbers for each part of the day, each read by the thing that needs it. Menus, drinks, equipment and timings. A line changed without opening the planner. Old copies say superseded. | Jobs 12, 13 and 17 pass. |
| J8 | **Money right and closing the building.** VAT by line, discounts, the balance and instalments, invoices and credit notes, a damage deposit and its return. A guided close of the building with the hallkeeper's facts. | Jobs 19 and 20 pass (test mode until H5 and H6). |
| J9 | **The places, Today, keeping and deleting.** Each role lands on its own desk. Today as one honest list. One person erased or exported on request, on a disposable copy until H6. | A first-click test passes on the built product; one erasure is carried out. |
| H | **The house standard.** Every staff page brought to the house reference: contrast, no text under 12 px, a visible focus ring, one clear next step in the same place, reduced motion, the shared Activity component for any wait. | The scoreboard's STANDARD line is met. |

Job 14, approving a plan, runs in the room. Its journey is goal 22's and is
counted here from goal 22's scorecard.

## The scoreboard (done when)

S0 builds one command that prints these four lines, each met or not met with
its evidence, and a last line `RESULT: DONE` or `RESULT: NOT DONE`.

1. **FIX.** 0 findings open. A finding is closed only as: fixed and checked
   live (its pull request merged and inside the commit the live site reports),
   ruled out (with the reason and who checked), taken by goal 22 (on the list
   its lead acknowledged), or on the founder's list (named there, with a
   recommended default).
2. **JOBS.** 20 of 20 journeys pass inside their targets. A journey is a script
   that does the job as a person would, counts clicks and typed fields, and
   fails when the job cannot be finished inside the product.
3. **STANDARD.** The page walk finds no staff page failing contrast, with text
   under 12 px or without a visible focus ring.
4. The production route pass is green on the deployed commit.

The scoreboard takes no state on trust. It reads the review's two finding
lists and its map of fixes, GitHub's pull request states and the live build
ids. A measure that is not met stays open with its number. It is never
reworded to pass.

What shows the result is right, other than the builder or the founder: the
scoreboard, the journeys and their targets in CI, planted faults in the tests
of the first three bands, the release lead's reviews, read-only live checks
after each deploy, and one 20-minute session with venue staff (H7).

## Forbidden

- A second bridge to Studio; a change to a route or type a plan is stored,
  sent, locked or frozen through; a screen inside the planner; a desk that
  writes a plan itself; any change to a Studio file. Restyling Studio.
- Merging without PASSED, a force-push, or racing a release.
- A test against production data. Real money, a message to a real person or a
  deletion of a real record without the founder's yes.
- In anything bound for this repository: local folders, session ids, quoted
  conversation, account details or private finding ids.
- A new whole-repository reading, or restarting the stopped November review.
- Closing a finding by rewording it. Calling a job proven without its journey.
- Fixing a planner finding here that goal 22's re-sort has not sent back.
- Praise copy, badges or points; a new loading or working state that does not
  follow the activity convention.
- Paid cloud GPU or splat training. Neither is part of this goal.

## Human inputs (each asked by button, with frames where there is a look)

- **H1** (at the start). A marked test venue on the live site for the
  journeys' writes. Recommended: yes, marked and never shown publicly. The
  other answer: journeys write only on a disposable copy.
- **H2.** Each finding whose fix is a product decision, with a recommended
  default, at most four at a time, the most valuable first.
- **H3.** The venue's email domain, so that sends go out in its name.
- **H4.** An export or a read-only login for the old systems.
- **H5.** Live payments. Until then money moves in test mode only.
- **H6.** A solicitor for the keeping and deleting rules, and an accountant
  for the money rules.
- **H7.** A 20-minute session with five venue staff, shared with goal 22.
- **H8.** The look of each new surface, from real frames.

## Status board

| Slice | State | Last evidence |
|---|---|---|
| S0 Stand up | in progress | Run started 19 December; see the task record `docs/state/tasks/T-924-the-house-behind-the-room.md` |
| F1 Land what is built | not started | 8 pull requests open, about ten branches built (19 December) |
| F2 Lost work, money, privacy | not started | — |
| F3 Blocked jobs, wrong information | not started | — |
| F4 Friction, polish, the rest | not started | — |
| J1 to J9 The jobs | not started | 8 of 20 finish inside the product (13 November reading) |
| H The house standard | not started | 5 pages fail contrast, 46 have text under 12 px (December walk) |
