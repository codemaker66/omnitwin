# T-941: one sentence becomes an enquiry's fields

- Status: In review.
- Checked before the push on hosted runners (below).
- Impact: 4. Effort: 1 day. Dependencies: none. Part of goal 23, job 1 (log an enquiry taken by phone).
- Source: goal 23's build order, slice J3.1.

## What a person gets

A member of the venue's office who has just taken a call can type or paste one sentence, as they would write it on a
pad ("Call from Sarah Jones, 07700 900123, wedding on Saturday 13th March for about 120 in the Grand Hall"), and the
API reads it back as the fields an enquiry holds: the caller's name, phone, email, the date, the number of guests, the
occasion and the room. Each field says the words it was read from and whether it was read plainly or guessed; a guess
says why in plain words ("14 March 2027 is a Sunday, not a Saturday.", "Read day first: 3 April. Month first it would
be 4 March.", "\"Next Friday\" can mean Friday 25 December; read as Friday 1 January, in the week after this one.").
The parts of the sentence nothing was read from come back as written, so the person sees what still needs their hand.

Reading writes nothing. No enquiry, person or history line is made, and nothing is sent: the person confirms or corrects
the fields first, and a later change keeps them.

- `POST /venues/:venueId/enquiry-intake/read` with `{ sentence }` (at most 2,000 characters). Only the venue's own
  commercial team may ask: its admin, manager, staff and sales. A member of another venue, a hallkeeper, a client or
  planner, an account with no venue, a platform administrator who does not work at the venue, and anyone asking about a
  venue that does not exist or has closed all get the same refusal (403, "Insufficient permissions"), so the answer
  never says whether a venue exists. A refused person's sentence is not read.
- The reader is deterministic: rules and short word lists in `packages/api/src/services/enquiry-sentence.ts`, with no
  language model and no network. The AI assistant cannot do this job: it is off by default and removes names, phone
  numbers and email addresses from what it is sent, which are what a caller's sentence is for.
- British forms: day before month; "Saturday 14th March", "14/3", "14/03/2027", "12.12.27", "the 3rd", "Saturday the
  14th", "this Friday", "next Friday", "tomorrow"; "for about 120", "a hundred and twenty", "between 100 and 120
  people", "two dozen guests"; 07…, +44, 0044 and 0141 numbers, and numbers from abroad; an email address; a name
  after "call from", "this is", "it's", "my name is" or a title (Mr, Mrs, Ms, Dr and others); the occasion from a short
  list of the words callers use (wedding, dinner, Burns supper, AGM, drinks reception, christening, 40th birthday and
  others) mapped to the venue's occasion keys; the room matched against the venue's own rooms by name, and "the Adam
  Room" for the Robert Adam Room as a guess.
- A date with no year is the next such day on or after the venue's today, on the venue's own clock (`venues.timezone`;
  a stored zone that is not a real time zone is read on Glasgow's). The answer states the day it was read against.
- A year said beside the date is the date's year: "14 June next year", "12 August in 2028", "August 2028, the 12th".
  Said elsewhere in the sentence it is used as a guess ("next year for 100, thinking 14 June"). A year that cannot be
  the event's, or that is not used for any other reason, makes the date a guess that says so.
- "A week on Saturday" and "Saturday week" are the Saturday after the coming one; "two weeks on Friday", "a fortnight on
  Saturday", "a week today" and "Friday next week" are read the same way. Asked on that very weekday, "a week on
  Saturday" is a guess that names both days. Weeks that move nothing ("twice a week on Friday", "week commencing 3
  May") make the date a guess that says they were not used.
- A run of days keeps the first, as a guess that names the last or the others: "3rd to 5th May", "12-13 June", "28th to
  2nd March" (28 February), "the 14th or 21st of March", "this Friday or Saturday".
- One capitalised word after "call from" or "enquiry from" is a guess: it may be a company or a place.
- The day of a call is not the day of the event: "called today, wedding in June", "phoned on Friday", "call from Sarah Jones
  today". It is not read as a date, nor sent back as not understood. A date with its month straight after "rang" is let go
  only when another date is said, which is then a guess that names it ("called to see if 14 June or 5 July is free"); alone it
  is kept, as a guess that says it may be the day of the call.
- A month, or a number of months, said beside a day counted from today ("in June, on Saturday if possible") makes the date a
  guess that says it was not used.
- It does not over-read: a phone number's digits are never a date or a guest count; "Mrs March" and "Ellen March" are
  names; a year is never a guest count and a guest count is never a year; a start time ("at 7", "7.30", "7 to 10 pm"),
  a price, nights and tables are not guests; a "40th birthday" or "25th wedding anniversary" is not a date and not a
  wedding; the Reception Room is a room, not a drinks reception; a company after "from" is not a person's name.

The shapes are in `packages/types/src/enquiry-intake.ts` (`EnquirySentenceRequestSchema`,
`EnquirySentenceReadingSchema`).

## What the staff form that uses it will need

The form that turns a confirmed reading into an enquiry is the next change (J3.3, then the Enquiries desk's "Log a
call", J3.4). From the enquiry routes it will need:

- A staff route that writes, in one transaction, the enquiry with source "phone" and state "submitted", its history
  line naming the person who took the call, the guest lead and the person linked by phone or email; one write for a
  repeated press; nothing sent to the caller; colleagues told in the app.
- A phone-only caller: `enquiries.email` is NOT NULL today, so a caller who gave only a phone number cannot be kept.
  Allowing null, with a rule that an email or a phone is present, is a database change queued behind another pull
  request on the same table. It is not made here.
- The room's default when none was named (the flagship room with "room chosen" false, as the public form does), moved
  out of `routes/public-enquiries.ts` into a shared place.
- A look-up of a known caller by phone before writing, so a repeat caller is linked and not duplicated.

## How it is checked

- `packages/api/src/__tests__/enquiry-sentence.test.ts`: a table of 128 sentences as an office might type them, each
  with every field it must read; a field a row does not name must be read as nothing, so each row also says what must
  not be read. Read against Monday 21 December 2026 with Trades Hall's four rooms; the rows about
  years are asked on 1 February 2027 too, since in December "next year" and the next such day are the same, and two on
  a Saturday. Ten rows are sentences an
  independent reading of an earlier version showed it reading wrongly (a hyphenated date taken as a phone number, a
  time taken as a date, a guest count taken as a year, tables and hours taken as guests, an abbreviation taken into a
  name, a name with letters beyond English cut short); each is now read right. Further cases: the words of each kind
  of guess, "a week on" and "two weeks from" each weekday asked on each day of a week, the next-such-day rule on and
  either side of today, rooms only from the venue's own list, a 2,000-character
  sentence read in under a second, and the venue's today across midnight and summer time.
- `packages/api/src/__tests__/enquiry-intake-postgres.test.ts`, on isolated PostgreSQL through the route: the reading
  for the venue's staff, against its own rooms and today, with the row counts unchanged and the route's connections
  read-only (any write would fail the request); another venue's room matched only for that venue's own team, on its
  own clock; a removed room not matched; the fallback clock; the four admitted roles; thirteen refusals, all with the
  same status and words, among them another venue's admin, staff and sales, a venue that does not exist and a closed
  venue; a refused person's empty sentence refused as a refusal, not read; a blank, missing or over-long sentence; and
  no sign-in. It is on the list of PostgreSQL suites the API step must run in full.
- `packages/types/src/__tests__/enquiry-intake.test.ts`: the request and answer shapes, including that a guess always
  carries its reason and a plain reading never does.
- On master these files cannot load: the reader, the route and the shapes do not exist there.

On 22 December, on GitHub's runners (run 51050346785), joined with the default branch at f474ae138: the reader's 135 cases,
the route's 25 on PostgreSQL and the shapes' 4 passed, the first two again and again beside three busy processes; 57 planted
faults, one decision undone at a time, were all caught; the API's and the types' whole suites, typecheck and lint passed.

## Open

- "Log it" and a caller with only a phone number are T-1024. The read-back screen is a later change; this one has none.
- Hallkeepers take calls too but are not admitted: the route follows the enquiry funnel's own rule for who answers a
  venue's guests (`isVenueCommercialMember`). Admitting them is a decision for the form's change.
- Month-only dates ("sometime in June 2027"), spelt-out email addresses ("sarah at gmail dot com"), a name in lower
  case, or one typed with no cue anywhere but at the start of the note, and a start time are not read; they come back as not
  understood.
- Two rooms, two numbers or two dates in one sentence keep the first and say the other in the guess's reason.
- What an independent reading found on 22 December is closed by T-1024: "31 June" gives no guest count and no day; "120pax",
  "120ish" and 2027-03-14 are read; a guest count and an email address have a limit; "Mr Smith's daughter" gives no name;
  Hogmanay and other named days are read, also beside a weekday; "before", "after", "by" or "any date except" 14 June gives
  no day. The reading says why no day was read (`dayNotRead`).
- The box on the desk (the second part of T-1024) was tried with some hundred notes as a colleague would jot them, and the
  reader was put right where one came back wrong: numbers with no area code, a year of two figures, "Weds", a day to ring
  back or one that has gone by, a second day "failing that", nights and hours taken for guests, and a company's name or
  somebody else's taken for the caller's. What it still reads weakly is in T-1024's record.
- Easter and the days counted from it are not read, nor are Mother's Day and other days that move; they come back as not
  understood. "24/7" is a day only when it is said as one ("on 24/7", "Sat 24/7", "24/7/27").
