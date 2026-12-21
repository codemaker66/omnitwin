# T-956: links and PDFs that match the plan

- Status: built on the branch `claude/t923-links-and-pdfs`, two commits and this record on master 22b7a66d6. Not yet
  in a pull request, not merged, not live.
- Impact: 3. Effort: 1 day. Dependencies: none. A batch of goal 22 ([T-923](T-923-the-platform-on-studio.md)).
- Source: nine findings of the December 2026 review of the planner, taken by goal 22. A guest's PDF could show an
  older plan as current; the PDF's wait had no way out; a view-only link made by mistake could hold one of the plan's
  five places unseen; Stop ended a link at once; two links made in the same minute could not be told apart; a refused
  copy left nothing selected; the organiser and the person they sent a link to could read different last days; and
  a room recorded with more than 1,000 outline points made links nobody could open.

## What has changed

- A guest's PDF is drawn from the plan on screen. A chair moved while the plan was saving for the PDF was left out of
  that save, and the PDF, drawn from the older plan, was offered as current. The plan is now saved again until nothing
  is unsaved before the PDF is asked for, and a PDF is withdrawn ("The plan has changed since this PDF was made.") when
  the furniture saved by the time it arrives differs from the furniture saved when it was asked for.
- `lib/saved-as-drawn` holds that rule for anything that leaves the planner: it waits for a piece in the hand to be put
  down, saves until the plan on screen is the plan the server holds, asks for at most five saves and 30 seconds, and
  answers false whenever it cannot say yes. Whether anything is unsaved is read from the editor store, not from one
  flush's answer: a flush that meets a save already on its way, started by the automatic save or by another caller,
  answers false at once although that save may carry everything, so two callers waiting on one save are both told the
  plan is saved once it is. A caller that stops waiting aborts its signal, and no further save is asked for on its
  account. The work is never lost by a false: it stays unsaved and the planner's own automatic save goes on with it.
- "Preparing the PDF…" has a Cancel. It stops the request and the saves made for the PDF, says nothing more about it
  whatever it answers, and puts the keyboard back on "Prepare the PDF".
- After any failed attempt to make a link, the working links are read again, so a link made before its answer was
  lost, or the five that refused another, are listed with their Stop. When no answer came the message says so: "No
  link came back. Check the connection and try again.", followed, where the working links are listed and could be
  read, by "If one was made, it is listed below, where you can stop it." A refusal (a 4xx) says, as before, that the
  link could not be made.
- Stop asks first, in the link's own row: "Stop this link? Whoever has it can no longer open the plan." with "Stop it"
  and "Keep it". The keyboard starts on "Keep it". Escape keeps the link and goes no further, so the phone's "Send your
  plan" sheet, and a link it shows only once, stay open. After a stop the line that says what happened names the link
  ("Stopped the link made 19 Dec, 18:42:07. Anyone holding it now sees that it no longer works."); the keyboard is
  taken to it, and it is said once, not again in the polite region. The old line under the list ("Stopping a link is
  immediate…") is gone: the question says it at the moment it matters.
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
- The no-answer message comes in two parts, so a screen that lists no working links says only what it knows. The
  second part is shown only while the list below could be read.
- The outline limit is removed rather than refused at making: a limit could not shorten a room, only leave its links
  unopenable. The seeded rooms have about fifty points between them; production rooms were not read.
- The view-only link keeps its single save before it is made. The link reads the plan live, so a move still saving
  reaches whoever opens it.

## Checked

- On GitHub's hosted runners, run 50708069019 at the branch's code: the new and changed cases fail on master
  22b7a66d6's code (the links 27 of 35; the enquiry form's sent screen 1 of 39; the PDF 2 of 17 and 4 of 6; the types
  2 of 9; the API, on the runner's own PostgreSQL, 3 of 19: no zone in the list, no zone on a new link, and a server
  error for a room of 4,000 points) and pass on this branch: 109 web, 9 types and 19 API cases, and again ten times
  each beside three busy processes, with no failure. Every web test file that imports a changed module (12 files, 227
  cases), both PostgreSQL suites on the visitor plan's database (29 cases, none skipped), the whole types package, and
  lint and typecheck of the web (its source and its browser tests), the types and the API: all pass.
- `savedAsDrawn`'s new cases fail on its earlier form, checked on this computer one file at a time: two callers waiting
  on one save were answered "saved" and "not saved" while the plan was saved, and a caller that had stopped waiting
  went on saving. The PDF's Cancel case fails when the PDF does not pass its signal (a second save is asked for).
- 51 planted faults, each one decision changed in the source, all caught: among them the PDF's signature taken from
  the screen, the list read again only on success, one save taken as enough, the flush's answer trusted over the
  store, a save on its way taken for a failure, the helper going on after its caller stops, no bound on the saves, no
  time limit, a refusal or the time limit answered as saved, a save answered for a plan opened meanwhile, the zone
  dropped or made required, a room cut to 1,000 points, a claimed plan listing its links, Stop without asking, Escape
  passed on to the sheet, the line after a stop naming no link or said twice, the seconds lost after a stop, the box
  selected to the token's end, the refused copy selected after the screen is drawn, and the enquiry screen pointed to
  a list it does not show.
- An earlier run, 50638637127, under load showed the refused-copy sentence reading "Copy the link from the box." for a
  moment before the link was selected: the selection ran after the screen was drawn. It now runs before, and a case with
  a slow render catches the old order every time.
- As drawn: a production build opened as a guest against a stand-in API (run 50712642480), at 1366 by 641 and on a
  390 by 844 phone: the working links with two made in the same minute; Stop asking; Escape on the question, after
  which the Share lens and the phone's sheet are still open and the keyboard is on that row's Stop; the list after a
  stop (the line names the link, the link left keeps its seconds, the keyboard is on the line and the polite region is
  empty); a refused copy (the link selected from its end back to its start, the box showing the address; in the dock
  the sentence in the row's own colour and size); a make whose answer never came; and the PDF being prepared with its
  Cancel, and after it. The frames before the change are from master 7b07ca035 (run 50639824142); no file this batch
  changes has changed on master since.
- Old and new builds together were checked at the contract each reads (the shared types; the API's answers as a page
  from before the zone parses them; the web reading a link without a zone), not by running a built old page against
  the new API.

## Open

- The enquiry form's sent screen has its own copy of the link step: it reads the last day in the browser's clock, says
  "unless you stop it" without the account, and its "five working links. Stop one below" has no list below, as before.
  Its error words come from the shared hook, so they changed with it: "share the plan as a PDF" in place of "send the
  PDF instead", and "No link came back. Check the connection and try again." for an answer that never came, where it
  said the link could not be made. That form belongs to the batch that replaces its copy with these actions.
- A save there and back again while the PDF is drawn leaves the furniture saved at the end the same as at the request,
  so a PDF drawn from the save in between would be offered. It needs a save to land before the server reads the plan;
  the PDF's answer carries no revision that would settle it exactly.
- `savedAsDrawn` answers false without saying why (a refused save, five saves used while the plan kept changing, a
  piece held for 30 seconds), and the PDF says "Check the connection" for each. A caller that needs the reason will
  need more than a boolean.
- "The link is selected" stays beside the box after a click elsewhere has cleared the selection.
- The view-only page's "Download as PDF" still gives no sign while the file comes; that half is in the words batch,
  and the printable sheets' wait is in the guest list's.
- Whether a link should go on working once its plan is saved to an account is not decided. The rule as built (it
  ends) is kept, and the words now say so.
