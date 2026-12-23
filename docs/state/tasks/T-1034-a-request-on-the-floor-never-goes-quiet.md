# T-1034: a request on the floor reaches the right person, stays with whoever took it, and never goes quiet

- Status: In review.
- Impact: 4. Effort: three days. Dependencies: none. No database change.
- Source: the floor's requests on the Day Board, read on the code of 23 December 2026. T-864 is done
  with it: an escalation and the erasure of a person's details could each hold what the other waited for.

## What it does

**It stays with whoever took it**

- **A press is judged against the card it was made on.** Done, Seen, Hand over and the rest now name the owner the card
  showed, and which round of the request it was. A request that a colleague has taken since is not finished in their name:
  "Graham has this now." One that was finished and opened again since is not finished a second time by a step that waited
  on a phone out of signal.
- **A handover moves only what is still that person's.** A shift handed over while a colleague takes one of its requests
  leaves that one alone, and counts it. All of a person's requests go, however many.
- **The person who handed something on can take it back.** It stays theirs until the relief takes it, and the card now says
  so: "This is being handed to Graham. It stays yours until they take it."

**It reaches the right person**

- **A request handed to a colleague is no longer everybody's "Take now".** The board says who it was handed to and how long
  it has waited since. Only that colleague is told to take it. The others see "Not taken yet", after anything they could take
  themselves. An urgent one stands first on everybody's board as "URGENT", with whose it is to take. The wall, which nobody in particular reads, names the colleague.
- **An escalation reaches the people it was escalated to,** by name, whichever way the check ran, and only they hear the
  chime. A venue with no administrator, and no manager named for duty, had nobody: its managers are told. Where there is neither, the request is never
  marked as written about, and the platform hears that nobody could be told.
- **A request from a slot whose booking has moved to another room is refused,** with the room the booking is in now. It used
  to send somebody to the room the booking had left.

**It never goes quiet**

- **Seen no longer ends the wait.** It says that somebody looked, not that anybody is coming. A request that was seen and
  that nobody took escalates on the window it already had, and stays "waiting" on the board. One seen and left more than a
  day ago is not raised by this, so the first check after the release does not bring back every old one at once.
- **A finished request that is opened again is asked for again:** in the floor's inbox, on the board, and on every phone but
  that of the person who opened it. Its wait counts from then, on the board and in the e-mail; a handed-on one counts from the
  handover.
- **The board shows every open request.** It read the newest 200, so the one that had waited longest was the first to
  be missing. It reads on to the last page, and a page that fails fails the read, with the list already on screen kept.
- **An answer that arrives late cannot undo a newer one.** A list asked for before a request was finished does not put it
  back; a list asked for before a request was made does not hide it; and the list is read again when that happens. The list
  is also read when the live connection first opens, not only after it has dropped.
- **Times are the venue's.** "4 minutes ago" is counted by the server's clock, not by a tablet's that is an hour out.
- **A keyboard keeps its place** on the request, in the room's list, when a press takes its own button away.
- **A correction is a request of its own.** Somebody whose request got no clear answer, or who changed it while it was on its
  way, is told which one the house has: "Your request for Chairs × 10 was sent, as it stood then. What you have changed here
  has not been sent." The house answers a second send with the first request, so the change used to be dropped without a word.
- **A failure is said even when its form has gone.** "Not now", or closing the booking, puts the form away while its request
  is still on its way. A refusal or a lost answer is then said over the page, to the person who asked and nobody else, until
  they put it away: what was asked for, where, and why, or that nobody can tell. An answer closes only the form that sent it.

## How it is built

- **Rounds.** A round of a request begins when it is made and each time it is opened again (`requestRoundStart` in
  `packages/types/src/requests.ts`). The server names it on each request it sends; a page sends it back with a step only
  when it was given one, since the step's schema refuses a field it does not know and the two halves go live some
  minutes apart. The owner was already checked for a step sent late; now a step pressed at once names it too.
- **Waiting.** `requestWaitingSince` is the one rule for how long: since it was asked for, opened again or handed on.
- **Pages.** The list is read newest first, 200 at a time, `olderThan` the last request read. Newest first on purpose: were
  the longest wait first, a couple of hundred abandoned requests would push tonight's off the page of any reader who stops
  at one.
- **One place tells the house.** A request changes over REST, from a phone's kept steps, over the socket, from a client's page
  and by the escalation check. `services/request-announcements.ts` is what each of them calls after its commit, never for a
  replay.
- **The order of locks** (T-864): whoever tells the inbox about a request takes its event first and the request after it, as
  every other writer does. An escalation used to take the request first, so it and the erasure of a person's details from
  that event could stop each other. A reopening now tells the inbox as well, so it takes the event first too.

## What it does not do

- A request made before its booking moved keeps the room it was made for. It is not moved with the booking, nor pointed out.
- Only a venue with operating settings has windows at all, and only Trades Hall has them. Whether every venue should have the
  default ones, and where they are set, is still open.
- An event changed on a request between the read and the lock of a reopening is not held. Nothing in the product does that.

## Proof

- `requests-reach-postgres.test.ts` (new): two people, or a person and the check, on one request in the same moment, on a real
  PostgreSQL database; who is told; the pages; the letters. `requests-offline-replay-postgres.test.ts` and
  `requests-escalation-pass-route.test.ts`: what each door announces.
- In a browser: `living-timetable-slot.spec.ts` and `living-timetable-offline-steps.spec.ts`, which also hold what each press
  sends.
- `SlotRequests.test.tsx`, `DayBoardPage.test.tsx`, `day-board-state.test.ts`, `day-board-rooms.test.ts`,
  `requests-api.test.ts` (new), `requests-context.test.ts` (new), `requests-live.test.ts` and `arrival-chime.test.ts`: the page.
