# T-1096: pages that went quiet when an answer never came

- Status: in review, in the pull request that adds this file.
- Impact: 4. Effort: a day. Dependencies: none. The web app alone; no migration, no graphics card, nothing new is kept.
- Source: T-1075 (25 December 2026) read what every page shows when one of its readings fails, and left three places to a change of their
  own. The sign-in page was seen standing still on the live site on 24 December, once in seventeen cold visits. A reviewer who had not
  worked on this found thirteen faults in its first form: twelve are mended here, the last is named at the end.

## What was wrong

1. **An open enquiry left out that the room is too small.** The names, photographs and published figures of a venue's rooms are one question
   to the server, asked once when the desk opens. When it failed, nothing asked again. The enquiry's room then read "Not known", and Approve
   said "The Grand Hall is free that day" of two hundred guests in a room that seats 180 for dinner: the page knew that it had no figure and
   did not say so. Of a room that was already held for the enquiry, Approve never said that it is too small.
2. **Nine pages could wait for good.** Clerk's loader gives its two scripts up after a quarter of a minute, asks once more, and then says
   that it failed; what the scripts go on to ask, who is here and how the form is set, is given up by nobody. So "Loading secure sign-in."
   could stand for as long as somebody stayed, on the pages that sign in, make an account and ask for consent; once the scripts had started
   and only the form was missing, those pages showed nothing at all. "Checking access…" in front of every staff page, "Opening your
   workspace…", the price page, a client's events, one event of a client's and an event's layouts waited in the same way.
3. **"Check my access" could wait for good** for the fresh token that it has Clerk make first.

## What changes

- **The enquiry** says what it cannot tell: "Free · cannot tell yet whether it seats 200 for dinner", and Approve the same before anybody is
  emailed. The Diary's day names the room when the venue cannot. "Not known" is left for a room that the venue does not list; a room that
  nothing could name reads "Could not be read". The venue is asked again every half minute while the desk is in view, when the connection is
  back and when the page is shown again; a question that has had no answer for five seconds is let go then, because its line may have died.
  What comes takes its place: the figure in the fact, in the list and in Approve's sentence, said once by a screen reader.
- **Nothing moves under a hand** when it comes. The room's photograph stands above everything that can be pressed, so it comes in the first
  second of an open enquiry or waits until one is opened again. The room's fact is as high as the figures beside it from the first paint; the
  rooms in the list keep the order they were first shown in; an open question keeps the words it was asked with.
- **The nine pages** say after 25 seconds that this takes longer than usual and offer "Try again", which loads the page whole, as every other
  page does (T-1066, T-1083). On the three with a form the words stay until the form itself is drawn. Once Clerk has said that it cannot
  start, the button is there as well, in place of "Refresh the page to try again", and it is the same button: it keeps its place and focus.
- **The fresh token** has the 35 seconds of a reading. After that "Connection unavailable" and "Check my access" are there again.

## Held by

- `enquiries/__tests__/use-venue-rooms.test.tsx` (new), `enquiry-standing.test.ts` and `dashboard/__tests__/EnquiriesView.test.tsx`: when the
  venue is asked again and when not, the words for every state, what is read out, the order of the rooms, and the photograph in the first
  second and never after it.
- `components/auth/__tests__/SignInPlace.test.tsx` (new): the three forms under the real Clerk library, with only its script played.
  `components/shared/__tests__/LongWait.test.tsx` (new): the six other pages. `WorkspaceAccess.test.tsx`: the token that nobody answers.
- `e2e/enquiries-diary-answer.spec.ts`, both sizes, extended under their old titles: the venue refused on a desk and never answered on a
  phone, then read, and neither Approve nor "Approve and email" moves. `e2e/hallkeeper.spec.ts`, the case of a visitor who is not signed in:
  the same waits in a browser with nobody to answer them.

## Checked

All on GitHub's own machines, 26 December 2026.

- **Tests:** the project's own check of the whole change on master 2398b3c1e: lint, types, and the 390 test files that reach the changed ones,
  9,686 cases, all passed (run 51975862612).
- **54 faults put back one at a time**, each named by a test (run 51968575196).
- **In a browser, as CI plays them:** the desk's, the letter's, the guard's and the sheet's cases, 81 of 81 with no second try, and the two
  that changed six more times each (run 51968615476). A photograph that comes late, a fact that is lower than the figures beside it, a room's
  name that is given one line, and the product as it was: each turns them red.
- **Looked at in every state**, on a desk of 1440 by 900 and a phone of 390 by 844, 48 pictures (run 51968661139): Approve stands at the same
  height whether the day, the rooms, both or neither could be read; nothing is wider than the screen; "Try again" is 98 by 44 and the keyboard
  reaches it. The first look found two lines that broke badly, and a button that moved ten pixels when a room's name took two lines. The
  pages that wait were looked at once more as they are now, 24 pictures (run 51973733805): the button keeps its place when the service says
  that it cannot start.
- **The order of the style sheets** is another on every page for two of them; none of their 117 pairs of rules that write the same property
  would be decided by it.
- **The live sign-in page before the change**, 70 cold visits in Chromium, Firefox and WebKit, read only: the form stood after 1.0 to 1.5
  seconds in half of them, after 2.4 at the latest, and none stood still. On every one the panel was empty, without words and without a
  form, for a fifth to half a second. That ends here.

## Left as it is

- **How long the scripts themselves may take.** Clerk's loader gives each of its two scripts 15 seconds, or 30 where the page had asked for it
  ahead, before it says that it failed. After 25 there is now a button. A staff page then sends the person to the sign-in page, which tries
  once more by itself, under its own words and with the same button after 25 seconds, before it says that signing in is unavailable.
- The sign-in window inside the planner before the new one (`components/editor/AuthModal.tsx`) says nothing while Clerk has not started. To
  begin again there could cost somebody their work.
- The planner before the new one draws a saved plan in the wrong room when the rooms cannot be read (`stores/editor-store.ts`). Both stand on
  the owner's list with that planner.
- The staff header says "Venue name unavailable" when its one question fails, and does not ask again. Nothing depends on that name.
