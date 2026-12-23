# T-984: words in a slot's conversation or a client's request are kept, and reach only their reader

- Status: In review. Part 1 (each conversation of a slot has a box of its own) was merged on 22 December (#730); this is
  part 2.
- Impact: 4. Effort: half a day for part 1, two days for part 2. Dependencies: part 2 stands on part 1.
- Source: a review of the slot's conversation and the client's event page for lost words, words shown to the wrong reader,
  and answers taken for something they are not.

## What part 1 does

Each conversation of a slot keeps its own unsent words.

- Every tab has a box of its own: its words, the key they are sent with, whether they are on their way, and what became of
  the last send. All of it is there when the person comes back to the tab.
- The box goes with the tab that is shown. When a conversation leaves the list the floor's tab is shown, with the floor's
  own words, and writing there keeps the person there if the other comes back.
- When a send lands, only what was sent leaves the box, in the tab it was sent from. Words typed after it stay, and so does
  a new message begun in its place.
- A send that failed is said beside its words. "Not sent" is said only of what the server refused, or of what never went to
  it. A dropped connection, an answer that cannot be read and a fault of the server's are "Not confirmed", with what to
  do: sent again unchanged, the message goes once. A refusal that follows such a try is "Not confirmed" too. While another
  tab is shown, the message's own tab carries those words, and a screen reader is told which conversation it was. An emptied
  box carries no mark.
- A key belongs to the words it was first sent with. A message changed after a lost answer is another message, so the server
  has both.
- The floor's first note, which opens the floor's thread on its way, no longer brings the person back from a tab they
  have moved to.

## What part 2 does

The rule: words a person has typed stay theirs, where they typed them, until they are sent or the person lets them go.

- **A slot's boxes outlive the open slot, and belong to the person.** They are kept by person, slot and tab for as long as
  the page is open (`packages/web/src/lib/unsent-words.ts`). A slot closed and opened again has the words of every tab, their
  keys, and what became of their sends. The next person signed in on the page sees none of it and is told nothing of it. The
  browser asks before a reload while the person signed in has words there, or a message on its way.
- **A message typed over another that then fails.** The sentence beside the box names the message it means by its words, for a
  refusal and for an answer that was lost, and says that what the box holds has not been sent. While the box holds the message
  that failed and nothing else, the sentence is part 1's.
- **A client's request.** The form keeps its words, its room and its resend key when the schedule is read again, when the
  form is put away with "Not now", and when another person signs in and out again. A request changed on the page after its
  first send had arrived is said to be unsent, and is asked for as a second request only when pressed. A room no longer held
  has to be chosen again, which a line of its own under the room says, aloud too: the request is never moved to another room
  by itself. The API's answer to a repeated request names the room of the request it holds.
- **A client's send that failed.** Only a refusal is said as one, in the house's words. After a dropped connection, an answer
  that cannot be read or a fault of the server's, the page says that it cannot tell whether the house has the request, or
  whether it was reopened. A refusal that follows such a try speaks of itself alone. Put away with "Not now", a request or a
  reason still has the browser ask before a reload while it is on its way or nobody can tell; one never sent does not.
- **The room suggested** is the one in use by the venue's clock, as soon as the page has read that clock; until then it goes
  by the phone's. It stays put once something is written beside it, whichever clock it came from.
- **A withdrawn link** takes the event off the client's page the moment either of its reads is refused: its name, times,
  rooms, layouts, requests and messages. An older answer that lands late does not bring them back; "Refresh schedule" asks
  again. What the client was writing stays on the page and cannot be sent, until a refresh is refused too: then the form goes
  with the rest, and its words come back if the access does. A hallkeeper keeps the schedule their role lets them read.
- **What the house has done with a request** is read from whichever is newer, the last step in its messages or the request
  itself, so an old "Elaine has this." no longer stands over a finished request.
- **A finished request can be reopened** by the person who asked, with what is still needed. It is the same request, back on
  the floor as unanswered. If the answer is lost the reason is kept until the request's messages show that the house has it.
- **A slot that is already open** shows a colleague's first note, and a conversation the office has just opened with the
  client. A conversation of more than 200 messages is read to its newest.
- **A read that failed** says so, on both sides, with "Try again" on the staff side; a conversation is called empty only once
  it has been read.
- Mission Control starts for a layout in which one setup task covers more than 500 places (the limit is now 5,000).
- The "Now" pill on a request meets the 4.5 to 1 contrast bar.

No database change, no new dependency.

## Checked: part 1

- `packages/web/src/components/conversations/__tests__/SlotConversation.test.tsx` holds seventeen cases for it, and
  `SlotConversation.lost-answer.test.tsx` beside it eight, through the app's real client over a network that loses the answer.
- 22 December, on GitHub's runners (run 51060166613), joined with the default branch at e82dcf47a and with two other finished
  changes: 23 of the two files' 32 cases failed on the code before, all 32 passed on this change, and eight times over beside
  three busy processes; 26 planted faults, all caught; the web app's whole suite, typecheck and lint passed. The last three
  lines of style (the tab wraps inside itself on a narrow phone) came after that run.
- Drawn with the real styles at 320, 360, 390 and 1440 pixels: the longest tab, "Not confirmed" beside "Client can read this",
  stays inside the page.

## Checked: part 2

- 22 December, on the default branch at 5453c4600, with this change joined to it. The cases of the files it changes were run
  twice: on that commit's own source files, then on this change.
  - The slot's conversation and the "Now" pill (63 cases): 18 fail before. The client's page (48 cases): 34 fail before. The
    setup task of more than 500 places: fails before. The cases that already passed guard the new code. One case more, for the
    look of the sentence beside the box, was run on this change without that look, where it fails.
  - After, with the neighbouring files: 140 cases in 11 files of the web app, 5 in the types and 10 in the API pass.
  - All 32 cases of part 1 are kept and pass. One expects a new sentence: a message begun in place of one that then failed is
    told which one the sentence speaks of.
  - 73 planted faults, one at a time, each caught by a case that names it. Each source file was the same afterwards.
  - The types build, the typecheck of the web app and of the API, and lint of the changed files.
- In a browser, with stand-in answers from the server, at 390 and 1440 pixels: a room let go, a request and a reopening answered
  by a bad gateway, a message typed over one whose answer was lost and over one that was refused, a long unbroken message, a
  slot closed and opened again, and leaving the page with words in it. The first look found the sentence beside the box at 3.98
  to 1, in the register's red on the slot's ground. It is now in ink, with that red on its edge, and a case holds it. The two
  cases of `packages/web/e2e/living-timetable-slot.spec.ts` pass.
- 22 December, on GitHub's runners (run 51191496756), on 5453c4600 again, with that commit's own source files for "before":
  - Before: 17 new cases of the slot's conversation, 34 of the client's page and 3 smaller ones fail, and so do the new cases of the
    API and of the shared types. After: 48 of 48, 48 of 48, 115 of 115 in the 8 changed web files, 14 of 14 on PostgreSQL with 76 of
    76 around them, 5 of 5 types. Beside three busy processes, eight times over (PostgreSQL four), no case failed.
  - 116 planted faults: 108 caught. The other eight were rules that no case held. Each has a case now, and each of the eight is
    caught (run 51214821854).
- 23 December, on GitHub's runners (run 51214821854), joined with the default branch at ad2dabd31: the whole suites of the API and the
  web app, the typecheck and lint of every package, and three browser specifications (`living-timetable-slot`,
  `editor-mobile-shell`, `public-config-flow`) pass.
- Not run: a real phone and a screen reader.

## Open

- The floor's own request form (`SlotRequests.tsx`, with `RequestsProvider.tsx` and `requests-context.ts`) still takes a
  correction for a resend: `ask` answers only whether it worked. It needs to answer with the request the house holds, and the
  form to compare it as the client's now does.
- While a note is open its receipts are not read again, so "Delivered to" does not become "Seen by" or "Noted by" until the
  slot is closed and opened again, or the connection comes back.
- Mission Control says "Live now" after its own reads have stopped, and goes on reading a finished mission and a hidden tab.
- "Delivered" is recorded when the server builds the answer, not when the reader's screen has it. A reader who drops offline at
  that instant is still counted. It needs the reader's screen to confirm.
- Words that are edited while their message is on its way, and then put back as they were, stay in the box once it has landed,
  as if they were another message.
- Kept words live in the page's memory: they outlast a refresh of the data, not a reload. The browser asks first, except about a
  request or a reason that was put away with "Not now" and is neither on its way nor unconfirmed. Signing out does not count
  them. Nor does the browser ask while the app cannot tell who is signed in: once a sign-in has ended, or when an access check
  has failed.
- A message that fails once its slot was closed and opened again, while another tab is shown, is marked on its own tab but not
  said aloud.
- When a link is withdrawn while a client is writing why a finished request should be reopened, those words go off the page with
  the request. They come back if the access does.
