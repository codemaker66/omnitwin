# T-826: the planner's change history keeps a large Lay out

- Status: in-progress. Done once merged, deployed and the live commit checked.
- Impact: 2. Effort: 1 day. Dependencies: none.
- Source: evidence for #544 on 8 December 2026. A Lay out of 77 pieces (70 seats) in the Robert Adam Room was saved, but the entry for it in the layout's change history was refused, at both window sizes tried.
- Work: built with T-798, in the same pull request.

## 9 December 2026: the cause

- One gesture in the planner is one entry in the layout's change history, and it holds every piece the gesture touched, before and after. A large Lay out is therefore one large entry.
- The API refused any entry over 64 KiB (65,536 bytes) with a 400. The layout itself was saved by another route, so nothing on screen showed that its history had a hole.

## 9 to 12 December 2026: what changes

- An entry may be 1,900,000 bytes, measured as PostgreSQL writes it out, inside a request limit of 2,000,000 bytes. A large Lay out stays one entry: it is not split into several, and not recorded by reference, so undoing or replaying it stays one step.
- Lay out for 90 guests in the Grand Hall is an entry of about 89 kB. Lay out for 220 guests over a 250-guest theatre plan, 252 chairs out and 154 pieces in, is about 340 kB.

## 15 December 2026: the tests

- `packages/web/src/__tests__/action-log-contract.test.tsx` sends real Grand Hall layouts through the planner's own sender and the API's own schema, and holds that none is refused or set aside: Lay out for 90 guests, a theatre plan asked for 250 guests (252 chairs in one entry in the recorded run), and a Lay out asked for 220 guests at rounds, which fills the hall with its most rounds (14 rounds of ten, 140 seats).
- `packages/api/src/__tests__/action-log-postgres.test.ts` reads Lay out for 90 back whole, and stores a fill of 154 pieces out and 154 in with 40 more entries in one request, each there once even when the request is sent again.
- The Robert Adam Room fill that showed the defect was not run again. It is smaller than each of these.

## 15 December 2026: how the history is sent

- Unsent changes that fit one request (about 256 kB) go at every save, whatever else is in the air, as they always have. Larger ones go one upload at a time for each layout, and what a save finds during such an upload gets one attempt after it, whatever became of it.
- A request is given up after 8 seconds and one more for every 8,000 bytes, 30 seconds at most.
- An upload that gets no answer, or meets a failure of the server's own, is tried again without a save after 5, 10, 20, 40, 60 and 60 seconds, while that layout's history is still the open one. Such a try, and the attempt made after a larger upload, carry only what their save found: a change made since goes with the next save, as it may never be saved. Never after the rate limit, a refusal or an ended sign-in: those wait for the next save. Signing out, here or in another tab, or someone else signing in, ends it.
- The history is replayed in the order the server stored it, so two requests are in the air together only where either can land first and leave that order right. What a layout opened again has to send, or a log that has just been folded, waits for the requests from before.
- The history's writes have a rate limit of their own, 100 a minute for one person, as large as the one the layout's saves draw on. They never use that one up.
- Chosen on a model of 12,000 planner sessions for each of three kinds of connection, with one person and with two in a layout. It ran outside this pull request, on stated guesses about the connections, not on measured ones. With changes small enough for the sender this replaces, fewer sessions lose a change than with that one, on every connection.

## What stays open

- Not seen in a browser and not seen live.
- A layout's history does not yet say when it has a gap. That is T-855, and nothing may restore from the history before it lands.
- The review of this change found two more ways a change can miss the history, neither of them about size. The planner can give two undo steps the same number, and the second is then not recorded. And an edit made within 0.8 seconds of the last one, with a save in between, folds into a step that has already been recorded. Both are on master, and they get a pull request of their own.
