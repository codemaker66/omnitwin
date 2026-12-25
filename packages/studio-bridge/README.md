# The bridge between Trades Hall Studio and the platform

Studio draws a room and lets people arrange it. The platform keeps plans. This package is the only code that knows both:
it opens a plan for Studio, keeps each change on the device, saves it, and says one true thing about where the work is.

No page loads it yet. It has three parts, and they are built into one file for a page to load: how work is saved and what
the person is told, Studio's own records on the device, and a real browser behind both.

The contract is [docs/engineering/studio-bridge.md](../../docs/engineering/studio-bridge.md). Where this package and the
contract differ, the contract is right.

## What it promises

- Work a person made is on the platform, or on their device, or set aside on their device after they chose another
  version. When the device will not keep it, the page says that only this tab has it.
- A page says "Saved" only once the platform has confirmed what is on the screen, as its newest version or an earlier one,
  but for the case below.
- A save that nobody answered is asked after before anything else is decided. The same save never makes two versions.
- When the plan was changed elsewhere, the person chooses. Until they do, nothing is sent and nothing is replaced. When
  somebody saves again meanwhile, the page names that version in place of the one before it. "Keep mine" goes over no
  version that the page has not named.
- Words taken out of a plan for privacy are not put back by an old copy, but for the cases below. The next opening of the
  plan takes them out of the copy on the device and out of each version set aside there. Where the page is in doubt about
  some words, the person is asked.
- A plan that somebody makes without signing in belongs to their browser: the browser keeps a secret of that plan's own
  before the plan is made, and no plan is made when it will not keep one.
- One person's work is not sent, shown or removed as another's.

Three cases are known in which work can be lost, and each has a test that records it: a browser's storage cleared while a
page holds unsent work; two tabs that change one room before either has seen the other's change; and work that a full
device left in one tab only, when words are taken out of the plan before that work is saved. In the last one the page says
that nothing more is saved from there, and that a reload loses the changes.

At an opening the platform's newer version takes the place of a copy with nothing unsent. That copy is set aside first when
it is this device's own last save, and so is a copy that cannot be read. With ten versions kept already, or on a device
that will not take one more, it is not, and the page does not say so. An own last save is in the plan's history too; a
copy that cannot be read is then gone.

A version set aside that the device will not write again keeps words that were taken out until somebody brings it back;
they are taken out of it then.

Four cases are known in which it cannot tell which words went. Where a colleague wrote another name over one, and that
name was then erased, the device takes its older name out too. Where a full device left a name in one tab only, and that tab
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
| `src/browser/` | A browser behind those ports, put together in `parts.ts`. The only code here that knows a page: the compiler holds `src/core/` and `src/ports/` to a build without one (`tsconfig.core.json`). |
| `src/entry.ts`, `src/browser/open.ts` | The front door: `open`, the one thing Studio's first module calls, once for each page. |
| `src/sign-out.ts` | For the web application's own sign-out: what this browser holds of a person's that is nowhere else, and what goes with them. |
| `src/core/protocol/step.ts` | The save machine: a state and an event in, a new state and what to do next out. It waits for nothing and calls nothing. |
| `src/core/protocol/phase.ts` | Which of the four states is true. It is worked out from what is known, and set nowhere. |
| `src/core/protocol/words.ts` | Every sentence a person reads. |
| `src/core/protocol/bridge.ts` | The machine in a page. The only code here that waits. |
| `src/core/records/names.ts` | The one table of Studio's record names. A new record is a new line. |
| `src/model/protocol/` | A made-up platform, devices and pages, and the judge the tests use. No page may load it. |
| `src/kit/` | The kit for Studio's own tests: this bridge without a server, and the checks that Studio's side is held to. [Its read-me](src/kit/README.md) goes with it. |

The judge compares what each person did with what the platform and the devices hold. It takes over none of the machine's
digests or decisions, so a mistake in them cannot hide itself. It does read what the machine has written down as not
answered yet. Two of its rules are about more than the person's own work: a version is saved over only by somebody whose
page had named it or whose work was made from it, and no version set aside keeps words that were taken out, unless its own
record holds them in doubt.

## The one file

```sh
VITE_API_URL=https://… VITE_CLERK_PUBLISHABLE_KEY=pk_… pnpm --filter @omnitwin/studio-bridge build:page
```

writes `dist/venviewer-bridge.js`, which imports nothing and is served beside Studio's pages as
`./bridge/venviewer-bridge.js`. It is never copied into `packages/studio`. Both settings are the web application's own.
A missing one, an address that is not a server's, or a key that names no sign-in server stops the build: with such a key
every page would take everybody for signed out. The build also stops when the file is larger, compressed, than
`LIMIT_KB` in `scripts/build.mjs`, because a visitor waits for it before their plan opens. Two thirds of it is the
library that checks what the platform sends.

A browser that gives the page no storage opens a plan all the same, and the page says that only this tab has the work.

## The kit for Studio's tests

`pnpm --filter @omnitwin/studio-bridge kit:pack <a new folder>` writes the stand-in bridge as one module, the sample
plans as files and the read-me into a folder that needs nothing installed. Like the real file it is never copied into
`packages/studio`. It holds the bridge as it stands, so a new one is packed when the bridge has changed for Studio. It
never writes over one that was handed over.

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
