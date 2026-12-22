# T-935: an Event details save changes only what that person changed

- Status: in review.
- Impact: 4. Effort: 1 day. Dependencies: none. Built on the Event details sheet as T-881 (#636) left it.
- Source: a finding of the December 2026 review of the planner, taken by goal 22.

## What has changed

Event details is the sheet of instructions for the hallkeeper: special instructions, the day-of contact, access
notes, phase deadlines, accessibility, dietary counts and the guests' allergy note, the door schedule and Martyn's Law
readiness. Two people who each changed it saved over one another. Save sent the whole set of instructions the sheet
had opened with, and the API put it back whole, with no check that it had changed meanwhile, so the later save
silently reverted the earlier one, an allergy note included. A client's sheet that opened filled in from their
remembered allergy note counted as changed, so its save could put an empty note for the hallkeeper back over one the
venue's staff had saved meanwhile.

- The sheet sends the copy it opened with beside its edited copy. The API merges the save onto the instructions as
  stored when it writes, field by field: a field the sheet left alone keeps what is stored, and a field changed only on
  the sheet takes the sheet's value. Blocks are merged key by key, so two people may change a dietary count and the
  allergy note, or a contact's phone and email, and two people who each add the same block keep what each put in it. A
  list (phase deadlines, doors), a piece of text, a number, and a block removed whole are each one value. A Martyn's Law
  record removed whole is not: each of its parts is emptied, and a part somebody added meanwhile stays, with nobody
  asked. A person, the day-of contact or the duty lead, is one value where the two name different people: neither's
  phone or email is put under the other's name.
- Two values that read the same are no collision, and nobody is asked: the same words on the same lines, whatever spaces
  stand between and around them, in a text or in a door's note; and a section with nothing in it against no section.
  Asked, the person would be shown the same words twice, or "Now empty" with nothing of theirs beside it. The save goes
  through with the sheet's own. Where both sides touched a text, the same rule says who changed it: one that only gained a
  space did not, and the other's words stay. A contact whose two names differ only by a space is one person.
- A line break does count: the hallkeeper's screen, the PDF and the notice all draw it. A paragraph put on lines is a
  change like any other, kept beside what somebody else changed elsewhere, and asked about where the other changed that
  text too. Values are compared as they read only one at a time, never a whole section or the whole sheet: there one
  field's space would decide for every other field.
- A field changed on the sheet and elsewhere, to values that read differently, is a collision, and nothing is saved. The
  sheet keeps what was typed and says, in its footer: "These details changed after you opened them, and what you typed
  is still here, but not saved." Each field that collided is listed by its own title, in the sheet's order, with two
  lines: "Saved now", what the layout holds there, and "Yours", what the person has there. All that the two differ in
  stands there, above the answers, so that nobody replaces words that were not there to see, and the person's own value
  for a second field is there too, wherever the field is on the sheet. It does not say who made the change: the API does
  not, and it may have been the same person in another tab.
- The values are never cut short to make room, only where a cut leaves out nothing the two differ in (the next point).
  While the notice stands the sheet reaches nearly to the foot of the window and the fields above give way first; in a
  window too short for the notice (a 320 phone, a phone on its side) the footer scrolls as a whole, the answers come
  after the values, and "More below" shows at its foot while something is. Each time a save is refused, the footer is
  brought to the notice's sentence, wherever it stood: refused again after "Replace with mine", a short window's footer
  was at its foot, where the person had scrolled to press, and the newer values would have stood above what shows with
  the answers in view below them. From the sentence, every value is passed again on the way down to the answers. A
  failure of either answer is said under the answers, where the person pressed, and the footer is brought down to it,
  clear of "More below", as far as the answer the keyboard is on stays in sight; where the keyboard had dropped to the
  page, giving it back to the notice does not scroll that reason away. Close, the footer's only button while the notice
  stands, is 44 px tall, as the answers are.
- Two long values are each cut to their first lines, with "Show all", only where all that leaves out is the same in
  both. Where it is not, both stand whole, however long. A difference left out reads as none: two texts that begin alike
  look the same, and the allergy note is the last line of its section.
- The saved values are in the sheet's own words, never a key or JSON: text as it was written; a contact or a duty lead
  on one line; each deadline and each door on a line, with its times as the sheet's own time fields show them; a box as
  Yes or No; a Martyn's Law answer as Briefed, Not briefed or Not checked; "Now empty" where the value was removed. A
  value this page cannot read says "Saved, but it can't be shown here.", and "Replace with mine" is then held, and says
  why: "A saved value can't be shown here, so yours can't replace it." Over a whole list, contact or section the notice
  adds "Either answer replaces the whole list. The two are not combined.", and where the person's own is empty, that
  replacing clears what is there.
- The planner's Back question (T-886) asks after a save with no answer too, as Close does: its guard reads the same
  "unsaved or unknown" state (with the one exception below, as before this change).
- Two answers of equal weight. "Replace with mine" saves the person's values over the collided values only, and every
  other change made elsewhere stays; while it saves, the button shows the shared working indicator and reads
  "Saving…". Either answer that cannot act yet stays a place for the keyboard, so that what it waits for is read
  out. "Use what is saved" sends nothing. It puts the saved values in those fields and leaves everything else the
  person typed or removed as it was, still to be saved (a section the person removed comes back as it is saved; a
  Martyn's Law record they removed gets only the saved value, as the API merges inside it), and the footer says so:
  "Now showing what is saved in Special instructions. Your other changes are not saved yet." Where a saved value does
  not read, the second answer is "Reload the sheet", which says that it drops everything typed.
- While the choice stands it has the footer to itself. The sheet's Save is not offered, because it could only be refused
  again, and Close asks one question in the notice's place: "Close without saving?", with "Keep editing", which goes
  back to the notice, and "Discard changes". A field the person puts back to how it opened, or types the saved words
  into, drops out of the notice, a space more or less making no difference; with none left the notice goes and Save is
  back. A part of a section that a colleague emptied drops out too once the person has taken the whole section off,
  since the notice would show nothing beside nothing: the next save asks about the section.
- The keyboard goes to the notice when the save is refused, which is how a screen reader comes to read it, once: its
  sentence, and then the values, which describe it. It is given without the browser's own scroll, which would bring
  the foot of a notice taller than the footer into view and take the sentence out of it. The first field it is about
  scrolls into view above it. Somebody who has gone back to typing is left where they are, and the same sentence is
  said by the footer's status line instead. Once answered, the keyboard goes to Save, or to Close when nothing is left
  to save.
- Save keeps the keyboard while it works, through any check of an earlier save before it: it says it is busy
  (aria-busy) and takes no press (aria-disabled), and is not switched off, which drops the keyboard to the page.
- A save refused for any other reason is said in the sheet's own words, from the route's code, and never in the API's
  ("Validation failed", "Insufficient permissions"). Where the refusal names a field, the sheet names it as the sheet
  does: "Day-of contact, Email can't be saved as it is, so nothing was saved. Check it, then save again." It has its own
  words for a layout with the events team for review, or approved; one this account can't change; one that can't be
  found; a write that met another at the same moment; too many requests, with the seconds to wait; and a save too late
  to write. A server error may have saved it, and says so: "Something went wrong on the server. This may not be saved:
  save again in a moment." A dropped connection, a sign-in that has run out and an answer the page cannot read keep the
  web app's own words (see Open for the last). Those for the sign-in do not say that nothing was saved.
- "Replace with mine" goes over what the person was told of, and nothing else. The refusal says which values collided
  and what the layout holds at each, and the sheet sends those back with the same save. The API writes the person's
  value there while the layout still holds what they were told. If it was changed again, or the person has since
  changed another value that collides, the save is refused again, and the notice shows the newer values and begins
  "These details changed again in the meantime". The copy the sheet opened with stays what the save is merged from
  until a save lands, or the layout is read after a save with no answer (below), so a save that is refused leaves
  nothing behind it: a field put back to how it opened is nobody's change, and the colleague's value stays.
- A save over a collision that the server refuses for another reason keeps the notice and its choices. One that ends
  with no answer, or with a server error, may have saved the person's own all the same, so the notice no longer shows
  what is saved: it gives way to the failure and to Save, which reads the layout first (below), and "Use what is saved"
  is not offered. Once Save has read the layout, that earlier refusal is dropped, not shown again: its values were the
  layout's before the reading. The save that follows is refused afresh, with what the layout holds then, if it still
  collides. "Replace with mine" waits for the day-of contact's name, as Save does, and the button says so.
- Once a save lands, the sheet shows what the layout now holds, a change made elsewhere to a field it left alone
  included, so it does not show an older allergy note beside "Saved at". The exception is a sheet typed in while the
  save was on its way: what was typed stays as typed, so the sheet keeps its own copy (see Open). A close asked for over
  that save still closes. An answer that does not read as event details leaves the sheet as it is.
- A save that ended with no answer (the connection dropped, the sheet's fifteen seconds ran out, or a server error) may
  be on the layout all the same, or still on its way to it. Until that is known the footer says "Unsaved changes", Close
  asks first ("Your last save had no answer, so it may or may not be on the layout. Saving now checks that first."),
  Back, a reload and a closed tab ask too, and nothing is called saved. The exception is a client's sheet that holds
  only the allergy note it filled in from their remembered one: as before this change, Close asks there and Back, a
  reload and a closed tab do not, since opening the sheet again fills it in again or shows the layout's note. Before the
  next save, "Save and close" included, the sheet reads the layout again. Each field that save changed then goes by what
  the layout holds: the words sent if those are there, the opening ones if those are. So words the person has since
  taken back out are sent as their change and come off the layout.
- A reading proves nothing while the save could still land. The API writes a save of Event details within ten seconds
  of receiving it or not at all (below), so where a late landing would leave something the sheet no longer holds (words
  taken back out, or changed again, or a colleague's change in between), the sheet waits until twelve seconds after it
  gave up on that save, saying "Checking your last save first…" beside Save's working indicator, and reads the layout
  again. A reading begun before then is not trusted, however late it answers: it may be older than the landing. Nor is
  part of that save found on the layout: a colleague may have saved the same words, while the rest of it is still on its
  way. A save pressed again with the same words is sent at once: landing late, the lost one would write the same.
- Where the layout holds neither, somebody has changed the field since, and whether the lost save came first cannot be
  known, nor whether the colleague's words were built on the person's. Whichever of the person's two values the sheet
  shows is sent as their change from the other, so the API refuses it and the notice asks. That holds whatever the
  person types there next: their own words again, the old ones, or more, until they choose or type the saved words.
  Nothing typed is touched by that read. If it fails, or what comes back does not read, nothing is sent and the footer
  says: "Your last save had no answer, and the layout couldn't be read to check it. What you typed is still here and may
  not be saved: check your connection, then save again." Found stored with nothing left to add, the save is called
  saved, and recorded once in the planner's action log. A save the server answered with a refusal is not read again. A
  colleague who has put the field back to exactly how it opened is the case this misses: the layout then reads as if the
  lost save had never landed, and the person's own is saved over the colleague's with nobody asked (see Open).
- The write is a conditional update. It lands only while the layout still holds exactly the instructions the save was
  merged onto. If they changed in between (another sheet's save, the allergy note's retention date, a person's
  erasure), the save reads them again and merges again, up to four times. No migration and no new lock.
- A save of Event details writes within ten seconds of reaching the API or not at all: the time is counted from when
  the request arrives, before its body is read or its sender signed in, and each write runs in a transaction whose
  statements the database ends when the time left runs out, a wait for the row's lock included, and none is begun
  once it has. A save too late to write is answered 503 with "The server was too slow to save these
  event details, so nothing was saved. Save again." and its own code, which the sheet takes as a refusal: nothing to
  read again.
- Saves of the layout's gangway review and its kind of event carry no instructions: they are not checked and never
  refused, and written at the same moment as Event details, every one of them is kept.
- A save of instructions that does not send the copy it opened with is refused (428) and writes nothing. Only a page
  opened before this change sends one. That page shows the API's own words in its existing red notice and keeps what
  was typed: "This page is out of date, so these event details were not saved. Copy anything you typed, then reload
  the page and save again."
- A client who ticks "remember" while saving some other change: the API now keeps the allergy note as stored, and a
  colleague may have changed it since the sheet opened. The sheet reads the note the save's answer names and
  remembers nothing it did not write, with its existing words: "This layout's allergy note has changed since you
  opened it. Reopen the details to see it."

## Decisions

- Merge field by field rather than refuse any save made after any change to the layout: two people changing
  different fields both keep their change, and only a real collision asks the person anything.
- A conditional update rather than a transaction that holds the row while it merges: the layout's row takes no new
  lock order against a review submit or the shared global lock its writes take.
- A save without the opening copy is refused rather than taken whole as before, because an open page from before this
  change would otherwise go on reverting colleagues' notes until it is reloaded. The cost, during a deploy: a page
  opened before it must be reloaded to save Event details, and if the API restarts before the new web build is live,
  Event details saves from every page are refused (nothing lost, the words kept) until it is. The other way round, the
  new page's saves are taken whole by the old API, as before this change, until the API restarts; nothing is refused.
- The collision is told in the sheet's gold, not the red of a failure: nothing went wrong on the person's side.
- Using what is saved no longer drops everything typed and loads the sheet again, because losing typing that did not
  collide is a harm of its own. Each saved value goes into two copies: the draft, and the copy the sheet opened with,
  which the next save is merged from. The two then agree in that field, so the next save changes nothing there,
  whatever the layout holds by then, and cannot collide over it again. Everything else typed still differs from the
  opening copy, and is saved as the person's change. It sends nothing by itself, so the person sees the saved words in
  their fields, and can add to them, before saving the rest.
- After a client uses the venue's allergy note in place of one filled in from memory, the "remember" box stands as it
  would had the sheet opened on that note: unticked, so the venue's words are not remembered as the client's.
- The notice cannot say who made the change, or when. The refusal carries neither, and saying either would need the API
  to send it.
- The refusal names the collided values rather than sending a new copy to save from. A copy that replaces the sheet's
  own opening copy turns the sheet's untouched text into a change as soon as that save does not land.
- Over a list (phase deadlines, doors), "Replace with mine" puts the person's whole list in place of the stored one, an
  entry a colleague added to it included. The notice shows the stored list and the person's own, and says that the whole
  of it is replaced.
- Two long values that differ anywhere past their first lines are shown whole, rather than with the difference picked
  out of them: what is on screen is then what was written, and nothing has to be worked out, or trusted, before "Replace
  with mine" is pressed. The cost is a longer way down to the answers.
- A save that had no answer is settled by reading the layout, and a reading is trusted only once that save can no
  longer land. Without a limit on the API's side no wait would be long enough: a request can wait for database
  connections for up to 20 seconds after its body arrives, and nothing limited how long its write ran. Ten seconds is
  inside the sheet's own fifteen, so a slow server answers that it was too slow and saved nothing to a sheet that still
  waits, rather than writing after it has given up; the sheet waits two seconds more than that for the write itself.
- A field a lost save left unsettled keeps the person asked rather than taking a guess at what they meant. The copy a
  save is merged from is worked out afresh from what the sheet shows, each time, so typing their own words again after
  being asked cannot count as putting them back.
- After "Replace with mine" ends with no answer the notice gives way rather than standing beside the failure, because
  what it says is saved may no longer be so, and "Use what is saved" would then put the colleague's words on the sheet
  while the layout held the person's. For the same reason it does not come back once the layout has been read: the
  save that follows asks afresh, with the layout's values as they are by then.
- "Replace with mine" is held where a saved value cannot be shown (a web build older than the API, or a stored value
  that does not read) rather than offered over it: the change exists so that nobody writes over words they have not
  seen. "Reload the sheet" shows the value, and says that it drops what was typed.
- The sheet words a refusal from the route's code rather than showing the API's message: those messages are written for
  whoever reads the API's logs. A dropped connection and a sign-in that has run out are the web app's own words, and
  are kept.
- Rolling back: once this API is live the web is not rolled back past this change unless the API is rolled back first.
  The rule and its reason are in docs/operations/deploy-flow-current.md.
- `metadata: null`, which clears every key, is unchanged. No page sends it.

## Checked

On 22 December 2026, on this change merged with master as of `3c2cf60ca`: hosted run 51118578314 (instrument commit
`98ec3152c`, on a branch that is never merged) on GitHub's Linux runners: every step as it should be, but for three
planted faults that no case caught (below). The frames in Chromium are of an earlier head of the same day (run
51079946624, instrument commit `01c973a68`); what was changed since decides what is compared, and draws nothing new: the
three points on Chromium.

- The callers. Event details is the only thing in the repository that sends a layout's instructions to this route: the
  app, Studio's plan bundle, the shared types, the API's scripts and seeds, the browser tests, the Journeys, `tools`
  and `scripts` were searched on the merged tree. The planner's two other writes of a layout's metadata, and Studio's
  two, carry no instructions. The API tests whose saves of instructions should land send the opening copy.
- The route, on a disposable PostgreSQL. `event-details-concurrent-save-postgres.test.ts` (13 cases) runs it with the
  saves really at once: a held row lock makes each save read the instructions and then wait at its write, the race two
  open sheets run. Two saves of different fields both keep their change; two of the same field give one 200 and one 409
  naming the collided value, and the refused one wrote nothing; saving over a collision puts the person's value in only
  where the layout still holds what they were told; a client's sheet filled in from a remembered note does not put back
  a staff note saved meanwhile; a write made from outside the route (the allergy note blanked) is merged onto; a gangway
  review and an event kind written at the same moment are kept and not refused; a save without its opening copy gets 428
  and writes nothing; an older record's missing keys are not taken for changes; the same words saved twice at once, one
  with a space after them, ask nobody; and a save held past its time at the row's lock, one whose time ran out before it
  could write, and one held before its handler began each answer 503 and write nothing. On master's own route 9 of the
  13 fail.
- With the merge alone (`event-instructions-merge.test.ts`) and the list of PostgreSQL suites CI must run in full
  (`required-postgres-suites-check.test.ts`), 62 API cases. The API test files that import the route or send it a PATCH
  (11 files, 256 cases), and the 72 other files without a database that reach it through the server or read the API's
  source (1,039 cases): all pass. The platform gate (80 files, 1,292 cases) and the integration gate (49 cases) on
  PostgreSQL, API lint and typecheck: clean.
- The sheet: 269 web cases in seven files (the notice, its saves, the save after one with no answer, closing, leaving,
  and the two helpers). On master's own sheet 94 of them fail: all 46 of the notice, 12 of the 15 of its saves, 34 of
  the 37 of the save after one with no answer, and 2 on leaving.
- Two long values. The notice first cut each to its first lines wherever they differed, and "Replace with mine" stood
  one press away from an allergy line that was not on screen. The four cases that hold this fail on that notice: a line
  added at the end by each, the last of four doors, the last of five deadlines, and a Dietary section removed while a
  colleague added its allergy note.
- Every web test file that imports the sheet, its modules or the planner page (101 files, 2,295 cases, the list made
  from the merged tree) passes, and so do the 258 files that reach them only through another module or that sweep the
  source (5,443 cases; 26 more skipped themselves: 12 need a built site, which CI makes, and 14 are for a desk in a
  phone's pass or the other way round). Lint on the changed files, and the typecheck of the app and of its browser
  tests: clean.
- 177 copies of the changed code, each with one decision removed or inverted (144 of the sheet and its helpers, 33 of
  the route, the merge and the list), each against the new cases after a control run with nothing changed. 174 were caught
  in the set. The other three compared a whole section, or the whole sheet, as it reads, which can lose a space that one
  person typed: a case added after the set catches each (run on a desk machine), so there are now 63 API cases.
- The new cases twenty times over beside three busy processes, the web's 269 and the API's 40: no failure. The case that
  puts the keyboard on Close once the person's own is saved had failed once in ten such runs on 21 December, because it
  read the keyboard before it had moved; it waits for it now, and passed all twenty of this set as well.
- Against the API's own merge: 12,000 made-up layouts; no two values that read the same are ever offered; using what is
  saved and then saving never collides there again, never writes over the layout's values there, and keeps every other
  change typed or removed; and where two long values are cut, every line left out of either stands in the other. 480
  random walks of the real sheet against a stand-in that merges with the API's own module and lets a save land up to ten
  seconds late, also after a dropped connection, with short values and long ones alike in part, judged by their own
  record ("Saved at" or "No unsaved changes" beside the person's own late words; a colleague's words replaced where a
  line of them that the person had not typed too was never on screen): none. On the notice that cut every long value, 10
  of the same 480 replace such a line. In no walk does a colleague put a field back to how the sheet opened it (see
  Open).
- In Chromium, on a production build against a stand-in API, at 1366 by 641, 390 by 844, 320 by 568 and a phone on its
  side: 96 frames of this code, each meeting the rules that follow by its own measurements.
- Of those, 28 are of long values: a line added at the end by each, the Dietary section removed while a colleague added
  its allergy note, and a first line that differs over the same rest. Every line that differs, and in the first two
  every line there is, was in view before "Replace with mine" was reached. On the notice as it was before, at every one
  of the four sizes, neither allergy line was.
- The other 68 are the screens photographed on 21 December. After each refusal, the second after "Replace with mine" met
  a further change included, the notice's sentence in view, the keyboard on the notice, and no saved value above what
  shows; walking down to the answers, every collided field's title and first saved line in view on the way. "More below"
  while more is below, no answer above a value, a refused answer's failure in view and clear of "More below", and the
  footer's buttons 44 px tall or more. At 1366 by 641 and 320 by 568, with a slow answer: the keyboard on Save while it
  works and after its refusal, said in the sheet's words; an email the route refuses, named as the sheet names it; and
  "Replace with mine" held over a value the page cannot show. Compared with the pictures of 21 December, 60 of the 68
  footers are the same; the rest are the four of a long value, now whole, and four that say when they were saved.
- Not checked: a screen reader (VoiceOver, NVDA); Safari and Firefox; a real phone; a live deploy. The four Journeys
  (check a date, move a hold, see today's events, record a room observation) touch no layout and were not run here:
  their own workflow runs them on the pull request.

## Open

- Merge, deploy and a live check.
- What the wait for a save with no answer does not cover: a request that a proxy holds and passes on to the API after
  the browser has given up on it; a write whose commit reaches the database more than two seconds after its time ran out
  (a stalled link to the database, or the API's process held up between the write and its commit, which the statement
  time limit does not reach); and time spent in the server's own first hooks before the route counts it, or on the way
  to the database to set that limit. Each would need the API to refuse a save the sheet has since moved on from, which
  would mean a token per save kept with the layout.
- After a save with no answer, a colleague may put a field back to exactly how this sheet opened it. The note opened as
  "Table 4: peanuts."; it is cleared here, that save lands and its answer is lost; a colleague types the same words
  again; Save is pressed here once more, and the note is cleared again with nobody asked. The values alone cannot tell
  that layout from one the lost save never reached. The time the layout was last written, which is already in that
  reading, could: ask wherever it has been written since the sheet's copy was read. So could the token per save. Before
  this change every pair of saves did the same.
- Two long values that differ only near their end are both shown whole, up to 4,000 characters each, and nothing marks
  where they differ.
- A refusal of "Replace with mine" always begins "These details changed again in the meantime". That is untrue where the
  layout has not changed again, and the person has only typed since in another field the colleague had changed too. The
  refusal itself is right there.
- Parts that belong together are merged apart. One person unticks the hearing loop while another gives it a zone: both
  are saved, the box is off, and the zone is shown to nobody. The same goes for a procedure's "briefed" and its note,
  and for door supervision and its note. The sheet shows the result once the save lands, and nobody is asked.
- An answer to a save that the page cannot read is said in the web client's own words, which are written for its
  developers ("Server returned an unexpected response shape for ...").
- Stored instructions that do not read as event details are taken as empty, and the next save writes over them, as
  before this change.
- "More below" lies over the foot of the footer in a short window: over a line of a value until the footer is scrolled,
  and over Close where the notice is only a few pixels too tall for the window.
- After "Use what is saved" the footer names the sections it put saved values in. Where the person changed another
  field of the same section, that change is still theirs to save and the footer says so ("Your other changes are not
  saved yet."), but it does not name the field.
- A colleague who sets a field to what a lost save sent, a space more or less, cannot be told apart from that save, by
  any reading of the layout. The sheet waits until that save can no longer land before it trusts either, and then
  records the change in the planner's action log as the person's.
- A lost save that the reading does not find, while its words are still typed, is kept in mind field by field until a save
  goes through, so that taking them out later is a change to save, whether or not it has landed by then. Not inside a
  section that save added, or a contact it gave another name: with the section or that person still there, one part taken
  out later may come back.
- Two saves lost one after the other within twelve seconds, the second taking out what the first put in: the reading takes
  the opening words for the second save found stored, says "Saved" and forgets the first. Landing after that, the first
  puts its words back.
- A save sent again at once with the same words, after one with no answer, settles that one. Should the lost save be
  overtaken by it and land later still, within its ten seconds (only if it reached the database after the second), and
  the person has put the old words back and saved in between, it puts its own there again. Over any other words it is
  refused. Saves of one layout wait for its row
  in turn, so the first to reach the database lands first.
- "Saved at" can stand beside an older allergy note: a colleague changes the note while this person saves another
  field, and this person types one letter while that save is on its way and then deletes it. The layout is right; the
  sheet shows its own copy of the note until it is opened again.
- A section refused whole, then taken off and added again here, keeps its notice though the API would by now take the
  save. "Replace with mine" then saves the new section, and a count the colleague had put in stays where the new one has
  none. The sheet shows it once saved.
- The remember step's "Reopen the details to see it." can show when the sheet already shows the newer note.
- A second sheet for these details, in Studio or anywhere else, must send the copy it opened with (`instructionsBase`)
  beside what it saves, or this route answers 428.
- Left as they were before this change, in the same sheet: "Try again" after a failed load is switched off while it
  loads, so the keyboard drops to the page there; a failed load and a failure of the remember step still give the API's
  own words beside the sheet's; the header's close cross is smaller than 44 px.
