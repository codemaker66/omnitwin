# T-1016: Event details says what it will not save, and asks where a lost save may have been undone

- Status: in review.
- Impact: 4. Effort: 2 days. Dependencies: T-935 (#742), on master.
- Source: a review point left open by #742, and findings of the December 2026 review of the planner, taken by goal 22.

The second change of the Event details sheet. T-935 made a save change only what that person changed. This one is about
what the sheet saved, cut or wrote over without a word.

## What has changed

**A field somebody may have put back after a save with no answer is asked about.** A save's answer is lost; the layout is
read before the next one, and holds the opening words in a field that save had changed. Either it never arrived, and
sending it again is right, or the words were put back since, and sending it again wrote over them with nobody asked. The
sheet now asks, with both values and the two answers of T-935's notice, and sends nothing until one is given: "Your last
save had no answer. Somebody may have put these details back as they were, and what you typed is still here, but not
saved."

- It asks only after a save that had no answer, and only about the fields that save had changed which hold their opening
  words again, and only where the reading shows that something was written since: another field that save sent is there;
  or the field itself read otherwise in the reading before; or the layout's own time has moved and nothing else on it
  has changed. A save writes all of its fields or none, and the other writes that move the time leave something else
  changed: a table (its revision), a gangway review, another kind of event, a name, a review, a claim. The two that need
  not are under "Open".
- It does not ask on an ordinary save, about a field that save did not touch, or because somebody saved another field,
  moved a table, ran a gangway review or changed the kind of event. Each has a case.
- Nor does it ask about a colleague's words that the person took from a refusal ("Use what is saved") and then typed
  over: the refusal does not say when they were written, so the sheet lets its older reading go.
- The erasure of a person and the allergy note's retention change a layout and leave its time as it was, so neither
  brings the question up.

**A stored field that can't be shown no longer empties the sheet.** Stored details were read as one: a single field that
no longer reads made all of them read as nothing saved. Until T-993 an erasure could leave one, by putting "Erased" in
place of a shorter name in a text at its full length, or by taking a name out of the middle of an address. It now puts
right what it rewords, and does not mend details that already did not read, so a layout it left so still is. The sheet
opened such a layout empty and offered Save, and the API then wrote over all of it, the guests' allergy note included.

- Both now read them field by field (`readEventInstructions` in the shared types). What reads is shown and merged as
  before. A field that does not is kept as it is stored, and named in its section: "What is saved under Notes can't be
  shown. It stays saved as it is, unless you put something in its place."
- Something typed there, or the section taken off where it holds something else too, is saved over it, and the sheet says
  so before Save: "Saving replaces what is saved under Notes, which can't be shown." The save then carries what the sheet
  was told is stored there, as an answer to T-935's notice does, and is refused where that has changed since. No save of
  another field is refused for it.
- What such a field holds is not shown anywhere on the sheet, and the API's answer names it only by its place and value,
  to the same people who could read the layout before.
- One such field stopped the other readers of a layout's details as well, which take them as one set by the schema. The
  hallkeeper's page showed its error screen in place of the whole sheet, the layout could not be sent for review or frozen
  for a phase of its event, and the hash that tells a changed layout from the version last sent held none of its details.
  Before this change that lasted until a save wrote over everything. A save now keeps the field, so those readers are given
  a set that reads (`stored-event-details.ts` in the API).
- On the setup sheet a text past its limit is cut to it and says so at its end: "… [cut off here, ask the planner]", or "…"
  in a line of a few words. Left out whole, an allergy note would read "None recorded". An address that does not read is
  left out. Nothing is written back to the layout, and one whose details all read has the sheet and the version it had.

**Times are by the venue's clock, and a new one starts empty.** A phase deadline, a door's time and the team's briefing
time were read and stored by the clock of the device: somebody abroad saw other hours, and what they typed was stored
hours out. A new one began at half past four the next day, which nobody had said.

- Each is shown and stored by the venue's clock. On a device in another zone the section says so: "Times here are UK
  time, by the venue's clock." A stored time that nobody touches is not rewritten. Where the clocks go back and give an
  hour twice, a time moved within its hour stays in the one it was in; an hour that the clocks going forward leave out is
  stored, and shown, as the hour after.
- A new deadline or a new door's time is empty. Untouched, it is no part of a save, and says so: "Left out until it has a
  date and a time." With a reason, a note or part of a date in it, it holds Save, and says why beside it and beside Save:
  "Needs a date and a time." The other fields wait with it, because a save sends the whole sheet, and leaving out
  something the person has begun would be a silence of its own.

**A text past its limit is kept, and holds Save.** Special instructions (4,000 characters) and access notes (1,500) were
cut at the limit as they were typed or pasted, without a word. So were the other three text boxes: the accessibility
notes, the allergy note (1,000 each) and the Martyn's Law notes. All of the text now stays. In the last tenth the field
says how much is left; past the limit it says how much too long it is, and Save waits. It counts characters as the API
does: a plain emoji is one, not two.

**A section only added is not a change.** Dietary counts, accessibility or doors added with nothing entered, and a door,
a deadline or a time added and left alone, counted as unsaved and were saved. The save, the footer's words, Close and
the notice now all leave them out. A section the layout already has is sent as it stands, however empty, so that a
colleague's change in it still merges. A new door begins with no label. With anything else on it, it needs one. A new door
that nobody has touched is known wherever it stands in the list, so a save of the door below it does not turn it into one
that is asked for its label.

**What the API would refuse is said beside the field.** An unfinished email address: "Not a whole email address yet.
Finish it, or leave this empty.", once the field is left. A door with no label: "Needs a label." Both hold Save, and the
reason stands by Save too. The rule for the address is the API's own. T-935's words for the API's refusal stay for
whatever else it refuses.

**How long the allergy note is kept, for a layout with no dated event.** The sheet gave the time after an event alone. It
now says what the nightly pass does: removed 30 days after the event; with no dated event, 24 months after the layout
last changed; and where an enquiry sent with the layout asks for a later date, not until 30 days after that date. The
pass, its periods and the wording a client agrees to (which is recorded with their consent) are as they were.

## Decisions

- The time a layout was last written does not by itself tell a field put back from a table moved: every write moves it.
  It counts only where nothing else on the layout has changed. The price is under "Open": put back beside another
  change, a field is still written over, as before.
- The question is T-935's own notice, with a sentence of its own. The API has refused nothing at that point, and it is not
  known that anybody put anything back, so the sentence says neither.
- A field that does not read is one of the places a save can collide over, by the same names, so the two sides need no
  second language for it. A list (deadlines, doors) is one such place, and so is a person whose name does not read:
  nothing of theirs can be put under another name.
- `EventInstructionsSchema`, which the API checks what comes in against, is unchanged: nothing new is accepted. Only what
  is already stored may fail to read.
- An empty time is kept in the draft as a value that is no time, never as a date nobody gave.
- The sheet and the API need no order between them, going live or back. For a layout whose details all read, either half
  works with the other's version from before. One with a field that does not read is safe once the API is live, and with the
  new sheet on an API from before this change its next save still writes over what is stored, as it did.
- The longest texts are the shared schema's own limits. A case holds the sheet's numbers to it.
- The twelve one-line fields and shorter notes still stop taking letters at their limit, as an ordinary field does (Open).
- The setup sheet cuts a text that is past its limit rather than take a longer one: the page checks what it is given by
  the shared schema, and an open page from before a change to that would refuse the sheet.

## Checked

On hosted runners at ceecea6a1, joined with master at da3cb9d89 (run 51256976402). The commits after it change
comments, this record and one line of `event-details-draft.ts` (the point before the last). One of its steps did
not finish; it is the last point here.

- The faults on master first: 73 of 206 cases of the sheet fail on master's sheet, and 2 of 15 of the concurrent saves on
  master's route. The rest are controls, most of them that nobody is asked, and cases master already met. With master's
  setup sheet, submission and freeze, 3 of 14 cases of those readers fail, two of them on PostgreSQL through the routes, and
  1 of 46 of the freeze.
- On PostgreSQL, a layout with an address whose middle is gone, and one with an allergy note a letter past its limit:
  another field is saved, the setup sheet reads and prints, the layout goes for review, is withdrawn and sent again as the
  same version, and another allergy note makes a new one. A layout with such an address is frozen for two phases of its
  event on one piece of evidence.
- All 496 cases of the 22 files about these details pass, and twenty times over beside three busy processes. So do the 72
  API cases of the same, also twenty times over (50 of them: the merge and the concurrent saves), and the 51 of the setup
  sheet's details, twenty times over.
- What loads a changed module: 325 web files (6,574 cases) and 105 API files (1,754), 21 of them on PostgreSQL. Also the
  shared types' 4,666 cases, the web tests that read source files (4,384 pass, 45 are left out by their own files), the
  integration tests on PostgreSQL (49), the lint and the typechecks of the three packages.
- On PostgreSQL beside a real erasure and the real allergy-note pass: 13 cases pass; on master's route one of them fails.
- 285 planted faults, one changed decision each, all caught.
- 12,000 random layouts through the sheet's rule and the API's merge, and 960 random walks of a person, a colleague and lost
  answers, none of them wrong. An earlier run called two of the 960 wrong: one was a mistake of the walks' own judge, the
  other is the sheet's own late save, under "Open". The same judge finds master's sheet wrong in 32 of 480. With only the
  question taken out it finds this one wrong in 97 of 960, counted on our own computer before the last join with master.
- The files about times pass with the computer's own zone in Auckland, London and New York, across both changes of the
  clocks.
- In Chromium, 61 pictures at 1366 by 768, 390 by 844, 320 by 568 and on a phone on its side (run 51201854298, at
  3397647b2, after which this sheet is drawn the same but for how an emoji is counted), and 15 more, nine of them
  on a device in New York (run 51225463741), each looked at. In those nine a stored 16:30 reads "04:30" ("Open").
- After the hosted run: a door added and left blank, above one that was then saved, was taken for a stored door whose label
  had been taken out. The sheet then said that a save which had landed could not be made. Two cases hold it, that one and a
  stored door taken off above it. Both fail without the line, and pass with it here, with every other case of the sheet's
  files.
- Not finished: the platform's PostgreSQL suites were run as one list, which with #436's suites takes longer than the eight
  minutes their script allows. 47 of the 97 files ran, 1,189 cases, none failed; the other 50 had no turn. CI deals the
  list out to two jobs, so the pull request's own run is the one to read for them. The 90 files of the list as it was all
  passed at 7732316b7, before the readers beside the sheet were changed.

## Open

- Merge, deploy and a live check.
- Points 7 to 11 of the same list, which are the next change: Undo for what Remove takes off, a name for each deadline's and
  door's fields, the keyboard staying where it was when a deadline's phase is changed, sizes on a phone, the contrast of
  labels and hints, and the dietary counts beside the guests expected.
- A field put back after a lost save, beside something else changed on the layout since (a table moved, another detail
  saved), is still written over with nobody asked, unless another field of that save is there or a reading in between
  showed it. The layout then looks the same as one that save never reached. Only a token per save, kept with the layout,
  would tell them apart (T-935, Open).
- A colleague who changes some other detail and puts that back, in the same few minutes, brings the question up though the
  lost save never arrived. It is asked about the person's own field, with both values, and either answer is right.
- A colleague who saves, in another field of a lost save, the very value it had sent cannot be told from that save
  (T-935, Open), so the question comes up about the field still at its opening words.
- A save of the sheet's own that had no answer can land, within the API's ten seconds, after a later one that got
  through. It writes what is there already and moves the layout's time. If another save then has no answer, the next one
  can bring the question up though nobody else wrote. Either answer is right.
- A lost save that lands late, over a field somebody had put back before it landed, cannot be told from one that landed
  first.
- Two writes move the layout's time and can leave nothing else changed. The kind of event it already had, chosen again or
  sent again after its own answer was lost, brings the question up though nobody put anything back. So would the layout's
  picture, which the API's signed-in route takes on its own and no page sends. Only an API that leaves the time alone when
  a write changes nothing would end the first.
- After "Use what is saved" the sheet has no reading to hold the next one against, until its next save or reading. A field
  put back in that time, after another lost save, is asked about only where the rest of that save is on the layout.
- Between opening the sheet and the answer that names the venue's zone, times go by UK time, the first venue's own. It
  matters only for a venue in another zone.
- A time in the hour the clocks going back give twice, cleared first and typed again, is taken as the second of the two.
- An address that does not read is left off the setup sheet without a word; the contact's name, number and role are on it.
  So is anything else that only a write from outside the API could leave there, such as a list that is too long.
- The hallkeeper's page shows the validator's own text as its heading for a sheet it cannot read. It is given none for
  these details any more, but the fault is the page's own.
- In a browser with a twelve-hour clock the time fields are too narrow to show AM or PM: a stored 16:30 reads "04:30",
  and a new time with everything typed but that half is asked for a time while it looks whole.
- A section whose only content is the field that can't be shown cannot be taken off: after Remove and Save it is still
  stored, as the words beside it say.
- After the notice is answered the keyboard goes to Save, and where Save is held for something else it drops to the page.
- A stored briefing time of the team that is half taken out is dropped by the next save; a deadline's or a door's holds it.
- Two unfinished times in one door: the rows go by their place, so after the first is removed what was half typed in it can
  show in the one that moves up.
- A new door that was typed in and emptied again, or given a time that is still empty, is told from a stored one by its
  place in the list. Where a stored door above it was taken off, or one below it has since been saved, it is asked for its
  label and holds Save until it has one or is removed.
- Twelve one-line fields and shorter notes still stop at their limit without a word, a deadline's reason (200) and the
  notes on a Martyn's Law procedure (300) among them, which people do paste into.
- Changing a deadline's phase draws its row again, so the keyboard leaves it. It is among the points above.
