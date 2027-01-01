import { describe, expect, it } from "vitest";
import { bookedDayAndHours, bookedEmail, type BookedEmailData } from "../services/booked-email.js";
import { saysBooked } from "../services/booked-letter.js";
import { TEST_VENUE_SUBJECT } from "../services/test-venue.js";

// What a client reads once their booking is confirmed: the room, the day and
// the hours as the venue's own clock has them, whatever the clock of the
// machine that writes it.

const LONDON = "Europe/London";
const at = (starts: string, ends: string): { readonly startsAt: Date; readonly endsAt: Date } => ({ startsAt: new Date(starts), endsAt: new Date(ends) });

const letter = (over: Partial<BookedEmailData> = {}): BookedEmailData => ({
  venueName: "Trades Hall Glasgow", clientName: "Isla Brannan", eventType: "wedding", timeZone: LONDON,
  rooms: [{ roomName: "Grand Hall", ...at("2027-09-18T11:00:00Z", "2027-09-18T23:00:00Z") }], configUrl: null, ...over,
});
/** The letter as it is read: its words, with every tag a space. */
async function read(over: Partial<BookedEmailData> = {}): Promise<{ readonly subject: string; readonly words: string; readonly html: string }> {
  const { subject, html } = await bookedEmail(letter(over));
  const words = html.replace(/<(style|title)[\s\S]*?<\/\1>/gu, " ").replace(/<[^>]*>/gu, " ").replace(/&#x27;|&#39;/gu, "'").replace(/\s+/gu, " ").trim();
  return { subject, words, html };
}

describe("the day and the hours of a booking", () => {
  it.each([
    ["a day that ends at midnight is that day's", at("2027-09-18T11:00:00Z", "2027-09-18T23:00:00Z"), "Saturday 18 September 2027", "12 noon to midnight"],
    ["hours within a day", at("2027-02-03T09:30:00Z", "2027-02-03T17:00:00Z"), "Wednesday 3 February 2027", "09:30 to 17:00"],
    ["an evening into the small hours is still that evening's", at("2027-09-18T17:00:00Z", "2027-09-19T00:30:00Z"), "Saturday 18 September 2027", "18:00 to 01:30 the next morning"],
    ["two days say their first and their last", at("2027-06-04T08:00:00Z", "2027-06-05T16:00:00Z"), "Friday 4 June to Saturday 5 June 2027", "from 09:00 on the first day to 17:00 on the last"],
    ["two days that end at midnight are not three", at("2027-06-04T08:00:00Z", "2027-06-05T23:00:00Z"), "Friday 4 June to Saturday 5 June 2027", "from 09:00 on the first day to midnight on the last"],
    ["two days into the small hours are not three", at("2027-06-04T08:00:00Z", "2027-06-06T01:00:00Z"), "Friday 4 June to Saturday 5 June 2027", "from 09:00 on the first day to 02:00 the morning after the last"],
    ["days over the new year name both years", at("2027-12-31T18:00:00Z", "2028-01-01T12:00:00Z"), "Friday 31 December 2027 to Saturday 1 January 2028", "from 18:00 on the first day to 12 noon on the last"],
  ])("%s", (_what, held, day, hours) => {
    expect(bookedDayAndHours(held, LONDON)).toEqual({ day, hours });
  });

  it("keeps the venue's clock on the nights it changes, and in another place", () => {
    // The clocks go back at 02:00 on Sunday 31 October 2027: an hour more, and the same words.
    expect(bookedDayAndHours(at("2027-10-30T17:00:00Z", "2027-10-31T00:30:00Z"), LONDON)).toEqual({ day: "Saturday 30 October 2027", hours: "18:00 to 01:30 the next morning" });
    expect(bookedDayAndHours(at("2027-10-30T17:00:00Z", "2027-10-31T01:30:00Z"), LONDON).hours).toBe("18:00 to 01:30 the next morning");
    expect(bookedDayAndHours(at("2027-09-18T16:00:00Z", "2027-09-19T04:00:00Z"), "America/New_York")).toEqual({ day: "Saturday 18 September 2027", hours: "12 noon to midnight" });
  });
});

describe("the letter", () => {
  it("says in its subject and its first lines what is booked, and to whom", async () => {
    const { subject, words } = await read();
    expect(subject).toBe("You are booked: the Grand Hall, Saturday 18 September 2027");
    expect(saysBooked(subject)).toBe(true);
    // As a test venue's is written down.
    expect(saysBooked(`${TEST_VENUE_SUBJECT} ${subject}`)).toBe(true);
    expect(saysBooked(`Your enquiry: ${subject}`)).toBe(false);
    expect(words).toContain("You are booked Dear Isla, Your wedding at Trades Hall Glasgow is booked. This is our confirmation in writing.");
    expect(words).toContain("Room The Grand Hall Day Saturday 18 September 2027 Hours 12 noon to midnight");
    expect(words).toContain("If anything here is not as you expect, reply to this email and tell us.");
    expect(words.match(/Dear Isla/gu)).toHaveLength(1);
  });

  it("names every booking of theirs, and says how many dates where there are more than one", async () => {
    const rooms = [
      { roomName: "Saloon", ...at("2027-09-17T17:00:00Z", "2027-09-17T21:00:00Z") },
      { roomName: "Grand Hall", ...at("2027-09-18T11:00:00Z", "2027-09-18T23:00:00Z") },
    ];
    const { subject, words } = await read({ rooms });
    expect(subject).toBe("You are booked at Trades Hall Glasgow on 2 dates");
    expect(saysBooked(subject)).toBe(true);
    expect(words).toContain("Room The Saloon Day Friday 17 September 2027 Hours 18:00 to 22:00");
    expect(words).toContain("Room The Grand Hall Day Saturday 18 September 2027 Hours 12 noon to midnight");
    const sameDay = await read({ rooms: [{ ...rooms[1], roomName: "Saloon" } as (typeof rooms)[number], rooms[1] as (typeof rooms)[number]] });
    expect(sameDay.subject).toBe("You are booked: the Saloon and the Grand Hall, Saturday 18 September 2027");
  });

  it("makes up no name and no occasion where none is on record", async () => {
    const { words } = await read({ clientName: null, eventType: null });
    expect(words).toContain("Hello, Your event at Trades Hall Glasgow is booked.");
    expect(words).not.toMatch(/Dear|null|undefined/u);
    expect((await read({ clientName: "isla@example.test" })).words).toContain("Hello,");
  });

  it("leads to their layout only where there is one, and says nothing of money", async () => {
    const without = await read();
    expect(without.html).not.toContain("View your layout");
    expect(without.words).not.toMatch(/£|deposit|payment|price/iu);
    const { html } = await read({ configUrl: "https://example.test/plan/1" });
    expect(html).toContain("View your layout");
    expect(html).toContain("https://example.test/plan/1");
  });

  it("writes what a client typed as text, never as markup", async () => {
    const { html } = await read({ clientName: "<b>Isla</b> Brannan", eventType: "<img src=x>" });
    expect(html).not.toContain("<b>Isla</b>");
    expect(html).not.toContain("<img src=x>");
  });
});
