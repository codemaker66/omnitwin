# T-1105: many devices save one plan at once

**Planner:** the new one (Trades Hall Studio). Saving there is closed; this is a test, and nothing on the site changes.

## Why

The suites of a save try every way in which two writers of one plan can fall together, each stopped at each of its
statements (`plan-save-races-postgres.test.ts`). They name the order they try. What only many devices do together, with
answers lost and connections broken, no list of orders holds.

## What it is

`plan-save-history-postgres.test.ts` lets fifteen made-up devices open and save three plans at once through the whole API:
a visitor and guests by the link, staff, a manager, an admin, an owner on two devices. Beside them a plan's notes reach
their keeping date, a person whose name stands in it is erased, a visitor's plan is taken over by their account, plans are
sent to the venue as a person sends them (the version on screen, under one key) and are sent back, and the nightly sweep
passes. Requests go twice, answers are lost, work goes on past an answer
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

What went to the venue is there once, its sender was told so, and it is the version they had on screen.

`plan-history-check.test.ts` shows that the judge finds each of these when it is broken.

## How to play a failure again

Every decision comes from one seed, which the failure names: `VENVIEWER_PLAN_HISTORY_SEED=<seed>`. The order in which the
server meets the requests is its own each time, so the failure also prints what was asked and what the database wrote down.
The gate plays one seed; `VENVIEWER_PLAN_SAVE_RUN=whole` plays twelve.

A run begins nothing new after ninety seconds. One that did not get through says so, and not that a save was lost.

## Left out

- The nightly deletion of save records older than thirty days: `plan-save-postgres.test.ts` holds what is said without one.
- Adoption of an older plan, which comes with its own release.
- The bridge's own recorded sessions against the real route: they come once the bridge is on master.

## Checked

On hosted machines, against a new PostgreSQL 16 with every migration, joined with master f58ab8165:

- Twelve histories from twelve seeds, once, five times over, and four times more beside three busy programs, and the gate's
  own one as the gate plays it: 121 in all. Nothing was wrong in any. One stores 30 to 57 versions, answers 2 to 18 as
  "already saved", refuses 189 to 245, and has 39 or 40 of its connections ended in the middle of their work.
- Two mistakes planted in the server, both caught: the review's lock not asked for again, and another version going to the
  venue than the one on screen.

Before the join with master:

- Eight mistakes planted in the server, one at a time, each caught by the check that is about it: a stored save not
  recognised, the plan not held while it is judged, a copy that only claims to be the version it names, removed words not
  compared, a note not shown and lost, an earlier save not told, another document's digest, the review's lock not asked for
  again. An earlier and shorter history let three of them pass, so the gate's is now as long as the others.
- The judge's own cases, types and lint.

Nothing was found wrong with the server. Not tried: the live site, a real network, and more than one copy of the API at once.
