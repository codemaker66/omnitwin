import { describe, expect, it } from "vitest";
import { EnquirySentenceReadingSchema, type EnquirySentenceReading } from "@omnitwin/types";
import { readEnquirySentence, venueToday } from "../services/enquiry-sentence.js";

// ---------------------------------------------------------------------------
// A caller's sentence read into an enquiry's fields (T-941). Each row is a
// sentence as a member of the venue's team might type it during or after a
// call, with every field it must read; a field the row does not name must be
// read as nothing, so a row also says what must NOT be read (a phone number
// that looks like a date, a surname that is a month, a year beside a guest
// count, a start time, a price). Read against Monday 21 December 2026 on the
// venue's clock unless the row says another day, with Trades Hall's four
// rooms. "Next year" and the next such day are the same in December, so rows
// about years are asked in February too.
// ---------------------------------------------------------------------------

const GRAND_HALL = { spaceId: "11111111-1111-4111-8111-111111111111", name: "Grand Hall" };
const SALOON = { spaceId: "22222222-2222-4222-8222-222222222222", name: "Saloon" };
const RECEPTION_ROOM = { spaceId: "33333333-3333-4333-8333-333333333333", name: "Reception Room" };
const ROBERT_ADAM_ROOM = { spaceId: "44444444-4444-4444-8444-444444444444", name: "Robert Adam Room" };
const ROOMS = [GRAND_HALL, SALOON, RECEPTION_ROOM, ROBERT_ADAM_ROOM];
const TODAY = "2026-12-21";
/** Monday 1 February 2027: most of a year's days are still to come. */
const FEBRUARY = "2027-02-01";
/** Saturday 26 December 2026. */
const SATURDAY = "2026-12-26";

type Field = "name" | "phone" | "email" | "date" | "guests" | "occasion" | "room";

interface Row {
  readonly sentence: string;
  /** The venue's day it is asked on, when not TODAY. */
  readonly on?: string;
  readonly name?: string;
  readonly phone?: string;
  readonly email?: string;
  readonly date?: string;
  readonly guests?: number;
  readonly occasion?: string;
  readonly room?: { readonly spaceId: string; readonly name: string };
  /** The fields read as a guess; every other field read is read plainly. */
  readonly guessed?: readonly Field[];
  readonly notUnderstood?: readonly string[];
}

const ROWS: readonly Row[] = [
  // The whole call in one sentence.
  { sentence: "Call from Sarah Jones, 07700 900123, wedding on Saturday 13th March for about 120 in the Grand Hall",
    name: "Sarah Jones", phone: "07700900123", occasion: "wedding", date: "2027-03-13", guests: 120, room: GRAND_HALL, notUnderstood: [] },
  // "March" is her surname here, and a month in the date.
  { sentence: "This is Mrs March, a hundred and twenty guests for a dinner on 14/3",
    name: "Mrs March", guests: 120, occasion: "dinner", date: "2027-03-14", notUnderstood: [] },
  { sentence: "It's Ellen March, wedding on 3 June, about 80 people",
    name: "Ellen March", occasion: "wedding", date: "2027-06-03", guests: 80, notUnderstood: [] },
  // An ordinal before "anniversary" is not a date, and "wedding" inside it is not a wedding.
  { sentence: "Mr and Mrs Okafor want the Saloon for their 25th wedding anniversary, 60 guests",
    name: "Mr and Mrs Okafor", room: SALOON, occasion: "private", guests: 60, notUnderstood: [] },
  // A month and a year without a day is not a day; the year is not a guest count.
  { sentence: "Dr Priya Patel, AGM for about 150 delegates, Robert Adam Room, sometime in June 2027",
    name: "Dr Priya Patel", occasion: "conference", guests: 150, room: ROBERT_ADAM_ROOM, notUnderstood: ["sometime in June 2027"] },
  { sentence: "Looking at dates for 2027, a Burns supper for 200",
    guests: 200, occasion: "dinner", notUnderstood: ["2027"] },
  // Phone numbers whose digits look like a day and a month, or a guest count.
  { sentence: "Her number is 0141 496 0123, a drinks reception for 90",
    phone: "01414960123", occasion: "reception", guests: 90, notUnderstood: [] },
  { sentence: "Ring 0141 496 0014 about a christening, 14 guests",
    phone: "01414960014", occasion: "private", guests: 14, notUnderstood: [] },
  { sentence: "+44 7700 900456, email tom.reid@example.test, conference on 12 June 2027 for 300",
    phone: "07700900456", email: "tom.reid@example.test", occasion: "conference", date: "2027-06-12", guests: 300, notUnderstood: [] },
  // No month: the next 14th that falls on a Saturday.
  { sentence: "+44 (0)141 496 0777 for a 40th birthday party on Saturday the 14th",
    phone: "01414960777", occasion: "private", date: "2027-08-14", guessed: ["date"], notUnderstood: [] },
  // "Next Friday" is the Friday of next week, said as a guess.
  { sentence: "0044 7700 900789, wedding next Friday, 50 guests",
    phone: "07700900789", occasion: "wedding", date: "2027-01-01", guests: 50, guessed: ["date"], notUnderstood: [] },
  { sentence: "Wedding this Friday for 40", occasion: "wedding", date: "2026-12-25", guests: 40, notUnderstood: [] },
  { sentence: "Dinner on Saturday for 30, the Saloon",
    occasion: "dinner", date: "2026-12-26", guests: 30, room: SALOON, notUnderstood: [] },
  { sentence: "Tomorrow, a meeting for 12 in the Robert Adam Room",
    date: "2026-12-22", occasion: "conference", guests: 12, room: ROBERT_ADAM_ROOM, guessed: ["occasion"], notUnderstood: [] },
  { sentence: "Conference on the 3rd for 75",
    occasion: "conference", date: "2027-01-03", guests: 75, guessed: ["date"], notUnderstood: [] },
  // Day and month either way round: read day first, as a guess.
  { sentence: "Wedding 3/4 for 100", occasion: "wedding", date: "2027-04-03", guests: 100, guessed: ["date"], notUnderstood: [] },
  // There is no 14th month, so the month came first.
  { sentence: "Wedding 3/14 for 100", occasion: "wedding", date: "2027-03-14", guests: 100, guessed: ["date"], notUnderstood: [] },
  // A date with a year that has passed is kept as said, and said to have passed.
  { sentence: "Gala dinner on 14/3/2026, 250 guests",
    occasion: "dinner", date: "2026-03-14", guests: 250, guessed: ["date"], notUnderstood: [] },
  // 14 March 2027 is a Sunday: the day is kept, the mismatch is said.
  { sentence: "Saturday 14th March, wedding, 120 guests",
    date: "2027-03-14", occasion: "wedding", guests: 120, guessed: ["date"], notUnderstood: [] },
  { sentence: "Sunday 14th March, wedding, 120 guests", date: "2027-03-14", occasion: "wedding", guests: 120, notUnderstood: [] },
  { sentence: "Wedding on 29th February for 80", occasion: "wedding", date: "2028-02-29", guests: 80, notUnderstood: [] },
  // Yesterday's date with no year is next year's.
  { sentence: "Christmas party on 20th December for 150",
    occasion: "corporate", date: "2027-12-20", guests: 150, guessed: ["occasion"], notUnderstood: [] },
  // A range keeps the larger number, as a guess.
  { sentence: "between 100 and 120 people for a wedding reception",
    guests: 120, occasion: "wedding", guessed: ["guests"], notUnderstood: [] },
  { sentence: "80-100 guests, ceilidh after the wedding", guests: 100, occasion: "wedding", guessed: ["guests"], notUnderstood: [] },
  // The Reception Room is a room, not a drinks reception.
  { sentence: "Civil partnership in the Reception Room, 40 guests",
    occasion: "ceremony", room: RECEPTION_ROOM, guests: 40, notUnderstood: [] },
  // A start time is not a guest count.
  { sentence: "Drinks reception at 7 for 60", occasion: "reception", guests: 60, notUnderstood: ["7"] },
  // A price is not a guest count.
  { sentence: "Budget of £5,000 for 100 guests, dinner", guests: 100, occasion: "dinner", notUnderstood: ["Budget of £5,000"] },
  { sentence: "Concert for 400 on Friday 2nd April 2027 in the Grand Hall",
    occasion: "concert", guests: 400, date: "2027-04-02", room: GRAND_HALL, notUnderstood: [] },
  { sentence: "Email J.Smith+events@Mail.Example.test. Party for 35.",
    email: "j.smith+events@mail.example.test", occasion: "private", guests: 35, guessed: ["occasion"], notUnderstood: [] },
  // Two numbers: the first is kept, and the other is named.
  { sentence: "my name is Aoife O'Neill, 07700 900321 or 0141 496 0999, wedding",
    name: "Aoife O'Neill", phone: "07700900321", occasion: "wedding", guessed: ["phone"], notUnderstood: [] },
  // A company is not a person's name.
  { sentence: "Call from Strathclyde University about a conference dinner for 180",
    occasion: "dinner", guests: 180, notUnderstood: ["Strathclyde University"] },
  { sentence: "from Sarah, wedding, 100 guests", name: "Sarah", occasion: "wedding", guests: 100, guessed: ["name"], notUnderstood: [] },
  { sentence: "Can you call back please", notUnderstood: ["Can you call back"] },
  // Nights are not guests, and a room the venue does not have is not matched.
  { sentence: "Wedding for 2 nights in the ballroom", occasion: "wedding", notUnderstood: ["2 nights in the ballroom"] },
  { sentence: "for her 30th birthday, 45 people", occasion: "private", guests: 45, notUnderstood: [] },
  // A month after "it's" is a date, not a name.
  { sentence: "It's March 14th they want, about 90 for dinner",
    date: "2027-03-14", guests: 90, occasion: "dinner", notUnderstood: [] },
  { sentence: "Wedding in the Adam Room on 1 May for 70",
    occasion: "wedding", room: ROBERT_ADAM_ROOM, date: "2027-05-01", guests: 70, guessed: ["room"], notUnderstood: [] },
  // Two rooms: the first is kept, and the other is named. A lone number is taken as guests, as a guess.
  { sentence: "Grand Hall and the Saloon, wedding, 300",
    room: GRAND_HALL, occasion: "wedding", guests: 300, guessed: ["room", "guests"], notUnderstood: [] },
  // Notes typed in a hurry, as on a pad: the name comes first, and no word says it is one.
  { sentence: "Sarah Jones 07700900123 wedding 14/3 120 Grand Hall",
    name: "Sarah Jones", phone: "07700900123", occasion: "wedding", date: "2027-03-14", guests: 120, room: GRAND_HALL, guessed: ["guests"], notUnderstood: [] },
  { sentence: "Mhairi MacLeod-Reid, 07700 900461, wedding on 14 June, asked about dogs",
    name: "Mhairi MacLeod-Reid", phone: "07700900461", occasion: "wedding", date: "2027-06-14", notUnderstood: ["dogs"] },
  { sentence: "Jan van der Berg (tel. 07700 900461) dinner for 40",
    name: "Jan van der Berg", phone: "07700900461", occasion: "dinner", guests: 40, notUnderstood: [] },
  { sentence: "07700 900461 Ellen March, dinner for 40", name: "Ellen March", phone: "07700900461", occasion: "dinner", guests: 40, notUnderstood: [] },
  { sentence: "Tom Reid tom.reid@example.test, conference for 300",
    name: "Tom Reid", email: "tom.reid@example.test", occasion: "conference", guests: 300, notUnderstood: [] },
  { sentence: "Ring Sarah Jones on 07700 900123 about a dinner", name: "Sarah Jones", phone: "07700900123", occasion: "dinner", notUnderstood: [] },
  { sentence: "Sarah Jones rang about a wedding for 80", name: "Sarah Jones", occasion: "wedding", guests: 80, notUnderstood: [] },
  { sentence: "Sarah Jones would like the Saloon for a dinner", name: "Sarah Jones", occasion: "dinner", room: SALOON, notUnderstood: [] },
  // One word, two people, or a comma alone: read, and said to be a guess.
  { sentence: "Sarah, 07700 900123, a dinner", name: "Sarah", phone: "07700900123", occasion: "dinner", guessed: ["name"], notUnderstood: [] },
  { sentence: "Sarah Hay and Tom Reid, 07700 900123, wedding",
    name: "Sarah Hay and Tom Reid", phone: "07700900123", occasion: "wedding", guessed: ["name"], notUnderstood: [] },
  { sentence: "Sarah Jones, wedding for 80", name: "Sarah Jones", occasion: "wedding", guests: 80, guessed: ["name"], notUnderstood: [] },
  { sentence: "Sarah Jones", name: "Sarah Jones", guessed: ["name"], notUnderstood: [] },
  // Who they ring for is not their name.
  { sentence: "Sarah Jones from Barclays, 07700 900123, dinner for 80",
    name: "Sarah Jones", phone: "07700900123", occasion: "dinner", guests: 80, guessed: ["name"], notUnderstood: ["Barclays"] },
  { sentence: "Fiona Baird of Clyde Dance School, fiona@example.test, a ceilidh for 80",
    name: "Fiona Baird", email: "fiona@example.test", occasion: "private", guests: 80, guessed: ["name"], notUnderstood: ["Clyde Dance School"] },
  // A visit to see the rooms has a day of its own, and it may not be the event's.
  { sentence: "Mr Hay rang, wants to come and see the Saloon on Wednesday",
    name: "Mr Hay", room: SALOON, date: "2026-12-23", guessed: ["date"], notUnderstood: ["come and see"] },
  { sentence: "Mrs Hay, a wedding, viewing on 14 January", name: "Mrs Hay", occasion: "wedding", date: "2027-01-14", guessed: ["date"], notUnderstood: ["viewing"] },
  { sentence: "Mrs Hay on Wednesday for a quick look round", name: "Mrs Hay", date: "2026-12-23", guessed: ["date"], notUnderstood: ["quick look round"] },
  { sentence: "Mrs Hay would like a viewing, wedding on 14 June", name: "Mrs Hay", occasion: "wedding", date: "2027-06-14", notUnderstood: ["viewing"] },
  { sentence: "Mrs Hay, wedding on 14 June, and would like a viewing", name: "Mrs Hay", occasion: "wedding", date: "2027-06-14", notUnderstood: ["viewing"] },
  // What opens a note and is nobody's name.
  { sentence: "Barclays, dinner for 80", occasion: "dinner", guests: 80, notUnderstood: ["Barclays"] },
  { sentence: "Edinburgh Council rang about a conference", occasion: "conference", notUnderstood: ["Edinburgh Council"] },
  { sentence: "Bride rang, 07700 900123, a wedding", phone: "07700900123", occasion: "wedding", notUnderstood: ["Bride"] },
  { sentence: "Called 07700 900123 about a dinner", phone: "07700900123", occasion: "dinner", notUnderstood: [] },
  { sentence: "Burns Supper, 200 guests", occasion: "dinner", guests: 200, notUnderstood: [] },
  { sentence: "Product Launch 07700 900123", phone: "07700900123", occasion: "corporate", notUnderstood: [] },
  { sentence: "June, 07700 900123, a dinner", phone: "07700900123", occasion: "dinner", notUnderstood: ["June"] },
  { sentence: "Sarah Jones' mum rang, 07700 900123, a wedding", phone: "07700900123", occasion: "wedding", notUnderstood: ["Sarah Jones' mum"] },
  { sentence: "07700 900123 Sarah Jones' mum, a wedding", phone: "07700900123", occasion: "wedding", notUnderstood: ["Sarah Jones' mum"] },
  // A name that is said to be one comes before a name that only opens the note.
  { sentence: "Sarah Jones, 07700 900123, a dinner, caller is Tom Reid",
    name: "Tom Reid", phone: "07700900123", occasion: "dinner", notUnderstood: ["Sarah Jones"] },
  { sentence: "Graduation for 1,200 guests in the Grand Hall", occasion: "ceremony", guests: 1200, room: GRAND_HALL, notUnderstood: [] },
  { sentence: "Two hundred guests for a gala dinner on 5 Dec", guests: 200, occasion: "dinner", date: "2027-12-05", notUnderstood: [] },
  { sentence: "Recital on Wed 14 April, about fifty people", occasion: "concert", date: "2027-04-14", guests: 50, notUnderstood: [] },
  { sentence: "Team away day for twenty-five on Thursday 7 January",
    occasion: "conference", guests: 25, date: "2027-01-07", notUnderstood: [] },
  { sentence: "Ms Chen on 07700 900111 wants the Saloon for a product launch",
    name: "Ms Chen", phone: "07700900111", room: SALOON, occasion: "corporate", notUnderstood: [] },
  { sentence: "Funeral tea for 60 on Tuesday", occasion: "private", guests: 60, date: "2026-12-22", notUnderstood: [] },
  // There is no 31st of February.
  { sentence: "Wedding for 150 on 31/2", occasion: "wedding", guests: 150, notUnderstood: ["31/2"] },
  // "Party of 8" is a guest count, not the occasion.
  { sentence: "Party of 8 on the 25th of December", guests: 8, date: "2026-12-25", notUnderstood: [] },
  { sentence: "Corporate dinner, 12.12.27, 140 covers", occasion: "dinner", date: "2027-12-12", guests: 140, notUnderstood: [] },
  { sentence: "Email hello@example.test", email: "hello@example.test", notUnderstood: [] },
  // A number from abroad: where it ends is a guess.
  { sentence: "Call from Marie Dubois on +33 1 23 45 67 89 about a wedding",
    name: "Marie Dubois", phone: "+33123456789", occasion: "wedding", guessed: ["phone"], notUnderstood: [] },
  // Sentences an independent reading of an earlier version read wrongly, each now read right.
  // A date written with hyphens is not a phone number.
  { sentence: "Wedding 07-01-2027 120 guests", occasion: "wedding", date: "2027-01-07", guests: 120, guessed: ["date"], notUnderstood: [] },
  { sentence: "Wedding 07-01-2027 120", occasion: "wedding", date: "2027-01-07", guests: 120, guessed: ["date", "guests"], notUnderstood: [] },
  // The guest count after a number from abroad is not the number's end.
  { sentence: "Dinner +33 1 23 45 67 89 80 guests", phone: "+33123456789", occasion: "dinner", guests: 80, guessed: ["phone"], notUnderstood: [] },
  // A weekday before a date written in figures belongs to the date.
  { sentence: "Wedding on Sunday 14/3", occasion: "wedding", date: "2027-03-14", notUnderstood: [] },
  // "7.30" is a time, not 30 July.
  { sentence: "Dinner at 7.30 for 80", occasion: "dinner", guests: 80, notUnderstood: ["7.30"] },
  // A guest count after a date is not its year.
  { sentence: "Dinner on 14 March, 1200 guests", occasion: "dinner", date: "2027-03-14", guests: 1200, notUnderstood: [] },
  { sentence: "Dinner for 12 tables", occasion: "dinner", notUnderstood: ["12 tables"] },
  { sentence: "Wedding for 7 to 10 pm", occasion: "wedding", notUnderstood: ["7 to 10 pm"] },
  { sentence: "Dinner for two dozen guests", occasion: "dinner", guests: 24, notUnderstood: [] },
  // An abbreviation after a name is not part of it, and a name may have letters beyond English.
  { sentence: "Call from Jane Smith AGM for 80", name: "Jane Smith", occasion: "conference", guests: 80, notUnderstood: [] },
  { sentence: "Call from Anne Müller re wedding", name: "Anne Müller", occasion: "wedding", notUnderstood: [] },
  // A year said beside the date is the date's year.
  { sentence: "Wedding on 14 June next year", on: FEBRUARY, occasion: "wedding", date: "2028-06-14", notUnderstood: [] },
  { sentence: "Wedding on 14 June next year", occasion: "wedding", date: "2027-06-14", notUnderstood: [] },
  { sentence: "Wedding on 12 August in 2028", on: FEBRUARY, occasion: "wedding", date: "2028-08-12", notUnderstood: [] },
  { sentence: "In 2028, on 12 August, dinner for 90", occasion: "dinner", date: "2028-08-12", guests: 90, notUnderstood: [] },
  { sentence: "August 2028, the 12th, a dinner", on: FEBRUARY, occasion: "dinner", date: "2028-08-12", notUnderstood: [] },
  { sentence: "Dinner 14/6 next year, 80 guests", on: FEBRUARY, occasion: "dinner", date: "2028-06-14", guests: 80, notUnderstood: [] },
  { sentence: "Saturday 17 June next year, wedding", on: FEBRUARY, occasion: "wedding", date: "2028-06-17", notUnderstood: [] },
  { sentence: "Conference on 14 June this year", on: FEBRUARY, occasion: "conference", date: "2027-06-14", notUnderstood: [] },
  { sentence: "Conference on 14 June this year", occasion: "conference", date: "2026-06-14", guessed: ["date"], notUnderstood: [] },
  // A year said elsewhere is used as a guess; one that cannot be the event's is not used, and is said.
  { sentence: "Wedding next year for 100, thinking 14 June",
    on: FEBRUARY, occasion: "wedding", guests: 100, date: "2028-06-14", guessed: ["date"], notUnderstood: ["thinking"] },
  { sentence: "Married in 2019, dinner on 14 June",
    on: FEBRUARY, occasion: "dinner", date: "2027-06-14", guessed: ["date"], notUnderstood: ["Married in 2019"] },
  { sentence: "Wedding on 14 June in two years", on: FEBRUARY, occasion: "wedding", date: "2027-06-14", guessed: ["date"], notUnderstood: ["two years"] },
  { sentence: "Wedding on 14 June 2027 or 2028", on: FEBRUARY, occasion: "wedding", date: "2027-06-14", guessed: ["date"], notUnderstood: ["2028"] },
  { sentence: "Looking for a date in 2028: 14 June", on: FEBRUARY, date: "2028-06-14", notUnderstood: [] },
  // The day of the call is not the event's.
  { sentence: "Call today about a wedding next year", on: FEBRUARY, occasion: "wedding", notUnderstood: ["next year"] },
  { sentence: "Called today, wedding in June for 100", occasion: "wedding", guests: 100, notUnderstood: ["June"] },
  { sentence: "Spoke to them today about a wedding in June", occasion: "wedding", notUnderstood: ["June"] },
  { sentence: "Rang today re a dinner for 40", occasion: "dinner", guests: 40, notUnderstood: [] },
  { sentence: "Phoned on Friday, wants a wedding for 100", occasion: "wedding", guests: 100, notUnderstood: [] },
  { sentence: "Today Mrs Jones rang about a dinner on 14 March", name: "Mrs Jones", occasion: "dinner", date: "2027-03-14", notUnderstood: [] },
  { sentence: "Call from Sarah Jones today about a dinner on Saturday", name: "Sarah Jones", occasion: "dinner", date: "2026-12-26", notUnderstood: [] },
  // A date with its own month after "called" may still be one they asked for: whatever is kept is a guess that names it.
  { sentence: "Called on 20 December re a wedding on 14 June", occasion: "wedding", date: "2027-06-14", guessed: ["date"], notUnderstood: [] },
  { sentence: "Called to see if 14 June or 5 July is free", date: "2027-07-05", guessed: ["date"], notUnderstood: ["see if", "free"] },
  { sentence: "Called to hire the hall 14 June or 21 June", date: "2027-06-21", guessed: ["date"], notUnderstood: ["hire the hall"] },
  { sentence: "Called to hire the hall 14 June, or 21 June instead", date: "2027-06-21", guessed: ["date"], notUnderstood: ["hire the hall", "instead"] },
  { sentence: "Rang to hold 14 June, 15 June for a conference", occasion: "conference", date: "2027-06-15", guessed: ["date"], notUnderstood: ["hold"] },
  { sentence: "Wedding 14 June Mrs Jones called, 5 July would do too", name: "Mrs Jones", occasion: "wedding", date: "2027-07-05", guessed: ["date"], notUnderstood: ["do too"] },
  { sentence: "Wedding for 120 on 14 June she phoned, or 5 July", occasion: "wedding", guests: 120, date: "2027-07-05", guessed: ["date"], notUnderstood: [] },
  { sentence: "Called to see if 14 June or 5 July 2028 is free", date: "2028-07-05", guessed: ["date"], notUnderstood: ["see if", "free"] },
  // What it was about comes first: the day is the event's.
  { sentence: "Called about a dinner on Friday", occasion: "dinner", date: "2026-12-25", notUnderstood: [] },
  { sentence: "Wedding enquiry 14 June for 80", occasion: "wedding", date: "2027-06-14", guests: 80, notUnderstood: [] },
  { sentence: "Dinner enquiry on Friday for 40", occasion: "dinner", date: "2026-12-25", guests: 40, guessed: ["date"], notUnderstood: [] },
  // A note in a hurry: the only date, so it is kept, and said.
  { sentence: "Rang 14 June wedding for 80", occasion: "wedding", date: "2027-06-14", guests: 80, guessed: ["date"], notUnderstood: [] },
  // A month beside a day counted from today is said, not passed over.
  { sentence: "Wedding in June, on Saturday if possible",
    occasion: "wedding", date: "2026-12-26", guessed: ["date"], notUnderstood: ["June", "if possible"] },
  { sentence: "Dinner on Friday at the end of March", occasion: "dinner", date: "2026-12-25", guessed: ["date"], notUnderstood: ["end of March"] },
  { sentence: "Dinner on Saturday, 6 months from now", occasion: "dinner", date: "2026-12-26", guessed: ["date"], notUnderstood: ["6 months from now"] },
  // 2027 has no 29 February.
  { sentence: "Wedding on 29 February next year", occasion: "wedding", date: "2028-02-29", guessed: ["date"], notUnderstood: ["next year"] },
  // A time written with four figures is not a year.
  { sentence: "Dinner on 14 June at 2030", on: FEBRUARY, occasion: "dinner", date: "2027-06-14", notUnderstood: ["2030"] },
  // So many weeks after the coming day.
  { sentence: "Dinner a week on Saturday", occasion: "dinner", date: "2027-01-02", notUnderstood: [] },
  { sentence: "Dinner a week on Saturday", on: FEBRUARY, occasion: "dinner", date: "2027-02-13", notUnderstood: [] },
  // Said on a Saturday, it may be counted from today.
  { sentence: "Dinner a week on Saturday", on: SATURDAY, occasion: "dinner", date: "2027-01-09", guessed: ["date"], notUnderstood: [] },
  { sentence: "Dinner on Saturday week for 40", occasion: "dinner", date: "2027-01-02", guests: 40, notUnderstood: [] },
  { sentence: "Dinner two weeks on Friday", occasion: "dinner", date: "2027-01-08", notUnderstood: [] },
  { sentence: "Dinner a fortnight on Saturday", occasion: "dinner", date: "2027-01-09", notUnderstood: [] },
  { sentence: "Meeting a week today", occasion: "conference", date: "2026-12-28", guessed: ["occasion"], notUnderstood: [] },
  { sentence: "Dinner on Friday next week", occasion: "dinner", date: "2027-01-01", notUnderstood: [] },
  { sentence: "Dinner next week on Friday", on: SATURDAY, occasion: "dinner", date: "2027-01-01", notUnderstood: [] },
  // It may be a stay of a week, or a week with a name: a guess.
  { sentence: "Concert for a week on Saturday", occasion: "concert", date: "2027-01-02", guessed: ["date"], notUnderstood: [] },
  { sentence: "Freshers week on Saturday, a ceilidh",
    occasion: "private", date: "2027-01-02", guessed: ["date"], notUnderstood: ["Freshers"] },
  // Weeks that move nothing are said, not passed over.
  { sentence: "Rehearsal twice a week on Friday", date: "2026-12-25", guessed: ["date"], notUnderstood: ["Rehearsal twice a week"] },
  { sentence: "Conference week commencing 3 May", occasion: "conference", date: "2027-05-03", guessed: ["date"], notUnderstood: ["week commencing"] },
  // A run of days keeps the first.
  { sentence: "Conference 3rd to 5th May", occasion: "conference", date: "2027-05-03", guessed: ["date"], notUnderstood: [] },
  { sentence: "Conference 3-5 May for 80", occasion: "conference", date: "2027-05-03", guests: 80, guessed: ["date"], notUnderstood: [] },
  { sentence: "Conference 3-5 May next year", on: FEBRUARY, occasion: "conference", date: "2028-05-03", guessed: ["date"], notUnderstood: [] },
  { sentence: "Conference 12-13 June", occasion: "conference", date: "2027-06-12", guessed: ["date"], notUnderstood: [] },
  { sentence: "Conference May 3rd to 5th", occasion: "conference", date: "2027-05-03", guessed: ["date"], notUnderstood: [] },
  { sentence: "Conference 28th to 2nd March", occasion: "conference", date: "2027-02-28", guessed: ["date"], notUnderstood: [] },
  { sentence: "Dinner on the 14th or 21st of March", occasion: "dinner", date: "2027-03-14", guessed: ["date"], notUnderstood: [] },
  { sentence: "Conference 4 June to 6 June 2028", on: FEBRUARY, occasion: "conference", date: "2028-06-04", guessed: ["date"], notUnderstood: [] },
  { sentence: "Dinner this Friday or Saturday", occasion: "dinner", date: "2026-12-25", guessed: ["date"], notUnderstood: [] },
  // Not a run: people, then a day.
  { sentence: "Dinner for 12, 14 March", occasion: "dinner", guests: 12, date: "2027-03-14", notUnderstood: [] },
  { sentence: "Dinner for 30 and 14 March", occasion: "dinner", guests: 30, date: "2027-03-14", notUnderstood: [] },
  { sentence: "Dinner March 14 and 20 guests", occasion: "dinner", guests: 20, date: "2027-03-14", notUnderstood: [] },
  // A month said apart from its day.
  { sentence: "Wedding in June, 100 guests, maybe the 14th",
    occasion: "wedding", guests: 100, date: "2027-06-14", guessed: ["date"], notUnderstood: ["maybe"] },
  // "They may" is not the month.
  { sentence: "They may want the 14th for a dinner", occasion: "dinner", date: "2027-01-14", guessed: ["date"], notUnderstood: ["may"] },
  // One word after "call from" may be a company or a place.
  { sentence: "Call from Barclays, dinner for 80", name: "Barclays", occasion: "dinner", guests: 80, guessed: ["name"], notUnderstood: [] },
  { sentence: "Enquiry from Edinburgh about a wedding", name: "Edinburgh", occasion: "wedding", guessed: ["name"], notUnderstood: [] },
  // A day no month has is not a guest count, and its words come back.
  { sentence: "Wedding on 31 June", occasion: "wedding", notUnderstood: ["31 June"] },
  { sentence: "Dinner for 80 on 31 June", occasion: "dinner", guests: 80, notUnderstood: ["31 June"] },
  { sentence: "Dinner June 31, 90 guests", occasion: "dinner", guests: 90, notUnderstood: ["June 31"] },
  { sentence: "Dinner 31/11 for 60", occasion: "dinner", guests: 60, notUnderstood: ["31/11"] },
  { sentence: "Dinner on 29 February 2027 for 40", occasion: "dinner", guests: 40, notUnderstood: ["29 February 2027"] },
  { sentence: "Wedding 2027-02-30 for 70", occasion: "wedding", guests: 70, notUnderstood: ["2027-02-30"] },
  // One real day beside it is kept, as a guess.
  { sentence: "Conference 30 to 31 June for 90", occasion: "conference", date: "2027-06-30", guests: 90, guessed: ["date"], notUnderstood: [] },
  { sentence: "Dinner on 31 June or 2 July", occasion: "dinner", date: "2027-07-02", guessed: ["date"], notUnderstood: ["31 June"] },
  // With no year said, the 29th puts both days in the next leap year.
  { sentence: "Conference 28 to 29 February for 90", occasion: "conference", date: "2028-02-28", guests: 90, guessed: ["date"], notUnderstood: [] },
  // The month, then people.
  { sentence: "Dinner in June 31 guests", occasion: "dinner", guests: 31, notUnderstood: ["June"] },
  { sentence: "Dinner in June 14 guests", occasion: "dinner", guests: 14, notUnderstood: ["June"] },
  // How a guest count is typed on a pad.
  { sentence: "Dinner, 120pax", occasion: "dinner", guests: 120, notUnderstood: [] },
  { sentence: "Dinner, 120 pax", occasion: "dinner", guests: 120, notUnderstood: [] },
  { sentence: "Dinner for 120ish on 14 June", occasion: "dinner", guests: 120, date: "2027-06-14", notUnderstood: [] },
  { sentence: "Dinner, 120-ish guests", occasion: "dinner", guests: 120, notUnderstood: [] },
  { sentence: "Dinner, 80-100ish people", occasion: "dinner", guests: 100, guessed: ["guests"], notUnderstood: [] },
  { sentence: "Wedding for a hundred-ish", occasion: "wedding", guests: 100, notUnderstood: [] },
  { sentence: "Wedding, 120ish", occasion: "wedding", guests: 120, guessed: ["guests"], notUnderstood: [] },
  // "Ish" after a small number is as likely a time.
  { sentence: "Dinner for 60, they arrive at 7ish", occasion: "dinner", guests: 60, notUnderstood: ["arrive at 7ish"] },
  { sentence: "Drinks for 8ish on 14 June", occasion: "reception", date: "2027-06-14", notUnderstood: ["8ish"] },
  { sentence: "Drinks for 12ish on 14 June", occasion: "reception", date: "2027-06-14", guests: 12, guessed: ["guests"], notUnderstood: [] },
  // More people than a guest count holds is not one.
  { sentence: "Concert for 900,000 people", occasion: "concert", notUnderstood: ["900,000"] },
  // Year first, as a computer writes it, is one day and no guess.
  { sentence: "Wedding 2027-03-14 for 120", occasion: "wedding", date: "2027-03-14", guests: 120, notUnderstood: [] },
  { sentence: "2027-03-04 07700 900123 wedding", occasion: "wedding", date: "2027-03-04", phone: "07700900123", notUnderstood: [] },
  { sentence: "Wedding 2027/03/04", occasion: "wedding", date: "2027-03-04", notUnderstood: [] },
  // A bound is not the day.
  { sentence: "Dinner before 14 June for 80", occasion: "dinner", guests: 80, notUnderstood: ["before 14 June"] },
  { sentence: "Dinner any time after 14 June", occasion: "dinner", notUnderstood: ["any time after 14 June"] },
  { sentence: "Dinner on or after the 14th", occasion: "dinner", notUnderstood: ["on or after the 14th"] },
  { sentence: "Dinner no later than 14 June", occasion: "dinner", notUnderstood: ["no later than 14 June"] },
  { sentence: "Dinner, not before 14/6", occasion: "dinner", notUnderstood: ["not before 14/6"] },
  { sentence: "Dinner from 14 June, 80 guests", occasion: "dinner", guests: 80, notUnderstood: ["from 14 June"] },
  { sentence: "Dinner 14 June onwards", occasion: "dinner", notUnderstood: ["14 June onwards"] },
  { sentence: "Dinner 14 June or later", occasion: "dinner", notUnderstood: ["14 June or later"] },
  { sentence: "Dinner, she will ring back by tomorrow", occasion: "dinner", notUnderstood: ["will ring back by tomorrow"] },
  // When they want an answer is not the event's day, and takes nothing from the one that is said.
  { sentence: "Wedding 19 June for 90, wants an answer today", occasion: "wedding", date: "2027-06-19", guests: 90, notUnderstood: ["answer today"] },
  { sentence: "Wedding 19 June, needs a quote tomorrow", occasion: "wedding", date: "2027-06-19", notUnderstood: ["quote tomorrow"] },
  { sentence: "Wedding 19 June, hopes to hear back from us on Friday", occasion: "wedding", date: "2027-06-19", notUnderstood: ["hopes to hear back from us on Friday"] },
  { sentence: "Wedding, wants an answer today", occasion: "wedding", notUnderstood: ["answer today"] },
  // What they want on the day itself is the event.
  { sentence: "Wants a dinner today for 30", occasion: "dinner", date: "2026-12-21", guests: 30, notUnderstood: [] },
  // Nor is a date with its own month when they want the answer: it is the day they ask about, and no guess.
  { sentence: "Wants a quote 14 June for a wedding for 80", occasion: "wedding", date: "2027-06-14", guests: 80, notUnderstood: ["quote"] },
  { sentence: "Dinner any date except 14 June", occasion: "dinner", notUnderstood: ["any date except 14 June"] },
  { sentence: "Dinner, not 14 June or 21 June", occasion: "dinner", notUnderstood: ["not 14 June or 21 June"] },
  { sentence: "Wedding, they can't do 14 June", occasion: "wedding", notUnderstood: ["can't do 14 June"] },
  { sentence: "Wedding, they don't want 14 June", occasion: "wedding", notUnderstood: ["don't want 14 June"] },
  { sentence: "Wedding, 14 June is no good", occasion: "wedding", notUnderstood: ["14 June is no good"] },
  // A day the sentence names beside a bound is kept.
  { sentence: "Dinner 14 June, not the 21st", occasion: "dinner", date: "2027-06-14", notUnderstood: ["not the 21st"] },
  { sentence: "Dinner 14 June or any day after 1 July", occasion: "dinner", date: "2027-06-14", guessed: ["date"], notUnderstood: ["any day after 1 July"] },
  { sentence: "Wedding on 14 June for 80, wants a reply by this Friday",
    occasion: "wedding", date: "2027-06-14", guests: 80, notUnderstood: ["reply by this Friday"] },
  { sentence: "If not 14 June then 21 June, dinner", occasion: "dinner", date: "2027-06-14", guessed: ["date"], notUnderstood: ["If not"] },
  // Not bounds: small words of another thought, a run of days, a stay.
  { sentence: "By the way, 14 June for dinner", occasion: "dinner", date: "2027-06-14", notUnderstood: ["way"] },
  { sentence: "Conference from 14 June to 16 June", occasion: "conference", date: "2027-06-14", guessed: ["date"], notUnderstood: [] },
  { sentence: "Conference 14 June until 16 June", occasion: "conference", date: "2027-06-14", guessed: ["date"], notUnderstood: [] },
  { sentence: "Conference from 14 June for 3 days", occasion: "conference", date: "2027-06-14", guessed: ["date"], notUnderstood: ["3 days"] },
  { sentence: "Meeting the day after tomorrow", occasion: "conference", date: "2026-12-23", guessed: ["occasion"], notUnderstood: [] },
  // Days with a name of their own, in the year they next fall.
  { sentence: "Hogmanay dinner for 200", occasion: "dinner", date: "2026-12-31", guests: 200, notUnderstood: [] },
  { sentence: "Dinner on Thursday, Hogmanay", occasion: "dinner", date: "2026-12-31", notUnderstood: [] },
  { sentence: "Dinner on Friday, Hogmanay", occasion: "dinner", date: "2026-12-31", guessed: ["date"], notUnderstood: [] },
  { sentence: "It's Hogmanay they want, dinner", occasion: "dinner", date: "2026-12-31", notUnderstood: [] },
  { sentence: "New Year's Day lunch for 60", occasion: "dinner", date: "2027-01-01", guests: 60, notUnderstood: [] },
  { sentence: "Wedding on Boxing Day 2027", occasion: "wedding", date: "2027-12-26", notUnderstood: [] },
  { sentence: "Wedding on Boxing Day next year", occasion: "wedding", date: "2027-12-26", notUnderstood: [] },
  { sentence: "Drinks any day before Christmas Eve", occasion: "reception", notUnderstood: ["any day before Christmas Eve"] },
  // The written day wins over the name of the party.
  { sentence: "Hogmanay dinner on 30 December", occasion: "dinner", date: "2026-12-30", guessed: ["date"], notUnderstood: ["Hogmanay"] },
  // These are kept on a day near their own, so alone they are a guess, and beside a day they are not one.
  { sentence: "Burns Night for 200", occasion: "dinner", date: "2027-01-25", guests: 200, guessed: ["date"], notUnderstood: [] },
  // A day's own name is nobody's: not a caller called Valentine.
  { sentence: "It's Valentine's Day, dinner for 40", occasion: "dinner", date: "2027-02-14", guests: 40, guessed: ["date"], notUnderstood: [] },
  { sentence: "Burns Night on 23 January for 200", occasion: "dinner", date: "2027-01-23", guests: 200, notUnderstood: [] },
  { sentence: "Halloween dinner on Saturday 30 October", occasion: "dinner", date: "2027-10-30", notUnderstood: ["Halloween"] },
  // Somebody's daughter is not that somebody.
  { sentence: "Call from Mr Smith's daughter, wedding for 80", occasion: "wedding", guests: 80, notUnderstood: ["Mr Smith's daughter"] },
  { sentence: "This is Sarah's mum, 07700 900123, a wedding", phone: "07700900123", occasion: "wedding", notUnderstood: ["Sarah's mum"] },
  { sentence: "It's Mrs Jones' daughter about a dinner", occasion: "dinner", notUnderstood: ["Mrs Jones' daughter"] },
  { sentence: "Mr Smith's daughter rang, her name is Anna Smith, wedding",
    name: "Anna Smith", occasion: "wedding", notUnderstood: ["Mr Smith's daughter"] },
  // When somebody rings next is not the event's day, and comes back as not used.
  { sentence: "Ring Tom Reid back tomorrow, 07700 900123, dinner for 40",
    name: "Tom Reid", phone: "07700900123", occasion: "dinner", guests: 40, notUnderstood: ["back tomorrow"] },
  { sentence: "Sarah Jones rang about a wedding for 80, will ring again on Monday",
    name: "Sarah Jones", occasion: "wedding", guests: 80, notUnderstood: ["will ring again on Monday"] },
  { sentence: "Dinner for 40, she will email us tomorrow or on Friday",
    occasion: "dinner", guests: 40, notUnderstood: ["will email us tomorrow or on Friday"] },
  { sentence: "Ring back tomorrow, dinner on Saturday for 40", occasion: "dinner", date: "2026-12-26", guests: 40, notUnderstood: ["back tomorrow"] },
  { sentence: "Call her back about the dinner on Saturday", occasion: "dinner", date: "2026-12-26", notUnderstood: ["back"] },
  { sentence: "Call back Sarah Jones on Friday, dinner for 40", occasion: "dinner", guests: 40, notUnderstood: ["back Sarah Jones on Friday"] },
  { sentence: "Please ring Sarah Jones back on Friday about a dinner for 40",
    name: "Sarah Jones", occasion: "dinner", guests: 40, notUnderstood: ["back on Friday"] },
  { sentence: "Dinner for 40, will let us know the day on Monday", occasion: "dinner", guests: 40, notUnderstood: ["will let us know the day on Monday"] },
  { sentence: "Wants to confirm the dinner on Saturday for 30", occasion: "dinner", date: "2026-12-26", guests: 30, notUnderstood: ["confirm"] },
  // With its own month it may still be the day they asked for.
  { sentence: "Ring back on 4 January, dinner for 40", occasion: "dinner", date: "2027-01-04", guests: 40, guessed: ["date"], notUnderstood: ["back"] },
  // A day that has gone by is not the coming one.
  { sentence: "Was here on Saturday for the Reid wedding, wants a quote for 90", occasion: "wedding", guests: 90 },
  { sentence: "Engaged on Saturday, wants the Grand Hall for about 100", room: GRAND_HALL, guests: 100, notUnderstood: ["Engaged on Saturday"] },
  { sentence: "Came in today, a dinner for 40 on 5 June", occasion: "dinner", guests: 40, date: "2027-06-05", notUnderstood: ["Came in today"] },
  { sentence: "Was at a dinner here on 14 November, wants one for 60", occasion: "dinner", guests: 60, date: "2027-11-14", guessed: ["date"] },
  { sentence: "Was hoping for a dinner on Saturday, 30 guests", occasion: "dinner", date: "2026-12-26", guests: 30, notUnderstood: ["hoping"] },
  { sentence: "Came in about a dinner on Saturday, 30 guests", occasion: "dinner", date: "2026-12-26", guests: 30, notUnderstood: ["Came"] },
  // A visit's day, with a time beside it.
  { sentence: "Coming in on Thursday at 2 to see the Saloon, wedding for 90",
    date: "2026-12-24", room: SALOON, occasion: "wedding", guests: 90, guessed: ["date"] },
  { sentence: "On Thursday at 2.30pm for a viewing, wedding for 90", date: "2026-12-24", occasion: "wedding", guests: 90, guessed: ["date"] },
  // A company of two words is not a person's name, and one that may be is a guess.
  { sentence: "Scottish Opera rang about a dinner", occasion: "dinner", notUnderstood: ["Scottish Opera"] },
  { sentence: "Glasgow City Chambers, 0141 496 0000, a dinner",
    name: "Glasgow City Chambers", phone: "01414960000", occasion: "dinner", guessed: ["name"], notUnderstood: [] },
  { sentence: "Sarah Hall rang about a dinner", name: "Sarah Hall", occasion: "dinner", notUnderstood: [] },
  { sentence: "Sarah Chambers rang about a dinner", name: "Sarah Chambers", occasion: "dinner", guessed: ["name"], notUnderstood: [] },
  // "And later" goes on with the day; at the end of its words it moves it.
  { sentence: "Ceremony on 14 June and later a ceilidh for 100",
    occasion: "ceremony", date: "2027-06-14", guests: 100, guessed: ["occasion"], notUnderstood: ["later"] },
  { sentence: "Dinner on 14 June and after that drinks", occasion: "dinner", date: "2027-06-14", guessed: ["occasion"], notUnderstood: [] },
  { sentence: "Dinner, 14 June and later", occasion: "dinner", notUnderstood: ["14 June and later"] },
  { sentence: "Dinner, 14 June and after is fine", occasion: "dinner", notUnderstood: ["14 June and after is fine"] },
  // Everybody who needs a seat.
  { sentence: "Wedding for 80 adults and 12 children", occasion: "wedding", guests: 92, guessed: ["guests"], notUnderstood: [] },
  { sentence: "Wedding, 80 adults plus 12 kids", occasion: "wedding", guests: 92, guessed: ["guests"], notUnderstood: [] },
  { sentence: "Dinner, 12 tables of 10", occasion: "dinner", guests: 120, guessed: ["guests"], notUnderstood: [] },
  { sentence: "Dinner for ten round tables of ten guests", occasion: "dinner", guests: 100, guessed: ["guests"], notUnderstood: [] },
  // A local number is a number to ring, and never a guest count.
  { sentence: "Sarah Jones, 496 0123, dinner", name: "Sarah Jones", phone: "4960123", occasion: "dinner", guessed: ["phone"], notUnderstood: [] },
  { sentence: "Dinner, 120 1500", occasion: "dinner", notUnderstood: ["120 1500"] },
  { sentence: "Concert on row 204 1200 people", occasion: "concert", guests: 1200 },
  { sentence: "Wedding, 300 2027", occasion: "wedding", guests: 300, guessed: ["guests"], notUnderstood: ["2027"] },
  // Lengths of stay, sessions and money are not guests; the count said later is kept, and plainly.
  { sentence: "Dinner for 2-3 hours, 60 guests", occasion: "dinner", guests: 60, notUnderstood: ["2-3 hours"] },
  { sentence: "Conference for 3 or 4 nights for 200", occasion: "conference", guests: 200, notUnderstood: ["3 or 4 nights"] },
  { sentence: "Conference for two or three days", occasion: "conference", notUnderstood: ["two or three days"] },
  { sentence: "Concert for two evenings, 300 people", occasion: "concert", guests: 300, notUnderstood: ["two evenings"] },
  { sentence: "Concert for one evening", occasion: "concert", notUnderstood: ["one evening"] },
  { sentence: "Conference for 2 full days for 80", occasion: "conference", guests: 80, notUnderstood: ["2 full days"] },
  { sentence: "Ringing for one of her clients, a dinner for 60", occasion: "dinner", guests: 60 },
  { sentence: "Looking for one of the smaller rooms, a dinner", occasion: "dinner", notUnderstood: ["one of the smaller rooms"] },
  { sentence: "Budget about 5000, dinner for 60", occasion: "dinner", guests: 60, notUnderstood: ["Budget about 5000"] },
  { sentence: "Dinner, budget 1200", occasion: "dinner", notUnderstood: ["budget 1200"] },
  { sentence: "Dinner for 10-12 hours", occasion: "dinner", notUnderstood: ["10-12 hours"] },
  // A range on its own keeps the larger, as every other does.
  { sentence: "Wedding, 250-300", occasion: "wedding", guests: 300, guessed: ["guests"], notUnderstood: [] },
  // A year of two figures, soon enough to be one.
  { sentence: "Dinner 7 Oct 28 for 60", occasion: "dinner", date: "2028-10-07", guests: 60, guessed: ["date"], notUnderstood: [] },
  { sentence: "Dinner 7 Oct 28", occasion: "dinner", date: "2028-10-07", guessed: ["date"], notUnderstood: [] },
  { sentence: "Dinner 7 Oct 60", occasion: "dinner", date: "2027-10-07", guests: 60, guessed: ["guests"], notUnderstood: [] },
  { sentence: "Dinner 7 Oct 28 guests", occasion: "dinner", date: "2027-10-07", guests: 28, notUnderstood: [] },
  { sentence: "Dinner 7 Oct, 28 in the Saloon", occasion: "dinner", date: "2027-10-07", guests: 28, room: SALOON, guessed: ["guests"], notUnderstood: [] },
  // A golden wedding is fifty years on, and a graduation ball is no ceremony.
  { sentence: "Golden wedding party for 60", occasion: "private", guests: 60, notUnderstood: [] },
  { sentence: "Graduation ball for 300", occasion: "private", guests: 300, guessed: ["occasion"], notUnderstood: [] },
  { sentence: "Graduation dinner for 90", occasion: "dinner", guests: 90, notUnderstood: [] },
  // Whoever rings for somebody else is not that person.
  { sentence: "PA to Mr Donnelly rang, a dinner for 40", name: "Mr Donnelly", occasion: "dinner", guests: 40, guessed: ["name"] },
  { sentence: "Spoke to Mr Donnelly, a dinner for 40", name: "Mr Donnelly", occasion: "dinner", guests: 40, notUnderstood: [] },
  { sentence: "Mum rang, wedding for 90, the bride's name is Kirsty Bain",
    name: "Kirsty Bain", occasion: "wedding", guests: 90, guessed: ["name"] },
  { sentence: "The caller's name is Kirsty Bain, wedding", name: "Kirsty Bain", occasion: "wedding" },
  // A season or a month they ask for is nobody's name.
  { sentence: "It's Easter weekend they want, a dinner for 40", occasion: "dinner", guests: 40 },
  { sentence: "It's May they want, a dinner for 40", name: "May", occasion: "dinner", guests: 40, guessed: ["name"] },
  // The hours after a day are not more days of its month.
  { sentence: "AGM Tues 9 Feb 10-12, 35 people", occasion: "conference", date: "2027-02-09", guests: 35, notUnderstood: ["10-12"] },
  // Nor, with no count said, its guests.
  { sentence: "AGM Tues 9 Feb, 10-12", occasion: "conference", date: "2027-02-09", notUnderstood: ["10-12"] },
  { sentence: "Dinner on the 14th or else the 21st of March for 40", occasion: "dinner", date: "2027-03-14", guests: 40, guessed: ["date"], notUnderstood: [] },
  { sentence: "From Glasgow Museums, a dinner for 60", occasion: "dinner", guests: 60, notUnderstood: ["Glasgow Museums"] },
  // A count taken back or put right is not said plainly, and both numbers are named.
  { sentence: "Wedding for 100, no, 120, 14 June 2027", occasion: "wedding", date: "2027-06-14", guests: 100, guessed: ["guests"], notUnderstood: [] },
  { sentence: "Wedding for 100, sorry 120, 14 June 2027", occasion: "wedding", date: "2027-06-14", guests: 100, guessed: ["guests"], notUnderstood: ["sorry"] },
  { sentence: "Was 100 guests now 120, 14 June 2027", date: "2027-06-14", guests: 100, guessed: ["guests"], notUnderstood: ["now"] },
  { sentence: "Dinner for 100 people in the Saloon, actually make that 120",
    occasion: "dinner", guests: 100, room: SALOON, guessed: ["guests"], notUnderstood: ["actually make"] },
  { sentence: "Dinner for 100, no 14 June, sorry", occasion: "dinner", date: "2027-06-14", guests: 100, notUnderstood: ["sorry"] },
  { sentence: "Dinner for 100, now 2 rooms", occasion: "dinner", guests: 100, notUnderstood: ["now 2 rooms"] },
  { sentence: "Dinner for 100, actually 2028", occasion: "dinner", guests: 100, notUnderstood: ["actually 2028"] },
  { sentence: "Dinner for 100, no 7 Glassford Street", occasion: "dinner", guests: 100, notUnderstood: ["7 Glassford Street"] },
  { sentence: "Dinner for 60, booking no 1234", occasion: "dinner", guests: 60, notUnderstood: ["booking no 1234"] },
  // An hour written as four figures may be one.
  { sentence: "Arriving for 1800, dinner, 8 May 2027", occasion: "dinner", date: "2027-05-08", guests: 1800, guessed: ["guests"], notUnderstood: ["Arriving"] },
  { sentence: "Drinks for 1830 then dinner, 8 May 2027", occasion: "reception", date: "2027-05-08", guests: 1830, guessed: ["guests", "occasion"], notUnderstood: [] },
  { sentence: "around 1830 start, 90 for dinner, 8 May 2027",
    occasion: "dinner", date: "2027-05-08", guests: 1830, guessed: ["guests"], notUnderstood: ["start", "90"] },
  { sentence: "Concert for 1,800, 8 May 2027", occasion: "concert", date: "2027-05-08", guests: 1800, notUnderstood: [] },
  { sentence: "Concert for 1800 people, 8 May 2027", occasion: "concert", date: "2027-05-08", guests: 1800, notUnderstood: [] },
  { sentence: "Concert for up to 1500, 8 May 2027", occasion: "concert", date: "2027-05-08", guests: 1500, notUnderstood: [] },
  // Figures, then the word that multiplies them.
  { sentence: "Dinner for 12 hundred", occasion: "dinner", guests: 1200, notUnderstood: [] },
  { sentence: "Dinner for 12 hundred and fifty", occasion: "dinner", guests: 1250, notUnderstood: [] },
  { sentence: "Dinner for 3 dozen", occasion: "dinner", guests: 36, notUnderstood: [] },
  { sentence: "Concert for 3 thousand people", occasion: "concert", guests: 3000, notUnderstood: [] },
  { sentence: "Concert for three thousand", occasion: "concert", guests: 3000, notUnderstood: [] },
  // Round the clock is not the 24th of July.
  { sentence: "24/7 access, dinner for 40", occasion: "dinner", guests: 40, notUnderstood: ["24/7 access"] },
  { sentence: "Access for 24/7, dinner", occasion: "dinner", notUnderstood: ["Access for 24/7"] },
  { sentence: "Dinner on 24/7 for 40", occasion: "dinner", date: "2027-07-24", guests: 40, notUnderstood: [] },
  { sentence: "Dinner, Sat 24/7", occasion: "dinner", date: "2027-07-24", notUnderstood: [] },
  // Said shortly.
  { sentence: "Weds 18 Nov, dinner for 40", occasion: "dinner", date: "2027-11-18", guests: 40, guessed: ["date"], notUnderstood: [] },
];

const FIELDS: readonly Field[] = ["name", "phone", "email", "date", "guests", "occasion", "room"];

function read(sentence: string, today = TODAY): EnquirySentenceReading {
  return readEnquirySentence(sentence, { today, timeZone: "Europe/London", rooms: ROOMS });
}

describe("one sentence read into an enquiry's fields", () => {
  it("holds at least forty sentences", () => {
    expect(ROWS.length).toBeGreaterThanOrEqual(40);
  });

  it.each(ROWS.map((row) => [row.on === undefined ? row.sentence : `${row.sentence} (asked on ${row.on})`, row] as const))("%s", (_, row) => {
    const reading = read(row.sentence, row.on);
    expect(() => EnquirySentenceReadingSchema.parse(reading)).not.toThrow();
    expect(reading.today).toBe(row.on ?? TODAY);
    const guessed = new Set<Field>(row.guessed ?? []);
    for (const field of FIELDS) {
      const expected = row[field];
      const actual = reading[field];
      if (expected === undefined) {
        expect({ field, actual }).toEqual({ field, actual: null });
        continue;
      }
      expect({ field, value: actual?.value }).toEqual({ field, value: expected });
      expect({ field, confidence: actual?.confidence }).toEqual({ field, confidence: guessed.has(field) ? "guessed" : "read" });
      // Every field says the words it came from, and they are the sentence's own.
      expect(row.sentence).toContain(actual?.from);
    }
    for (const field of guessed) expect(row[field], `${field} is guessed but expects nothing`).not.toBeUndefined();
    if (row.notUnderstood !== undefined) expect(reading.notUnderstood).toEqual(row.notUnderstood);
  });

  it("says why each guess is a guess", () => {
    expect(read("Saturday 14th March, wedding").date?.why).toBe("14 March 2027 is a Sunday, not a Saturday.");
    expect(read("wedding next Friday").date?.why).toBe("\"Next Friday\" can mean Friday 25 December; read as Friday 1 January, in the week after this one.");
    expect(read("Wedding 3/4").date?.why).toBe("Read day first: 3 April. Month first it would be 4 March.");
    expect(read("Wedding 3/14").date?.why).toBe("Read month first, as there is no 14th month: 14 March.");
    expect(read("on 14/3/2026").date?.why).toBe("14 March 2026 has passed.");
    expect(read("on the 3rd").date?.why).toBe("No month was said: read as the next 3rd, 3 January 2027.");
    expect(read("07700 900321 or 0141 496 0999").phone?.why).toBe("The sentence holds another number too: 0141 496 0999.");
    expect(read("Grand Hall and the Saloon").room?.why).toBe("The sentence names the Saloon too.");
    expect(read("in the Adam Room").room?.why).toBe("\"Adam Room\" read as the Robert Adam Room.");
    expect(read("between 100 and 120 people").guests?.why).toBe("A range, 100 to 120: the larger is kept, so the room fits.");
    expect(read("wedding, 300").guests?.why).toBe("A number on its own: read as the guest count.");
    expect(read("from Sarah").name?.why).toBe("Read after \"from\", which can also name a place or a company.");
    expect(read("Call from Barclays").name?.why).toBe("Read after \"call from\", which can also name a place or a company.");
    expect(read("a wedding next year, maybe 14 June", FEBRUARY).date?.why).toBe("The year is taken from \"next year\".");
    expect(read("married in 2019, dinner on 14 June").date?.why).toBe("The sentence says \"in 2019\" too, which was not used.");
    expect(read("on 14 June in two years").date?.why).toBe("The sentence says \"in two years\" too, which was not used.");
    expect(read("Rang 14 June wedding").date?.why).toBe("It may be the day of the call.");
    expect(read("Called to see if 14 June or 5 July is free").date?.why).toBe("The sentence names 14 June 2027 too.");
    expect(read("Called to see if 14 June or 5 July 2028 is free").date?.why).toBe("The sentence names 14 June 2028 too.");
    // A day counted from today is the call's, and is let go without a word.
    expect(read("Today Mrs Jones rang about a dinner on 14 March").date?.why).toBe(null);
    expect(read("in June, on Saturday").date?.why).toBe("The sentence says \"in June\" too, which was not used.");
    expect(read("in June, for dinner, the 14th").date?.why).toBe("The month is taken from \"in June\".");
    expect(read("a week on Saturday", SATURDAY).date?.why).toBe("\"a week on Saturday\" read as Saturday 9 January; it may be Saturday 2 January.");
    expect(read("for a week on Saturday").date?.why).toBe("\"for a week on Saturday\" read as Saturday 2 January; it may be a stay that starts on Saturday 26 December.");
    expect(read("twice a week on Friday").date?.why).toBe("The sentence says \"a week\" too, which was not used.");
    expect(read("a week after 14 March").date?.why).toBe("The sentence says \"a week after\" before it, which was not used.");
    expect(read("3rd to 5th May").date?.why).toBe("Several days, 3 May to 5 May 2027: the first is kept.");
    expect(read("the 14th or 21st of March").date?.why).toBe("The sentence names 21 March 2027 too.");
    expect(read("this Friday or Saturday").date?.why).toBe("The sentence names Saturday 26 December too.");
    expect(read("30 to 31 June").date?.why).toBe("There is no 31 June.");
    expect(read("31 June or 2 July").date?.why).toBe("There is no 31 June, which the sentence says too.");
    expect(read("14 June or any day after 1 July").date?.why).toBe("The sentence says \"any day after 1 July\" too, which was not used.");
    expect(read("from 14 June for 3 days").date?.why).toBe("It may be the first of several days.");
    expect(read("on Friday, Hogmanay").date?.why).toBe("31 December 2026 is a Thursday, not a Friday.");
    expect(read("Hogmanay dinner on 30 December").date?.why).toBe("The sentence says \"Hogmanay\" too, which was not used.");
    expect(read("Hogmanay dinner this Saturday").date?.why).toBe("The sentence says \"this Saturday\" too, which was not used.");
    expect(read("Burns Night").date?.why).toBe("\"Burns Night\" read as 25 January 2027; the event may be on a day near it.");
    expect(read("drinks for 12ish").guests?.why).toBe("\"12ish\" may be a time.");
    expect(read("Dinner for 100, no, 120").guests?.why).toBe("The sentence says 120 too.");
    expect(read("Dinner for 80 to 100, sorry, 120").guests?.why).toBe("A range, 80 to 100: the larger is kept, so the room fits. The sentence says 120 too.");
    expect(read("Arriving for 1800").guests?.why).toBe("\"1800\" may be a time.");
    expect(read("Ring back on 4 January, dinner").date?.why).toBe("It may be the day of the call.");
    expect(read("Was at a dinner here on 14 November").date?.why).toBe("It may be a day that has gone by.");
    expect(read("80 adults and 12 children").guests?.why).toBe("\"80 adults and 12 children\" read as 92 people.");
    expect(read("12 tables of 10").guests?.why).toBe("\"12 tables of 10\" read as 120 people.");
    expect(read("Sarah Jones, 496 0123").phone?.why).toBe("No area code was said.");
    expect(read("wedding, 250-300").guests?.why).toBe("A range, 250 to 300: the larger is kept, so the room fits. Numbers on their own: read as the guest count.");
    expect(read("Dinner 7 Oct 28").date?.why).toBe("\"28\" read as the year 2028; it may be the number of guests.");
    expect(read("Graduation ball").occasion?.why).toBe("A graduation ball may be a school's event or a private party.");
    expect(read("PA to Mr Donnelly rang").name?.why).toBe("The caller may be somebody who rings for them.");
    expect(read("the bride's name is Kirsty Bain").name?.why).toBe("Said as the bride's name: the caller may be somebody else.");
    expect(read("It's May they want").name?.why).toBe("\"May\" may be the month.");
    expect(read("Sarah Chambers rang").name?.why).toBe("It may be a company or a place.");
    expect(read("Weds 18 Nov").date?.why).toBe("18 November 2027 is a Thursday, not a Wednesday.");
    expect(read("12 March or failing that the 19th").date?.why).toBe("The sentence names 19 March 2027 too.");
    expect(read("30 March, or else the 3rd").date?.why).toBe("The sentence names 3 April 2027 too.");
  });

  it.each([
    ["phone her on Tuesday", "2026-12-29"], ["wants rung back on Tuesday", "2026-12-29"], ["speak to her on Tuesday", "2026-12-29"],
    ["send brochure on Monday", "2026-12-28"], ["send her the wedding menus and the price list on Monday", "2026-12-28"],
    ["email her 12 January", "2027-01-12"], ["ring 12 January", "2027-01-12"], ["ring Mrs Jones on 12 January", "2027-01-12"],
    ["chase 12 January", "2027-01-12"], ["follow up 12 January", "2027-01-12"], ["follow-up on the 12th of January", "2027-01-12"],
    ["callback 12 January", "2027-01-12"], ["text her on 12 January", "2027-01-12"], ["contact her on 12 January", "2027-01-12"],
    ["reply on 12 January", "2027-01-12"], ["let her mother know on 12 January", "2027-01-12"], ["would like a call on 12 January", "2027-01-12"],
  ])("gives a day to get in touch as a guess, and says why: %s", (words, day) => {
    const { date } = read(`Sarah Jones, 0141 496 0123, wedding, no date yet, 120 guests, ${words}`, "2026-12-24");
    expect(date).toMatchObject({ value: day, confidence: "guessed", why: "The note speaks of getting in touch, and this may be the day for that and not the event's." });
  });

  it.each([
    "Ring her about 14 June", "Send her a quote for 14 June", "Let her know if 14 June is free", "Email from Sarah Jones 14 June wedding",
    "Enquiry by phone 14 June wedding", "Sarah Jones phone 0141 496 0123 14 June wedding", "Sarah Jones email sarah@example.test 14 June wedding",
    "Phone enquiry 14 June wedding", "Call her, wedding 14 June", "Send menus wedding 14 June", "Send menus and the price of the dinner on 14 June",
  ])("reads the event's day plainly beside words about getting in touch: %s", (sentence) => {
    expect(read(sentence).date).toMatchObject({ value: "2027-06-14", confidence: "read" });
  });

  const WHY_OF_ITS_DAY = {
    notTheEvents: "The words before it do not say that it is the event's day.",
    goneBy: "It may be a day that has gone by.",
    visit: "The note speaks of a visit, and this may be its day and not the event's.",
    inTouch: "The note speaks of getting in touch, and this may be the day for that and not the event's.",
  } as const;

  it.each([
    ["Call from Tom Reid on 12 January, wedding", "2027-01-12", "notTheEvents"],
    ["ringing her back on Tuesday", "2026-12-29", "notTheEvents"], ["brochure to be sent on Monday", "2026-12-28", "notTheEvents"],
    ["she is calling us back on 12 January", "2027-01-12", "notTheEvents"], ["back in the office on Friday", "2026-12-25", "notTheEvents"],
    ["he sees another venue on Tuesday", "2026-12-29", "notTheEvents"], ["she decides on Friday", "2026-12-25", "notTheEvents"],
    ["deposit 12 January", "2027-01-12", "notTheEvents"], ["menu tasting 12 January", "2027-01-12", "notTheEvents"],
    ["he is on holiday 12 January", "2027-01-12", "notTheEvents"], ["booked the Marriott on 12 January but it fell through", "2027-01-12", "notTheEvents"],
    ["dinner with her boss on Friday, then she will decide", "2026-12-25", "notTheEvents"], ["was here 28 November", "2027-11-28", "notTheEvents"],
    ["the wedding on Saturday was lovely, wants one like it", "2026-12-26", "goneBy"], ["came to a dinner on 28 November and loved it", "2027-11-28", "goneBy"],
    ["viewing 12 January", "2027-01-12", "visit"], ["coming in on 12 January", "2027-01-12", "visit"],
    ["free on Friday for a chat", "2026-12-25", "inTouch"], ["available on 12 January for a call", "2027-01-12", "inTouch"],
    ["meeting on 12 January to talk it over", "2027-01-12", "inTouch"], ["on 12 January she can talk", "2027-01-12", "inTouch"],
  ] as const)("gives a day whose words are not the event's as a guess, and says why: %s", (words, day, why) => {
    const { date } = read(`Tom Reid, 80 guests, ${words}`, "2026-12-24");
    expect(date).toMatchObject({ value: day, confidence: "guessed", why: WHY_OF_ITS_DAY[why] });
  });

  it.each([
    "Mrs Bain on 14 June for 80", "Tom Reid, 14 June, 80 guests", "dinner, 80 guests, 14 June", "80 guests on 14 June in the Saloon", "Date: 14 June",
    "They would like 14 June", "Could we do 14 June", "Can you do 14 June for 80", "keen on 14 June", "considering 14 June", "prefers 14 June",
    "Hoping for 14 June", "planned for 14 June", "The Saloon on 14 June", "It's 14 June", "wedding will be 14 June", "mum is 80 on 14 June, party",
    "Is the Grand Hall free on 14 June", "Ringing about 14 June, wedding", "Speaking at a dinner on 14 June", "Sending his team for lunch on 14 June",
    "Getting married on 14 June", "07700 900123 14 June dinner", "Tom Reid, 80 guests, dinner for Tom Reid on 14 June",
  ])("reads the event's own day plainly: %s", (sentence) => {
    expect(read(sentence, "2026-12-24").date).toMatchObject({ value: "2027-06-14", confidence: "read", why: null });
  });

  it.each([
    ["for 100, no it's 120", 100, 120], ["for 100, sorry it's 120", 100, 120], ["for 100, no, more like 120", 100, 120], ["for 100, no, 120 now", 100, 120],
    ["for 100, changed to 120", 100, 120], ["not 100 guests but 120", 100, 120], ["100 guests, no make that 120", 100, 120],
    ["for 100, no 110-120", 100, 120], ["Dinner for 100, it was 120 last year", 100, 120], ["for 80 with 12 at the top table", 80, 12],
    ["6 of us coming to look, wedding is 100", 6, 100],
  ])("keeps a count beside another number as a guess, and names the other: %s", (sentence, count, other) => {
    expect(read(sentence).guests).toMatchObject({ value: count, confidence: "guessed", why: `The sentence says ${String(other)} too.` });
  });

  it.each([
    ["June 31, 90 guests", 90], ["10-12, 35 people", 35], ["for 80, table 12", 80], ["Dinner for 80 at 1900", 80], ["120 guests, 07700 900123", 120],
    ["for 120, 40 minutes of speeches", 120], ["80 guests, 12 Glassford Street", 80], ["80 guests, 20 of them children", 80], ["for 80, 45 a head", 80],
    ["for 80, 15 vegetarians", 80], ["for 80 plus 12 staff", 80], ["80 guests, 24 bottles of wine", 80], ["80 guests, 40th birthday", 80], ["for 12 hundred", 1200],
  ])("reads a count plainly beside a number that is no count of guests: %s", (sentence, count) => {
    expect(read(sentence).guests).toMatchObject({ value: count, confidence: "read", why: null });
  });

  it("reads hundreds and dozens as what they come to, and only as a guess when nothing says they are guests", () => {
    for (const [sentence, count] of [["12 hundred", 1200], ["wedding, 3 dozen", 36]] as const) {
      expect(read(sentence).guests).toMatchObject({ value: count, confidence: "guessed", why: "A number on its own: read as the guest count." });
    }
    expect(read("wedding, 3 thousand").guests).toBeNull();
  });

  it("gives back both of two numbers when nothing says which is the count", () => {
    const { guests, notUnderstood } = read("Wedding, 100, no, 120");
    expect(guests).toBeNull();
    expect(notUnderstood.join(" ")).toMatch(/100.*120/u);
  });

  it.each([
    ["This is Barclays", "Barclays"], ["Caller: Barclays", "Barclays"], ["It's Priya", "Priya"], ["My name is Sarah", "Sarah"],
  ])("takes a name of one word as a guess: %s", (sentence, name) => {
    expect(read(sentence).name).toMatchObject({ value: name, confidence: "guessed", why: "One word on its own may be a person, a company or a place." });
  });

  it.each([
    ["Solicitor for Mr Donnelly rang", "Mr Donnelly"], ["Driver for Mr Donnelly rang", "Mr Donnelly"], ["Enquiring for Mrs Bain", "Mrs Bain"], ["Organising for Mrs Bain", "Mrs Bain"],
  ])("says that somebody may be ringing for the person named: %s", (sentence, name) => {
    expect(read(sentence).name).toMatchObject({ value: name, confidence: "guessed", why: "The caller may be somebody who rings for them." });
  });

  it.each([["Mrs J. Moir rang", "Mrs J. Moir"], ["Mrs J.R. Moir rang", "Mrs J.R. Moir"], ["This is Sarah Jones", "Sarah Jones"], ["Dinner for Mrs Bain", "Mrs Bain"]])("reads a whole name plainly: %s", (sentence, name) => {
    expect(read(sentence).name).toMatchObject({ value: name, confidence: "read", why: null });
  });

  it("says why no day was read from words that are about one", () => {
    const none = (sentence: string): { readonly date: unknown; readonly dayNotRead: unknown } => {
      const { date, dayNotRead } = read(sentence);
      return { date, dayNotRead };
    };
    expect(none("wedding on 31 June")).toEqual({ date: null, dayNotRead: { from: "31 June", why: "There is no 31 June." } });
    expect(none("on 29 February 2027")).toEqual({ date: null, dayNotRead: { from: "29 February 2027", why: "There is no 29 February 2027." } });
    expect(none("dinner on 31/11")).toEqual({ date: null, dayNotRead: { from: "31/11", why: "There is no 31 November." } });
    expect(none("dinner before 14 June")).toEqual({
      date: null, dayNotRead: { from: "before 14 June", why: "\"before 14 June\" does not say which day." },
    });
    expect(none("any date except 14 June")).toEqual({
      date: null, dayNotRead: { from: "any date except 14 June", why: "\"any date except 14 June\" does not say which day." },
    });
    // Nothing to say when the sentence has no day, or when one was read.
    expect(none("dinner for 80")).toEqual({ date: null, dayNotRead: null });
    expect(read("dinner on 14 June, not the 21st").dayNotRead).toBeNull();
  });

  it("keeps an address only as long as an enquiry can hold one, and gives a longer one back", () => {
    const address = (length: number): string => `${"a".repeat(length - "@example.test".length)}@example.test`;
    expect(read(`Dinner for 40, ${address(255)}`).email?.value).toBe(address(255));
    const longer = read(`Dinner for 40, ${address(256)}`);
    expect(longer.email).toBeNull();
    expect(longer.notUnderstood).toEqual([address(256)]);
  });

  it("moves a day by the weeks said, whichever day of the week it is asked on", () => {
    const at = (iso: string): number => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
    const names = ["Thursday", "Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday"]; // 1 January 1970 was a Thursday.
    for (let ahead = 0; ahead < 7; ahead += 1) {
      const today = new Date((at(TODAY) + ahead) * 86_400_000).toISOString().slice(0, 10);
      for (const name of names) {
        const coming = read(`dinner on ${name}`, today).date?.value ?? "";
        expect(names[at(coming) % 7]).toBe(name);
        const sameDay = names[at(today) % 7] === name;
        for (const [words, days] of [[`a week on ${name}`, 7], [`on ${name} week`, 7], [`two weeks from ${name}`, 14], [`a fortnight on ${name}`, 14]] as const) {
          const { date } = read(`dinner ${words}`, today);
          expect({ today, words, days: at(date?.value ?? "") - at(coming) }).toEqual({ today, words, days });
          expect({ today, words, confidence: date?.confidence }).toEqual({ today, words, confidence: sameDay ? "guessed" : "read" });
        }
      }
    }
  });

  it("reads a date with no year as the next such day on or after the venue's today", () => {
    expect(readEnquirySentence("wedding on 21 December", { today: "2026-12-21", timeZone: "Europe/London", rooms: [] }).date?.value).toBe("2026-12-21");
    expect(readEnquirySentence("wedding on 20 December", { today: "2026-12-21", timeZone: "Europe/London", rooms: [] }).date?.value).toBe("2027-12-20");
    expect(readEnquirySentence("wedding on 14/3", { today: "2027-03-15", timeZone: "Europe/London", rooms: [] }).date?.value).toBe("2028-03-14");
  });

  it("matches only the venue's own rooms, and reads nothing from an empty list", () => {
    const reading = readEnquirySentence("wedding in the Grand Hall", { today: TODAY, timeZone: "Europe/London", rooms: [] });
    expect(reading.room).toBeNull();
    expect(reading.notUnderstood).toEqual(["Grand Hall"]);
  });

  it("takes a long sentence in good time", () => {
    const long = "Call from Sarah Jones, 07700 900123, wedding on Saturday 13th March for about 120 in the Grand Hall. ".repeat(19).slice(0, 2000);
    const started = performance.now();
    read(long);
    read("1".repeat(2000));
    read("a ".repeat(1000));
    read("for for for for ".repeat(125));
    read("a week on the 3rd to 5th of next year in June or ".repeat(40));
    read("1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-1-".repeat(50));
    read("any date except not before on or after the 14th or 21 June onwards, ".repeat(28));
    read("on Thursday, Hogmanay or New Year's Eve ".repeat(50));
    read("let her know and send her the menus ".repeat(55));
    read(`for 100 ${"now sorry actually ".repeat(100)}`);
    read(`for 100${" ".repeat(1900)}no`);
    read("for 100, no it's 120, 3 dozen, row 12, 45 a head, ".repeat(38));
    read("back in the office on Friday for a quick chat, was here 28 November, ".repeat(27));
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("the venue's today", () => {
  it("is the day on the venue's own clock", () => {
    // 23:30 GMT on 21 December is still the 21st in Glasgow and New York, and the 22nd in Auckland.
    const lateEvening = new Date("2026-12-21T23:30:00Z");
    expect(venueToday(lateEvening, "Europe/London")).toBe("2026-12-21");
    expect(venueToday(lateEvening, "America/New_York")).toBe("2026-12-21");
    expect(venueToday(lateEvening, "Pacific/Auckland")).toBe("2026-12-22");
    // 23:30 GMT on 30 June is 00:30 on 1 July in Glasgow (summer time).
    expect(venueToday(new Date("2027-06-30T23:30:00Z"), "Europe/London")).toBe("2027-07-01");
  });
});
