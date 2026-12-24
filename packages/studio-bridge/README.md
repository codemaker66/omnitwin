# The bridge between Trades Hall Studio and the platform

Studio draws a room and lets people arrange it. The platform keeps plans. This package is the only code that knows both:
it opens a plan for Studio, keeps each change on the device, saves it, and says one true thing about where the work is.

No page loads it yet. What is here is its first half: how work is saved, and what the person is told. The half that reads
and writes Studio's own records on the device, and the half that talks to a real browser, come next.

The contract is [docs/engineering/studio-bridge.md](../../docs/engineering/studio-bridge.md). Where this package and the
contract differ, the contract is right.

## What it promises

- Work a person made is on the platform, or on their device, or set aside on their device after they chose another
  version. When the device will not keep it, the page says that only this tab has it.
- A page says "Saved" only once the platform has confirmed what is on the screen, as its newest version or an earlier one,
  but for the case below.
- A save that nobody answered is asked after before anything else is decided. The same save never makes two versions.
- When the plan was changed elsewhere, the person chooses. Until they do, nothing is sent and nothing is replaced.
- Words taken out of a plan for privacy are not put back by an old copy, but for the cases below. Where the page is in
  doubt about some words, the person is asked.
- One person's work is not sent, shown or removed as another's.

Three cases are known in which work can be lost, and each has a test that records it: a browser's storage cleared while a
page holds unsent work; two tabs that change one room before either has seen the other's change; and work that a full
device left in one tab only, when words are taken out of the plan before that work is saved. In the last one the page says
that nothing more is saved from there, and that a reload loses the changes.

Four are known in which it cannot tell which words went. Where a colleague wrote another name over one, and that name was
then erased, the device takes its older name out too. Where a full device left a name in one tab only, and that tab
saved it, an older copy on the device can still hold the name after it was erased, and put it back. An undo that brings
back words from before this device's last save, after they were taken out, is taken for the person's own writing. And
work kept as a new plan takes along words this device has not heard of being taken out: an open page asks once a
minute, and once the platform no longer gives this person the plan it is not told.

One case is known in which "Saved" says too much, and a test records it. Somebody who opened a plan by its link sends the
note they write on a piece once. If they change it later, or take it back, the platform keeps the first one. The contract
leaves to a later slice, S8, how they change it (4.6). Studio's room has no place to write a note yet.

## Where things are

| | |
|---|---|
| `src/ports/` | What the bridge needs from a browser, and what Studio sees of it. Types only. |
| `src/core/protocol/step.ts` | The save machine: a state and an event in, a new state and what to do next out. It waits for nothing and calls nothing. |
| `src/core/protocol/phase.ts` | Which of the four states is true. It is worked out from what is known, and set nowhere. |
| `src/core/protocol/words.ts` | Every sentence a person reads. |
| `src/core/protocol/bridge.ts` | The machine in a page. The only code here that waits. |
| `src/core/records/names.ts` | The one table of Studio's record names. A new record is a new line. |
| `src/model/protocol/` | A made-up platform, devices and pages, and the judge the tests use. No page may load it. |

The judge compares what each person did with what the platform and the devices hold. It uses none of the machine's own
comparisons, so a mistake in them cannot hide itself.

## Running the tests

```sh
pnpm --filter @omnitwin/types build
pnpm --filter @omnitwin/studio-bridge test
pnpm --filter @omnitwin/studio-bridge typecheck
pnpm --filter @omnitwin/studio-bridge lint
```

The two `explore` tests try every order of what can happen, up to a number of worlds: `BRIDGE_SEARCH=100000` looks
further than the everyday run. `sessions.test.ts` runs made-up sessions, one for each number: `BRIDGE_SESSIONS=5000`
runs more of them, and `BRIDGE_SESSIONS_FROM=17 BRIDGE_SESSIONS=1` runs number 17 alone. A session that goes wrong
prints its number and its story.

`pnpm --filter @omnitwin/studio-bridge traces:export <folder>` writes a few sessions' requests and answers as files, for
the API's own tests to send to the real route.
