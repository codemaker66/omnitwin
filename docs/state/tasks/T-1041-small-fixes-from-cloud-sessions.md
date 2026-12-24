# T-1041: small fixes to the Day Board, the event-day pages and the server, built in cloud sessions and reviewed here

- Status: In progress.
- Impact: 3. Effort: several days, in small changes of one area each. Dependencies: none. No database change.
- Source: faults already on the project's own list, each read again on the current code before it is taken up.

## How it is done

One written brief for each small job, run by `tools/credit-runner` in a session of its own, without access to anything
live. What comes back is a set of commits, one for each fault with its test. Each is read here by a second reader and by
the lead of this task, its test is run again with only its own fix taken out, and the changed screens are looked at in a
browser. Only then does it go into a change, which someone else reviews.

## The runner works on the current model

- The sandbox agent runs on Claude Opus 5.6 at effort `xhigh` (it was Opus 5.5 at `high`), as every other session of this
  project does. The two values have one home, `src/task.ts`, which the agent's set-up, a spec's defaults and the check of
  an existing agent all read, so a run still refuses an agent on another model or effort.
- An agent that was set up before this change is refused by that check: `sandbox setup` makes one on the new model. That was
  done, and the first three sessions ran on it.
- The cost of a session is the platform's own figure, not one worked out here, so no price had to change.

## The first change: the event-day board, the Day Board and four answers of the server

Three sessions, nine commits, and what their reading here added.

**On the event-day board** (`pages/EventDayOpsPage.tsx`)
- A task marked done went back to "In progress" for up to ten seconds when a reading of the board that had set out before
  the press came in after it. Such a task is now drawn at the latest write the server has told the page of, and counted so.
- Two quick presses could end on the first one: Start, reaching the server after Done, was written over it. A press sent at
  once now names the status the task held and the presses made before it here, as a waiting one already did. The server
  refuses the one that arrives late, and the page sends the press with the last word again, three times at most.
- An event with no date showed the day and hour of the event that was opened before it.
- An issue just logged, resolved or closed went back to how it was for up to ten seconds in the same way: a new one was
  gone, a closed one was back, and "No open issues" could be said while one was open. What the server has answered is now
  kept until a reading that set out later has come in. A colleague's later change to the issue is drawn as read. An issue
  whose answer came after another event had been opened was put on that event's board; it no longer is.
- Found by the second reading and put right on top, each seen to go wrong first: a take-back was refused when the press it
  took back had met a colleague's change that the page had not read yet; and In progress, Done, Block, then Start again
  ended on Done when Done was slow to reach the server.

**On the Day Board** (`pages/hallkeeper/lib/day-board-state.ts`)
- The turn-round before a function is measured against what the function coming in needs, as the venue's rules, the Diary and
  the server's check measure it. It took the need of the function going out, so a gap too short for a wedding looked fine
  after a meeting.
- An event that uses a room twice in a day has its own set-up time, running order and clear-down for each visit. Both showed
  the whole day's, so the evening's set-up seemed to begin before breakfast. A change to a phase still shows on both.

**From the server**
- Two devices that act on the live event at once, and two people who release a venue's first scene at once: the second is
  told what stands now (409). It got "Internal server error", because the database's code was looked for on the error
  itself and not on its cause.
- A supplier pass title over 200 characters is refused with the reason. It passed the check and failed in the database.
- The first guest count of an event reads "guests now 90". It read "guests 0 to 90", though 0 means that nobody has said.
  Changes that are stored already keep their words.

**Left as it is, and known**
- On the Day Board, a clear-down phase that begins once the first visit is over counts as the next visit's set-up, as it does
  on the server.
- On the event-day board, a late answer to Start can still draw "In progress" while Done is on its way, and a tap on Start
  then does nothing. The session that built this tried 240 further orders of presses, before the two mends above: 5 ended
  wrongly, none of them new, where 42 did on the code before.

## Checked

- `tools/credit-runner`: types and lint clean; 235 tests pass on Windows and three that need Linux are left to CI. The
  cases that hold an agent to its model and effort now name the new values.
- On hosted Linux machines, all on the first change joined with master of 24 December (1a557a0d05):
  - every type check and lint: clean; the types suite 4,731 cases, the web suite 23,302, the API suite 7,447;
  - on PostgreSQL 16 with every migration applied: both halves of the database gate, 978 and 1,378 cases in 53 files each,
    event access 72, integration 49;
  - the whole browser suite: 413 passed, 54 left out as for every change, none failed;
  - the new cases on the code before: red for each fault. Then one decision at a time put wrong, 37 in all: each made a case
    fail;
  - the event-day page's cases six times and the two races on PostgreSQL five times on a busy machine: no failure; the
    same page with every order of presses that its file can make, 1,181 cases: all pass.
- Looked at in a browser at 390 and 1440 px, sixteen pictures, on the pages before and after: "no guest count set", a viewing
  after a dinner, one event at two hours in a room, two quick presses, a press refused by a colleague's change, a reading that
  comes late, an event with no date.
- Not checked: a screen reader, a real phone or tablet, the change against the real API, the live site.
