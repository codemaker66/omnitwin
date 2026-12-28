# T-1128: a plan keeps what its event is, and the venue sees it

- Status: finished, and not used by any page yet. No page loads the bridge, and saving and sending are closed. What its checks said is in its pull request's description.
- Impact: 3. Effort: two days. Dependencies: T-926 (a plan saved as one document), T-1044 (the bridge) and T-1052 (sending). No migration and no setting.
- Source: section 1.6 of [the contract](../../engineering/studio-bridge.md) between the Studio planner and the platform. The contract is where each rule below is written in full.

## Why

Somebody who plans in the new planner says what their event is: its name, its day, how many come, and what happens when. That stayed in one browser. It was not there on their phone, and when they sent the plan the venue did not know when the dinner was.

## What has changed

- The document of a plan carries the event (`brief`, `packages/types/src/plan-brief.ts`), so it is saved, opened on another device, sent and frozen with the version sent, like the tables.
- The venue's reviews desk, and the mail that tells its reviewers of a plan, show it as the version that was sent says it.
- The bridge brings it in and sends it by the rules it has for tables: a colleague's version, a sign-out, two devices, work made with nobody signed in.

## Free words or a choice, and who reads them

| Part | What it is | Who is given it |
|---|---|---|
| The event's name | free words, 80 characters at most | whoever is given the plan's notes: its maker, its owner, the venue's people. Not a reader by the link |
| Its day, the number of guests, exclusive hire | a date, a number, yes or no | the same. A reader by the link is not told the number either, where the event alone gives it |
| Each part of the running order | room, layout and times are choices or times; what happens there is free words, 30 characters at most | the same |
| The event's own notes, its questions, an activity's note | free words | nobody: they stay on the person's device and are in no request |

A send tells the venue all of the first three rows, and the form says so before the press.

## How long it is kept, and what takes it out

- As long as the plan and its earlier versions, and the versions sent to the venue. It has no rule of its own.
- **An erasure takes a person's name out of it**, from the plan, its earlier versions and the versions sent (`people-erasure-plan.ts`, over a real database in `erasure-frozen-plan-postgres.test.ts`).
- **The 24-month pass removes a person through that same erasure**, so it takes the name out of what the erasure takes it out of. When the pass keeps the person and removes only their old enquiries, it rewords nothing of theirs, and so nothing here. It never takes an event out of a plan as such.
- The privacy page must say that an event's name, day and running order are kept with its plan before saving is opened to anybody. Those words are the owner's to approve.

## How it meets other work

- T-935 and T-1016 are the Event details sheet of the older planner: they write the event's own record (`events` and its phases), by its own route. This is a part of the plan's document and writes no such record. Nothing copies one into the other, and the reviews desk names each for what it is: what the Diary says, and under it the day that the client has in mind.
- T-1124 keeps what was typed into that same sheet when a sign-in ends. It is in the older planner's page and shares no file with this. The new planner keeps the event on the device by its own records.

## Left

- `flow`, the choices that Studio's guided layout makes from the event, travels with the plan and is not shown at the desk.
- An event given with nobody signed in is not spoken of when the person has one of their own.
- What has changed since the version before is not marked at the desk.
