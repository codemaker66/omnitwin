# T-957: what the venue said about my plan

- Status: in review as pull request 745, on master 7c2f43602. Not merged, not live.
- Impact: 3. Effort: 1 day, and a day more for the reviews' points. Dependencies: T-956, merged as #736. A batch of
  goal 22 ([T-923](T-923-the-platform-on-studio.md)).
- Source: twelve findings of the December 2026 review of the planner, taken by goal 22. The planner never showed a
  client why a layout came back (the venue's note reached them only in its email); the way to send it hid in a folded
  panel, where a failure was said only to a screen reader; nothing said who is emailed, that the layout is then held,
  or what Withdraw does; a status that could not be read made the panel vanish; Submit and Withdraw were offered
  whatever the API allowed; the words spoke of a "gangway review" and "rehearsal plans"; an aisle check that could not
  be saved was said nowhere until Submit refused; a chair moved while the send was under way could be left out of what
  the venue was sent; and the plan's picture was aimed at 0,0 whatever the room. Then fifteen points of two
  independent reviews of the first build, two of a third review of the second, and the release lead's checks for a
  change of this kind. Then, brought onto the T-956 that merged and onto #643 (a save whose answer is lost), what the
  two changed for a send, and a second press that no case had held.

## What has changed

- The review panel reads the review history with the status as the plan opens, and shows the venue's last answer at
  its top: "The venue asked for changes", "The venue declined this layout" or "The venue approved this layout", the
  date, and the note as written, line breaks kept. The answer stands until the layout is sent again; a withdrawal
  after changes were asked for leaves the ask standing. No API change: the history route answers the plan's owner and
  the venue's floor and refuses any other client or venue, now held by a case on PostgreSQL. The panel asks for the
  open plan's own history only, drops a late answer for a plan no longer open, and sets aside a reading begun before a
  send or a withdrawal, which answers for the layout instead. A send or a withdrawal that does not go through reads the
  layout again.
- The panel opens by itself, as the plan opens, where there is something to do or read: furniture on the floor of a
  layout its reader can send (a draft, a layout sent back or withdrawn), a note from the venue, or a failure. It stays
  folded on an empty floor, and when a first piece is put down later. Folded, it is the same pill as before. Opened by
  itself, it takes no Escape until the person opens or enters it, so Escape clears a selection first, as before.
- Before Submit: "This goes to the venue's reviewers by email. You cannot change the layout while they have it, or
  after they approve it. Until they answer, you can withdraw it." For a practice review with nobody emailed, it says
  so. An administrator of the layout's venue, or of the platform, whom the review never holds back, is told only
  "This goes to the venue's reviewers by email. Until they answer, you can withdraw it." Where the venue asked for
  changes, "Make the changes they asked for, then send it again." comes first; where it declined, "Change the layout
  before you send it again." Beside Withdraw: "Takes the layout back from the venue so you can change it. You will
  need to send it again." (for that administrator, without "so you can change it"). Both lines are the buttons'
  descriptions too.
- A button at work keeps the keyboard. Submit, Withdraw and each Try again are no longer switched off, or swapped for
  working words, while they work: they say they are busy (`aria-busy`) and take no press (`aria-disabled`), keep their
  names and look as they did. One press of Submit, Withdraw or the aisle check's Try again goes through at a time, two
  presses before the page has drawn the first among them. A try of another layout's aisle check that ends after this
  layout was opened no longer ends this layout's own. Their working words ("Submitting…",
  "Withdrawing…", "Checking again…", "Loading it again…", "Trying again…") are said in a region there from the start.
  A room timeline preview still switches Submit and Withdraw off, with its reason.
- After a press, what happened is said where it was pressed, in a status line there from the start, so it is heard as
  it fills: "Sent to the venue's reviewers. Their answer will show here when the plan is next opened.", "Taken back
  from the venue. You can change the layout now.", "Sent for a practice review. Nobody was emailed.", or "The venue
  already has this layout as it stands, so it was not sent again." A keyboard the page dropped because the control
  pressed went with what it was for (Submit once sent, a notice once answered) goes to the panel's summary, which names
  the new status; after an aisle check saved by its Try again, to Submit. A keyboard the person moved stays theirs.
  The summary's name says ", action failed" only while the panel is folded over a failure: open, the failure has been
  said once, by its own line, and the summary names where the layout stands.
- A refused Submit or Withdraw is said in the panel's own words, chosen by the route's code and never its text: another
  change was being saved at the same moment; this account cannot send it; the plan cannot have a practice review; it
  could not be found; reload the page; too many requests reached Venviewer from here in the last minute, send it again
  in a minute; you have been signed out. Where no clear answer came back (no answer, one the client could not read or
  that stopped part way, a request given up on, or the server's own failure), it says the layout may have gone and to
  check where it stands before sending again.
- Once a layout is known to have gone to the venue, the panel does not say that it has not. Beside "Awaiting Review" and
  a Withdraw, those words would have a person take it back. The route's answer names where the layout stands, and the
  words go by it. Sent already, from another tab or by a press whose answer was lost: "This layout has already gone
  to the venue, so it was not sent again. Check where it stands above." Where the answer does not say: "Nothing was sent
  this time: another change to this layout was being made at the same moment. Check where it stands above before you
  send it again." A Withdraw of a layout taken back or answered meanwhile: "Nothing was taken back this time: this
  layout's review had already moved on. Check where it stands above."; of one the venue has begun to review at the same
  moment: "The layout has not been taken back from the venue. Check where it stands above before you withdraw it again."
  The review lock's refusal of the aisle check on the way to a send: "This layout has already gone to the venue and is
  locked, so it was not sent again."; of a save, the same with "Your latest changes are not saved."; and of the aisle
  check's own Try again: "This layout has already gone to the venue and is locked, so its aisle check cannot be saved."
  None of the three offers a Try again, which the lock would refuse.
- A send stopped by something else (its aisle check or its save failed, a newer layout, too many requests, signed out) can
  be of a layout that has gone too, which this tab learns only when it reads the layout again. Once that reading says so,
  "This layout has already gone to the venue, so it was not sent again. Check where it stands above." takes the place
  of the words about the send, or "Your latest changes are not saved." for its last sentence where they are not; the
  aisle check's notice goes, with its Try again. A send whose answer never came keeps "No clear answer came back", since
  that press may be the one that sent it.
- A status that cannot be read keeps the panel: "Could not check where this layout stands." with Try again; its label
  reads "Not known". A history that cannot be read, on a layout the venue has answered or one withdrawn or archived,
  says "Could not load the venue's answer, so a note from them may be missing." with Try again, which takes no press
  while a send is on its way.
- Submit and Withdraw are offered only where the API's available-transitions offers them, so a hallkeeper is not
  shown buttons the API refuses. Submit and withdraw belong to the same people (the plan's owner, and the venue's
  reviewers acting for them), so the answer read as the plan opens holds after either.
- Plain words: the aisle check; "Email the venue's reviewers" with "Untick to send it for a practice review that emails
  nobody. Offered only on plans named DEMO ONLY."
- An aisle check that could not be saved is tried again by itself twice, ten seconds apart, for the layout that
  failed only, and only from a tab that holds that layout as the server stores it (nothing unsaved, the server's
  revision of its pieces). Nothing is said while those tries are to come; once they are spent the panel opens to "The
  aisle check was not saved. Try again before sending." with Try again. Each layout keeps its own mark until a record
  of that same layout saves its check: another layout's failure, try by itself or success leaves it as it is, and a
  try that starts behind another record and finds another layout open names its own. A send refused for it says so
  aloud: "The layout has not gone to the venue: its aisle check was not saved. Try again, then send it." with Try
  again; only once a record of that layout saves the check does the panel say "The aisle check is saved now, but the
  layout has not gone to the venue. Send it when you are ready.", until the next press. While the layout's status
  cannot be read the refusal and its Try again stay. A layout that did not save is left to its own save and notice.
- What is sent is what is on screen. A send saves until nothing is unsaved (`lib/saved-as-drawn`), records the aisle
  check and, for a guest's preview, the picture; a piece moved meanwhile, or brought by a co-editor, means another
  round, up to three, and then the send stops: "The layout was changed while it was being sent, so it has not gone to
  the venue. Send it again when you have finished." A piece still in the hand is waited for, up to 30 seconds. A
  layout not seen saved as it stands within that time is not sent: "The layout has not saved as it stands, so it has
  not gone to the venue. Send it again once it has saved." (not "Save failed": a slow save may yet land). A save that
  has met a newer layout, from another tab or a colleague, will not save by itself, so that is said as what it is: "The
  layout has not gone to the venue: it was changed elsewhere. Use the save notice first, then send it again."; with that
  notice put away, "The layout has not gone to the venue: it was changed elsewhere, and cannot be sent until that is
  settled." A Save pressed while a send is on its way can meet that refusal with nothing on screen changed, so each
  round looks for it before the send goes on: without that the venue would have been sent the other layout. A floor
  cleared during the send is never sent: "There is nothing on the floor, so the layout has not gone to the venue.
  Place the furniture, then send it."
- A save that reaches the server but whose answer is lost (#643) stops the send with the same words as any save not seen
  landed. The next press sends each piece again under the identity it first had, and the planner knows the stored layout
  for its own work, so the layout goes once and nothing stands twice.
- A layout the venue holds or has answered keeps its panel whatever the floor holds: its Withdraw, its note and a send
  stopped on the way are said there. A new, empty draft still shows none, and Submit needs something on the floor.
- The plan picture looks down on the middle of the room's bounds. The Robert Adam Room (floor from z = -3.7 to +9.0)
  had 0.35 m to spare at its far end and 5.65 m at the other; a room recorded from one corner lost its far half.
- On a phone or tablet the panel stands under the row holding Event details, no longer half under the top bar, and its
  summary is 44 px tall there.

## Decisions

- The plan's words for the aisle check's failure were "Saving the aisle check failed." Read quickly that is a verdict
  that the aisles failed, and the planner's guard against safety verdicts (public-claim-guard) refuses it: the panel
  says "The aisle check was not saved."
- The plan's line before Submit, "You cannot change the layout until they answer, unless you withdraw it.", is untrue
  once the venue approves (an approved layout moves only to archived, and Withdraw is offered only while the venue has
  it), so it now says that the layout is held while they have it and after they approve it. It is untrue for an
  administrator the review never holds back, so they are not told it. That rule (a platform administrator, or an
  administrator of the layout's own venue) is the editor's lock and the API's `canOverrideReviewLock`; the panel
  holds its own copy beside them, since the editor store is held by other open work.
- The date of the venue's answer is in the reader's own calendar, as the rest of the panel; the staff desk keeps the
  venue's.
- The capture of a picture on the review path runs only for a guest's preview, which never shows this panel; it is
  kept, through the same helper as the guest's send, for the flow's other callers. The guest's own send keeps its one
  save before the picture; this batch does not change it.
- The edit-while-sending guard asks, at the end of each round, whether the pieces on screen are still the ones saved
  (the same document, nothing unsaved, nothing in the hand). Three rounds bound it: a layout still changing after them
  is not sent, and the work stays on screen, unsaved, for the planner's own save. An edit made during the final submit
  request itself is not looked for afterwards, as before this batch.
- A reading begun before a send or a withdrawal is set aside once the move begins: the move answers for the layout. A
  move that does not go through reads the layout again, since it may have moved elsewhere and the reading set aside
  may have been the right one.
- "Opens by itself" is decided once, as the reading lands with the plan; the planner loads a layout's pieces with the
  layout, so a furnished plan is furnished by then.
- A not-saved aisle check is marked per layout and cleared only by a successful record of that layout, so the panel's
  "saved now" line follows a save of the open layout, never the absence of its name from a slot another layout used.
- A busy control is said busy and takes no press rather than being switched off, as Send has done since T-950: a
  switched-off control that has the keyboard drops it. A busy Submit or Withdraw keeps its name while its visible words
  say what it is doing, and its working words are said beside it, as T-950's Send does.
- A refusal is mapped from the route's code, never its words, and an answer that does not say whether the move was
  made (none, unreadable, or a server failure) is said as perhaps made: the panel then reads the layout again.
- `savedAsDrawn` answers false at once, and asks for no save, while a clash with a newer layout stands. The panel reads
  the reason from the store at that moment rather than ask the shared function for one, which its other callers do not
  need.
- The refusal words are held to the API's own source, so the five API files that case reads are declared in
  `.github/scripts/package-scope.mjs`: a change to one of them alone runs the web tests too.
- The metadata write the aisle check uses carries no revision condition (an API matter, unchanged). A try made by
  itself now writes only from a tab holding the stored revision; the first record after a change follows a save that the
  server checks against its revision. One a person asks for with nothing unsaved follows no save, so a tab that shows
  an older layout can still write its own aisle check over the newer layout's, as before.

## Checked

Two hosted runs of 22 December 2026. The first, 51143758116, was of the whole change, on e8431e684 on master f3915c8a9.
The second, 51178474424, was after the words of a refusal were corrected: on 208456404, on master 7c2f43602, for what the
correction touches. After it only this record changed.

The second run, on the panel, its words for a refusal and their cases:

- On the panel as it stood before the correction 42 of the 136 cases of the three files that hold those words fail: 23 in
  `review-move-refusal`, 15 in `SubmitForReviewPanel.venue-answer`, 4 in `submit-what-is-on-screen`. With it all 256
  cases of the eight new or changed files pass, and ten runs of the three beside three busy processes had no failure.
- An earlier set of the day failed one case of the view-only link (T-956), which looked where the keyboard is in the
  instant after a drawing; React puts it there a moment later. With React's scheduler held back 15 ms it failed each
  time, and so did cases of this panel. Those cases wait for the keyboard now, and pass with it held back. The link's 46
  cases were among the ten runs above.
- The 103 web test files that reach a changed module: 2,418 cases pass. The 152 other web test files that read source
  files: 3,594 pass, and 45 are left out by their own files. Lint of the changed files, both web typechecks and the
  browser gate's own tests pass.
- 106 planted faults in the panel and its words, 29 of them new for the correction: every one is caught by a case.
- In Chromium the four cases of `planner-submit.spec.ts` pass.
- Twelve pictures, at 1366 by 641 and 390 by 844, of the moment a first table is put down on an empty floor: the panel
  stays folded; the API refuses the send because the layout has gone already; a save meets a newer layout, with the save
  notice showing and put away; the review lock refuses a save; and a send is stopped by its aisle check, of a layout
  that had gone. Each sentence and state it checks reads as written.

The first run, on the whole change:

- On master's own sources these cases fail: 60 of 61 in `SubmitForReviewPanel.venue-answer`, 9 of 11 in
  `submit-what-is-on-screen`, 18 of 30 in `gangway-review-record`, 3 of 15 in `native-ortho-capture`, 2 of 16 in
  `send-layout-request-ownership`, 7 of 27 in `timeline-preview-action-isolation` and 2 of 32 in `save-send-panel`.
  The others are master's own, or hold what master already does. (`review-move-refusal` tests a module master does not
  have.) With the change all 213 cases the eight files then held pass, and ten runs of them beside three busy processes
  had no failure.
- What bringing it onto master added fails on the panel as it was before that: the aisle check's second press and the
  earlier layout's try, and both cases of a newer layout. In one of those two the other tab's layout was sent. The case
  of a lost answer passes on that panel too: it holds what #643 gives. The two-presses cases of Submit and Withdraw fail
  once the guard is taken out.
- The 103 web test files that reach a changed module: 2,375 cases pass. The 152 other web test files that read source
  files: 3,594 pass, and 45 are left out by their own files. Lint, both web typechecks, the browser gate's own tests and
  the 27 cases of the package-scope guard pass.
- 101 planted faults, one changed decision each: every one is caught by a case.
- The PostgreSQL suites: 80 files, 1,293 cases pass. With the history route's own check taken out, the case that another
  client or venue cannot read the note fails. API lint and typecheck pass.
- In Chromium the four cases of `planner-submit.spec.ts` pass, all four fail on master's sources, and five times each
  beside busy processes 20 of 20 pass, the slowest in 21.6 s.
- The rest of the panel looks as photographed on 21 December for the earlier branch (run 50859511363): only its
  sentences have changed since.

## Open

- A newer layout this tab has not met is not seen: with nothing unsaved here the send asks for no save, and what goes to
  the venue is the layout the server holds. An edit made here while the last request, the submit itself, is on its way
  is not looked for either, as before.
- While a clash with a newer layout stands, the aisle check's own Try again still says "This layout has not saved yet, so
  its aisle check cannot be saved. Wait for it to save, then try again."; the save notice, while it shows, says what to do.
- A sentence about a clash stays under Submit until the next press, also once the save notice has settled it.
- The phone's icon-only "Send your plan" (the other half of the folded-send finding) is in MobilePlannerTopBar.tsx,
  held by another batch.
- On a phone the planner's save notice, as master draws it, is a column half the screen wide with a word or two to a
  line. The open review panel covers its first words; its Reload and its close button stay in reach. The notice is in
  `EditorPage.tsx`, held by other open work.
- The planner's save notice, when the review lock refuses a save, gives the API's own words and offers Retry, which the
  lock refuses again. It did so before; it is in `EditorPage.tsx` too.
- Until the layout has been read again, or while its status cannot be read, a send stopped by its aisle check, its save,
  a newer layout, the API's limit or a sign-in that has ended still says that the layout has not gone to the venue. That
  is true of this press, and not known of another tab's. No Withdraw is offered while the status cannot be read. A layout
  sent from another tab after that reading goes on standing here as it was read, until the next press or opening.
- "Your latest changes are not saved." is said as things stood when the layout was read again. It is not taken back by a
  save that lands afterwards, and the lock's sentence about a send does not mention a change made while the aisle check
  was on its way.
- Withdraw takes no press while the aisle check's own Try again is at work, and does not show that it waits.
- The aisle check's Try again, pressed with work unsaved under the review lock, says "Wait for it to save, then try
  again.", which cannot happen while the lock stands.
- "Submit for Approval" keeps its words, which the browser cases and their admitted titles name.
- On a short desk window a note a few lines longer than the one photographed can grow the open panel over the
  Plan, Room and Walk bar until it is folded. Read from the stylesheet and a picture, not photographed.
- The panel waits for the history as well as the status before it shows; neither request has a time limit in the API
  client, as the status alone had none before.
- A layout taken back, with nothing on the floor and no answer from the venue, no longer opens by itself; opened by
  hand, its panel holds nothing to do until furniture is placed.
- The administrators' rule is copied into the panel from the editor's lock; one shared helper when the editor store is
  free.
