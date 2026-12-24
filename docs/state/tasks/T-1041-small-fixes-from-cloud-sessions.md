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
- An agent that was set up before this change is refused by that check: run `sandbox setup` once.
- The cost of a session is the platform's own figure, not one worked out here, so no price had to change.

## Checked

- `tools/credit-runner`: types and lint clean; 235 tests pass on Windows and three that need Linux are left to CI. The
  cases that hold an agent to its model and effort now name the new values.
- Not checked yet: a session on the new model. The first one is the first real use.
