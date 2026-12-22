# T-984: Words in a slot's conversation or a client's request are kept, and reach only their reader

- Status: In review
- Dependencies: none. Cut from master f474ae138.
- Source: a review of the slot's conversation and the client's event page for lost words, words shown to the wrong reader, and answers taken for something they are not.

## What changes

The rule: words a person has typed stay theirs, where they typed them, until they are saved or the person lets them go. When a send lands, only what was sent leaves the box.

- Slot conversation (Day Board, the floor's tablet). Each thread has a box of its own, kept for the person and the thread while the page is open. A private note to the floor no longer follows a person who opens the thread the client reads, and neither does its resend key. A send that is on its way, or that failed, is said on its own thread only. A send that lands takes the words that were sent and leaves what was typed after them. Sending the floor's first note no longer pulls the person back from another thread. The next person signed in on the page sees none of it, and a reload asks first while the signed-in person has words there.
- A corrected message is not taken for a resend. When an earlier send had arrived and only its answer was lost, the server answers the next press with the message it already holds. The box then says so, keeps the changed words, and sends them as a second message only when the person presses Send again.
- Client's request (event page). The form keeps its words, its room and its resend key when the schedule is read again, when the form is put away with "Not now", and when another person signs in and out again. A request changed on the page after its first send had arrived is said to be unsent, and is asked for as a second request only when pressed. When the connection drops before an answer comes, the page says it cannot tell whether the house has the request; any other failure is shown in the error's own words, even where the house may have it. A room no longer held has to be chosen again: the request is never moved to another room by itself. The API's answer to a repeated request names the room of the request it holds.
- The room suggested is the one in use by the venue's clock, as soon as the page has read that clock; until then it goes by the phone's. It stays put once something is written beside it, whichever clock it came from.
- A withdrawn link takes the event off the client's page the moment either read is refused: its name, times, rooms, layouts, requests and messages. An older answer that lands late does not bring them back; "Refresh schedule" asks again. What the client was writing stays on the page and cannot be sent. A hallkeeper keeps the schedule their role lets them read.
- What the house has done with a request is read from whichever is newer, the last step in its messages or the request itself, so an old "Elaine has this." no longer stands over a finished request.
- A finished request can be reopened by the person who asked, with what is still needed. It is the same request, back on the floor as unanswered. If the answer is lost the reason is kept until the request's messages show that the house has it.
- A colleague's first note, or a conversation the office has just opened with the client, appears in a slot that is already open. A conversation of more than 200 messages is read to its newest.
- A read that failed says so, on both sides, with "Try again" on the staff side; a conversation is called empty only once it has been read.
- Mission Control starts for a layout in which one setup task covers more than 500 places (the limit is now 5,000).
- The "Now" pill on a request meets the 4.5 to 1 contrast bar.

New file: `packages/web/src/lib/unsent-words.ts`, which holds the words for the person and the place. No database change, no new dependency.

## Checked, and how

- Each behaviour's test is in the commit that makes it.
- Run on the build machine, against this change's own build of the shared types: the kept words of the conversation and of the client's request (the first two commits). On master's code the new cases failed for the reasons they name (8 in `SlotConversation.test.tsx`, 5 in `ClientRequests.test.tsx`, 2 in `ClientEventPage.requests.test.tsx`); with the change they passed. The web typecheck and the lint of those files passed. Nineteen faults, one decision reversed at a time, were each planted by hand once, caught by the case written for it and taken out again.
- The later commits then changed `SlotConversation.tsx` and `ClientRequests.tsx` again, so those passes speak for the first two commits and not for the finished files. The cases of the conversation have to be run again on the whole.
- One case written there, a send pressed again before its answer, holds on master too: it guards the new code.
- The finished `ClientRequests.tsx` was run after its last change, which holds the room at the first thing written even before the venue's clock has been read. Its two new cases failed before that change (the room beside the words became another); with it all 31 cases of `ClientRequests.test.tsx` pass, and so do the web typecheck and the lint of the two files. On master's code four of the five cases about the room fail; the fifth, a room written beside before the clock was read, holds there too. Three faults planted against the room were caught and taken out again.
- The same was tried in a browser, at 390 and 1440 pixels wide, on a device whose clock is an hour fast, with the API's answers stood in for. Before the change the request asked for the other room; after it, for the room it was written beside. A room let go before the first answer has to be chosen again, and the number written is kept. No other screen was looked at in a browser.
- `ClientEventPage.requests.test.tsx` was run 45 times. In three of them, two before that change and one with it, its first case failed: it looks for the form in the same instant as it presses "Ask for something", and the page had not shown it yet. The case should wait for the form; it is not changed here.
- Not yet run by anyone: the later commits' cases for the repeated request's room, new threads and long conversations, failed reads in the slot's conversation, the 500 places, the pill, and the one call that reopens a request; the lint of their files; and a typecheck of the API. That the later cases fail on master was judged by reading master's code, except for the room's, and no other fault has been planted against them. The pull request's hosted run is the first to run them.
- The PostgreSQL case for the repeated request's room needs a database and was not run.

## Open

- The floor's own request form (`SlotRequests.tsx`, with `RequestsProvider.tsx` and `requests-context.ts`) still takes a correction for a resend: `ask` answers only whether it worked. It needs to answer with the request the house holds, and the form to compare it as the client's now does.
- While a note is open its receipts are not read again, so "Delivered to" does not become "Seen by" or "Noted by" until the thread is reopened.
- Mission Control says "Live now" after its own reads have stopped, and goes on reading a finished mission and a hidden tab.
- "Delivered" is recorded when the server builds the answer, not when the reader's screen has it. A reader who drops offline at that instant is still counted. It needs the reader's screen to confirm.
- Some small pale text on the client's event page is below the contrast bar. T-982 works on those colours; this change does not touch them.
- Kept words live in the page's memory: they outlast a refresh of the data, not a reload. The browser asks first, except about a request or a reason put away with "Not now". Signing out does not count them.
- When a link is withdrawn while a client is writing why a finished request should be reopened, those words go off the page with the request. They come back if the access does.
