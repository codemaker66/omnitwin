# T-826: the planner's change history keeps a large Lay out

- Status: done. Merged on 16 December 2026 as 79b880a81 (#620). On 19 December at 19:38 UTC the live site, read signed out, served the change, and the API then live held the commit. A large Lay out made and read back on the live site was not tried: it needs a sign-in and a write.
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

- Unsent changes go at every save: at once while little of the layout's history is going up (16 December, below), otherwise one upload at a time for each layout, and what a save finds during such an upload gets one attempt after it, whatever became of it.
- A request that gets no answer is given up after a time tied to its size (16 December, below).
- An upload that gets no answer, or meets a failure of the server's own, is tried again without a save after 5, 10, 20, 40, 60 and 60 seconds, while that layout's history is still the open one. Such a try, and the attempt made after a larger upload, carry only what their save found: a change made since goes with the next save, as it may never be saved. Never after the rate limit, a refusal or an ended sign-in of a request of the latest save: those wait for the next save. Signing out, here or in another tab, or someone else signing in, ends it.
- The history is replayed in the order the server stored it, so two requests are in the air together only where either can land first and leave that order right. What a layout opened again has to send, or a log that has just been folded, waits for the requests from before.
- The history's writes have a rate limit of their own, 100 a minute for one person, as large as the one the layout's saves draw on. They never use that one up.
- Measured on a model of planner sessions on three kinds of connection, with one person and with two in a layout, outside this pull request, on stated guesses about the connections, not on measured ones. The figures for the sender as it now is are under 16 December.

## 16 December 2026: on a slow uplink

- The release review found that on an uplink slower than about 12 kB/s this sender recorded fewer changes than the planner of today, and in some sessions none. At every save the whole unrecorded tail went again beside the copies still going up; they shared the uplink, each was given up before it was through, and the next copy was larger.
- Now unsent changes go at once only while what of the layout's history is going up, these included, comes to 32 kB at most. A request counts as going up until it is answered, fails or is given up, and no longer than its bytes take at 4,000 bytes a second, the slowest uplink this is made for: after that it is only waiting for the server. Anything else goes as the layout's one larger upload.
- A request is given up after 25 seconds and one more for every 2,000 bytes, 60 seconds at most: the API's own limit for receiving a body. After a request is given up, requests carry half as much as before, from about 256 kB down to 64 kB, for the rest of the visit. An entry larger than that still goes alone, whole.
- Nothing of one person's save goes out while another person's sign-in is being checked, before the API has said who they are. A request of an earlier save that is refused no longer ends the tries of a later one.
- Measured again on the release review's model, outside this pull request, on the sender as committed and on seeds not used before; the model rests on stated guesses about connections, not on measurement. Sessions that lose a change, today's planner against this sender, for steady work, bursts and two people in a layout:
  - On uplinks of 4, 6 and 8 kB/s (600 sessions a point), fewer at every point; with steady work 409 against 201, 210 against 89 and 115 against 56. At 12 and 16 kB/s (4,000 a point), fewer or as many.
  - At 3 kB/s, fewer. At 2 kB/s, where the layout's own save takes half a minute, about as many (steady work 524 against 509, bursts 300 against 300), and with steady work more changes are lost in all (22,853 against 20,279).
  - With answers after 1 to 20 seconds (4,000 a point), fewer or as many at 22 of 24 points. With steady work and answers after 20 seconds it is 31 against 27, and with bursts after 15 seconds 18 against 17. In each of those sessions that was traced, the layout was closed while its larger upload waited for that answer, and the page closed before it came: what the closing sent waited behind that upload and was lost, where today's planner had sent it at once.
  - Where a request given up still lands, the uplinks come out the same, and three slow-answer points are one session above: bursts after 10 and after 20 seconds, and two people after 20. Where the server gives up a body not all in by 60 seconds, the uplinks come out the same, and three are above: steady work after 20 seconds, 34 against 26, and bursts after 15 and after 20 seconds, 25 against 23 and 33 against 29.
  - On the twelve rows of the earlier model, 6,000 sessions a row, fewer sessions lose a change on every row: with small changes on a venue's Wi-Fi, 93 against 127 for one person and 74 against 96 for two; with large Lay outs among them, 168 against 3,786 and 154 against 3,832. One person sends at most 25 history requests in a minute; the route allows 100.

## What stays open

- Not seen in a browser.
- A layout's history does not yet say when it has a gap. That is T-855, and nothing may restore from the history before it lands.
- The review of this change found two more ways a change can miss the history, neither of them about size. The planner can give two undo steps the same number, and the second is then not recorded. And an edit made within 0.8 seconds of the last one, with a save in between, folds into a step that has already been recorded. Both are on master, and they get a pull request of their own.
