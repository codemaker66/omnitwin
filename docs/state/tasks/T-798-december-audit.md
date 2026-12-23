# T-798: the December whole-repository audit

- Status: in-progress
- Impact: 4. Effort: 10 days. Dependencies: T-695.
- Source: the owner's request of 4 December 2026 for a second whole-repository audit, deeper than November's (T-695): work in order of harm to a real person's day, start from raw material, and bring proof that is neither the auditor's nor the owner's opinion.
- Its row is in `docs/state/tasks.md` (T-798), and its notes up to 9 December 2026 are in `docs/sessions/2026-12-09.md`. The row's summary stops at 9 December (it still lists #559 as a draft); this file is the current record.
- The list has no row for T-826 or T-855. T-826's record is a file of its own that travels in #620; T-855 has neither a row nor a file yet.

## What shipped

- #539, merged 9 December 2026 as b12ead78f. In the planner, a colleague's instructions are no longer overwritten by an untouched sheet or an open note field. Its code was seen in the live web bundle that morning; the behaviour itself was not exercised live (it needs a staff sign-in and a write).
- #541, merged 9 December 2026 as 77357b64a. On the hallkeeper and event-day pages, work queued offline is no longer erased when a session ends. Its sentence was seen in the live bundle; the behaviour was not exercised live.
- #559, merged 10 December 2026 as 559663111. An email that cannot be prepared no longer stops the API or fails a stored enquiry, and a duplicate phase is refused with a reason. The production API reported that commit as its source that morning and its health check answered. Its behaviours are failure paths after a stored write and were not exercised live; the error rate after the deploy was not read.
- #568, merged 12 December 2026 as a73680403. In the planner, Start a new plan opens a new plan; before, it opened, and saved into, the plan just left. That afternoon the host reported the commit deployed to production, and the planner code the live site served held the change. The behaviour itself was not exercised live, because starting a plan writes one. One browser script, run on GitHub's hosted runners against the repository's in-memory planner-save harness, fails 18 of its 19 checks before the change (run 48458561744) and passes all 19 on the pull request's final head (run 48896543029).
  - The merge commit's message overstates one rule. It says a page that comes back to a new plan's address opens that plan, "never a second one". The rule is narrower, as the pull request's description states it: within one tab, Back or Forward opens that plan again only at a history entry where the planner showed the plan as its own, for the same account (a guest's plan also for whoever has signed in since). A fresh press of Start a new plan, a reload or a different account starts as a first visit does: a new plan, or, at the plain planner address, this browser's own empty draft for the room. Going Back, then Forward, while a new plan's request is still out makes a second plan. The tab's first entry, and an entry reached by a fragment link, keep a narrower rule still. Master is not rewritten for it.
- #557, merged 12 December 2026 as 7ce7d6a36. In the planner's Costs lens, 42.50 typed as a rate sets £42.50 (before, the point was dropped and it counted £4,250), and text the field cannot read counts nothing and says so; on the Pricing desk, changing one date of a rate no longer sends back the other as it stood when the form opened. Minutes after the merge the host reported the commit deployed, and the planner code the live site served held the new line and the composition rule. The behaviour was not exercised live, because opening the planner writes a draft; Safari, a real input method and a screen reader were not run.
- #581, merged 14 December 2026 as 562ce8da2. A note on a piece now leaves the planner's change history on its layout's retention date also when the piece was placed, deleted or put back; nothing on screen changes. The API reported that commit at 20:41 UTC that evening and its readiness check answered. The first two nightly clean-up runs with it, on 15 December (started 21:13 UTC) and 16 December, succeeded and removed notes from no layout, as a read-only count made on 13 December with the owner's leave had predicted; so the removal has not yet been seen on a real row.
- #604, merged 14 December 2026 as 27c17a0b2. An event whose guest count nobody has stated no longer reads "0 guests" on the client's event page, the Diary, the Day Board, the event-day board, the rota or the planner's room timeline; a stated count reads as before. The web host reported the commit deployed, the live site's code held the change's condition, and none of it still held the old line. It was seen in a browser, before and after, only on a local build with a disposable database; not on the live site, which would need a staff sign-in and such an event.
- #621, merged 16 December 2026 as 7d0cc735d. The nightly removal of allergy notes and piece notes after their retention date no longer stops at the first layout that fails, a very large layout finishes, and a night that stops early now shows red. The scheduled run of 16 December, on a master that holds it, succeeded and removed no note (none was due), and the API that carries it went live with #632. Its failure paths were exercised only on a disposable PostgreSQL.
- #632, merged 16 December 2026 as 5938ab9ea. A short database outage no longer leaves the API waiting until someone restarts it: each refused request fails at once, and the first after the database is back is answered. The API reported that commit at 03:34 UTC, and its live, ready and database checks answered. No outage was staged on production.
- #641, merged 16 December 2026 as c8a95a836. The workflows that hold the production database's address now run only outside actions fixed to an exact commit, and a test keeps it so for any new workflow that reads a secret. The first Deploy run after the merge was read in its own log: it fetched the three actions by those commits. The nightly clean-up had not yet run with it at the time of writing.
- #638, merged 16 December 2026 as 97acaa72a. The API's half of piece identities: a layout save can store a new piece under the identity its planner gives it, so a save sent twice places it once. The API reported that commit, built at 14:12 UTC; nobody notices anything yet, because no page sends an identity until #643 ships. Once #643 is live, the API must not be rolled back past this commit.
- #554 and #560, merged 9 December 2026, #580, merged 11 December 2026, and #582, merged 12 December 2026 as 0e7962430: this task's row and notes up to 9 December, and this file up to 12 December.

## 10 December 2026: two rulings

- A fix that copied an enquiry's guest estimate onto its event was withdrawn before any push. The spine design (`docs/superpowers/specs/2026-11-13-the-spine-design.md`, section 5.7) says an event's count of 0 means nobody has stated one, so the stored value is right; what is wrong is the screens that print "0 guests". A small change that leaves an unstated count off those screens follows #568.
- The release review ruled that a layout's change history must say when it has a gap, and the time machine must rebuild truthfully, before anything restores from either. That work has the number T-855; its record file arrives with its first change. Until it lands, no restore from the change history or the time machine is to be merged.

## 11 December 2026: where the work stands

Drafts with the release review:

- #568 (draft): Start a new plan opened, and saved into, the plan just left. The release review of its first head, on 10 December, did not pass it and asked for one push; that push was made on 11 December at 6eea7c7e1. One browser script, run on GitHub's hosted runners against the repository's in-memory planner-save harness, fails 18 of its 19 checks on master as it stood on 10 December (run 48458561744; the one check that passes was never broken) and passes all 19 on the pushed head (run 48859677795, on a branch that is that head plus the script and its workflow file). Not seen against a real database, in a browser that is truly offline, or at a phone-sized window. #569 and #571 change the same page and are to merge after it.
- #557 (draft): a Costs rate typed with pence was multiplied by a hundred. The release review held its first version and passed its code on 9 December. A browser capture then showed the "not read" mark flashing while a good figure was typed, so the mark's rule was changed (a rule of state, not a timer), and the field gained kept text, one polite announcement and its Enter handling. That work is built and independently reviewed; it waits on a repeat browser capture before its one push.

Built, each to get its own pull request, one at a time:

- Note retention in the planner's change history: independently reviewed, and run end to end on a disposable PostgreSQL.
- The planner's change history for large layouts, with the read of stored history bounded in size: in review.
- The When ribbon's save as one request, whole or not at all: its review is under way.

Open:

- The owner's decisions from this audit, about fifty, are held outside the repository and will be put to him as buttons, most valuable first.
- The timed staff session (the System Usability Scale, NASA-TLX and the User Experience Questionnaire, on real jobs) is drafted and not ready to run.
- Not yet read: the second-round slices of the reading plan (3D, tools, reconstruction, CI).
- Not yet measured: the API's error rate around #559's deploy; #568 at a phone-sized window; the Costs field in Safari, with a real input method, or through a screen reader.

## 12 December 2026

- #568 merged, and its code was seen live (above). It leaves one decision with the owner: the sentence, and the control to discard, for work that can be neither saved nor kept on the device when a plan is left. Until then that plan stays open at its own address with the existing save-failure notice, and nothing is lost.
- #557 (draft) was pushed at f84a0528d with three additions the release review asked for.
  - CI's Test job had been red on its earlier head since 9 December (run 48240831966): a euro sign in a source comment failed the site's font coverage test. This lane did not read that failure until the release review found it. The sign is out of the comment.
  - The field's guard for an Enter that confirms an input method's composition no longer rests on a zero-delay timer. It is a rule of time: the first Enter within a tenth of a second of a composition's end is held, and the next one acts.
  - A value that reaches a rate field with nobody in it is an edit of its own, so text typed next no longer puts the rate back to what it was before that value.
  - A browser run on that head (48903657337, headless Chromium on hosted runners) shows an Enter sent straight after a composition's end held and the next one acting. Safari itself, a real input method, a screen reader and a real phone were not run.
- #581 (draft) was opened: a piece's note now leaves the planner's change history on its retention date when the piece was placed, deleted or put back. It takes effect at the first nightly clean-up after its merge, without a deploy, because that job runs master's own code. It has run end to end on a disposable PostgreSQL only.
- Still inside the lane, each to get its own pull request: the change history for large layouts, and the When ribbon's save as one request. Both are in independent review.
- What the lane changed in its own practice after #557's unread failure: before a first push it runs the tests that walk the source tree, and it reads a pull request's failing checks the day they fail.

## 13 December 2026

- The owner allowed one read-only count of the production rows that #581's first night would rewrite. It was taken that evening, numbers only, and found none.
- #604 was opened and passed by the release review, which ruled in the commit for the planner's slate. Checking it showed that the slate belongs to the newer planner layout, which is off by default, so most people meet the room timeline instead; the description was corrected, and the review asked for browser frames of the room timeline before the merge.

## 14 December 2026

- #581 and #604 merged and went live (above). #581 merged under the order the release review had set, because its removal cannot be undone: only after that day's scheduled clean-up had finished on the master from before, then the API deployed at once, with nobody starting a clean-up by hand in between.
- A mistake of this lane, corrected: it had told the owner that the clean-up runs at 02:00 UTC. The host starts it hours late, at a different time each day, so the merge order went by the list of runs, not by the clock.
- Practice: a branch begun before a rule reached master's CI is merged with master, and the repository's tooling tests are run on the merged tree, before it is pushed. #581's third review found that such a test would have failed on the merge.

## 15 December 2026

- From this day the lane runs every check on GitHub's hosted runners, on branches pushed only for that, with planted faults to show that each new check can fail.
- Found by measurement on master's own code: when the answer to a planner's save is lost and the planner sends the save again, every piece placed since the last answered save is stored a second time, on the same spot, where nobody can see it and every count is wrong. The fix is #638 (the API) and #643 (the planner). This lane had first ruled that two pieces on one spot could stand because a person can see them; that was wrong, since two copies on one spot look like one, and the rule now treats them as one piece.
- Found: the planner's change history loses steps after an undo, because a step's number can be used again. The repair is built and passed by its reviewer, and waits for #620.
- Agreed with the November audit: T-826 belongs to this lane, and #620 covers it.
- The owner directed that this lane carries on with this audit only.
- Mistakes of this lane: #621's CI went red on a test of its own, which read the test database's address a second time where a guard forbids it; a test-only push fixed it. #620's description, until just before its push, counted faults of the branch's own earlier rounds as master's; it was checked against master's code and corrected. Two figures given to the owner that evening were wrong (session numbers read as counts, and a share given as three in four); both were corrected the same evening.

## 16 December 2026

- #621, #632, #641 and #638 merged and went live (above).
- The release review set the order: the outage fix first, then piece identities, then the When ribbon. For the planner it is #638, #643, then the change that never discards work without a press, then #625, because a rare case was found in which choosing a colleague's version can bring back the work just given up; it is older than these changes, and the never-discard change closes it.
- The release review held #643 until six rare sessions, in which a person's new tables were gone after a reload, were traced. Three were faults in the test's own checker; three come from the rare case above. An independent reader then found that one commit of this lane's in #643 could make a table vanish; it is being repaired before #643's one push.
- A merge order between two pull requests: moving the When ribbon's Live marker alone could store the doors it had only drawn as the event's arrival, which #648's sheet would then print as the real doors, an hour late. The fix belongs in #618, which the release review refused for it; #648 merges first, while nothing on master can give an arrival a time.
- The owner decided that an accepted proposal with a contract still unsigned is refused at first, and can then be archived with a second, explicit press; #630 carries it.
- Three read-only counts were run on the live database with the owner's approval. They returned counts and no rows: no table saved twice on one spot, no accepted proposal with an unsigned contract, and no approved sheet whose hours would change were found.
- Found in the audit's own method: 200 claims that the first reading round had called serious (lost data, wrong money, privacy, blocked work) had never been checked by a second reader. Independent checkers read all of them that evening against master as it stood: most are so, though milder than first told, none is critical, twelve had already been repaired and sixteen were wrong. The repairs are being built, worst first.
- Practice, after this lane's own faults: every push of a test branch is first tried through the public scan without sending, after one run was never sent; the scan now treats lines already on public master as published, after it had refused branches falsely; and a branch's browser cases are run before its push, after #631's CI went red on two of them.

## Where the work stands, 16 December 2026

Open pull requests:

| Pull request | What a person at the venue will notice | Head | Review |
|---|---|---|---|
| #618 | Moving Doors or Clear-down on the When ribbon saves, whole or not at all, and never over a colleague's change. | 3586a0d9e | Refused once, answered, refused again for the doors condition above; one push owed, being built. |
| #620 (T-826) | The planner's change history keeps a large Lay out, and one refused entry no longer holds back the rest. | dd929e770 | Passed by the release review, its condition met; waiting to be merged. |
| #625 | Two people in one layout no longer use up each other's allowance, and a planner reads a shared layout only when it holds something new. | fc371cd52 | With the release review, no verdict yet; it lands after #643 and the never-discard change. |
| #630 | An accepted proposal is not archived while its deposit or its contract is still due; the push being built lets staff archive one with its contract unsigned by a second press, as the owner chose. | bbb02640f | With the release review, no verdict yet; the push that carries the owner's decision is built and in its checks. |
| #631 | A Diary save never silently replaces what a colleague has just written. | 7abcb0e24 | Refused once, answered, with the review. |
| #643 | A save whose answer is lost no longer stores its tables twice (the planner's half). | 7e059547e | Refused once and held; one push owed, being repaired. |
| #645 | The tape measures what is clicked, the 2D view no longer says the exits look clear, and a note typed in 2D goes to the table picked there. | 45343e9b8 | Refused once; its push is built and in its checks, and goes after #659. |
| #648 (T-903) | The hallkeeper's sheet says guests come in at the event's doors phase, not when the hire begins. | a19e7eb02 | Passed by the release review, its conditions met; waiting to be merged, before #618. |
| #649 (T-803) | Staff's words on the event-day board are shown as they were written, and a report sent again is logged once. | 784e0b37a | Refused once; its push is built and in its checks. |
| #659 (T-904) | The planner's tape states a length and gives no verdict on fire exits. | 15c47b925 | Passed by the release review; waits for its GPU gate. |
| #660 (T-901) | The planner opens even when the browser refuses it storage, Exit POV gives the view back, and a name typed during a piece's first save is kept. | 59e662f6f | Refused once; one push owed. |
| #661 (T-900) | Freezing a layout records the room and the planning rules as they are now. | 9a29bfd83 | Refused once; one small push built, in its checks. |
| #665 (T-888, T-889) | When the API is too busy, a page is told so promptly instead of waiting, and the health checks say so. | 4781ad7d5 | Opened 16 December; goes to the release review when its CI is green. |

Built, and not yet a pull request:

- The change history no longer loses steps after an undo: passed by its reviewer; waits for #620.
- Work is never discarded without a press (the owner's decision of 5 and 6 December): refused by its reader once, being rebuilt; it also closes the rare case above.
- The Grand Hall's opening show never holds the planner up (T-902): passed by its reader, waiting on its last run.
- What a keyboard, a screen reader or a small window meets on the staff pages: built, in its runs and review.
- The public panorama tour's keys (some walked the wrong way) and its enquiry form: built, in its runs.
- Web code that nothing uses, taken out with the built site unchanged: built, in its runs.

Not started:

- T-803's second step (taking staff's own words), after #649's API is live.
- T-855, the change history's gaps and a truthful time machine; until it lands, no restore from either is merged.
- T-819, whether a public marketing image upload can succeed.
- T-890 (unsent change history kept on the device), T-913 (stored validator runs read at the version they were recorded with), and the follow-ups numbered on 16 December: T-891 (keeping the fixed actions up to date), T-894 and T-895 (the When ribbon's moves and window proposals say what the person saw), T-896 (a count of Diary writes that do not), and T-897 and T-898 (two follow-ups of #620).
- T-911, Measure's instruction line, which sits under the tool bar, and a tape that can be seen on any floor: both wait for the owner to choose among pictures being made.
- Most of the owner's decisions from this audit have still to be put to him.

Still not read, and not measured:

- The second reading round has been read, in another session of this audit; its findings are not yet checked by a second reader or merged into the findings list. #641, #660, #661 and the opening-show fix came from it.
- The first round's claims that were not called serious are still unchecked.
- The API's error rate around each deploy has not been read.
- #568 at a phone-sized window, and the Costs field in Safari, with a real input method or through a screen reader.
- The timed staff session, property tests, the route by role by venue access table, and query plans on a seeded year of data.

## 17 to 19 December 2026

This section is later than the table of 16 December above, and says what became of its lines.

Merged since that section was written, with what a person gets. "Read live" means looked at on the live site signed out, with nothing written:

- #648 (T-903), merged 16 December as 481f9f451. The hallkeeper's sheet takes Guests in from the event's arrival in that room, where one is saved inside the booking, and no longer from the start of the hire. A changed booking length no longer moves the event's phases.
- #659 (T-904), merged 16 December as a9e57be6a. The planner's tape states a length and gives no verdict on fire exits. Read live on 19 December at 19:38 UTC: the old sentence is in none of the code the site serves.
- #620 (T-826), merged 16 December as 79b880a81. The planner's change history keeps a large Lay out, and one refused entry no longer holds back the rest. Read live on 19 December at 19:38 UTC: the code served holds the change.
- #661 (T-900), merged 17 December as 3586abaa8. Freezing a layout for a phase records the room and the planning rules as they are now, where an unedited layout used to keep the old walls.
- #631, merged 17 December as aee85a929. When two people change the same booking in the Diary, nothing is replaced unseen: a note is shown in both versions, to keep theirs, mine or both, and any other field says what was saved elsewhere. Read live on 19 December at 23:35 UTC: the code served holds its new sentences.
- #649 (T-803, step one), merged 19 December at 17:54 UTC as 120703d46. Staff's words on the event-day board are shown as they were written, and a report sent again is logged once. Read live at 18:16 UTC.
- #630, merged 19 December at 20:08 UTC as 105d0c406. An accepted proposal is not archived while its deposit is due, and the desk says why; with its contract unsigned it is refused once, and can then be archived by a second press, which the history records with the person's name. Read live at 20:39 UTC: the API reported that commit, and the code served holds the new sentences.
- #660 (T-901), merged 19 December at 20:30 UTC as ae619ccb8. The planner opens when the browser refuses it storage, Exit POV gives the view back, and a name typed during a piece's first save is kept. Read live at 20:39 and 20:52 UTC. It changes the web only, so the API went on reporting the commit before.
- #618, merged 19 December at 23:01 UTC as 7ac0b6ef4. Moving Doors or Clear-down on the When ribbon saves, whole or not at all, and never over a colleague's change to those times. Moving Live alone no longer stores a Doors time nobody set; the ribbon asks for Doors first. Read live at 23:18 UTC: the API reported that commit, and the code served holds the ribbon's new line.
- #676 (T-803, step two), merged 19 December at 23:19 UTC as b3b6bfe1f. A hallkeeper can log an issue in their own words. Read live at 23:22 UTC: the API reported that commit, and the event-day code served holds the change.
- #666, merged 17 December as 2b9ad3709: this file, up to 16 December.

Not read live, because each needs a staff sign-in or a write:

- the event-day board, and an issue logged in staff's own words;
- the proposals desk refusing an archive;
- a marker moved and saved on the When ribbon, where the keyboard goes after it, and what it says aloud;
- a planner opened in a browser that refuses storage;
- a layout frozen after its room changed, two people in one Diary booking, and a sheet with an arrival saved.

For anybody who runs the API: once staff have logged reports in their own words, do not roll it back past 120703d46. [T-803's record](T-803-staff-words.md) says why, and gives the query to run first if it must go further.

What else happened:

- From 19 December this audit works as part of [T-924](T-924-the-house-behind-the-room.md): it lands its open pull requests and its built branches, and looks for nothing new.
- The nightly clean-up has run three times since #641 fixed its actions to exact commits (17, 18 and 19 December; runs 50006374136, 50250816975 and 50459961821), and each succeeded.
- A fault of this audit's own: the browser case added with #660 ran out of its 30 seconds on all three tries on a slower hosted machine (run 50527353401), because it opened the planner twice. It now opens it once, with the limit and every assertion unchanged, and was tried on four machines before the push.

## Where the work stands, 19 December 2026

As of 23:30 UTC. Open pull requests:

| Pull request | What a person at the venue will notice | State |
|---|---|---|
| #665 (T-888, T-889) | When the API is too busy, a request never waits without end for a database connection: the page is told so, and the health checks say so. | Draft. Being brought up to date with the default branch, because #618 added a route of the kind it changes. |
| #645 | The tape measures what is clicked, the 2D view no longer says the exits look clear, and a note typed in 2D goes to the table picked there. | Draft. Its last push follows. |
| #643 | A save whose answer is lost no longer stores its tables twice (the planner's half). | Repaired, and in review since 22 December. The cases that still end wrong are named and counted in the pull request; T-970 searches for more. Once it is live, the API must not be rolled back past #638. |
| #625 | Two people in one layout no longer use up each other's allowance, and a planner reads a shared layout only when it holds something new. | Draft. After #643. |

Built, and not yet a pull request:

- T-915: the sales desks keep a colleague's work; a next step or value that someone else has changed is not overwritten without a word.
- T-916: from the planner to the setup sheet and through sign-in, the event and a guest's plan are no longer lost.
- T-902: the Grand Hall's opening show never holds the planner up, also when its own file does not load or a long piece stands by the window wall.
- T-919: a table cannot be let go outside the room, and a refused save says which piece it was.
- From the list of 16 December, still without a pull request: the change history that loses no steps after an undo, work never discarded without a press, the keyboard and small-window work on the staff pages, the public tour's keys, and the web code that nothing uses.

Named for later by this work:

- T-949: a queued event-day report that holds a NUL character is sent again for ever. Read in the code, not run.
- T-952: the API keeps the mark that a table put back by Undo carries, on every rewrite. After #643.
- From #661: T-912, a person's erasure reaching the evidence of frozen layouts; T-913, as on 16 December; T-914, a freeze refused for good saying why.
- From #631: T-917, words typed while a save is on its way are kept.
- From #618: T-894 comes first, the ribbon's booking move saying what the person saw; then T-945, bookings past midnight, and T-946, the days the clocks change.

Of the lines under "Not started" on 16 December, T-803's second step is done. The others there, and those under "Still not read, and not measured", were not gone over again for this section.
