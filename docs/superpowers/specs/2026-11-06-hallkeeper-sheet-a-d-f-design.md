# Hallkeeper sheet: A, then D, with F as the day's cover (T-696)

Blake chose on 6 November 2026, asked as a button after six studies made in Sunburst Studio: A and D, with F as the cover.
Page 1 becomes A (the brief with the room), page 2 becomes D (the five steps to tick), and F prints as a once-a-day
cover.

Evidence: two blind reviewers per page (one look, the ten questions a hallkeeper asks; calm / glance / finish).
Today's sheet 8 / 7.5 / 8; A 8 / 9 / 8; D 8 / 9 / 8.5; F 8 / 8 / 8. The studies, prompts, reviews and gallery are
kept outside the repo.

The task was first noted here as T-687. That number went to the redesigned planner (#358), so this work is T-696.

## Page 1: A, the brief with the room

1. Header as now.
2. Facts: Ready by · **Guests in** (was "Starts", which reviewers read as unclear when guests arrive earlier
   for a ceremony elsewhere) · Guests · Room.
3. The room beside what to keep in view.
   - Left, about 62%: the plan as the room block draws it (frozen footprints, the planner's table names,
     numbered note markers), sized to the band. A brick ring on every table the care words name
     (`careTables`).
   - Right, about 38%, on brick wash with a brick bar: **Keep in view**, one care fact per line, the place in
     semibold ink and its words in brick. Allergy notes split per sentence at the first colon; access needs as
     `accessNeeds` gives them. Then catering's meal count, **Call on the day** (name, role, phone set large,
     email), and **On duty** (the Martyn's Law lead on duty, when entered). The same words as the screen
     (`accessNeeds`, `allergyFacts`, `otherMeals`); only the setting changes.
   - No legend on page 1: each note prints under its item on page 2 with the same number.
4. The day and the store side by side, then the planner's words, as now.

### As built (rulings made in the build, 6 to 12 November)

The full Grand Hall wedding fixture did not fit A on one page at the studied type sizes. The room band stood about
340 pt tall, because Keep in view with the contacts beside a 2:1 room is much taller than the plan. The store list
took 330 pt, and the page ran 240 pt over. The studies fitted by summarising the store and leaving out the
planner's words. The build keeps every fact and changes the arrangement:

- **Two columns that each run on by themselves.** The left column (60%) holds the room, then Call on the day
  beside On duty (on the paper, as in the study, not on the brick wash), then the day in order. The right column
  holds Keep in view on brick wash, then the store. The wash marks care alone. The store starts under Keep in
  view, so neither column leaves a gap.
- **The planner's words** follow the day when that keeps the page no longer, or run full width below when they
  fit there. When page 1 has no room for them (the full wedding), they open the setup page, across it and before
  the first step, and page 1 says where they are: "On page 2, above the setup's steps." (see page 2's As built).
- **The day** sets a line's date and detail after its title ("Service door opens · Suppliers and band load-in")
  when the whole line fits; otherwise it keeps the stacked form.
- **Spacing:** care lines and store lines sit a little closer. The plan's caption reads "Drawn from the saved
  layout, looking down. Copper numbers: notes, with the setup. Brick rings: keep in view." Table numbers explain
  themselves. Panel text is balanced, so a short last word never sits alone, and no line starts with " · ".
- **Measured** (header, then each column's foot): the wedding's page 1 ends 14 pt above the footer band, and the
  setup opens page 2. The board meeting takes 2 pages and the short test sheet 1.

## Page 2: D, the setup to tick (always opens a page)

1. A progress rail: one ring per step (its number, name and deadline), then **Room ready** (a copper ring) and
   **Guests in** (a quiet ring). Rings are empty: nothing is done when the sheet prints.
2. Two lanes. The steps, about 68%: a copper numeral alone in its margin column, the step's name, the deadline
   right in copper, its reason in italic serif, then rows on one grid (tick box, count, item with its chairs,
   place) with each item's notes beneath under their numbers. The rail, about 28%, on ivory: Keep in view (the
   same lines as page 1), Call on the day, On duty, and a small plan with the same rings.
3. Sign-off and Martyn's Law follow as now.

### As built

- **A setup that fits whole under the brief on page 1** (a short event) stays there, its steps full width with no
  rail: Keep in view is already on that page. A one-page sheet stays one page.
- **When the brief itself runs onto page 2** and fills less than 40% of it, the setup starts there after a rule,
  rather than leaving most of a page empty and starting on page 3.
- **The setup's own page opens with a head** for the crew handed it alone: the event, its date, room, guest count
  and layout, and the copy's approval line, with a draft's warning in brick. The blind review of the real page 2
  found these only in the footer (glance 6 and 7 against the study's 9) and both testers asked for this strip.
  With it, the page 2 re-test scored 8 / 8 / 8.5 (calm / glance / finish). Page 1 keeps the paper check's code.
- **Page 1's pointer names the page** ("On page 2, above the setup's steps.") when both columns end on page 1, so
  the setup's page is known. Both page 1 testers found the first wording, "Printed with the setup, before its
  first step.", vague.
- **The rail's contact** shows the name, role and phone a crew calls; the email stays with the contact on page 1.
- **Next (not in PR 1):** study D sets the chairs as their own tick line in Furniture ("120 Chiavari chairs · 110
  at the rounds · 10 at the top table"). Both page 2 re-testers asked for a chair total. The setup rule (the
  paper's own; the screen keeps its list) folds seated chairs into their tables, and a seated chair's note reaches
  no row, so "Notes on the plan" holds seat notes today. The chairs line would carry them where the crew sets the
  chairs.
- **Notes on the plan** that no setup line carries are listed after the last step under their numbers, so every
  number on the plan can still be looked up (the old legend's guarantee). The manifest normally carries each note
  under its item.
- **A setup line's height** is its item column (name, chairs, notes) or its place column, whichever runs longer.
  Notes no longer start below a long place.

### As built: the review of #415 (12 to 13 November)

The release lead's review (three lenses, about 90 rendered variants, three skeptics per finding) held one blocker and
five majors; its delta review of the fixes held five minors, and a second delta (of `26393684`, 15 November) held
one major (a count after a comma read as a table), two minors and a nit, all folded in below. Each fix has a test
that fails without it:

- **A care fact's place** is set apart only at a colon a space follows ("Table 5, seat 4: …"). A clock time
  ("desserts go out at 21:15") or a link stays whole; before, it split at the time's colon and lost it.
- **The planner's words are never buried.** When page 1 has no room for them and the setup has steps, they open the
  setup page: after its rail when a page 1 column has room for the pointer (worded from where it stands: the page
  when both columns end on page 1, else "With the setup, above its steps."), otherwise first, under the setup's head
  and above its rail, so they are the next words after page 1 and the setup page keeps its head. With nothing
  placed there is no setup page to open, so they run on full width below the columns.
- **The progress rail** gives a time on another day its weekday ("Fri 16:00") and marks a step due after the room's
  ready-by time in brick, with the word "late" on its own line under the time. The word is never cut ("Sun 08:00" on
  a rail of five steps left no room beside it) and a mono print keeps it; the rail stands a line taller only when a
  step is late.
- **The plan's names:** a name sits on its piece when it fits there across the page, as names always run (a screen
  turned against a side wall stands tall on the page, and offers a name only its short side); else along the row of
  pieces it stands in, end to end
  (the top table's three trestles), starting from its own piece's middle and never set off that piece, so a name at
  a row's end names the end piece; else just beside its piece, its ink (its glyphs' own outlines, so a name with no
  descenders sits as near its piece above it as below) 1.5 pt from that piece and at least twice as far from every
  other piece, number and name, so it never reads as a neighbour's;
  else the caption names it ("No room to name on this plan: …", the wording Blake chose on 14 November, by the question
  form; "Too small to name here" read as if the piece were too small, and both glance testers of the chairs line
  found it ambiguous). The 60% plan had dropped "Top table". The
  setup page's small plan sets names the same way and names under itself any it has no room for, so the crew handed
  that page alone can match names to pieces. At its scale (about 6 to 10 pt a metre) a name rarely has that much
  floor beside its piece: there the names are mostly table numbers on their tables, or in its caption. A short name
  with clear floor by its piece is set beside it there too ("PJ" by the board room's projector).
- **Rings** come from the planner's own access and allergy notes, never the sheet's counts ("1 wheelchair space").
  A label of digits or one character rings only after "table" or "tables". A run of tables rings every one it gives,
  written as the setup's own lines write runs ("Tables 1–3, 5, 7–8") or as people do ("tables 4 and 5", "table
  4 & 5", "4 or 5"), for "Table 4" labels too. A further name joins a run only where the run goes on or its clause
  ends after it; a word after it makes it a count ("Table 7, 1 coeliac", "table 4 and 2 more guests"), and a time
  is never a table ("Table 4, 10:30 cake"). A time is a clock's two-digit minutes after a colon or point, so
  shorthand with no space after a table's colon still names it ("Table 5:2 coeliacs" rings 5); #443's review
  reads any digit after a point as a decimal (below). After "tables" and
  an "and", "or" or "&" the run is meant ("Tables 4
  and 5 are nut-free"), but a comma never carries a run into a number a word follows ("Tables 4 and 5, 2
  coeliacs" rings 4 and 5). "And a guest" names no table A.
- **Balanced panel lines** never break a word that plain wrapping kept whole ("dairy-fr / ee meals").
- With nothing set out in steps, the plan's numbered notes print under "Nothing is placed in this layout yet.".
- The ready-by caption reads "60 min before guests come in", matching Guests in beside it.

### As built: the chairs line (14 November)

Study D sets the chairs at the tables as a tick line of their own after the tables ("120 Chiavari chairs · 110 at the
rounds · 10 at the top table"), and both page 2 re-testers of 12 November asked for a chair total. It is built on
branch `claude/hallkeeper-chairs-line`, for its own PR after #415:

- On the setup's own page the tables that seat chairs lead their step, as a crew sets a room, and a line of the
  chairs set at them follows: "120 Chiavari Wedding Chair · 110 at Tables 1–11 (10 each) · 10 at Top table". The
  tables' own lines drop "10 chairs each".
- Its name is the plan's chair model when the chairs the plan seats are all one model and as many as the tables'
  lines count, which is how the store counts them; otherwise "Chairs for the tables", the store's words for chairs
  known only by count. Its count is the tables' lines' own total.
- Its place names the tables by the planner's names only when they name every table its line counts, else by the
  line's own name with the count ("110 at 11 × 6ft Round Table (10 each)"); "(N each)" only where the place holds
  more than one table and every one seats the same. See "As built: the review of #443".
- The seated chairs' notes print under that line, where the crew sets those chairs, so "Notes on the plan" keeps
  only the notes no line carries.
- Only a table's line seats chairs, as the store already rules: an old copy's "Table Centrepiece with 10 chairs"
  adds none.
- A setup short enough to sit under the brief on page 1 keeps "10 chairs each" on each table's line and no chairs
  line, so a short sheet stays one page. Page 1 keeps the tables-first order too: the tables that seat chairs lead
  their step there as on the setup's own page (zone order before this branch). With no chairs line to claim them,
  the seated chairs' notes go to the next line that carries them (an older copy's chair sash), else among the
  plan's notes after the steps. The line's 20 pt had put two short sheets' Martyn's Law prompts overleaf.
- Glance test of page 2 (two fresh Opus testers, the brief verbatim): 8 / 8 / 8. Both found the chair total and
  its split. Their next asks were every access need in Keep in view with its place, the store's pull on the setup
  page, and the duty manager's phone, which the data does not hold.

### As built: the review of #443 (18 November)

The release lead's review of `68da0373` (two lenses, three skeptics per finding) held one major and seven minors
or nits on the chairs line and on H8 and H9; HG1, HG4 and HH2 were refuted. Its rulings, as built, each test seen
to fail first:

- **A place names only tables its line counts** (HG2). The planner saves only the names typed in, so eleven
  rounds with Table 5 alone named read "110 at Table 5, 10 each". A place now uses the planner's names only when
  they name every table the line counts, counted by piece, not by name; otherwise it is the line's own name with
  its count, "110 at 11 × 6ft Round Table (10 each)", or the bare name for one table. The count is tied to "×" by
  a no-break space, so a line never ends "at 11" (read as Table 11).
  - A name covers the unnamed pieces of its kind set end to end with the named one along both pieces' own long
    sides, whichever way they are turned (a square piece either way): measured in each piece's own frame, the
    other's long sides within 0.05 m of its own and their ends within 0.15 m, both inclusive. This is the seat
    note's own rule, in metres: the plan's, which sets a top table's name along its trestles, joins on the page,
    across it only, by category, and only when a name does not fit its piece. The wedding names only its middle
    trestle "Top table", so this is what keeps "10 at Top table"; the same three trestles set apart read "10 at 3 ×
    Trestle Table (White Cloth)", and a top table set on the slant keeps its name. Rows set back to back, and a
    chevron's tables turned alike side by side, stand side to side, so a solid boardroom with its head trestle
    named "Chair" keeps the count form.
    Round tables never form such a line. A name typed on two pieces apart ("Table 5" twice) covers neither, so the
    place takes the count form. Without a plan that lists every piece, the names count only when each piece has
    its own. (Ruling (1) and HI5 of the second review, below.)
  - The board meeting's line changes with this: one trestle of six is named "Chair", so "10 at Chair" (the
    finding's own defect) is now "10 at 6 × 6ft Trestle Table".
- **The count at each table** (HG3) is in brackets after its last table, where no list's comma can claim it:
  "24 at Tables 12, 14–15 (8 each)", not "…, 14–15, 8 each" (read as Table 8). It is tied to that table by
  no-break spaces (U+00A0), and the sheet's wrap now breaks only at a plain space (U+0020; a pasted tab still
  breaks, read as a space first), so "(8 each)" stays on its last table's line. Only where that table's name and
  "(8 each)" together are wider than the column does the line break at the no-break space before the bracket,
  which stays whole; a word is cut between its characters only where it alone is wider than the column (the
  second review's HI4). Inter's U+00A0 is its own space
  glyph, as wide as a space, and reads back as U+00A0. "(N each)" prints only where the place holds more than one
  table, each its own piece: one table's chairs are all at it ("10 at Top table"), and four at each trestle of a
  top table is not four at the table.
- **A decimal is never a table** (HH1). After "table", a number followed by a point and any digit is a measurement
  or a clock time ("a table 1.2 m from the fire exit", "12.30"); after a colon only a clock's two-digit minutes are
  a time, so "Table 5:2 coeliacs" still rings 5. The "Table N" labels' whole-phrase match takes the same decimal
  guard, and since the second review (HJ2) the same clock guard, so both label styles ring nothing for "Seat her at
  a table 1.2 m from the fire exit", "Move table 2.5 m back" or "Cake on the buffet table 2:30pm". "Table 5.2
  coeliacs" no longer rings either; "Coeliacs at the end of Table 5." and "Table 5. Two coeliacs" still ring 5.
- **A name above or below its piece is set on its glyphs** (HH3). Its line goes where the nearest glyph's ink sits
  1.5 pt from the piece: straight down or up for a glyph over the piece, by the gap's reach for one just beside it,
  so a letter off a narrow piece never comes nearer than 1.5 pt either. "Easel: seating plan" over the board's
  projector had its letters over the piece 2.93 pt from it, with a neighbour allowed at 3.0; now 1.5. The rule
  bounds the nearest glyph only: where a deeper letter stands just beside a narrow piece, the letters over it may
  sit up to about 3.4 pt away. Clearance stays on the whole name's ink box, grown by 3 pt. The white under the
  name stops short of its piece, since descenders or capitals off the piece may now reach past that edge beside
  it: half the piece's outline short of the edge (0.275 pt for a 0.55 pt outline), so the outline, stroked astride
  the edge, prints whole (the second review's HJ1). Right and left are unchanged.
- **The chairs line claims its chairs' notes only where it prints** (HG7): `sheetSetupSteps(sheet, { chairsLine:
  false })` gives the setup under the brief, where an older copy's chair sash carries a seated chair's note again
  and a one-page sheet cannot grow by a "Notes on the plan" heading.
- **The paper-reading helper** (HG5) takes the form from the page layout ("Setup, in order" on page 1 or not),
  demands exactly that form, and reads the chairs line's count and places from the PDF's own runs: they must add up,
  match what the phone's table rows seat kind by kind, and a place's "(N each)" times its tables must be its entry.

### As built: the second review of #443 (20 November)

The release lead held `0663a223` for two regressions from the first round (HI1, HJ1) and a ruling on the seat
note's rule; the rest were nits. Each change was seen to fail first (the HJ3 and HJ4 tests, which pin what
already held, through deliberate breaks); the bullets above carry ruling (1), HI4, HI5, HJ1, HJ2 and HJ5 where they
belong. One more:

- **A planner's spaces print as spaces** (HI1). Planner text is read where the sheet's data comes in
  (`generateSheetPdfV2`): any run of spaces, a pasted no-break, figure or narrow no-break space among them, prints
  and wraps as one plain space. No House face sets U+2007 or U+202F (a calendar's "10:30 AM" carries U+202F), so
  the first round's wrap, which kept them, printed a missing-glyph box and dropped the note out of Newsreader
  Italic. So the only ties on the paper are the sheet's own no-break spaces, the seat note's; the wrap ties at
  U+00A0 alone.

### As built: Setup from, then Ready by (18 November 2026, before F)

Blake chose, by the question form, Setup from + Ready by, as recommended. The sheet printed `timing.setupBy` as its
finish line ("Ready by", "Room ready"), but both of that field's sources start a window: the room's earliest phase
before the booking (the Day Board's setup start) or the booking start less the room's changeover time. The crowded
day's Grand Hall breakfast (Setup phase 07:00, doors 08:00) printed "Room ready 07:00".

- **One rule, `sheetTimes()` in `@omnitwin/types`,** read by the PDF, the phone card, the print line and the Day
  Board's line (through the API's summary). Setup from is `timing.setupBy`; guests in is `timing.eventStart` (see
  the next point); Ready by is the planner's typed final-touches time when given, else guests in. The frozen
  snapshot keeps its shape: `setupBy` keeps its historical name, documented at its definition as the window's start,
  so approved sheets print the new times from fields they already hold.
- **Guests in was built as the booking's start**, as the Day Board (doors) and the Diary ("Doors in") read it, which
  is what the chosen option named; the planner's When ribbon read a booking the other way (the hire window, opening
  with a Setup phase inside it), left for its own ruling. **The owner ruled on 5 December 2026** that a booking's
  start is the start of the hire window, set-up included, and that the sheet takes Guests in and Ready by from the
  doors phase (`docs/engineering/decisions.md`). So Guests in is now the start of the event's arrival phase in the
  room when it lies inside the booking (`hireDoors`), and Setup from then opens at the hire's start, or at an earlier
  phase of the event in the room within the day before it. Without such a phase Guests in is still the booking's
  start; the end of a Setup phase is never read as the doors. On 16 December 2026 the ribbon could not save the
  arrival of an event the product made (the event already holds an untimed one, and the ribbon asked to create a
  second), so a booking whose markers were moved there still read its start as guests in; the Day Board's doors and
  the Diary's "Doors in" read the booking's start.
- **The header has five facts:** Setup from (with "60 min to set the room"), Ready by ("when guests come in", or "15
  min before guests come in"), Guests in (day and zone), Guests, Room. Widths start at 108, 126, 96 and 74 pt, the
  room the rest (a time's numeral is 79 pt), with 8 pt either side of each rule. No one set of widths holds on one
  line every caption a sheet can print: measured in the sheet's fonts over every day of 2026-27 and every setup and
  ready-by offset up to a day, "Wed 30 Sept · UK time" is 80.1 pt, "Dinner banquet" 54.6, "4 h 44 min before guests
  come in" 119.3, "20 h 44 min before guests come in" 123.8 and "No changeover time for this room" 118.7. A sheet
  prints one caption a fact, so its widths follow its own captions: a caption wider than its cell borrows what the
  other facts leave beyond their own widest line (overline, numeral, the room's name at its first size, caption), the
  smallest shortfall first; one that still cannot get a whole line parts after its middle dot when both parts fit, and
  otherwise wraps, evened out so no word sits alone, and the rules between the facts reach its last line. A sheet
  whose captions fit keeps the header's widths and height (#454 review, round 1).
- **What keeps to one line** (#454 review, round 2, measured on the composition itself in each of the venue's rooms,
  beside the widest date and layout words of 2026-27): Setup from and Ready by, whenever both are in minutes or
  single-figure hours. So the release lead's wedding (setup from 08:00, final touches 13:30, guests in at 16:00: "5 h
  30 min to set the room", "2 h 30 min before guests come in") keeps one line, where at 10 pt beside the rules its
  Ready by parted on every day in every room but the Saloon; the gaps closed to 8 pt for it, and the numerals stand at
  least 7 pt clear of the rules. Still parting, evened out: a caption in two-figure hours (a setup window of 10 h or
  more, or a Ready by 10 h or more before guests come in) in the Robert Adam Room and the North Gallery, and in the
  Reception Room when both are; "No changeover time for this room" beside a planner's ready-by time; a time on another
  day; the planner's time with no booking.
- **The day** opens with "Setup starts" (the header's label is "Setup from"; the day's lines are events) and names
  guests coming in "Guests in", as the header does. The planner's final-touches time is the room's ready-by time, so it
  always folds into "Room ready" and lends it its reason. A room ready as guests come in is one moment and prints
  once, "Room ready, guests in", so a sheet without a planner's final time keeps its line count. A deadline is late
  after Ready by. Minutes are counted between times floored to the minute, as the clock prints them; a phase given
  twice counts its earliest readable time, and a time that cannot be read prints no line, as `sheetTimes` skips it.
- **A planner's final time after guests come in is kept and said, never moved:** the Ready by figure and its caption
  ("15 min after guests come in") in brick; in the day, Room ready after Guests in, its time in brick with "After
  guests come in"; on the rail, Room ready stands after Guests in, in time order, with "after doors" under it (at the
  same minute or before, Room ready leads); on the phone card, the figure in brick and "The planner's ready time is
  15 min after guests come in."; on the print line and the Day Board's line, ", 15 min after guests come in", in
  words. A deadline between the doors and that later ready-by time reads the same way: "After guests come in" in the
  day and under its step, "after doors" on the rail. Cost if wrong: a planner who meant a later finish (candles lit
  once guests are in) sees a warning on every surface.
- **A final time at or before setup starts** is shown as entered, and every surface says "No time to set the room"
  in brick (`sheetTimes`' `noTimeToSet`: Setup from at or after Ready by): Setup from's caption on the PDF and under
  the day's Room ready, with its time in brick; Setup from in brick and the note on the phone card; on the print line
  and the Day Board's line (the summary carries `setupFrom` when the board asks, with `setupFrom=true`, because older
  web code reads the summary with a strict schema and a Day Board left open on it must keep its line). The words
  state the fact and never read as an instruction to the crew; they replaced "Not before the room's ready-by time"
  (`d0cae047`, then #454's review).
- **Missing data:** no booking keeps "No booking holds this room yet" and "Confirm the time first"; a planner's final
  time without a booking is still Ready by, in brick, "The planner's time · no booking holds this room yet", in those
  words on the phone card, the print line and the Day Board's line too; with neither, the print line says "No booking
  holds this room yet" (#454 review, round 2). No setup start shows Setup from "—" with "No changeover time
  for this room", and Ready by at guests in.
- A time on another day than guests come in carries its day: the PDF's captions ("Fri 13 Nov · 13 h to set the
  room"), and its rail, the phone card, the print line and the Day Board's line through `sheetClock` ("Fri 16:00").
  Durations under two hours stay in minutes; longer ones read "2 h 30 min".
- **Page counts hold:** the wedding 3, the board meeting 2, a short sheet 1, the breakfast 1, and a short sheet
  dated Wednesday 30 September 1. The wedding's day gains
  "08:00 Setup starts", page 1's last free line (its day now ends 752 pt from the top), so page 1 no longer points to
  the planner's words; they open page 2 under its head, the existing fallback. The wedding fixture's setup start
  moved from 13:30 to 08:00: under the field's meaning 13:30 contradicted its own 10:00 structure deadline.

## F: the day at the venue (its own PR, after A and D)

- `GET` a venue day's cover as a PDF: staff of that venue only, rendered per request, `Cache-Control: private,
  no-store` (it carries allergy and access notes).
- The venue's bookings that day on its own clock (from its own boundary hour, as the Day Board counts it); each booking's layout
  assembled by `assembleSheetDataV2`. A board of rooms against time, one card per event (ready by, guests in,
  guests, layout, from the store, approved or draft), keep in view for the whole day, call on the day, on duty.
- Unknowns are named, not invented.

### As built: F (24 December 2026)

One PDF for the whole day: the cover, then each event's own setup sheet, in the day's order.

- **Where:** `GET /hallkeeper/venues/:venueId/days/:date/sheet`, and the button "Today’s sheets" ("This day’s sheets" on
  another day) on the Day Board. Each sheet is the one `GET /hallkeeper/:configId/sheet` prints, page for page, with its own
  "Page 1 of 3".
- **Who:** the venue's floor roles and platform admins, decided before anything is read. Another venue's staff get the
  same refusal whether or not the venue exists. Drawn for each request, never stored, `private, no-store`.
- **The day** is the Day Board's: the venue's clock, from its own boundary hour. Prospects, released, cancelled and
  deleted bookings are left out. An event begun on an earlier day shows on the board and has no sheet again; Keep in view, Call
  on the day and On duty say which day's sheets have its own. A booking that begins between midnight and the boundary hour goes
  with the night before, unless most of it comes after that hour: a hire of the whole day, from 00:00, is that day's. A booking
  that still holds a room for a cancelled or lost event stays on the board, says "No longer going ahead", and prints no sheet.
- **Work that no booking holds** is on the board as on the Day Board's cards: tonight's set-up for tomorrow, or drinks in a room
  the event has not booked. "Setup · Campbell–Rao wedding", "Provisional" first when the event is only held. It has no card and no sheet.
- **A layout prints** when it serves the booking's event (linked, a live variant, or the plan frozen onto one of the
  event's phases) and is drawn for the booking's room. Two layouts for one room both print, and the card asks which.
  Every read names the venue, so a stray link to another venue's layout prints nothing.
- **The board:** a row for each room in the venue's order, then a line for each door. The hatched band runs from Setup
  from to Ready by, the bar from when guests come in. A name its bar would cut stands whole under it when there is room.
  The hours run to the end of whatever ends that day, a booking begun earlier included.
- **Up to six events** have a card each. Whether the room may be set comes first, straight under the event's name: approved,
  or, on the same wash as Keep in view, a draft or whatever is wrong with its sheets. The board marks a draft too. Then Ready by,
  guests in, until when the room is booked, how many the room is set for, layout, the setup window, and the first of what to
  bring from the store (the tables and the chairs first). A layout approved with another number says so in brick under them
  ([the rule](../../engineering/paper-version-check.md#how-many-the-room-is-set-for)).
- **A time on another day** is led by its weekday, or by its date when that is more than five days off ("Ready 17 Oct 13:30"),
  the doors' and the team briefing's too: an event may have moved by a week since its sheet was approved, and a weekday would
  name the wrong one.
- **More than six:** a number on each bar, and a list under the board with the same numbers, a line for each room an event
  uses: room, event, set up, ready, in, until, how many it is set for, and the state of its sheet in a word or two ("Draft",
  "No layout", "1 missing", "Approved with 120" where the room is set for another number). No event's name is cut while a smaller size or leaving out a hold's option makes room. An end after midnight keeps its weekday only past the venue's own day. A full
  page says how many rows are on the next.
- **Keep in view today:** each allergy, then the meals made for allergens, then each event's access needs on
  one line of their own, all led by their room, by the time too when the room has two events, and by the event's name when both
  hold it for the same hour (and by which option each is, when they share a name). A note typed on lines of its own keeps them
  apart, and what a note says of two tables is said for both.
- **What nobody entered is named:** "No contact entered for Robert Adam Room", "No setup sheet for Saloon", "Sheet unavailable for
  Reception Room", under Keep in view, Call on the day and On duty. An empty list never reads as "none". Under Keep in view it
  names the boxes that the cover read, and nothing wider: "Access and allergy boxes left empty for Robert Adam Room".
- **Ready by** is its sheet's own. With no layout linked it is when guests come in; with an unavailable sheet it is "—". A
  card belongs to a booking, so "a ready time not given" cannot occur on it.
- **Nothing booked:** the cover alone, saying so.
- **Limits:** 35 sheets a day and 30 seconds, then a plain refusal that points to the sheets one by one; seven requests a
  minute for one person. `MAX_DAY_SHEETS` says how 35 was measured.
- **While it is drawn** the server goes on answering others: the cover and the sheets hand back between pieces. It stops when
  the reader leaves. One day is drawn at a time, in the order asked, so the first to ask is not held up by the next.
- **The button** waits up to a minute, can be cancelled, ignores a second press, and has words of its own for each way
  it can end: signed out, another venue, too many sheets, too slow, no answer, no connection. The wait and the words stand on
  a line under the tools' row, so the button never moves. The keyboard's place goes to Cancel; Enter pressed again within 0.7 s,
  or held down, is the same press and cancels nothing.

## Not built, because the data does not hold it

- Times written only inside notes (a ceremony in another room, a cash bar, door staff) are not lifted into the
  day. The day stays the structured running order.
- Seat positions: the plan rings the table and does not guess which chair is "seat 4".
- A phone number for the duty manager: none is stored, so On duty shows the name and role, on the cover too.
- A ceremony mentioned only in a wedding's notes gets no card on the cover until it is booked as a room use.

## Checks

- Tests first: the Guests in label; `careTables`; page 1 draws the plan beside Keep in view; page 2 opens with
  the rail and the steps; every note keeps its number on the plan and under its item; the long-text sweeps
  (nothing under the footer, no stranded rule) hold; draft and empty sheets still read.
- Renders of the four fixtures, checked by eye against the studies; two blind reviews of the real pages 1
  and 2, against today's 8 / 7.5 / 8.
