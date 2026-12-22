# T-956: links and PDFs that match the plan

- Status: built and checked on the branch `claude/t923-links-and-pdfs`, which stands on master 78f7c0846. Not merged,
  not live.
- Impact: 3. Effort: 1 day. Dependencies: none. A batch of goal 22 ([T-923](T-923-the-platform-on-studio.md)).
- Source: nine findings of the December 2026 review of the planner, taken by goal 22. A guest's PDF could show an
  older plan as current; the PDF's wait had no way out; a view-only link made by mistake could hold one of the plan's
  five places unseen; Stop ended a link at once; two links made in the same minute could not be told apart; a refused
  copy left nothing selected; the organiser and the person they sent a link to could read different last days; and
  a room recorded with more than 1,000 outline points made links nobody could open.

## What has changed

- A guest's PDF is drawn from the plan on screen. A chair moved while the plan was saving for the PDF was left out of
  that save, and the PDF, drawn from the older plan, was offered as current. The plan is now saved again until nothing
  is unsaved before the PDF is asked for. A PDF is withdrawn ("The plan has changed since this PDF was made.") when,
  while it was being made, this tab sent a save of a plan that draws differently, or learnt that one had been saved:
  the file may show that plan, whatever is on screen by the time it comes. So it is withdrawn too when the chair was
  put back and saved again in the meantime, when that save had had no answer yet as the file came, and when the save
  met another tab's layout and the person settled it with "Keep mine" before the file came.
- `lib/saved-as-drawn` holds that rule for anything that leaves the planner: it waits for a piece in the hand to be put
  down, saves until nothing on screen is unsaved, asks for at most five saves and 30 seconds, and
  answers false whenever it cannot say yes. Whether anything is unsaved is read from the editor store, by the store's
  own test, not from one flush's answer: a flush that meets a save already on its way, started by the automatic save
  or by another caller, answers false at once although that save may carry everything, so two callers waiting on one
  save are both told the plan is saved once it is. A revision conflict counts as unsaved: when another tab or device
  has saved the same plan and this tab's save met it, the server holds their layout whatever this screen shows, and no
  save settles it until the person chooses, so it answers false at once and asks for no save. A caller that stops
  waiting aborts its signal, and no save is started for it after that; a save already on its way lands as it would
  have, and so does the one save a flush still under way may send for what the automatic save was about to send. The
  work is never lost by a false: it stays unsaved and the planner's own automatic save goes on with it. A newer layout
  that this tab has not met is not seen: a guest plan has no live layer, so a tab learns of another's save only when
  a save of its own is refused, and a plan with nothing unsaved sends none (see Open).
- While such a clash stands, neither a PDF nor a link is made, and a PDF that arrives while one stands (this tab's
  Save met it during the wait) is not offered. Each says why in the planner's own words for a clash: "This layout was
  changed in another tab, so a PDF can't show what is on your screen until that is settled." (and "a link" for the
  link). Before, the PDF drew the other tab's layout and offered it as current even once this tab had met the clash.
- "Preparing the PDF…" has a Cancel. It stops the request, starts no further save for the PDF, says nothing more
  about it whatever it answers, and puts the keyboard back on "Prepare the PDF".
- The view-only link is saved by the same rule before it is made. Its single save called a save it met on its way (the
  automatic one, or the PDF's) a failure, and said "Your latest change hasn't saved" when it had.
- After any failed attempt to make a link, the working links are read again, so a link made before its answer was
  lost, or the five that refused another, are listed with their Stop. When no answer came the alert says so: "No link
  came back. Check the connection and try again." Where the working links are listed, "If one was made, it is listed
  below, where you can stop it." joins it in the same line but outside the alert, and only once the list read since
  the failure has answered: before, it was shown, and said, while the list below was still the one read before the
  make. A refusal (a 4xx) says, as before, that the link could not be made.
- Stop asks first, in the link's own row: "Stop this link? Whoever has it can no longer open the plan." with "Stop it"
  and "Keep it". The keyboard starts on "Keep it". Escape keeps the link and goes no further, so the phone's "Send your
  plan" sheet, and a link it shows only once, stay open. The question holds the keys through the planner's one keyboard
  owner (`lib/planner-keys`) only while the keyboard is on it: no planner shortcut runs under it then, and with the
  keyboard elsewhere Escape and the shortcuts do what they always do. While the link is stopped the keyboard is on that
  row's Stop, which says it is busy. After a stop the line that says what happened names the link ("Stopped the link
  made 19 Dec, 18:42:07. Anyone holding it now sees that it no longer works."); the keyboard is taken to it, and it is
  said once, not again in the polite region. The line comes first in the block, before its controls: after the list,
  nothing in the phone's sheet followed it that could take the keyboard, so Tab from it left the dialog for the page
  behind. The old line under the list ("Stopping a link is immediate…") is gone: the question says it at the moment it
  matters.
- A link stopped in this view is never listed again, whatever a list read answers: a read asked for before the stop
  and answered after it put the stopped link back, with a working Stop, beside the line that said it was stopped.
- A stop that goes through clears what a failed make said, and offers Make again in place of "Try again". Before,
  "This plan already has five working links. Stop one below to make another." stayed under the line after a stop,
  beside four links, and asked for a second stop, which cannot be undone; and "If one was made, it is listed below"
  stayed once that link was stopped. A stop that fails leaves the words as they were: five links still work. Any other
  refusal (the hourly limit, a change not saved, a clash) is said again if the next make meets it.
- The screen after an enquiry is sent has drawn these same link actions since #698, in place of a link step of its own,
  so what is said here of the link holds there too. Its Stop asked nothing; it asks now, and Escape on the question
  leaves that screen open. The limit's words go once a link is stopped, a make that got no answer points to the list
  below it, and the keyboard stays on Make while it works. The form's own code is not changed; one of its cases, which
  pressed Stop once, now answers the question as well.
- No control in these two blocks is switched off while it works, as Send has not been since T-950: "Copy a view-only
  link", "Preparing the PDF…" and the Stop of the link being stopped say they are busy (`aria-busy`), and they and every
  other Stop while a link is stopped take no press (`aria-disabled`). They look as they did, except that the one that
  has the keyboard is not dimmed, so its ring is not dimmed either. A switched-off control drops the keyboard on the
  bare page, as a real browser showed for each of the three on the desk and the phone; in the phone's sheet the next Tab
  then went to Close, not to the PDF's Cancel beside the busy button. Where the control pressed goes away once its work
  is done, the keyboard left on the bare page goes to what took its place: "Copy again" once a link is copied, Make
  while "Make another" works, the PDF's first offer once it is ready, "Try again" when the wait ends in a refusal while
  the keyboard was on Cancel, and the first Stop once the list is loaded in the place of "Load them again".
- Links made in the same minute show their seconds, in the row and in the Stop button's name, and keep them once one
  of the two is stopped.
- When the browser refuses to copy, the link is selected in its box, from its end back to its start so the box shows
  the address rather than the end of the token, and the sentence beside it says how to copy it on this device: "The
  browser did not allow copying. The link is selected: press Ctrl C to copy it." (⌘C on a Mac; "copy it from the box."
  where there is no keyboard). In the dark dock that sentence takes the row's own colour and size, not the faint
  hint's. Someone typing in another field keeps the keyboard, and is told "Copy the link from the box." instead. Each
  refused press selects it again.
- The last day of a link is read in the venue's clock, as the recipient's page reads it. The API sends the venue's zone
  with each link as it is made and listed; when it was made stays in the organiser's own clock.
- The words say that saving the plan to an account also ends a link, as the API does (links read guest plans only):
  "It works for 30 days, unless you stop it or save the plan to an account." and "Works until …, unless you stop it or
  save the plan to an account."
- The recipient's view takes a room's outline whatever its number of points, as the room itself and its PDF already
  did. Before, a room over 1,000 points answered every link to it with a server error.
- The engineering note on the visitor plan (`docs/engineering/visitor-plan-handoff.md`) says all of this; it still
  said one flush made the PDF match the screen.

## Decisions

- The venue's zone is an optional field of the link, read leniently: a page built before it drops it, a link from an
  API before it is read in the browser's clock, and a value that is no zone name is read as missing, so a clock can
  never hide a link. The web goes live before the API, and both orders work.
- "Made" stays in the organiser's own clock, as it always was: they remember when they made it. Only the last day,
  which two people must read alike, moves to the venue's.
- Stopping asks once and stops at once on the answer. A delayed stop with Undo would leave working a link the screen
  called stopped if the page closed in the meantime.
- A make that loses its answer is not made idempotent. That would need a key stored on the server, and the token
  could still not be shown twice; the list read again shows the link and its Stop.
- The no-answer message comes in two parts, so that nobody is pointed to a list that is not there: when the links
  cannot be read, only the first is shown. The second is shown only once the list below has been read since the
  failure, beside the alert's words but outside the alert itself: added inside it, it would have said the whole alert
  again.
- The outline limit is removed rather than refused at making: a limit could not shorten a room, only leave its links
  unopenable. The seeded rooms have about fifty points between them; production rooms were not read.
- The view-only link is saved by the PDF's rule rather than by one flush. The link reads the plan live, so what it shows
  did not depend on it; what the person was told did.
- `savedAsDrawn` keeps its 30 seconds. They are not shorter than the API's own deadline for one save (a request
  waits at most 20 seconds for a database connection, and its socket is dropped after 30 silent seconds), the person
  can stop sooner with Cancel, and a save it stops waiting for is not cut off: it lands or fails as it would have, and
  the next press waits for it before saving anything more, so nothing is sent twice.
- The line after a stop is placed first in its block rather than the shared focus trap being changed: the trap is
  used by every dialog in the planner, and the placement holds wherever the block is shown.
- A stopped link is filtered out of every list as it is shown, rather than a read in flight being stopped: a link
  stopped cannot work again, so this holds for any read, whenever it lands.
- A stop that goes through clears any refusal of a failed make, not only the limit's: the line after the stop is then
  the newest news, nothing left beside it can have been made untrue by it, and a refusal that still holds costs one
  press to hear again.
- A PDF is judged by every plan this tab sent or learnt of while it was made, not by comparing the plan saved at the
  end with the one saved at the start: a plan that changes and changes back leaves nothing to compare, and the server
  may have drawn it in between. A save counts from the moment it is sent, because the file can come before its answer.
  A save that fails counts too, since it may have been stored; the price is a PDF asked for again.
- A newer layout saved by another tab that this tab has not met is left open, not closed by reading the plan's
  revision before the PDF is asked for: a read beforehand still leaves the drawing to race another save, and only the
  PDF's own answer can say which revision it drew. That answer names none today, and the API's cross-origin answers
  expose no revision header, so the exact fix is an API change of its own.

## Checked

- On GitHub's hosted runners, run 50805288255 at the branch's code (the head differs from it only in this record). Of
  the cases in the files this change touches, these fail on master c025c6ef1's code: the links 33 of 41, the enquiry
  form's sent screen 1 of 39, the PDF 4 of 18 and 5 of 7, the types 2 of 9, and the API, on the runner's own
  PostgreSQL, 3 of 19 (no zone in the list, no zone on a new link, and a server error for a room of 4,000 points). The
  rest pass there: cases master already had, and two new ones that guard what master already did (a PDF withdrawn when
  the plan changes after it was drawn, and offered when only a save of the same plan landed). The cases added or
  changed in this change's latest revision fail on its previous revision's code: the links 12 of 41, the PDF 2 of 18
  and 1 of 7, `savedAsDrawn` 1 of 13. Two changed cases pass there too, as guards: a refused save now also leaves the
  store unsaved, as a real refused save does, and the case where the list could not be read now also checks that no
  pointer to it is shown. All pass on this branch: 118 web, 9 types and 19 API cases, and again ten times each beside
  three busy processes, with no failure. Every web test file that imports a changed module (12 files, 234 cases), both
  PostgreSQL suites on the visitor plan's database (29 cases, none skipped), the whole types package, and lint and
  typecheck of the web (its source and its browser tests), the types and the API: all pass.
- 71 planted faults, each one decision changed in the source, all caught: among them the PDF's signature taken from
  the screen, the list read again only on success, one save taken as enough, the flush's answer trusted over the
  store, a save on its way taken for a failure, a standing conflict ignored, or a save asked for while it stands, a
  conflict called an unsaved change, the link's save trusting one flush, the helper going on after its caller stops,
  no bound on the saves, no time limit, a refusal or the time limit answered as saved, a save answered for a plan
  opened meanwhile, the zone dropped or made required, a room cut to 1,000 points, a claimed plan listing its links,
  Stop without asking, Escape passed on to the sheet, the line after a stop naming no link, said twice or put after
  the list, a stopped link listed again, the seconds lost after a stop, "it is listed below" said before the list was
  read or inside the alert, Make, Prepare or a Stop switched off while it works, the keyboard left on the bare page
  after a link is made, after Make another, after "Stop it", after "Load them again", after a PDF is ready or refused,
  the box selected to the token's end, the refused copy selected after the screen is drawn, and the enquiry screen
  pointed to a list it does not show.
- An earlier run, 50638637127, under load showed the refused-copy sentence reading "Copy the link from the box." for a
  moment before the link was selected: the selection ran after the screen was drawn. It now runs before, and a case with
  a slow render catches the old order every time.
- As drawn: production builds opened as a guest against a stand-in API (run 50805312179), at 1366 by 641 and on a 390
  by 844 phone, driven by the keyboard in Chromium, of this branch, of its previous revision, and of master c025c6ef1.
  On master and on the previous revision the keyboard was on the bare page while a link was made, while the PDF was
  prepared and once it was ready; on the previous revision also while a link was stopped, and Tab from the line after
  a stop went to the page behind the phone's sheet ("Skip to the room"). On this branch it stays on the control at
  work, goes to what took its place (Copy again, the file's Download, the line after a stop) and, from that line, to
  "Copy a view-only link" inside the panel. Also drawn: the working links with two made in the same minute; Stop
  asking; Escape on the question, after which the Share lens and the phone's sheet are still open; the list after a
  stop (the line names the link, the link left keeps its seconds, the polite region is empty); a refused copy (the
  link selected from its end back to its start, the box showing the address; in the dock the sentence in the row's own
  colour and size); a make whose answer never came; and the PDF prepared, with its Cancel reached by Tab, and after
  Cancel. A busy Stop without the keyboard measures as a switched-off one did (0.6 opacity); the control at work that
  has the keyboard measures 1, so its ring is not dimmed.
- Old and new builds together were checked at the contract each reads (the shared types; the API's answers as a page
  from before the zone parses them; the web reading a link without a zone), not by running a built old page against
  the new API.
- The link's and the PDF's refusals were read through the real client from the routes' own answers (the limit of
  five, the hourly limit with its seconds, a plan not found, an id refused, a server too busy), on this computer: each
  is said in the screen's own words, never the API's.

## Open

- A newer layout saved by another tab or device that this tab has not met. With nothing unsaved here, no save of this
  tab's meets it, so a PDF prepared then draws the other tab's layout and is offered as current, and a link is made, as
  on master. Settling it needs the PDF's answer to name the revision it drew (read with its pieces) and the page to
  compare that with the revision it last saved.
- `savedAsDrawn` answers false without saying why (a refused save, five saves used while the plan kept changing, a
  piece held for 30 seconds), and the PDF and the link say "Check the connection" for each; only a revision conflict,
  which they read from the store, is named. A caller that needs the reason will need more than a boolean.
- After the hourly limit's refusal, and after a refusal it has no words for, a link's words end "or share the plan as a
  PDF", which the screen after an enquiry is sent does not offer; the planner behind it does. So it was before this
  change (T-955's record lists it).
- While the limit of five stands, Make still reads "Try again" beside "Stop one below to make another", as before.
- A stop answered while a make is on its way, and before that make's own refusal, leaves the limit's words beside four
  links; "Try again" then makes one. Read in the code, not seen.
- The error lines of the PDF and the link are put into the page already holding their words (`role="alert"`), which
  is not reliably read out; so they were before this change. Each would be in the page from the start, empty, and be
  given its words when they come.
- Two links made in the same second show the same time, to the second.
- The hourly limit's words say "Try again in an hour" without the time the server gives (`retryAfterSeconds`); the
  limiter's window is fixed, so the wait can be shorter. So they said before this change.
- "If one was made, it is listed below" is shown, not announced: someone who stays on "Try again" with a screen reader
  hears only that no link came back. A region in the page from the start, empty, given the words once the list is
  read, would say it once.
- A keyboard on the bare page is taken to what replaced the control pressed, but a press in the room during the wait
  can also leave it there; the PDF's first offer then takes it, so a later Enter acts on that offer. Read in the code,
  not seen in a browser.
- A refusal the planner's own ids cannot draw (400, an id that is no UUID) and a server too busy to answer (503) are
  told "Check the connection", as before this change; the routes' own words are never shown.
- The planner's focus trap counts only controls Tab can reach, so a dialog that puts the keyboard on a line after its
  last control lets Tab leave it. This batch keeps its line before its controls; the trap itself is unchanged.
- "The link is selected" stays beside the box after a click elsewhere has cleared the selection.
- The view-only page's "Download as PDF" still gives no sign while the file comes.
- Whether a link should go on working once its plan is saved to an account is not decided. The rule as built (it
  ends) is kept, and the words now say so.
