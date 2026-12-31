# T-1158: six things that a walk through one booking found

- Status: In progress
- No table, no migration, no setting. One new question that the Day Board asks: `GET /events/urgent-issues`.
- Impact: 3. Effort: a day. Dependencies: none.
- Source: one booking walked from the enquiry to the end of the night, as the office and as the hallkeeper, for the everyday jobs that
  goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)).

## What changes

- **A new event starts with the parts of its own day.** Every event began with a wedding's eight, a conference too. Now they go by the
  occasion:

  | Occasion | Parts of the day |
  |---|---|
  | Wedding | the eight it always had |
  | Ceremony | Arrival, Ceremony, Breakdown |
  | Dinner | Arrival, Dinner, Speeches, Breakdown |
  | Private celebration | Arrival, Dinner, Speeches, Dancing, Breakdown |
  | Drinks reception | Arrival, Bar Queue, Breakdown |
  | Conference, corporate event, concert, anything else, none recorded | Arrival, Breakdown |

- **An event with nothing handed over says where the handoff is made**: in the planner, once the layout is approved, with a link that opens
  this event there. The page used to send the office to the office. Somebody who may not make one reads: "The office makes the handoff from
  the approved layout."
- **An urgent issue that is still open stands on its room's card on the Day Board**, first under the room's name: "Urgent: Lift is stuck:
  Nobody inside, 18:40". It opens the issue on its event's page. Of several, the newest is said, "and 2 more". Resolved or closed, it is gone
  at the board's next reading, within a minute.
- **On the eve the Day Board says what tomorrow holds**, in one line under the day's rooms: "Tomorrow: 2 events, the first at 08:00." It
  stands there from midday, and at any hour of a day with nothing booked, and opens that day.
- **The event's page and the handoff's page speak a venue's words.** "Start the day" opens the event's live running order; a handoff is
  "Made" from the approved layout.
- **The button that is off says why in letters that can be read.** "Needs the handoff first" stood in faded letters; it is outlined now.

## What stays as it is

- Every event that is there keeps the parts it has, and so does one whose occasion is changed later: they may have hours, rooms and layouts by
  then. The parts of the day keep their keys, and the setup sheet, the planner and the clients' pages read them as before.
- An issue is logged, taken, resolved and closed where it was. The bell rings as it did, and nobody else is told.
- The names in the code, the addresses, and what is on record are as they were: only the words on the screen changed.

## What is kept about people

Nothing new. The Day Board reads what staff wrote about an open issue, as the event's page does, for the same people. The display on the wall,
which guests can read, does not ask for it.

## Rules

- An urgent issue goes to the room of the part of the day it was logged on, and to every room of its event where it names none.
- What the board does not know it does not say. Where the urgent issues were never read, no card says that there are none. After a reading that
  failed, the last one stands.
- "Tomorrow: nothing in the Diary." is said only where the Diary was read and holds nothing. While tomorrow is not known, or could not be read,
  there is no line.
- Tomorrow is the board's own: where the venue's day turns at four, at one in the morning it is still the day that has begun.
- Viewings, provisional bookings and the house's own blocks are not counted as events. The line names them for what they are.

## Not part of this

- Old records that were given an event by the database (migration 0117) have a wedding's parts, whatever their occasion.
- No page lets anybody add or take away a part of the day. An event whose occasion is in free words starts with Arrival and Breakdown.
