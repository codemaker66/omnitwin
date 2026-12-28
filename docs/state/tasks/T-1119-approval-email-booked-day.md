# T-1119: the email that a layout was approved gives the booked day

- Status: Done, in #852. Live on 28 December 2026: at 13:57 UTC the API named the merged commit and answered that it was ready.
- Impact: 4. Effort: small. Dependencies: none. No migration, no setting and no new route.
- Source: the reading of the whole code from 24 to 26 December 2026. Seen happen on the code of 26 December before it was mended.

## What was wrong

When a layout is approved, the venue's hallkeepers get an email with a row "Date". It gave the day that the enquiry had asked for, not the day in the
Diary: asked for 14 May, booked for 21 May, the email said 14 May. Without an enquiry it gave no date at all.

## What changes

- The email takes the day from where the setup sheet takes it, because the email's button opens that sheet. With several bookings it is the first
  that is not over yet, as on the sheet.
- With no booking the row says "Not in the Diary", the words of the Layout reviews desk. The day that was asked for is not given: a hallkeeper
  would take it for the booked one.
- The day is read after the decision is saved and after the planner's email has been handed on. If it cannot be read, the approval stands; the
  hallkeepers' email does not go, and the failure is reported to error monitoring. Before, that stopped the emails of the approval altogether.
- Who gets the email, and everything else in it, are as they were.

## Left as it is, and known

- The Layout reviews desk keeps a copy of the rule of its own. It differs from the sheet for a hire that starts the evening before when the event's arrival
  has a time, for an event that is cancelled, lost or deleted while its booking stands (the email has a case for that since T-1120), and for a layout that
  is tied to its event only by a frozen phase. `the-bind.md` names each.
- A provisional hold is given as a plain date, with nothing to say that it is an option. The setup sheet does the same.

## Checks

- Eight cases on a real PostgreSQL, through the real approval: each compares the email with the desk or with the sheet. All eight are red
  without the mend.
- The email looked at as it is sent, booked and not booked, on a phone's and a computer's width.
- On hosted Linux machines, joined with the other mends of the same reading: `scripts/check.sh`, the platform database gate (3,046 cases) and the 107
  test files that ask for a database of their own (1,865 cases). All green.
- A second reader ran the eight cases both ways, and compared email and sheet for a booking of several days, the day itself, bookings that are all over,
  a venue in New York near midnight, another room and a cancelled event: the same day each time, or none on both.
- Not tried: a real mail service. The tests read the message that is handed to the sender.
