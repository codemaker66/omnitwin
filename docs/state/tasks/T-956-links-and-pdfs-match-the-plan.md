# T-956: links and PDFs that match the plan

- Status: built on the branch `claude/t923-links-and-pdfs`, two commits on master 7b07ca035. Not yet in a pull
  request, not merged, not live.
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
  other furniture was saved while it was drawn.
- `lib/saved-as-drawn` holds that rule for anything that leaves the planner: it waits for a piece in the hand to be put
  down, saves until the plan on screen is the plan the server holds, asks for at most five saves and 30 seconds, and
  answers false whenever it cannot say yes. The work is never lost by a false: it stays unsaved and the planner's own
  automatic save goes on with it.
- "Preparing the PDF…" has a Cancel. It stops the request, says nothing more about it whatever it answers, and puts
  the keyboard back on "Prepare the PDF".
- After any failed attempt to make a link, the working links are read again, so a link made before its answer was
  lost, or the five that refused another, are listed with their Stop. When no answer came the message says so: "No
  link came back. If one was made, it is now among your working links, where you can stop it. Check the connection and
  try again." A refusal (a 4xx) says, as before, that the link could not be made.
- Stop asks first, in the link's own row: "Stop this link? Whoever has it can no longer open the plan." with "Stop it"
  and "Keep it". The keyboard starts on "Keep it", Esc keeps the link, and after Stop it the keyboard is on the line
  that says what happened. The old line under the list ("Stopping a link is immediate…") is gone: the question says it
  at the moment it matters, and the two no longer stand one above the other after a stop.
- Links made in the same minute show their seconds, in the row and in the Stop button's name.
- When the browser refuses to copy, the link is selected in its box and the sentence beside it says how to copy it on
  this device: "The browser did not allow copying. The link is selected: press Ctrl C to copy it." (⌘C on a Mac; "copy
  it from the box." where there is no keyboard). Someone typing in another field keeps the keyboard, and is told
  "Copy the link from the box." instead. Each refused press selects it again.
- The last day of a link is read in the venue's clock, as the recipient's page reads it. The API sends the venue's zone
  with each link as it is made and listed; when it was made stays in the organiser's own clock.
- The words say that saving the plan to an account also ends a link, as the API does (links read guest plans only):
  "It works for 30 days, unless you stop it or save the plan to an account." and "Works until …, unless you stop it or
  save the plan to an account."
- The recipient's view takes a room's outline whatever its number of points, as the room itself and its PDF already
  did. Before, a room over 1,000 points answered every link to it with a server error.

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
- The outline limit is removed rather than refused at making: a limit could not shorten a room, only leave its links
  unopenable. The seeded rooms have about fifty points between them; production rooms were not read.
- The view-only link keeps its single save before it is made. The link reads the plan live, so a move still saving
  reaches whoever opens it.

## Checked

- On GitHub's hosted runners, run 50644120069 at the branch's head: the new and changed cases fail on master
  7b07ca035's code (the links 23 of 31; the PDF 2 of 17 and 2 of 4; the types 2 of 9; the API, on the runner's own
  PostgreSQL, 3 of 19: no zone in the list, no zone on a new link, and a server error for a room of 4,000 points) and
  pass on this branch: 60 web, 9 types and 19 API cases, and again ten times each beside three busy processes, with no
  failure. Every web test file that imports a changed module (12 files, 226 cases), both PostgreSQL suites on the
  visitor plan's database (29 cases, none skipped), the whole types package, and lint and typecheck of the web (its
  source and its browser tests), the types and the API: all pass.
- 35 planted faults, each one decision changed in the source, all caught: among them the PDF's signature taken from
  the screen, the list read again only on success, one save taken as enough, no bound on the saves, no time limit, a
  refusal or the time limit answered as saved, a save answered for a plan opened meanwhile, the zone dropped or made
  required, a room cut to 1,000 points, a claimed plan listing its links, Stop without asking, the keyboard not on
  "Keep it", and the refused copy selected after the screen is drawn.
- An earlier run, 50638637127, under load showed the refused-copy sentence reading "Copy the link from the box." for a
  moment before the link was selected: the selection ran after the screen was drawn. It now runs before, and a case with
  a slow render catches the old order every time.
- As drawn: a production build opened as a guest against a stand-in API, before (master 7b07ca035, run 50639824142)
  and after (run 50645021387), at 1366 by 641 and on a 390 by 844 phone: the working links with two made in the same
  minute, Stop asking, the list after a stop, a refused copy, and the PDF being prepared with its Cancel and after it.
- Old and new builds together were checked at the contract each reads (the shared types; the API's answers as a page
  from before the zone parses them; the web reading a link without a zone), not by running a built old page against
  the new API.

## Open

- The enquiry form's sent screen has its own copy of the link step: it reads the last day in the browser's clock and
  says "unless you stop it" without the account. That form belongs to the batch that replaces its copy with these
  actions; until then it keeps working unchanged.
- The view-only page's "Download as PDF" still gives no sign while the file comes; that half is in the words batch,
  and the printable sheets' wait is in the guest list's.
- Whether a link should go on working once its plan is saved to an account is not decided. The rule as built (it
  ends) is kept, and the words now say so.
