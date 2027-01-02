import { describe, expect, it } from "vitest";
import type { Night, NightItem, NightRoom } from "@omnitwin/types";
import { closedWords, NOTHING_WAITS, nightAccount, notSaidYet, roomWords, thingWords, wordsUnderHeading, type NightAccountInput, type NightWaiting, type WaitingThing } from "../night-account.js";

// Saturday 5 June 2027 at a venue in British Summer Time: 21:00Z is 22:00 there.
const DAY = "2027-06-05";
const TZ = "Europe/London";
const HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const RECEPTION = "00000000-0000-4000-8000-0000000000a3";
const WEDDING = "00000000-0000-4000-8000-0000000000b1";
const DINNER = "00000000-0000-4000-8000-0000000000b2";
const FAIR = "00000000-0000-4000-8000-0000000000b3";
const DONE_AT = "2027-06-05T22:55:00.000Z";
const CLEANED_AT = "2027-06-05T23:20:00.000Z";
const CLOSED_AT = "2027-06-05T23:42:00.000Z";

function use(over: Partial<NightRoom> = {}): NightRoom {
  return {
    bookingId: WEDDING, spaceId: HALL, spaceName: "Grand Hall", title: "Crawford wedding",
    startsAt: "2027-06-05T13:00:00.000Z", endsAt: "2027-06-05T23:00:00.000Z", doneAt: DONE_AT, cleanedAt: CLEANED_AT, eventEndedAt: null, ...over,
  };
}

const saloon = (over: Partial<NightRoom> = {}): NightRoom => use({ bookingId: DINNER, spaceId: SALOON, spaceName: "Saloon", title: "Guild dinner", ...over });

function thing(over: Partial<NightItem> = {}): NightItem {
  return {
    id: "00000000-0000-4000-8000-0000000000c1", kind: "damage", words: "a gilt chair, back leg split", quantity: null, bookingId: null, spaceId: null,
    photos: [], photosGone: false, writtenAt: "2027-06-05T22:30:00.000Z", writtenByUserId: null, writtenByName: "Jamie Orr", revision: 1,
    afterClose: false, decided: false, chargeMinor: null, chargeNote: null, ...over,
  };
}

function night(over: Partial<Night> = {}): Night {
  return {
    day: DAY, standing: "open", rooms: [use()], lockup: { ticked: 0, of: 0 }, suppliersStillIn: 0, lastGuest: { leftAt: "2027-06-05T22:50:00.000Z", saidByName: "Jamie Orr" },
    items: [], close: null, review: null, figuresShown: false, currency: "GBP", ...over,
  };
}

const close = { id: "00000000-0000-4000-8000-0000000000d1", closedAt: CLOSED_AT, closedByUserId: null, closedByName: "Elaine Kerr" };

type Over = Omit<Partial<NightAccountInput>, "night">;
const words = (over: Partial<Night>, input: Over = {}): readonly string[] => nightAccount({ night: night(over), timeZone: TZ, ...input }).map((line) => line.words);
/** The lines of one kind, as [words, missing]. */
const of = (kind: string, over: Partial<Night>, input: Over = {}): readonly (readonly [string, boolean])[] =>
  nightAccount({ night: night(over), timeZone: TZ, ...input }).filter((line) => line.kind === kind).map((line) => [line.words, line.missing]);

function wait(over: Partial<NightWaiting>): { readonly waiting: NightWaiting } {
  return { waiting: { ...NOTHING_WAITS, ...over } };
}

const mine = (over: Partial<WaitingThing> = {}): WaitingThing => ({
  id: "00000000-0000-4000-8000-0000000000c9", kind: "used", words: "bottles of house red", quantity: 3, bookingId: WEDDING, spaceId: null, photos: 0, writtenAt: "2027-06-05T23:10:00.000Z", ...over,
});

describe("the night's account", () => {
  it("tells a whole night in the order it went", () => {
    expect(words({
      rooms: [use(), saloon()],
      items: [
        thing({ spaceId: SALOON, photos: [{ id: HALL, readUrl: null }, { id: SALOON, readUrl: null }] }),
        thing({ id: "00000000-0000-4000-8000-0000000000c2", kind: "building", words: "the rear door sticks" }),
        thing({ id: "00000000-0000-4000-8000-0000000000c3", kind: "used", words: "bottles of house red", quantity: 3, bookingId: WEDDING }),
        thing({ id: "00000000-0000-4000-8000-0000000000c4", words: "a cracked tumbler", writtenAt: "2027-06-06T08:10:00.000Z", afterClose: true }),
      ],
      lockup: { ticked: 6, of: 6 }, standing: "closed", close,
    }, { stillIn: [{ id: "s1", name: "Blooms & Co" }] })).toEqual([
      "The last guest left at 23:50.",
      "The Grand Hall and the Saloon are done and cleaned.",
      "Used: 3 × bottles of house red, Crawford wedding.",
      "Damaged: a gilt chair, back leg split, in the Saloon, 2 photographs.",
      "The building: the rear door sticks.",
      "Blooms & Co is still marked in.",
      "The lock-up is ticked, 6 of 6.",
      "Closed at 00:42 by Elaine Kerr.",
      "Damaged: a cracked tumbler, added at 09:10, after the close.",
    ]);
  });

  it("says a close in a list of nights as it says it in the night itself", () => {
    const tuesday = { ...close, closedAt: "2027-06-08T09:00:00.000Z", closedByName: "Fiona S." };
    for (const one of [close, tuesday]) expect([closedWords(DAY, one, TZ)]).toEqual(of("close", { standing: "closed", close: one }).map(([said]) => said));
    expect([closedWords(DAY, close, TZ), closedWords(DAY, tuesday, TZ)]).toEqual(["Closed at 00:42 by Elaine Kerr.", "Closed at 10:00 on Tue 8 Jun by Fiona S."]);
  });

  it("leaves out what kind of thing it is where a heading says it, and only there", () => {
    const lines = nightAccount({
      night: night({ rooms: [], lastGuest: null, items: [thing({ kind: "building", words: "the rear door sticks" }), thing({ id: "00000000-0000-4000-8000-0000000000c5", words: "Used: a chair" })] }), timeZone: TZ,
    });
    expect(lines.map(wordsUnderHeading)).toEqual(["No room was booked.", "Used: a chair.", "the rear door sticks."]);
  });

  it("says nothing of what nobody recorded, and never that nothing happened", () => {
    expect(words({ rooms: [], lastGuest: null })).toEqual(["No room was booked."]);
    expect(words({ lastGuest: null })).toEqual(["When the last guest left is not recorded.", "The Grand Hall is done and cleaned."]);
  });

  describe("the rooms", () => {
    const cases: readonly (readonly [string, readonly NightRoom[], readonly (readonly [string, boolean])[]])[] = [
      ["one finished", [use()], [["The Grand Hall is done and cleaned.", false]]],
      ["three alike", [use(), saloon(), use({ bookingId: FAIR, spaceId: RECEPTION, spaceName: "Reception Room" })], [["The Grand Hall, the Saloon and the Reception Room are done and cleaned.", false]]],
      ["done and not cleaned", [saloon({ cleanedAt: null })], [["The Saloon is done. Nobody has said that it is cleaned.", true]]],
      ["not done", [saloon({ doneAt: null, cleanedAt: null })], [["Nobody has pressed “Done” for the Saloon.", true]]],
      ["cleaned, and nobody said done", [saloon({ doneAt: null })], [["The Saloon is cleaned.", false]]],
      ["not alike", [use(), saloon({ cleanedAt: null })], [["The Grand Hall is done and cleaned.", false], ["The Saloon is done. Nobody has said that it is cleaned.", true]]],
      ["none", [], [["No room was booked.", false]]],
    ];
    it.each(cases)("%s", (_name, rooms, said) => {
      expect(of("room", { rooms: [...rooms] })).toEqual(said);
    });

    it("says a room used twice that night once, with the later booking's facts, whichever is listed first", () => {
      const lunch = use({ bookingId: DINNER, title: "Lunch", startsAt: "2027-06-05T10:00:00.000Z", endsAt: "2027-06-05T12:30:00.000Z" });
      const evening = use({ doneAt: null, cleanedAt: null });
      const said = [["Nobody has pressed “Done” for the Grand Hall.", true]];
      expect(of("room", { rooms: [lunch, evening] })).toEqual(said);
      expect(of("room", { rooms: [evening, lunch] })).toEqual(said);
      const [line] = nightAccount({ night: night({ rooms: [lunch, evening], lastGuest: null }), timeZone: TZ }).filter((one) => one.kind === "room");
      expect(line?.refs).toEqual([WEDDING]);
    });

    it("does not ask whether a room is done while its booking runs on past the morning", () => {
      const fair = use({ bookingId: FAIR, title: "Harvest fair", endsAt: "2027-06-08T17:00:00.000Z", doneAt: null, cleanedAt: null });
      expect(of("room", { rooms: [fair] })).toEqual([["Harvest fair runs on in the Grand Hall to Tue 8 Jun.", false]]);
      expect(notSaidYet({ night: night({ rooms: [fair] }), timeZone: TZ })).toBeNull();
      // One that clears early the next morning is still this night's to finish.
      expect(of("room", { rooms: [use({ endsAt: "2027-06-06T06:00:00.000Z", doneAt: null, cleanedAt: null })] })).toEqual([["Nobody has pressed “Done” for the Grand Hall.", true]]);
    });

    it("says that a room's own fact is only on this device", () => {
      expect(of("room", { rooms: [use(), saloon()] }, { roomsWaiting: new Set([DINNER]) })).toEqual([
        ["The Grand Hall is done and cleaned.", false], ["The Saloon is done and cleaned, waiting to send.", false],
      ]);
      expect(of("room", { rooms: [use({ cleanedAt: null })] }, { roomsWaiting: new Set([WEDDING]) })).toEqual([
        ["The Grand Hall is done, waiting to send. Nobody has said that it is cleaned.", true],
      ]);
    });

    it("gives a room its article as the rest of the house does", () => {
      expect(["Grand Hall", "The Saloon", "the Library", "Room 3", "Suite 12b", "1605 Room", " Reception Room "].map(roomWords)).toEqual([
        "the Grand Hall", "the Saloon", "the Library", "Room 3", "Suite 12b", "the 1605 Room", "the Reception Room",
      ]);
      expect(of("room", { rooms: [use({ spaceName: "Room 3" })] })).toEqual([["Room 3 is done and cleaned.", false]]);
    });
  });

  describe("times", () => {
    const cases: readonly (readonly [string, string, string])[] = [
      ["before midnight", "2027-06-05T22:50:00.000Z", "The last guest left at 23:50."],
      ["after midnight", "2027-06-05T23:40:00.000Z", "The last guest left at 00:40."],
      ["the next morning, which the night's own morning could be taken for", "2027-06-06T07:30:00.000Z", "The last guest left at 08:30 on Sun 6 Jun."],
    ];
    it.each(cases)("%s", (_name, leftAt, said) => {
      expect(of("guest", { lastGuest: { leftAt, saidByName: "Jamie Orr" } })).toEqual([[said, false]]);
    });

    it("names the day of a close made later, and of a thing added more than a day after it", () => {
      const monday = { ...close, closedAt: "2027-06-07T09:00:00.000Z", closedByName: "Fiona S." };
      expect(of("close", { close: monday })).toEqual([["Closed at 10:00 on Mon 7 Jun by Fiona S.", false]]);
      // Just after midnight, and of another night.
      expect(of("close", { close: { ...close, closedAt: "2027-06-06T23:30:00.000Z" } })).toEqual([["Closed at 00:30 on Mon 7 Jun by Elaine Kerr.", false]]);
      expect(of("damage", { close, items: [thing({ writtenAt: "2027-06-07T09:05:00.000Z", afterClose: true })] }))
        .toEqual([["Damaged: a gilt chair, back leg split, added at 10:05 on Mon 7 Jun, after the close.", false]]);
    });

    it("writes the year of a date in the next one", () => {
      expect(of("guest", { day: "2027-12-31", rooms: [], lastGuest: { leftAt: "2028-01-01T08:00:00.000Z", saidByName: "Jamie Orr" } }))
        .toEqual([["The last guest left at 08:00 on Sat 1 Jan 2028.", false]]);
    });
  });

  describe("used, damaged and the building", () => {
    const cases: readonly (readonly [string, Partial<NightItem>, string])[] = [
      ["words alone", {}, "Damaged: a gilt chair, back leg split."],
      ["how many", { kind: "used", words: "extra table linen", quantity: 1 }, "Used: 1 × extra table linen."],
      ["one photograph", { photos: [{ id: HALL, readUrl: null }] }, "Damaged: a gilt chair, back leg split, 1 photograph."],
      ["photographs let go", { photosGone: true }, "Damaged: a gilt chair, back leg split, photographs no longer kept."],
      ["a full stop of their own", { words: "Back leg split. Do not sit on it.", spaceId: HALL }, "Damaged: Back leg split. Do not sit on it. In the Grand Hall."],
      ["a full stop and a booking", { words: "Two chairs.", bookingId: WEDDING }, "Damaged: Two chairs. Crawford wedding."],
      ["a question", { kind: "building", words: "is the boiler meant to hiss?" }, "The building: is the boiler meant to hiss?"],
    ];
    it.each(cases)("%s", (_name, over, said) => {
      expect(of(over.kind ?? "damage", { items: [thing(over)] })).toEqual([[said, false]]);
    });

    it("names a room nothing was booked in where the page knows it, and leaves out what it cannot name", () => {
      const items = [thing({ spaceId: RECEPTION, bookingId: FAIR })];
      expect(of("damage", { items })).toEqual([["Damaged: a gilt chair, back leg split.", false]]);
      expect(of("damage", { items }, { roomNames: new Map([[RECEPTION, "Reception Room"]]) })).toEqual([["Damaged: a gilt chair, back leg split, in the Reception Room.", false]]);
    });
  });

  describe("the lock-up and who is in", () => {
    it("counts the checks, names the few left, and says nothing where the venue has no list", () => {
      expect(of("lockup", { lockup: { ticked: 4, of: 6 } })).toEqual([["4 of 6 lock-up checks are ticked.", true]]);
      expect(of("lockup", { lockup: { ticked: 1, of: 6 } })).toEqual([["1 of 6 lock-up checks is ticked.", true]]);
      expect(of("lockup", {})).toEqual([]);
      const checks = [{ id: "k1", label: "Fire doors shut", ticked: true }, { id: "k2", label: "Alarm set", ticked: false }, { id: "k3", label: "Keys in the safe", ticked: false }];
      // The board's own list, with what was just ticked on it, stands before the count the night was read with.
      expect(of("lockup", { lockup: { ticked: 0, of: 3 } }, { lockup: checks })).toEqual([["1 of 3 lock-up checks is ticked. Not ticked: Alarm set, Keys in the safe.", true]]);
      expect(nightAccount({ night: night(), timeZone: TZ, lockup: checks }).find((line) => line.kind === "lockup")?.refs).toEqual(["k2", "k3"]);
      expect(of("lockup", {}, { lockup: ["1", "2", "3", "4"].map((id) => ({ id, label: `Check ${id}`, ticked: false })) })).toEqual([["0 of 4 lock-up checks are ticked.", true]]);
      expect(of("lockup", { lockup: { ticked: 2, of: 3 } }, { lockup: [] })).toEqual([]);
    });

    it("names who is still marked in, or counts them where the page has no names", () => {
      expect(of("supplier", { suppliersStillIn: 1 })).toEqual([["1 supplier is still marked in.", true]]);
      expect(of("supplier", { suppliersStillIn: 2 })).toEqual([["2 suppliers are still marked in.", true]]);
      expect(of("supplier", { suppliersStillIn: 2 }, { stillIn: [{ id: "s1", name: "Blooms & Co" }, { id: "s2", name: "Clyde Staging" }] }))
        .toEqual([["Blooms & Co is still marked in.", true], ["Clyde Staging is still marked in.", true]]);
      expect(of("supplier", { suppliersStillIn: 2 }, { stillIn: [] })).toEqual([]);
    });
  });

  describe("what waits on this device", () => {
    it("says so in the line it is about, new or changed, and keeps the changed one's place", () => {
      const kept = thing();
      const lines = nightAccount({
        night: night({ items: [kept] }), timeZone: TZ,
        ...wait({ things: [mine(), mine({ id: kept.id, kind: "damage", words: "two gilt chairs", quantity: null, bookingId: null, spaceId: HALL, photos: 1 })] }),
      }).filter((line) => line.waiting);
      expect(lines.map((line) => [line.key, line.words])).toEqual([
        ["item:00000000-0000-4000-8000-0000000000c9", "Used: 3 × bottles of house red, Crawford wedding, waiting to send."],
        [`item:${kept.id}`, "Damaged: two gilt chairs, in the Grand Hall, 1 photograph, waiting to send."],
      ]);
    });

    it("says of a thing being taken away that it still waits", () => {
      const kept = thing();
      expect(of("damage", { items: [kept] }, wait({ takenAway: [kept.id] }))).toEqual([["Damaged: a gilt chair, back leg split, taken away, waiting to send.", false]]);
    });

    it("says nothing of a thing that was written and taken away here before the venue heard of it", () => {
      expect(of("used", {}, wait({ things: [mine()], takenAway: [mine().id] }))).toEqual([]);
    });

    it("stands where it was written between what the venue has", () => {
      const lines = of("damage", {
        items: [thing({ words: "first" }), thing({ id: "00000000-0000-4000-8000-0000000000c2", words: "third", writtenAt: "2027-06-05T23:40:00.000Z" })],
      }, wait({ things: [mine({ kind: "damage", words: "second", quantity: null, bookingId: null })] }));
      expect(lines.map(([words]) => words)).toEqual(["Damaged: first.", "Damaged: second, waiting to send.", "Damaged: third."]);
    });

    it("never says that the night is closed while the close is on this device", () => {
      expect(of("close", {}, wait({ closedAt: CLOSED_AT }))).toEqual([["Closed at 00:42, waiting to send.", false]]);
      // A colleague's close reached the venue first: that one stands.
      expect(of("close", { close }, wait({ closedAt: "2027-06-05T23:44:00.000Z" }))).toEqual([["Closed at 00:42 by Elaine Kerr.", false]]);
      expect(of("close", { close }, wait({ reopenedAt: "2027-06-05T23:50:00.000Z" }))).toEqual([["Closed at 00:42 by Elaine Kerr. Opened again at 00:50, waiting to send.", false]]);
      // Opened again here, and closed again, before either was sent.
      expect(of("close", { close }, wait({ reopenedAt: "2027-06-05T23:50:00.000Z", closedAt: "2027-06-06T00:10:00.000Z" })))
        .toEqual([["Closed at 00:42 by Elaine Kerr. Opened again at 00:50 and closed at 01:10, waiting to send.", false]]);
      expect(of("close", {}, wait({ reopenedAt: "2027-06-05T23:50:00.000Z" }))).toEqual([["Opened again at 00:50, waiting to send.", false]]);
      expect(of("close", {})).toEqual([]);
    });

    it("gives a thing's own sentence without what becomes of it, for the person to copy", () => {
      const waiting = { things: [mine({ words: "a gilt chair", kind: "damage", quantity: null, spaceId: HALL, photos: 2, writtenAt: "2027-06-06T08:10:00.000Z" })] };
      const input = { night: night({ close }), timeZone: TZ, ...wait(waiting) };
      expect(waiting.things.map((one) => thingWords(one, input))).toEqual(["Damaged: a gilt chair, in the Grand Hall, Crawford wedding, 2 photographs."]);
    });

    it("puts a thing written here after the venue's close where it belongs", () => {
      const lines = nightAccount({ night: night({ close }), timeZone: TZ, ...wait({ things: [mine({ writtenAt: "2027-06-06T08:10:00.000Z" })] }) });
      expect(lines.map((line) => line.words).slice(-2)).toEqual([
        "Closed at 00:42 by Elaine Kerr.", "Used: 3 × bottles of house red, Crawford wedding, added at 09:10, after the close, waiting to send.",
      ]);
      // Taking that close back here, the thing is one of the night's again.
      const reopened = nightAccount({ night: night({ close }), timeZone: TZ, ...wait({ reopenedAt: "2027-06-06T08:09:00.000Z", things: [mine({ writtenAt: "2027-06-06T08:10:00.000Z" })] }) });
      expect(reopened.find((line) => line.kind === "used")?.words).toBe("Used: 3 × bottles of house red, Crawford wedding, waiting to send.");
      expect(of("damage", { close, items: [thing({ afterClose: true, writtenAt: "2027-06-06T08:10:00.000Z" })] }, wait({ reopenedAt: "2027-06-06T08:12:00.000Z" })))
        .toEqual([["Damaged: a gilt chair, back leg split.", false]]);
    });

    it("says when the last guest left as it was said here, and that it is taken back", () => {
      expect(of("guest", {}, wait({ lastGuest: { leftAt: "2027-06-05T23:05:00.000Z" } }))).toEqual([["The last guest left at 00:05, waiting to send.", false]]);
      expect(of("guest", {}, wait({ lastGuest: { leftAt: null } }))).toEqual([["When the last guest left is taken back, waiting to send.", true]]);
    });
  });

  it("gives every line a key of its own", () => {
    const keys = nightAccount({
      night: night({
        rooms: [use(), saloon({ cleanedAt: null }), use({ bookingId: FAIR, spaceId: RECEPTION, spaceName: "Reception Room", doneAt: null })],
        items: [thing(), thing({ id: "00000000-0000-4000-8000-0000000000c2" })], suppliersStillIn: 1, lockup: { ticked: 1, of: 2 }, close,
      }),
      timeZone: TZ, stillIn: [{ id: "s1", name: "A" }, { id: "s2", name: "A" }], ...wait({ things: [mine()] }),
    }).map((line) => line.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("what the night still lacks", () => {
  const said = (over: Partial<Night>, input: Over = {}): string | null => notSaidYet({ night: night(over), timeZone: TZ, ...input });

  it("says it in one sentence, and that it holds nobody back", () => {
    expect(said({ rooms: [use(), saloon({ cleanedAt: null })], lastGuest: null }))
      .toBe("Two things are not said yet: the Saloon is not cleaned, and when the last guest left. You can close without them.");
    expect(said({ lastGuest: null })).toBe("One thing is not said yet: when the last guest left. You can close without it.");
    expect(said({ rooms: [use({ doneAt: null, cleanedAt: null }), saloon({ doneAt: null, cleanedAt: null })], lockup: { ticked: 5, of: 6 } }, { stillIn: [{ id: "s1", name: "Blooms & Co" }] }))
      .toBe("Three things are not said yet: the Grand Hall and the Saloon are not done, whether Blooms & Co has left, and 1 lock-up check is not ticked. You can close without them.");
    expect(said({ suppliersStillIn: 2 })).toBe("One thing is not said yet: whether 2 suppliers have left. You can close without it.");
  });

  it("lacks nothing once everything is said, here or at the venue", () => {
    expect(said({ lockup: { ticked: 6, of: 6 } })).toBeNull();
    expect(said({ lastGuest: null }, wait({ lastGuest: { leftAt: "2027-06-05T22:50:00.000Z" } }))).toBeNull();
    expect(said({ rooms: [], lastGuest: null })).toBeNull();
  });
});
