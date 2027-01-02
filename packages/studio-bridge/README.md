# The bridge between Trades Hall Studio and the platform

Studio draws a room and lets people arrange it. The platform keeps plans. This package is the only code that knows both:
it opens a plan for Studio, keeps each change on the device, saves it, and says one true thing about where the work is.

No page loads it yet. It has three parts, and they are built into one file for a page to load: how work is saved and what
the person is told, Studio's own records on the device, and a real browser behind both.

The contract is [docs/engineering/studio-bridge.md](../../docs/engineering/studio-bridge.md). Where this package and the
contract differ, the contract is right.

## What it promises

- Work a person made is on the platform, or on their device, or set aside on their device after they chose another
  version. When the device will not keep it, the page says that only this tab has it, and leaving asks first. That goes
  for what is never sent too, such as the guest names.
- A page says "Saved" only once the platform has confirmed what is on the screen, as its newest version or an earlier one,
  but for the case below.
- A save that nobody answered is asked after before anything else is decided. The same save never makes two versions.
- When the plan was changed elsewhere, the person chooses. Until they do, nothing is sent and nothing is replaced. When
  somebody saves again meanwhile, the page names that version in place of the one before it. "Keep mine" goes over no
  version that the page has not named. Once they have taken their own change back the page asks no more, and offers the
  newer version, which does not come by itself: only a redo on this page brings back what they took back.
- Words taken out of a plan for privacy are not put back by an old copy, but for the cases below. The next opening of the
  plan takes them out of the copy on the device and out of each version set aside there. Where the page is in doubt about
  some words, it names what would go and asks. Until the person has answered, the plan takes no change on that device and nothing is
  sent. One answer is for every copy of them.
- A plan that somebody makes without signing in belongs to their browser: the browser keeps a secret of that plan's own
  before the plan is made, and no plan is made when it will not keep one. The plan's id is worked out from that secret,
  so nobody else can make a plan at its address.
- One person's work is not sent, shown or removed as another's. What was made with nobody signed in is the exception, by
  the rule below.
- A plan goes to its venue when a person presses for it, as it was on their screen. An answer that is lost is asked for
  again under the same key, so the venue has one version of one press. The page says that a plan went only once the
  platform has said so, and "Not sent" only where nothing can have gone. A page that is opened again sends nothing by
  itself: it reads the plan and says whether the venue has it. While the platform keeps sending closed there is no button,
  and a page that read the plan while sending or saving was closed has none until it reads it again. A plan that is taken
  back is theirs as soon as the platform says so, and "not known" stands only until the plan has been read.
  Where the device says something else of the venue than an answer just read, the plan is read once more.
- A plan can be taken away as a PDF by whoever may share it. It shows the plan as it was last saved, so the last change is
  waited for, and nobody is given one that leaves something of theirs out without a word.
- What the venue's diary has of a plan's event is told beside the plan, to its owner, the venue's people and the platform's:
  when the rooms are kept, where the plan's own times are not those, and the event's other layouts. The venue's people are
  told besides what the plan has more of than the hall can use. Nothing waits for it, and neither puts the other right.
- The same people are told where the plan's details for the venue are written, and the venue's own people where the crew's setup
  sheet is. Both are pages of the web application, and the page here only gives their addresses. Of a plan in no account
  there are no details.
- Whoever comes without naming a plan (`?plan=last`) gets the one that they worked on last in this browser, or a new one, and
  `?plan=new` is always another. Its page names one other plan with work in it, so that each of them can be come back to. The page has the plan's own address before anything is drawn. One plan is made for one
  beginning, however often it is asked for. What was begun with nobody signed in is only offered to whoever signs in.
- Whom the review holds is the platform's to say (`access.can.changeUnderReview`): everybody but the venue's own admin and the
  platform's. A manager of the venue is told so before they send, and their page is view only as soon as the plan has gone.
- Once the venue asks for changes, or turns the plan down, the page says so, with what the venue wrote. That note is in the
  page alone, never on the device: each tab reads it for itself, and it goes when the person signs out.

Two cases are known in which work can be lost, and each has a test that records it: a browser's storage cleared while a
page holds unsent work; and work that a full device left in one tab only, when words are taken out of the plan before
that work is saved. In that one the page says that nothing more is saved from there, and that a reload loses the changes.

What somebody made without signing in stays nobody's, whoever signs in afterwards and from whichever page: on a computer
that others use too, nobody can tell whose it was. Mostly it is on the platform by then, because a page that is online saves
it by the plan's link. Otherwise the page says that this device holds such work, and shows none of it. "Open that work"
shows a copy of the plan. Nothing of it is saved before they press "Keep mine", and after "Show the other version" the plan
is as it was. Whatever they press, the work stays where it is for whoever made it. The guest list and the versions set aside
that stand beside it are named once the plan is saved, or at once where nothing of the plan waits, and the same button gives
a copy of them. Two people can both open the work and both keep it: the second is then asked, as for any change made
elsewhere.

What is known about it: a guest list made with nobody signed in, beside one of the person's own, is neither brought nor
named. Somebody whom the plan is refused to is told nothing of the work. On a full device "Open that work" is refused each
time, and says so. Where the work is in one tab only, it stays that page's when somebody signs in beside it: the page says
so, and leaving it asks first. While the sign-in library cannot say who is here, a page may open as nobody's, and once it is
online it saves nobody's work as nobody's, to a plan that its link lets anybody change. A copy they only looked at goes
without being set aside where the browser keeps no more versions; when words were taken out of it meanwhile, it cannot go
so, and "Keep mine" is then the one button that works.

A plan made with nobody signed in is removed some days after its last save, unless something keeps it. The page says until
when, beside "Saved", to everybody who has it open. In the browser that made it, it can be put in an account, by a press
and never by itself: whoever signs in at a computer that others use may not be who made the plan. A press with nobody
signed in goes to the sign-in first and counts for the page that comes after it in the same tab, once and for fifteen
minutes, and no longer once they are back at the page. Where the sign-in had only ended, it counts for that person alone.
Somebody else who signs in at the very form that was left open, within those minutes, does get the plan: the page has no
way of telling them apart. Once a plan is in an account, nobody's copy of it on that device no longer opens signed out.
The platform's route for it cannot be asked twice for one answer. So where no answer came the page says that
nobody knows, reads the plan, and goes by whose it is then (contract 8.7). A page that was left open when another tab, or
somebody else at this computer, put the plan in an account hears of it within the minute.

At an opening the platform's newer version takes the place of a copy with nothing unsent. That copy is set aside first when
it is this device's own last save, and so is a copy that cannot be read. With ten versions kept already, or on a device
that will not take one more, it is not, and the page does not say so. An own last save is in the plan's history too; a
copy that cannot be read is then gone. A room that was brought back counts as an own last save: it is spoken of like one.

A version set aside that the device will not write again keeps words that were taken out until somebody brings it back;
they are taken out of it then.

Seven cases are known in which it cannot tell which words went. Where a colleague wrote a name over another text, and
that name was then erased, the device takes the older text for it: unless the plan says those words still somewhere, they
go too, also where the person has written them on another piece since, and the page says that words were removed. Where a
full device left a name in one tab only, and that tab saved it, an older copy on the device can still hold the name after
it was erased. The person is asked about it while the plan still reads there as that text with the name gone; once
somebody has written over the text or removed its piece, the older copy can put the name back. A note it holds so, taken
out on the notes' day since, does go back. So does what nobody's copy still holds, where a full device could not write
down beside it what "Keep mine" had sent. A name that the person has typed by themselves, in work the platform never had,
stays and goes up with it, although a colleague's own mention of the same person has been erased from the plan meanwhile,
where this device never read the plan with that mention in it, read it only in a note that went on the notes' day, or saw
it leave by an ordinary change first.
A name in small letters, or of two words that plans are full of ("Sunday White"), is not known in a copy that the person
has written on, nor in a note of their own that a reader by link is not given back. A device remembers the last thousand
notes and possible names that its own saves took off a plan: an undo that brings back an older one is taken for the
person's own writing. And work kept as a new plan takes along words this device has not heard of being taken out: an open
page asks once a minute, and once the platform no longer gives this person the plan it is not told.

One case is known in which "Saved" says too much, and a test records it. Somebody who opened a plan by its link sends the
note they write on a piece once. If they change it later, or take it back, the platform keeps the first one. The contract
leaves to a later slice, S8, how they change it (4.6). Studio's room has no place to write a note yet.

## What is kept on the device

Each person has one working copy of each plan in a browser, and nothing of it is read as anybody else's or as another
plan's, but for what was made with nobody signed in, as above. Whoever is not signed in counts as one person there.

| What | Where | When it goes |
|---|---|---|
| The room, its groups, the guest count and what the event is, as Studio wrote them, with the bridge's record of the version they were made from | The browser's lasting storage | When another version takes its place, at a sign-out that finds nothing unsent in it, and never because somebody else has asked for it. Never by age. |
| What stays on the device: the guest list, the name cards, the event's notes and questions, the set-ups, the stalls. The note of an activity that is gone from the plan goes to the event's notes. So do the event's own details beside a plan whose event this reader is not shown (contract 4.6). | Beside the room. Never sent. | When Studio removes it. One that was written with a day goes at the first opening of any plan on or after that day. A sign-out leaves it. |
| Versions set aside: the same four records and the bridge's own, and no guest list | The browser's larger store | At an opening after the day they were promised until, by the platform's time. That day is counted by the device's clock, and from the platform's time where the clock is behind it. One that was set aside for a press that came to nothing goes at once. A sign-out leaves them. |
| What a tab remembers for an undo | That tab's own storage | With the tab, when the bridge puts other records under Studio, and when another plan or another person comes into the tab. |
| Which plans were begun here, twenty at most: the id of each, when it was begun and when something was last laid out in it, and nothing of the plan | The browser's lasting storage, for each person and for nobody | When the platform says that it is gone and nothing of theirs is here, when the list has twenty and one more is begun (an empty one goes first), and with its saving to an account, which is given it. A sign-out leaves them. |
| The id that a new plan is being asked for under | The browser's lasting storage, or for "New plan" that tab's own | When the page has the plan. |
| That the plan is to be put in an account, once somebody has signed in | That tab's own storage | The next page in that tab reads it once and removes it. |
| Which plan a code names, and who was here last | The lasting storage | Who was here last goes at the sign-out. |

**A change of several records is made whole or not at all.** The whole change is written down first, under one key. Once
the device has given that text back, the change stands and every page reads it, also when this one dies before it has
brought the records themselves up to it. The next change does that. Until then nothing has changed.

**When the device cannot keep something.** Only what the device gives back counts as kept. When it does not, the whole
working copy is this page's from then on, with the change in it. Studio is told that only this tab has it, and so is the
person, also of what is never sent. It stays so while the page is open, also when there is room again, because another tab
may have gone on with what the device holds. After a reload the page has what the device
last kept. So just before a reload the bridge puts nothing in the page alone: it says that it could not.

**The thirty days of a version set aside.** A page that has had an answer from the platform knows its time, and counts the
days from that where the device's clock is behind. One that finds the time out later puts the day right in the bridge's
record of the plan, and a version stays for as long as that record says. While a device has had no answer the days are
counted from the last one it has for this plan. So a version that is set aside with no connection, by a clock that is
behind, and whose page is closed before it hears from the platform again, can go sooner than after thirty days. And the
page on which a version was set aside names the day by the device's clock; the next one names the day that holds.

**A record that is not what it should be is never an empty plan.** One that is missing, one that nobody can read, one that
a later version of this code wrote and Studio's own sample room each have an answer of their own, and none of them is sent.
A field that nobody has named here stops the save, and the person is told where it is.

Studio writes through one store. It refuses to have the room taken away, a room without a piece whose note this reader is
not shown, a change begun before another tab's, a record that another tab has written since this page was last told of it,
a write while the plan can only be looked at, and a name the two sides have not agreed. Then nothing has changed. Between
the store's last look and its write there is no lock, since browsers offer none that answers at once: of two tabs that
write within that moment the later one stands.

**What Studio is told, and what it tells.** Besides the store Studio is handed the plan's own facts, read again each time;
the names it gives the room itself, and how far from the middle a piece may stand when it is read (`rooms.ts`); and
for every dining table of a plan the older planner may still be used on, the number that planner's papers call it by.
Studio says with `signs` what its own signs say: before anything is drawn, and again whenever the room it draws is
another one. They are kept with the room they were said of. When a number that somebody may have on paper would mean
another table, the plan can be looked at and not changed (`signs.ts`): nothing is renumbered by itself. That is judged
after every event, so a page can be closed for it while it is open, by the version that a tab beside it has brought in.
Each page says it for itself and tells no other. Work that is not sent yet is not shut in by it, and goes even where the
page that sends is closed for its numbers. A closed page is loaded again when a newer version has come since it was
closed, or when the room that stands on the device by then keeps its numbers. A version that was known of already does
not have it loaded again: where that one cannot be had, because the plan is gone or the sign-in has ended, the page would
load for ever.

With `atRest` Studio says that nothing is under way any more, so that a page waiting to be loaded again is, at that
moment, and with `look` it has the page take in what another tab has done to the device meanwhile. An address that can
be no plan's is answered at once, and nothing is asked of the platform for it.

Studio may call any of these from inside a listener of its own. The bridge does one thing at a time (`bridge.ts`,
`inTurn`): what it is told while it is at a step waits until that step is done, with everything it leads to at once. Dealt
with in the middle, it would find a record that is about to be written, and one change could be sent twice.

A table that is taken off the floor goes to Studio's record of the enquiry, `request`, which stays on the device, with
the plan it was asked of: work kept as a new plan does not take it along, and is not held back by it. In the same plan the
bridge renews no ids around it. It does not read it: when words are taken out of the plan for privacy, a label or a note
that went there before stays in it, and comes back to the plan with the table.

**Two windows in a browser that has no locks to give**, which is none that was made since 2022. Each sends for itself. One
can ask after a save that the other is about to send again, hear that it never landed, and let go of its id; then it lands.
Nothing is lost by it: at the worst the next opening finds that the plan has changed, and asks.

| | |
|---|---|
| `src/core/records/device-records.ts` | The device's records as the save machine asks for them. |
| `src/core/records/compose.ts`, `place.ts`, `piece-fields.ts` | Studio's records as a plan's document, and back. Every field that travels is one line of a list. |
| `src/core/records/store.ts`, `shelves.ts` | The store Studio is handed, and what it refuses. |
| `src/core/records/together.ts`, `working-copy.ts` | Several records as one change, and where they are kept. |
| `src/core/records/versions-aside.ts`, `dated.ts`, `sign-out.ts` | Versions set aside, records with a day, and what a sign-out takes. |
| `src/model/records/` | A browser's storage that fails when it is told to, and a Studio with no page. No page may load it. |

`machine.pages`, `machine.sessions` and `machine.worlds` in `src/__tests__/records/` run the save machine's own cases,
made-up sessions and searches again with these records in place of the made-up ones, and its judge unchanged.
`bad-device.test.ts` plays made-up sessions on devices that fail, and `bad-device.send.test.ts` such sessions with a
send in them. `BRIDGE_SESSIONS` and `BRIDGE_SESSIONS_FROM` count for all of them.

## Where things are

| | |
|---|---|
| `src/ports/` | What the bridge needs from a browser, and what Studio sees of it. Types only. |
| `src/browser/` | A browser behind those ports, put together in `parts.ts`. The only code here that knows a page: the compiler holds `src/core/` and `src/ports/` to a build without one (`tsconfig.core.json`). |
| `src/entry.ts`, `src/browser/open.ts` | The front door: `open`, the one thing Studio's first module calls, once for each page. |
| `src/sign-out.ts` | For the web application's own sign-out: what this browser holds of a person's that is nowhere else, and what goes with them. |
| `src/core/protocol/step.ts` | The save machine: a state and an event in, a new state and what to do next out. It waits for nothing and calls nothing. |
| `src/core/protocol/phase.ts` | Which of the four states is true. It is worked out from what is known, and set nowhere. |
| `src/core/protocol/sending.ts`, `send-form.ts` | A plan on its way to the venue: from the press to what is known of it, and the button and the form that say so. |
| `src/core/protocol/words.ts` | Every sentence a person reads. |
| `src/core/protocol/bridge.ts` | The machine in a page. The only code here that waits. |
| `src/core/protocol/rooms.ts`, `signs.ts` | Studio's own names for a room, and whether a table would change its number. |
| `src/core/records/names.ts` | The one table of Studio's record names. A new record is a new line. |
| `src/model/protocol/` | A made-up platform, devices and pages, and the judge the tests use. No page may load it. |
| `src/kit/` | The kit for Studio's own tests: this bridge without a server, and the checks that Studio's side is held to. [Its read-me](src/kit/README.md) goes with it. |

The judge compares what each person did with what the platform and the devices hold. It takes over none of the machine's
digests or decisions, so a mistake in them cannot hide itself. It does read what the machine has written down as not
answered yet. Two of its rules are about more than the person's own work: a version is saved over only by somebody whose
page had named it or whose work was made from it, and no version set aside keeps words that were taken out, unless its own
record holds them in doubt. Of a send it keeps an account of its own (`src/model/protocol/sends.ts`): what each press
showed, what left for it and when, what the platform had by then, and where the plan's review stood when it was last read there.

## The one file

```sh
VITE_API_URL=https://… VITE_CLERK_PUBLISHABLE_KEY=pk_… pnpm --filter @omnitwin/studio-bridge build:page
```

writes `dist/venviewer-bridge.js`, which imports nothing and is served beside Studio's pages as
`./bridge/venviewer-bridge.js`. It is never copied into `packages/studio`. Both settings are the web application's own. A
missing one, an address that is not a server's, or a key that names no sign-in server stops the build: with such a key
every page would take everybody for signed out. The build also stops when the file is larger, compressed, than `LIMIT_KB`
in `scripts/build.mjs`, because a visitor waits for it before their plan opens. More than half of it is the library that
checks what the platform sends. Left out of the file are a shared schema or list that nothing in the bridge reads, and
five parts of that library that nothing here asks for: what writes JSON Schema, its sentences in English about what is
wrong with a value, its way through a value that holds itself, which no text from the platform or the device can, a
quicker check that it writes out of text, which the policy of Studio's page forbids, and the kinds of text that none of
ours is, such as a network address. A check that asks for one of those kinds after all fails as the file is loaded. A new version of the library that no
longer has one of them where it is looked for stops the build. That the file refuses an answer that is not whole as
before is played with the file itself (`browser/built.test.ts`).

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

The three `explore` tests try every order of what can happen, up to a number of worlds: `BRIDGE_SEARCH=100000` looks
further than the everyday run. `sessions.test.ts` runs made-up sessions, one for each number: `BRIDGE_SESSIONS=5000`
runs more of them, and `BRIDGE_SESSIONS_FROM=17 BRIDGE_SESSIONS=1` runs number 17 alone. `sessions.send.test.ts` does the
same with sends in them, and with a plan that its venue has when the session begins. A session that goes wrong prints its number and its story.

`pnpm --filter @omnitwin/studio-bridge traces:export <folder>` writes some sessions' requests and answers as files. Those of
each released bridge stay in `packages/types/src/__tests__/plan-vectors/save-traces/`, a folder to each: `traces.test.ts`
puts them to the platform made up here, and the API's `plan-save-traces-postgres.test.ts` to the real one, so neither can
come to answer otherwise unnoticed, and a page that somebody left open under an older release is still understood. A
release that asks or sends something new adds a folder, and changes none.
