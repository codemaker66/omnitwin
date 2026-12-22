# T-939 and T-894: the When ribbon changes only its own room's booking, and says what the person saw

- Status: in review.
- Impact: 3 (lost work on the live planner: a booking time written over). Effort: one day, and one more to make it
  again over the ribbon as #699 left it.
- Dependencies: the When ribbon pull request #618 (T-798), the Diary's "what the person saw" rule (#631) and the
  ribbon's questions and clock-change days (#699: T-946, T-953, T-954), all on master; the API of #631 is used
  unchanged.
- Source: a finding of the December 2026 review of the planner. T-894 as widened on 19 December 2026: the ribbon
  sends what the person saw with a move, an Undo and a confirmation, and handles BOOKING_CHANGED_SINCE_SEEN as the
  Diary does.

## What has changed

- T-939. The planner's When ribbon shows the event's booking in the open plan's own room and no other. It used to
  take the event's first live booking in any room, so on the Grand Hall's plan of an event that also books the Saloon,
  a move could change the Saloon's booking. A plan whose event is booked only in other rooms now says where, for
  example "This event is booked in another room: Saloon, Wed 16 Sept — times live in the Diary.", and offers no bar
  to move. A booking that leaves the plan's room and comes back has its phases read again.
- T-894. A move, an Undo and a confirmation from the ribbon each say what the person saw: where the bar showed the
  booking (its hours and room), the event, and its standing. The Diary judges the write against that under the
  booking's lock and refuses it, changing nothing, when someone has changed one of those since. A move or an Undo of
  a booking that has left the Diary since (released or called off) is refused too, before what was seen is judged.
  Either way the ribbon says what became of the booking (moved, moved to another room, confirmed, moved and
  confirmed, left the Diary, moved to another event, or changed) and what the person can do, sends nothing more,
  holds the bar and reads the Diary again until a read lands. Undo says it saw the booking where the move put it, so it
  is refused when a colleague has moved the booking since (but see the Diary's rule under Open).
- After such a refusal, or a confirmation that got no answer, a bar that has gone to another booking of the same event
  in this room says so, with its day and hours. Two options can have the same title and hours, and the same question
  would otherwise be asked of the wrong one, word for word. With nothing of the event left in this room, the sentence
  stays beside the note that takes the bar's place. That note names the room and day where the calendar read shows the
  event still booked, or, with none of it shown in another room, says "This plan has no booking in the Diary now", not
  that it "isn't in the Diary yet".
- An Enter in the time field that the ribbon keeps while another write is out, the bar is held, or the bar's own move
  has had no answer (from #618) is sent only if the bar still stands where it stood at the press and no calendar read
  since the press (nor the one on screen at it) has found the booking anywhere the person did not know it to be, or not
  in this room. It used to go from wherever the bar stood by then, saying the person had seen that, so it could replace
  a colleague's move made in between, even straight after the ribbon had said the booking was moved. A booking that left
  and came back is not where the person left it: a colleague who puts it back where the bar stood at the press, while
  the reads that follow the person's own move are still out, has their put-back kept. A second Enter waits as the first
  did.
  While the time waits, the ribbon says "The time you typed is not sent yet: it waits for the Diary to answer." Set
  aside, the time stays in the field and a line of its own says it was not sent, and why where there is a why to tell:
  the booking has since moved (to these hours, with the day when that changed too; Set sends it from there), said only
  when it stands somewhere other than where the person knows it to be; the ribbon now shows another booking of the
  event (its day and hours, to be checked before Set); or there is no bar left. The person knows the booking where the
  bar showed it at the press, and where their own moves of it that were not yet told when Enter was pressed, or that
  they made since, went from or to. Once one of those moves or Undos is told as made (by its answer, or by a read that
  shows the booking where it asked), where it put the booking takes the place of the press and of their moves before
  it. Found at one of those places (where it stood before the bar's own move or Undo that was refused or never landed,
  or where that move, an earlier move of theirs still unanswered, or a later one put it), the line says only "The time
  you typed was not sent. Press Set to send it." So a colleague who puts the booking back after the person's own move
  or Undo was told as made is said to have moved it, unless a move of theirs sent after that one went from or to the
  same place. The line goes once the field no longer holds that time. Beside it, a refusal over a change made since
  gives only its first sentence, so the two lines ask one thing.
- A move or Undo goes through the Diary's own bridge for an API from before that rule (sent once more without the
  word), now with the ribbon's request time bound.
- The refusal's sentence keeps the ribbon's rules for the keyboard and for what is said aloud, as #618 and T-954 set
  them. It asks nothing, so it takes neither the focus nor Escape. A question opened from the keys is given by the
  name of the alert dialog the keys go into, and the spoken line holds nothing of it (T-954); when its answer is
  refused the keys go back to the bar, the spoken line still holds nothing, and the same question asked again takes
  the keys again, named with its words. A provisional booking moved from the keys asks nothing: the hour it was sent
  to is taken out of the spoken line at the refusal, so the line does not go on naming an hour the booking never
  went to.
- When the booking has gone from this room (to another room, confirmed there or not, out of the Diary, or onto another
  event), the sentence that says so stays beside the note that takes the bar's place. A keyboard that was in the
  ribbon goes to that note, where the arrows do not nudge the furniture, and back to the bar when the booking returns.
  No other sentence of the ribbon's is shown while there is no bar (the line about a typed time aside), and when a bar
  returns every sentence not tied to a booking goes, one answered while the bar was away included, so none comes back
  with it. The line about a typed time is said again of the bar as it then stands.
- A ribbon button that cannot be pressed for now ("Confirm this time" while the Diary is read again, Undo while a write
  is out) is drawn faint, so it does not look ready beside a sentence that says it was not confirmed. In the ordinary
  state that is "Set", which waits for a time to be typed: the one change of look on a ribbon nobody has touched.

## Where this meets the ribbon of #699

This change was first made on the ribbon as it stood before #699 and is made again here over it. Nothing of #699's is
changed: its four test files are as master has them, and pass, and so are the eight older ribbon test files this
change does not touch.

- A question from the keys (T-954). When this change was first made, a question opened from the keys was put in the
  spoken line, and a refusal emptied the line so that the same question would be said again. Under T-954 such a
  question is never in the spoken line, so that part is not carried over: the two cases that read the question from
  the spoken line (a move answered "Move it" from the keys and refused, and a confirmation answered "Confirm it"
  from the keys and refused) now read it where T-954 gives it, in the name of the alert dialog that has the keys.
- The bar under its question (T-953). A bar pulled by hand stands at the hours asked about while the question is
  open and while the move is out. When the Diary refuses the move over a change made since, the bar goes back to
  where the person saw the booking, is held there and takes nothing from the hand, and goes where the colleague put
  the booking once the Diary has been read. What the move says the person saw is where the booking stood before the
  pull, never where the hand let the bar go, also when the bar was taken again while it settled.
- A drop that is still settling. A provisional booking let go by hand is sent without a question once the bar has
  settled. If a colleague's confirmation is read while it settles, the move still goes unasked, saying the person
  saw a provisional booking: the Diary refuses it, nothing is changed, and the ribbon says the booking has been
  confirmed since and that the person will be asked first when they move it again. On master that drop moved the
  confirmed booking with no question.
- A refused Undo. The bar stands where the person saw the booking, which is where their own move had put it, until
  the Diary has been read; it is not drawn back at the hours Undo asked for, where nothing stands.
- An Enter kept in the time field. It is sent through the ribbon's own path for a typed time (T-954), so a kept time
  that asks about a confirmed booking gives its question as any typed time does. The bar it belongs to is told by
  the same booking, room and hours that #699 uses for a bar's own held hour.
- Clock-change days (T-946). Nothing of the day's length or of where an hour is drawn is changed here; what a write
  says the person saw is the booking's own start and end, as instants.

## Decisions

- Where the first making of this change and a rule of #699 could not both hold, #699's rule is kept and the case is
  named above: there is one, the question said again in the spoken line after a refusal.
- The bar's room is the room of the plan open in the planner. The planner shows the ribbon only once that plan has
  loaded, so the room is always the open plan's.
- The ribbon judges nothing itself: the Diary's API refuses a write over a change made since, as it does for the
  Diary's own writes.
- A move or Undo refused because the booking is no longer active is handled as a refusal over a change made since:
  the person saw the booking active, and the Diary says so before it judges what was seen.
- The standing is left out of a move made while this planner's own confirmation is still untold, since it may or may
  not have landed; the hours, room and event are still said.
- A refusal says what changed, then what the person can do. A confirmation refused because a colleague confirmed the
  booking first is said as a note, not an error. A booking that has left the Diary or moved to another event is told
  so, with nothing offered to do with it.
- The refusal never says that the ribbon shows where the booking stands: the bar is still at the refused place until the
  calendar has been read, which may take a while.
- A kept Enter waits while the bar's own move has had no answer: the read that tells that move also tells whether the
  booking stands where the person saw it. What the ribbon says of a waiting time promises neither that it will be
  sent nor that it will not.
- A time set aside is said to have been moved past only when the booking stands somewhere other than where the person
  knows it to be: where the bar showed it at the press, and where the person's own moves of it that were not yet told
  when Enter was pressed, or that they made since, went from or to. The calendar under the bar while the bar's own write
  is out does not count: a read that lands then is kept there unseen, and may hold a colleague's move. An earlier move
  still unanswered when a later one was sent counts among the person's own, since it may have landed. The places of the
  bar's own move count for an Enter pressed until a read has shown where that move left the booking: while it is out,
  has had no answer, or was refused and the read after the refusal is still owed. A move told before the press is in
  the bar as drawn; where it went from does not count.
- Once one of the person's own moves or Undos is told as made, by its answer or by a read that shows the booking where
  it asked, the person knows the booking stood there: that place takes the place of the bar at the press and of the
  places of their moves before it. A colleague who then puts the booking back, even to where it stood before that move
  or where the bar stood at the press, is said to have moved it, unless a move of theirs sent after that one went from
  or to the same place.
- A kept time goes only if nothing the person was not shown has happened to the booking since the press. The bar back
  at the hours it showed at the press is no proof of that: a colleague may have moved the booking and put it back. So
  every calendar read that counts while the time is kept is judged against the places the person knows (above), the
  read on screen at the press and a read under the bar while its own write is out included. One that finds the booking
  anywhere else, or not in this room, keeps the time from going, wherever the booking stands by then. A read begun
  before the ribbon's own last answered write does not count, as for the bar. What the line then says is chosen as
  before, from where the booking stands.
- With no bar left, the keyboard goes to the note and not to its link "Open the Diary": an Enter meant for the bar
  would otherwise leave the planner.

## Checked

Every figure is what the named run showed. The code checked is commit `5e7dac80a`, on master `fc687fd11`; the commits
after it change this record only. The hosted checks are run 51031854969, the pictures run 51033577594.

- The faults first, on master's code. Of the cases new with this change every one fails there but one, a control: a plan
  with no booking in any room still says "isn't in the Diary yet". In `WhenRibbon.room-and-seen.test.tsx` 88 of 89 fail;
  in the five files this change adds, or adds cases to, 108 of 200. In `WhenRibbon.test.tsx` 19 of 214 fail.
- On this change: those 200 and 214 cases pass, and so do the 329 cases of the twelve ribbon test files on master that
  are left as they were, the 207 of #699's four files among them. The eleven test files that draw the ribbon or that
  this change edits, #699's four among them, pass again with the computer on New York's clock: 631 cases.
- Master's own text of the four test files this change edits, run against it: 265 of 309 cases pass.
  (`WhenRibbon.test.tsx` was given the open plan's room and the name of the new write, nothing else.) The 44 that do
  not are the changes above: 22 call the function that now takes the plan's room; the other 22 expect a write that does
  not say what the person saw, the event's booking in another room on this plan's bar, the old words, or a kept time
  sent after a colleague's move. In three of the changed cases only the set-up is new: the event's other option now
  stands in the plan's room. They pass on master's code too.
- Every test file that loads a changed module, 86 by Vitest's own module graph. The hosted run played 85 of them within
  102 files (2,916 cases: 2,902 pass, none fail, 14 are left out by their own file for the other screen size). Its step
  that looks for a file left off the list failed, rightly: a test file that reached master while this change was being
  made was not on it (`LeavingTheDevice.test.tsx`). That file was then run alone on this code, 18 of 18 cases
  pass, and with it on the list the same step finds none left off.
  The repository's own fast check, `scripts/check.sh`, also passes on this code: 87 test files, 2,502 cases.
- Lint of the changed files, and the web package's types for its source and its browser tests, are clean.
- Ten times over beside three busy processes: the five new or added-to files, `WhenRibbon.test.tsx`, and #699's four. No
  run had a failure.
- 170 planted faults, one changed decision each, all caught by a case: the 83 this change was first proved with, their
  text found unchanged; four new ones where it meets #699's; and #699's own 83. The four new: the bar left at the hours
  asked for after a refused move; the same after a refused Undo; the standing taken as it is when a drop is sent, not as
  the person saw it; and a plan never booked told it has no booking "now".
- In Chromium at 1366 by 641, a production build against a stand-in Diary in memory that judges each write by the
  product's own rule: eleven journeys here and on master, and the planner at 390 by 844, where the ribbon is not shown.
  Here every refusal, the kept time and the notes read as this record says; the bar stands under its question, is held
  where the person saw the booking until the Diary is read, and then goes where the colleague put it. On master the same
  journeys replaced the colleague's move with "Moved to 18:00 – 23:00", told a person asked about 17:00 – 22:00
  "Confirmed 15:00 – 20:00", and showed the Saloon's booking on the Grand Hall's plan.

## Open

- The Diary's rule judges a booking's start and end apart (`bookingFieldsChangedSinceSeen`, from #631): an hour that
  already is what the write sets passes, whoever set it. Seen 18:00 – 22:00, made 19:00 – 22:00 by a colleague, then
  moved an hour later by the person: 19:00 – 23:00 is accepted, and the colleague's shorter evening is gone with
  nothing said. An Undo can do the same after a colleague has pulled one end back. The Diary's own drag shares the
  rule. Found by an independent read, and shown by asking the rule with these hours: it names
  nothing. It needs a change of its own. The smallest: forgive "already
  as set" only when both hours are stored as the write sets them, which is a write sent twice.
- The notes that stand in the bar's place read only the 90 days either side of the event's date as first read. A booking
  put off further than that while the plan is open is told as "no booking in the Diary now", which is not so.
- Bookings that run past midnight (T-945) are a separate task at the same ribbon.
- A client's proposed time still does not say what the client saw (T-895).
- Seen in a browser when this change was first made, and not changed: the bar's end time can sit under the clear-down
  marker, and its title is cut short; another booking's name can cover an hour label; the open ribbon covers the room's
  Plan / Room / Walk switch; while a move is asked, the markers under the strip still show the old times; after Undo
  nothing says the booking went back; while the Diary is read again, "Refreshing event times…" wraps onto two lines and
  squeezes the day, the hint and the field's placeholder; the note that takes the bar's place is not announced when the
  bar goes. A refusal that runs to two lines can leave its last word alone on the second (seen on the new sentences;
  the line-breaking rule tried for it had no effect in the browser and was taken out). Two things listed with these
  when the change was first made have since been mended on master: the bar drawn past the time its question names
  (T-953), and a question opened from the keys by Undo or by a typed time that was not said (T-954).
- A drop that is still settling when a colleague's confirmation is read is refused by the Diary and not asked about
  by the ribbon (above). The person is told, and asked first the next time; the ribbon does not turn the settling
  drop into a question.
- While a move's question stands, the bar's own name carries the hours asked about, as on master (an open point of
  T-954). A refusal puts the name back with the bar.
- When a calendar read puts another booking of the same event in this room on the bar (two options can share a title
  and hours), the ribbon says so only after its own refusal or a confirmation that got no answer. Otherwise nothing is
  said, and a time typed and sent then goes to the booking now on the bar, as it did before this change (#618). A time
  kept while a write is out goes on saying it waits when this happens; left alone it is then set aside with the other
  booking named, but an Enter pressed again meanwhile is kept for the bar as it then stands, and goes to that other
  booking once the write is over, with nothing said.
- A refusal that says the booking has gone from this room (to another room, or out of the Diary) stays while the bar
  shows the booking, if a colleague has put it back by the read that follows the refusal. And a refusal that the
  booking has left the Diary, answered after a read has already put the event's other booking on the bar, speaks of
  "This booking" beside that other booking until the next read replaces it.
- As #618 left it: a move dragged or keyed while the bar's own earlier move has had no answer goes from where the bar
  then stands, which is where the booking stood before that move unless a read has landed since. If that move had
  landed and no read has shown it, the Diary refuses the new one and the ribbon says the booking has been moved since
  the person saw it, though the move was theirs. Only a typed time waits for the answer.
- A drop that settles in the moment between a calendar read and the ribbon's telling of its own untold move can still
  count that move's places for a time typed meanwhile; at worst the line then says only that the time was not sent
  where it should say the booking has moved.
- What the line says of a time not sent is chosen from where the booking stands then. A booking that left and came back
  to a place the person knew (a colleague's move and put-back while a marker was saved, or a colleague's move that the
  line itself named, undone) gets only "The time you typed was not sent. Press Set to send it.": true, but it does not
  say why.
- The ribbon judges only what its calendar reads show. A colleague's move and put-back that fall between two reads are
  not seen, and the Diary accepts a write that names where the booking then stands, as its own rule (#631) does.
- The spoken line keeps what it last said when the bar goes (a marker's time nudged from the keys, for example), so the
  bar's live region holds it again when the booking returns. Whether a screen reader says it again was not checked.
- Seen in a browser against a stand-in Diary only: not yet against the real API, with a screen reader, or on the live
  site.
