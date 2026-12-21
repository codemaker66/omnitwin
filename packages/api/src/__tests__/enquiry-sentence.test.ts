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
// venue's clock, with Trades Hall's four rooms.
// ---------------------------------------------------------------------------

const GRAND_HALL = { spaceId: "11111111-1111-4111-8111-111111111111", name: "Grand Hall" };
const SALOON = { spaceId: "22222222-2222-4222-8222-222222222222", name: "Saloon" };
const RECEPTION_ROOM = { spaceId: "33333333-3333-4333-8333-333333333333", name: "Reception Room" };
const ROBERT_ADAM_ROOM = { spaceId: "44444444-4444-4444-8444-444444444444", name: "Robert Adam Room" };
const ROOMS = [GRAND_HALL, SALOON, RECEPTION_ROOM, ROBERT_ADAM_ROOM];
const TODAY = "2026-12-21";

type Field = "name" | "phone" | "email" | "date" | "guests" | "occasion" | "room";

interface Row {
  readonly sentence: string;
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
  { sentence: "Ring 0141 496 1403 about a christening, 14 guests",
    phone: "01414961403", occasion: "private", guests: 14, notUnderstood: [] },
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
  // Notes typed in a hurry: no word says the name is a name.
  { sentence: "Sarah Jones 07700900123 wedding 14/3 120 Grand Hall",
    phone: "07700900123", occasion: "wedding", date: "2027-03-14", guests: 120, room: GRAND_HALL, guessed: ["guests"], notUnderstood: ["Sarah Jones"] },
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
];

const FIELDS: readonly Field[] = ["name", "phone", "email", "date", "guests", "occasion", "room"];

function read(sentence: string): EnquirySentenceReading {
  return readEnquirySentence(sentence, { today: TODAY, timeZone: "Europe/London", rooms: ROOMS });
}

describe("one sentence read into an enquiry's fields", () => {
  it("holds at least forty sentences", () => {
    expect(ROWS.length).toBeGreaterThanOrEqual(40);
  });

  it.each(ROWS.map((row) => [row.sentence, row] as const))("%s", (_, row) => {
    const reading = read(row.sentence);
    expect(() => EnquirySentenceReadingSchema.parse(reading)).not.toThrow();
    expect(reading.today).toBe(TODAY);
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
    const long = `${"Call from Sarah Jones, 07700 900123, wedding on Saturday 13th March for about 120 in the Grand Hall. ".repeat(19)}`.slice(0, 2000);
    const started = performance.now();
    read(long);
    read("1".repeat(2000));
    read("a ".repeat(1000));
    read("for for for for ".repeat(125));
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
