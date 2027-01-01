# T-1087: close the night, and look it through in the morning

- Status: in review, in the pull request that adds this file. Held until the owner has seen its pictures. The privacy page
  says what is kept, in the words the owner agreed on 26 December 2026.
- Impact: 5. Effort: large. Dependencies: [T-1065](T-1065-the-nights-close-recorded.md) (the tables, the routes and the
  rules), [T-1049](T-1049-floor-work-under-its-author.md) (work on a device goes under whoever did it),
  [T-1063](T-1063-the-last-forms-keep-their-words.md) (what is typed is kept, and what became of a press).
- Source: the venue office's job "close the building". The server could keep a night since T-1065, and no screen wrote one.

At twenty to one Elaine has a broken chair, a side gate to bolt and a phone with no signal in the stair. What she knows then
is what the office needs at nine, and by nine it is a guess.

## What is there now

- **"Close the night" on the Day Board.** One line, quiet all day, and marked "Next" once every booking of the night has
  ended or its room is done. It opens the night in sentences: each one that lacks something has under it the one press that
  completes it. Three presses in the order a person walks out: something used, something damaged with photographs,
  about the building. Then the close, which says what is not said yet and holds nobody back for it.
- **What is written on the night needs no signal.** What was used, damaged or noted, when the last guest left, the close and
  opening it again are kept on the device first, sent in the order they were pressed, and say that they wait until the venue
  has them. A thing whose photograph is still being made small takes its place once that is done, as it stood when Add was
  pressed: its form takes nothing more until then, and says that it waits. Where the photograph is
  given up after half a minute she is told first, and the thing takes its place when it is pressed again. A lost answer
  sends the same press again, and the venue keeps it once. What waits goes only under the name of whoever pressed it. Sign
  Out counts it with the rest of their work that waits there and can try it once more, and their next sign-in on the device
  tries it once, whichever staff page that lands them on. What a full device could not keep goes with the page, so Sign Out
  asks first, also where the venue has refused it and nothing waits any more; and where the device does not answer, it says
  that nobody can tell what else waits. The board fetches what the night needs while there is a signal, so it opens in the
  stair too; it must have been open once with a signal for that.
- **The rest of the walk is the board's own.** A room's Done and Cleaned are sent at once and, without a connection, wait in
  the board's own queue, in no order with the close. A lock-up tick and a supplier's Gone need a connection: nothing of them
  is kept, and the page says when one was not recorded or may not have gone through.
- **"Nights" on the dashboard.** The office's morning: what was noted about the building, then the nights, then the newest
  one to look through, in the same sentences, with a price to write under each thing used or damaged. "Looked through" is one
  press for the whole night. It charges nobody and sends nothing.
- **The two lead to each other.** The menu says how many nights are to look through, and under last night's line on the board
  the office finds how much of it is.

[The note](../../engineering/night-close.md) holds the rules, where everything lives, and the limits.

Beside them, four small things changed. The board's slots offer "Done" also where nothing was recorded all evening. A room whose
bookings are over says "Nothing more booked" and no longer "Done for the day": here "Done" is what somebody presses. The list of
nights says who looked a night through and how many wait in all. A thing, a close or a reopening from a device whose clock runs
a few minutes fast is kept at the server's own now, so that it holds back nobody whose clock is right.

## What it never says

- That nothing was damaged: only that somebody wrote what was.
- That the last guest left at a time nobody saved. The field offers a likely one, says where it comes from, and is a
  suggestion until Save.
- That the night is closed, or a chair recorded, while either is on this device only.
- That a thing is taken away, or the last guest's time put back, while the venue has another version of it: the press stays,
  with why it was not done and what stands there.
- That nobody closed a night, or that every night has been looked through: only that no close has reached the venue, and
  that every night that was closed has been.
- That something was not saved when no answer came: then nobody can tell, and the night is read again to see.
- What to charge. A thing nobody has chosen for is named beside the button and sends nothing.

## Found while the stories were written

- After midnight, without a connection, the board could not read at which hour the venue's day turns, took midnight for it,
  and offered a night that had not begun in place of the one being closed. The device now keeps the hour it last read, and
  where it never read one the board says so instead of offering a night.
- A form that was added or left out went from above "Close the night", which moved up under the finger: a double tap on Add
  closed the night. The close now takes no press for half a second after that.

## The way there, counted

Job 20 has its journey (`packages/web/e2e/journeys/job-20-close-the-night.journey.ts`): five clicks and one field for the
hallkeeper, with one thing damaged, from the board to a closed night. There was no screen for it before, so it has no number to
stand against; it is pinned at that, so that it cannot grow unseen. The office's half is held to four clicks and one field.

## Going back

A revert of the code: there is no migration and no setting in it, and no page before it reads the two new fields. What waits on a
device stays in the browser's own store and is sent when the screens are back, for as long as the server takes a press made in
time: seven days. After the first night is written on the live site, T-1065's own rule stands: the server's half goes
forward only.

## Open

- The office is told of a closed night by the number in the menu and the board's line, and by nothing that is sent.
- An amount decided here is on no invoice yet.
- The office can add to, change or take away from tonight and last night on the board. For the days before, the server takes
  it and no screen offers it.
- Away from the Day Board what waits is tried once, as its author signs in, and at Sign Out on their press. Only the open
  board goes on trying.
- An erasure does not reach words that still wait on a device: the runbook says to look through the nights again after seven
  days.
- What is rare and left as it is, on Sign Out, a wiped store, a clock that runs behind and an account that moves between two
  venues, stands under Limits in the note. The last is to be mended before a second venue works with it.
