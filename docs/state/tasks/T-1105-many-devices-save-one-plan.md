# T-1105: many devices save one plan at once

**Planner:** the new one (Trades Hall Studio). Saving there is closed; this is a test, and nothing on the site changes.

## Why

The suites of a save try every way in which two writers of one plan can fall together, each stopped at each of its
statements (`plan-save-races-postgres.test.ts`). They name the order they try. What only many devices do together, with
answers lost and connections broken, no list of orders holds.

## What it is

`plan-save-history-postgres.test.ts` lets fifteen made-up devices open and save three plans at once through the whole API:
a visitor and guests by the link, staff, a manager, an admin, an owner on two devices. Beside them a plan's notes reach
their keeping date, a person whose name stands in it is erased, a visitor's plan is taken over by their account, plans go to
the venue and are sent back, and the nightly sweep passes. Requests go twice, answers are lost, work goes on past an answer
that never came, one copy only says that it is the version it names, and the API's connections are ended in the middle of
their transactions.

The database writes down each state a transaction leaves a plan in, as it commits. `helpers/plan-history-check.ts` holds
that against what each device sent and was answered:

- every stored version was made from the one it replaced, by somebody who could save the plan at that moment;
- what was answered as saved is there, and is what was sent;
- nothing is there that nobody sent, and no save is there twice;
- a plan's rows are its document's, at every commit;
- removed words never come back, and a note is never lost to somebody who was not shown it;
- a refusal says what is so, about an earlier save too;
- a plan is opened as it stood, and never as it was before something already told.

`plan-history-check.test.ts` shows that the judge finds each of these when it is broken.

## How to play a failure again

Every decision comes from one seed, which the failure names: `VENVIEWER_PLAN_HISTORY_SEED=<seed>`. The order in which the
server meets the requests is its own each time, so the failure also prints what was asked and what the database wrote down.
The gate plays one seed; `VENVIEWER_PLAN_SAVE_RUN=whole` plays twelve longer ones.

A run begins nothing new after ninety seconds. One that did not get through says so, and not that a save was lost.

## Left out

- The nightly deletion of save records older than thirty days: `plan-save-postgres.test.ts` holds what is said without one.
- Adoption of an older plan and sending: each comes with its own release.
- The bridge's own recorded sessions against the real route: they come once the bridge is on master.

## Checked

(filled in from the hosted run)
