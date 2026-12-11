# T-798: the December whole-repository audit

- Status: in-progress
- Impact: 4. Effort: 10 days. Dependencies: T-695.
- Source: the owner's request of 4 December 2026 for a second whole-repository audit, deeper than November's (T-695): work in order of harm to a real person's day, start from raw material, and bring proof that is neither the auditor's nor the owner's opinion.
- Its row is in `docs/state/tasks.md` (T-798), and its notes up to 9 December 2026 are in `docs/sessions/2026-12-09.md`. The row's summary stops at 9 December (it still lists #559 as a draft); this file is the current record.

## What shipped

- #539, merged 9 December 2026 as b12ead78f. In the planner, a colleague's instructions are no longer overwritten by an untouched sheet or an open note field. Its code was seen in the live web bundle that morning; the behaviour itself was not exercised live (it needs a staff sign-in and a write).
- #541, merged 9 December 2026 as 77357b64a. On the hallkeeper and event-day pages, work queued offline is no longer erased when a session ends. Its sentence was seen in the live bundle; the behaviour was not exercised live.
- #559, merged 10 December 2026 as 559663111. An email that cannot be prepared no longer stops the API or fails a stored enquiry, and a duplicate phase is refused with a reason. The production API reported that commit as its source that morning and its health check answered. Its behaviours are failure paths after a stored write and were not exercised live; the error rate after the deploy was not read.
- #554 and #560, merged 9 December 2026: this task's row and notes up to that day.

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
