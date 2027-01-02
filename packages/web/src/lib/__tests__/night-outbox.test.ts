import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryBackend, withBackend, type CacheBackend } from "../idb-cache.js";
import { nightOnDevice, type NightRow } from "../night-kept.js";
import { createNightOutbox, newNightPhoto, nightKey, NOBODY_SIGNED_IN, venuePhotos, type NightOutbox, type NightOutboxParts } from "../night-outbox.js";
import { ELAINE, GRAHAM, signIn } from "../../test/floor-people.js";
import { nightVenue, refusal, type NightVenue } from "../../test/night-venue.js";
import { ApiError } from "../../api/client.js";
import { NIGHT_PHOTO_NOT_STORED } from "../../api/night-close.js";

const SATURDAY = { venueId: ELAINE.venueId, day: "2027-06-05" };
const SUNDAY = { venueId: ELAINE.venueId, day: "2027-06-06" };

/** One thing pressed about a night, by a number for its id. */
function thing(id: number, words: string, more: { readonly from?: number | null; readonly pictures?: readonly string[] } = {}) {
  return {
    itemId: `00000000-0000-4000-8000-0000000001${String(id).padStart(2, "0")}`, kind: "damage" as const, words, quantity: null, bookingId: null, spaceId: null,
    from: more.from ?? null, photos: (more.pictures ?? []).map((picture) => newNightPhoto(new Blob([picture], { type: "image/jpeg" }))),
  };
}

let venue: NightVenue;
let device: CacheBackend;

beforeEach(() => {
  signIn(ELAINE);
  venue = nightVenue(ELAINE);
  device = memoryBackend();
});

afterEach(() => {
  signIn(null);
  vi.unstubAllGlobals();
});

/** A page over this device: a second one is another tab, or the same page opened again. */
function page(parts: Partial<NightOutboxParts> = {}): NightOutbox {
  return createNightOutbox({ store: withBackend<NightRow>(device), sender: venue.sender, alone: (work) => work(), answerWithinMs: 25, photoStallsMs: 25, ...parts });
}

function waiting(outbox: NightOutbox, night = SATURDAY, person: string | null = ELAINE.id) {
  return nightOnDevice(outbox.state().rows, night, person);
}

const words = (day = SATURDAY.day): readonly string[] => venue.night(day).items.map((item) => item.words);
const refused = (outbox: NightOutbox): readonly (string | undefined)[] => outbox.state().rows.flatMap((row) => (row.refused === null ? [] : [row.refused.code]));

async function until(holds: () => boolean): Promise<void> {
  for (let tick = 0; tick < 400 && !holds(); tick += 1) await new Promise((resolve) => { setTimeout(resolve, 2); });
  expect(holds()).toBe(true);
}

/** Time enough for whatever does not wait to have gone, and for the clock to go on. */
const aMoment = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 20); });

/** A colleague changes the first thing as it was written, or the last guest's time from the one it was. */
const aColleagueChanges = (said: string): Promise<unknown> => venue.sender.writeItem(SATURDAY.venueId, SATURDAY.day, thing(1, "").itemId, {
  kind: "damage", words: said, quantity: null, bookingId: null, spaceId: null, photoIds: [], writtenAt: "2027-06-05T22:00:00.000Z", revision: 1,
});
const aColleagueSays = (leftAt: string, was: string): Promise<unknown> => venue.sender.lastGuest(SATURDAY.venueId, SATURDAY.day, { leftAt, was, writtenAt: "2027-06-05T23:00:00.000Z" });

const COLLEAGUES_CLOSE = "00000000-0000-4000-8000-0000000000ff";

describe("the order things are sent in", () => {
  it("sends what was pressed without a line in the order it was pressed, and the close after all of it", async () => {
    const outbox = page();
    venue.line = "down";
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.lastGuest(SATURDAY, "2027-06-05T22:40:00.000Z", null);
    await outbox.write(SATURDAY, thing(2, "a wine glass", { pictures: ["one"] }));
    await outbox.close(SATURDAY);
    await outbox.send();
    expect(venue.arrived).toEqual([]);
    expect(outbox.state().holds.get(nightKey(SATURDAY))).toBe("no-answer");
    expect(waiting(outbox).rows.map((row) => row.kind)).toEqual(["thing", "guest", "thing", "close"]);

    venue.line = "up";
    await outbox.send();
    expect(venue.arrived).toEqual(["thing a gilt chair", "guest 22:40", "photograph", "thing a wine glass", "close"]);
    expect(venue.night(SATURDAY.day).items.map((item) => item.afterClose)).toEqual([false, false]);
    expect(outbox.state()).toMatchObject({ rows: [], sending: null });
    expect(outbox.state().holds.size).toBe(0);
  });

  it("holds the close back while anything before it waits, also when only that one is in trouble", async () => {
    const outbox = page();
    venue.line = "down";
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.close(SATURDAY);
    await outbox.write(SUNDAY, thing(2, "a cracked pane"));
    await outbox.send();
    venue.line = "up";
    venue.next(refusal(503, "UNAVAILABLE"));
    await outbox.send();
    // Another night does not wait for this one.
    expect(venue.arrived).toEqual(["thing a cracked pane"]);
    expect(outbox.state().holds.get(nightKey(SATURDAY))).toBe("venue");
    expect(waiting(outbox).rows.map((row) => row.kind)).toEqual(["thing", "close"]);
  });

  it("closes the night although one thing before it was refused: that one waits for the person, and the night does not", async () => {
    const outbox = page();
    venue.next(refusal(409, "NIGHT_FULL"));
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.close(SATURDAY);
    await outbox.send();
    expect(refused(outbox)).toEqual(["NIGHT_FULL"]);
    expect(venue.night(SATURDAY.day).close?.closedByName).toBe("Elaine");
  });

  it("sends what was pressed while something else was on its way", async () => {
    const outbox = page();
    venue.next(() => { void outbox.write(SATURDAY, thing(2, "a wine glass")); void outbox.close(SATURDAY); });
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await until(() => venue.arrived.length === 3 && outbox.state().rows.length === 0);
    expect(venue.arrived).toEqual(["thing a gilt chair", "thing a wine glass", "close"]);
  });
});

describe("an answer that was lost", () => {
  it("sends the same press again, and the venue has it once", async () => {
    const outbox = page();
    venue.line = "one-way";
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    expect(waiting(outbox).rows.map((row) => row.sent)).toEqual([true]);
    expect(outbox.state().holds.get(nightKey(SATURDAY))).toBe("no-answer");
    venue.line = "up";
    await outbox.send();
    expect(venue.arrived.every((one) => one === "thing a gilt chair") && venue.arrived.length > 1).toBe(true);
    expect(venue.night(SATURDAY.day).items.map((item) => item.revision)).toEqual([1]);
    expect(outbox.state().rows).toEqual([]);
  });

  it("tries again where a request never set out, and where the device does not hand over a photograph", async () => {
    const tries: string[] = [];
    const outbox = page({ sender: { ...venue.sender, close: (...ask) => {
      tries.push("close");
      return tries.length === 1 ? new Promise(() => undefined) : venue.sender.close(...ask);
    } } });
    await outbox.close(SATURDAY);
    await until(() => outbox.state().holds.get(nightKey(SATURDAY)) === "no-answer");
    await outbox.send();
    expect(tries).toHaveLength(2);
    expect(venue.night(SATURDAY.day).close).not.toBeNull();

    const picture = new Blob(["one"], { type: "image/jpeg" });
    const reads: string[] = [];
    const slow = Object.assign(new Blob(["one"], { type: "image/jpeg" }), { arrayBuffer: () => {
      reads.push("read");
      return reads.length === 1 ? new Promise<ArrayBuffer>(() => undefined) : picture.arrayBuffer();
    } });
    await outbox.write(SUNDAY, { ...thing(1, "a gilt chair"), photos: [newNightPhoto(slow)] });
    await until(() => outbox.state().holds.get(nightKey(SUNDAY)) === "photograph");
    expect(refused(outbox)).toEqual([]);
    await outbox.send();
    expect(venue.night(SUNDAY.day).items.map((item) => [item.words, item.photos.length])).toEqual([["a gilt chair", 1]]);
  });

  it("hands on the night that has a press before it lets go of the press", async () => {
    const outbox = page();
    const told: (readonly [boolean, number])[] = [];
    outbox.onNight((_ref, night) => { told.push([night !== null && night.close !== null, outbox.state().rows.length]); });
    await outbox.close(SATURDAY);
    await outbox.send();
    expect(told).toEqual([[true, 1]]);
    expect(outbox.state().rows).toEqual([]);
  });

  it("puts what is pressed about the same thing after that behind it, from the version that one makes", async () => {
    const outbox = page();
    venue.line = "one-way";
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    await outbox.write(SATURDAY, thing(1, "two gilt chairs"));
    await outbox.write(SATURDAY, thing(1, "two gilt chairs"));
    await outbox.send();
    expect(waiting(outbox).rows.map((row) => row.kind === "thing" && [row.thing.words, row.revision])).toEqual([["a gilt chair", null], ["two gilt chairs", 1]]);
    // Of the two the page says the later.
    expect(waiting(outbox).waiting.things.map((one) => one.words)).toEqual(["two gilt chairs"]);
    venue.line = "up";
    await outbox.send();
    expect(venue.night(SATURDAY.day).items.map((item) => [item.words, item.revision])).toEqual([["two gilt chairs", 2]]);
    expect(outbox.state().rows).toEqual([]);
  });

  it("takes away a thing that the venue may have, after making sure of it", async () => {
    const outbox = page();
    venue.line = "one-way";
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    await outbox.takeAway(SATURDAY, thing(1, "a gilt chair"));
    expect(waiting(outbox).waiting).toMatchObject({ things: [], takenAway: [thing(1, "").itemId] });
    venue.line = "up";
    await outbox.send();
    expect(venue.arrived.at(-1)).toBe("remove");
    expect([words(), outbox.state().rows]).toEqual([[], []]);
  });

  it("keeps the taking away of a thing that arrived and was changed there since, as not done, until the person has read what stands", async () => {
    const outbox = page();
    venue.line = "one-way";
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    venue.line = "up";
    await aColleagueChanges("a gilt chair, two legs");
    venue.line = "down";
    await outbox.takeAway(SATURDAY, thing(1, "a gilt chair"));
    venue.line = "up";
    await outbox.send();
    expect(words()).toEqual(["a gilt chair, two legs"]);
    expect(outbox.state().rows.map((row) => [row.kind, row.refused?.code])).toEqual([["remove", "NIGHT_ITEM_CHANGED"]]);
    await outbox.again(outbox.state().rows[0]?.id ?? "", { revision: 2 });
    await outbox.send();
    expect([words(), outbox.state().rows]).toEqual([[], []]);
  });

  it.each([
    { to: "the time before it", leftAt: "2027-06-05T22:30:00.000Z" },
    { to: "no time", leftAt: null },
  ])("does not call the last guest's time put back to $to where a colleague has said another since", async ({ leftAt }) => {
    const outbox = page();
    if (leftAt !== null) await venue.sender.lastGuest(SATURDAY.venueId, SATURDAY.day, { leftAt, was: null, writtenAt: leftAt });
    venue.line = "one-way";
    await outbox.lastGuest(SATURDAY, "2027-06-05T22:40:00.000Z", leftAt);
    await outbox.send();
    venue.line = "up";
    await aColleagueSays("2027-06-05T22:50:00.000Z", "2027-06-05T22:40:00.000Z");
    venue.line = "down";
    await outbox.lastGuest(SATURDAY, leftAt, "2027-06-05T22:40:00.000Z");
    venue.line = "up";
    await outbox.send();
    expect(venue.night(SATURDAY.day).lastGuest?.leftAt).toBe("2027-06-05T22:50:00.000Z");
    expect(outbox.state().rows.map((row) => row.kind === "guest" && [row.leftAt, row.refused?.code])).toEqual([[leftAt, "NIGHT_CHANGED"]]);
  });

  it("corrects when the last guest left from the time that may have arrived", async () => {
    const outbox = page();
    venue.line = "one-way";
    await outbox.lastGuest(SATURDAY, "2027-06-05T22:40:00.000Z", null);
    await outbox.send();
    await outbox.lastGuest(SATURDAY, "2027-06-05T22:55:00.000Z", "2027-06-05T22:40:00.000Z");
    venue.line = "up";
    await outbox.send();
    expect(venue.night(SATURDAY.day).lastGuest?.leftAt).toBe("2027-06-05T22:55:00.000Z");
    expect(outbox.state().rows).toEqual([]);
  });

  it("opens again a close whose answer was lost, by the id the venue gives it", async () => {
    const outbox = page();
    venue.line = "one-way";
    await outbox.close(SATURDAY);
    await outbox.send();
    await outbox.reopen(SATURDAY, null);
    await outbox.reopen(SATURDAY, null);
    expect(waiting(outbox).rows.map((row) => row.kind)).toEqual(["close", "reopen"]);
    expect(waiting(outbox).waiting.closedAt).toBeNull();
    venue.line = "up";
    await outbox.send();
    expect(venue.arrived.at(-1)).toBe("reopen");
    expect(venue.night(SATURDAY.day).close).toBeNull();
    expect(outbox.state().rows).toEqual([]);
  });

  it("sends a close again as the same close: a night opened again since stays open, and no refusal comes of it", async () => {
    const outbox = page();
    venue.line = "one-way";
    await outbox.close(SATURDAY);
    await outbox.send();
    // It got there. Before its answer does, somebody opens the night again.
    venue.line = "up";
    await aMoment();
    await venue.sender.reopen(SATURDAY.venueId, SATURDAY.day, { closeId: venue.night(SATURDAY.day).close?.id ?? "", reopenedAt: new Date().toISOString() });
    await outbox.send();
    expect(venue.arrived.filter((one) => one === "close").length).toBeGreaterThan(1);
    expect(venue.night(SATURDAY.day).close).toBeNull();
    expect(refused(outbox)).toEqual([]);
    expect(outbox.state().rows).toEqual([]);
  });

  it("sends it again after the page was closed on the way, as it was", async () => {
    const first = page();
    venue.line = "one-way";
    await first.write(SATURDAY, thing(1, "a gilt chair"));
    await first.send();
    venue.line = "up";
    const later = page();
    await later.send();
    expect(venue.night(SATURDAY.day).items.map((item) => item.revision)).toEqual([1]);
    expect(later.state().rows).toEqual([]);
  });
});

describe("pressing twice, and changing one's mind before it is sent", () => {
  it("is one thing, one time and one close however often it is pressed", async () => {
    const outbox = page();
    venue.line = "down";
    const chair = thing(1, "a gilt chair");
    await Promise.all([
      outbox.write(SATURDAY, chair), outbox.write(SATURDAY, chair), outbox.lastGuest(SATURDAY, "2027-06-05T22:40:00.000Z", null),
      outbox.lastGuest(SATURDAY, "2027-06-05T22:40:00.000Z", null), outbox.close(SATURDAY), outbox.close(SATURDAY),
    ]);
    expect(outbox.state().rows.map((row) => row.kind)).toEqual(["thing", "guest", "close"]);
  });

  it("is still one thing when the first press has landed before the second", async () => {
    const outbox = page();
    const chair = thing(1, "a gilt chair", { pictures: ["one"] });
    await outbox.write(SATURDAY, chair);
    await outbox.send();
    await outbox.write(SATURDAY, chair);
    await outbox.send();
    expect(venue.night(SATURDAY.day).items.map((item) => [item.revision, item.photos.length])).toEqual([[1, 1]]);
    expect(venue.arrived.filter((one) => one === "photograph")).toHaveLength(1);
  });

  it("changes a thing kept and not yet sent, takes it away without a word to the venue, and withdraws a close", async () => {
    // A lock that another tab holds: nothing is sent, and everything is still pressed.
    const outbox = page({ alone: () => Promise.resolve() });
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.write(SATURDAY, thing(1, "two gilt chairs"));
    await outbox.close(SATURDAY);
    expect(waiting(outbox).rows.map((row) => row.kind)).toEqual(["thing", "close"]);
    expect(waiting(outbox).waiting.things.map((one) => one.words)).toEqual(["two gilt chairs"]);
    await outbox.reopen(SATURDAY, null);
    await outbox.takeAway(SATURDAY, thing(1, "two gilt chairs"));
    await outbox.lastGuest(SATURDAY, "2027-06-05T22:40:00.000Z", null);
    await outbox.lastGuest(SATURDAY, null, "2027-06-05T22:40:00.000Z");
    expect(outbox.state().rows).toEqual([]);
    expect(venue.arrived).toEqual([]);
  });

  it("opens the venue's close where the page shows that one, also when a press to close waits here", async () => {
    const outbox = page({ alone: () => Promise.resolve() });
    await outbox.close(SATURDAY);
    await venue.sender.close(SATURDAY.venueId, SATURDAY.day, { key: "00000000-0000-4000-8000-0000000000ff", closedAt: "2027-06-05T22:00:00.000Z" });
    await outbox.reopen(SATURDAY, venue.night(SATURDAY.day).close?.id ?? null);
    expect(outbox.state().rows.map((row) => row.kind)).toEqual(["reopen"]);
    await page().send();
    expect(venue.night(SATURDAY.day).close).toBeNull();
  });

  it("does not bring back by its open form what was taken away here", async () => {
    const outbox = page();
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await until(() => outbox.state().rows.length === 0);
    venue.line = "down";
    await outbox.takeAway(SATURDAY, { itemId: thing(1, "").itemId, from: 1, words: "a gilt chair" });
    const pressed = await outbox.write(SATURDAY, thing(1, "two gilt chairs", { from: 1 }));
    expect(pressed.ok).toBe(false);
    expect(outbox.state().rows.map((row) => row.kind)).toEqual(["remove"]);
  });

  it("gives a time that is corrected before it was sent the moment of the correction", async () => {
    const outbox = page({ alone: () => Promise.resolve() });
    await outbox.lastGuest(SATURDAY, "2027-06-05T22:40:00.000Z", null);
    const first = outbox.state().rows[0]?.at ?? "";
    await aMoment();
    await outbox.lastGuest(SATURDAY, "2027-06-05T22:50:00.000Z", null);
    expect(outbox.state().rows.map((row) => row.kind === "guest" && row.leftAt)).toEqual(["2027-06-05T22:50:00.000Z"]);
    expect(Date.parse(outbox.state().rows[0]?.at ?? "")).toBeGreaterThan(Date.parse(first));
  });

  it("turns a change that was never sent into taking the thing away, from the version it was made from", async () => {
    await page().write(SATURDAY, thing(1, "a gilt chair"));
    await until(() => words().length === 1);
    const kept = page({ alone: () => Promise.resolve() });
    await kept.write(SATURDAY, thing(1, "two gilt chairs", { from: 1 }));
    await kept.takeAway(SATURDAY, thing(1, "two gilt chairs"));
    expect(waiting(kept).waiting).toMatchObject({ things: [], takenAway: [thing(1, "").itemId] });
    await page().send();
    expect(words()).toEqual([]);
  });

  it("asks the venue whether the time that a form was opened on still stands, where that is the one saved", async () => {
    const outbox = page();
    await outbox.lastGuest(SATURDAY, "2027-06-05T22:40:00.000Z", null);
    await outbox.send();
    await outbox.lastGuest(SATURDAY, "2027-06-05T22:40:00.000Z", "2027-06-05T22:40:00.000Z");
    await outbox.send();
    expect(outbox.state().rows).toEqual([]);

    await aColleagueSays("2027-06-05T22:50:00.000Z", "2027-06-05T22:40:00.000Z");
    await outbox.lastGuest(SATURDAY, "2027-06-05T22:40:00.000Z", "2027-06-05T22:40:00.000Z");
    await outbox.send();
    expect(refused(outbox)).toEqual(["NIGHT_CHANGED"]);

    // Changed here and then changed back, before either was sent.
    const kept = page({ alone: () => Promise.resolve() });
    await kept.lastGuest(SUNDAY, "2027-06-06T22:45:00.000Z", "2027-06-06T22:40:00.000Z");
    await kept.lastGuest(SUNDAY, "2027-06-06T22:40:00.000Z", "2027-06-06T22:45:00.000Z");
    expect(waiting(kept, SUNDAY).waiting.lastGuest).toEqual({ leftAt: "2027-06-06T22:40:00.000Z" });
  });

  it("changes a thing from the version its own press made, although the form was opened before that landed", async () => {
    const outbox = page();
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    await outbox.write(SATURDAY, thing(1, "two gilt chairs"));
    await outbox.send();
    expect(venue.night(SATURDAY.day).items.map((item) => [item.words, item.revision])).toEqual([["two gilt chairs", 2]]);
  });
});

describe("whose it is", () => {
  it("keeps nothing for nobody, and says so", async () => {
    signIn(null);
    expect(await page().close(SATURDAY)).toEqual({ ok: false, words: NOBODY_SIGNED_IN });
  });

  it("never sends a colleague's, says whose it is, and sends it when they are back", async () => {
    const outbox = page();
    venue.line = "down";
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.close(SATURDAY);
    await outbox.send();
    venue.line = "up";
    signIn(GRAHAM);
    venue.signedIn = GRAHAM;
    await outbox.write(SATURDAY, thing(2, "a wine glass"));
    await outbox.send();
    expect(venue.arrived).toEqual(["thing a wine glass"]);
    const seen = waiting(outbox, SATURDAY, GRAHAM.id);
    expect(seen.rows).toEqual([]);
    expect(seen.theirs.map((bundle) => [bundle.by.authorName, bundle.waiting.length])).toEqual([["Elaine", 2]]);
    signIn(ELAINE);
    venue.signedIn = ELAINE;
    await outbox.send();
    expect(venue.night(SATURDAY.day).items.map((item) => item.writtenByName)).toEqual(["Graham", "Elaine"]);
    expect(venue.night(SATURDAY.day).close?.closedByName).toBe("Elaine");
  });

  it("stops where another person signs in between a photograph and its thing", async () => {
    const outbox = page();
    venue.nextPhoto(() => { signIn(GRAHAM); });
    await outbox.write(SATURDAY, thing(1, "a gilt chair", { pictures: ["one"] }));
    await outbox.send();
    expect(venue.arrived).toEqual(["photograph"]);
    signIn(ELAINE);
    await outbox.send();
    // Put away once: the picture is not sent again.
    expect(venue.arrived).toEqual(["photograph", "thing a gilt chair"]);
  });

  it("puts away no further photograph of a thing once another person has signed in", async () => {
    const outbox = page();
    venue.nextPhoto(() => { signIn(GRAHAM); });
    await outbox.write(SATURDAY, thing(1, "a gilt chair", { pictures: ["one", "two"] }));
    await outbox.send();
    await aMoment();
    expect(venue.arrived).toEqual(["photograph"]);
    signIn(ELAINE);
    await outbox.send();
    expect(venue.arrived).toEqual(["photograph", "photograph", "thing a gilt chair"]);
  });

  it("puts a colleague's refused press back in the queue for nobody else", async () => {
    const outbox = page();
    venue.next(refusal(409, "NIGHT_FULL"));
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    expect(refused(outbox)).toEqual(["NIGHT_FULL"]);
    signIn(GRAHAM);
    expect((await outbox.again(outbox.state().rows[0]?.id ?? "")).ok).toBe(false);
    expect(refused(outbox)).toEqual(["NIGHT_FULL"]);
  });

  it("gives a press that waits for its turn the name of whoever made it", async () => {
    const outbox = page();
    venue.line = "down";
    const pressed = [outbox.write(SATURDAY, thing(1, "a gilt chair")), outbox.write(SATURDAY, thing(2, "a wine glass"))];
    signIn(GRAHAM);
    await Promise.all(pressed);
    expect(outbox.state().rows.map((row) => row.authorUserId)).toEqual([ELAINE.id, ELAINE.id]);
  });

  it("takes no refusal for an answer that was given to somebody else's sign-in", async () => {
    const outbox = page();
    venue.next(() => { signIn(GRAHAM); throw refusal(403, "NIGHT_ITEM_NOT_YOURS"); });
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    expect(refused(outbox)).toEqual([]);
    signIn(ELAINE);
    await outbox.send();
    expect(words()).toEqual(["a gilt chair"]);
  });
});

describe("photographs", () => {
  const pictured = (): ReturnType<typeof thing> => thing(1, "a gilt chair", { pictures: ["one", "two"] });

  it("does not send a photograph again when it was put away and its thing was not taken", async () => {
    const outbox = page();
    venue.next(refusal(503, "UNAVAILABLE"), refusal(503, "UNAVAILABLE"));
    await outbox.write(SATURDAY, pictured());
    await outbox.send();
    expect(waiting(outbox).rows.map((row) => row.kind === "thing" && row.photos.every((photo) => photo.fileId !== null && photo.picture !== null))).toEqual([true]);
    await outbox.send();
    expect(venue.arrived).toEqual(["photograph", "photograph", "thing a gilt chair"]);
    expect(venue.night(SATURDAY.day).items.map((item) => item.photos.length)).toEqual([2]);
  });

  it("keeps the words with a photograph that could not be stored, says so, and holds the close behind them", async () => {
    const outbox = page();
    const broken = new ApiError(403, "The photograph could not be stored.", NIGHT_PHOTO_NOT_STORED);
    venue.nextPhoto(broken, broken);
    await outbox.write(SATURDAY, pictured());
    await outbox.close(SATURDAY);
    await until(() => outbox.state().holds.size > 0 && outbox.state().sending === null);
    expect(outbox.state().holds.get(nightKey(SATURDAY))).toBe("photograph");
    expect(venue.arrived.filter((one) => one !== "photograph")).toEqual([]);
    expect(waiting(outbox).rows.map((row) => row.kind)).toEqual(["thing", "close"]);
  });

  it("sends it without its photographs when the person says so, and lets the close go", async () => {
    const outbox = page({ sender: { ...venue.sender, uploadPhoto: () => Promise.reject(refusal(503, "UPLOADS_DISABLED")) } });
    await outbox.write(SATURDAY, pictured());
    await outbox.close(SATURDAY);
    await outbox.send();
    const [row] = outbox.state().rows;
    expect(await outbox.withoutPhotographs(row?.id ?? "")).toEqual({ ok: true });
    await outbox.send();
    expect(venue.arrived).toEqual(["thing a gilt chair", "close"]);
    expect(outbox.state().rows).toEqual([]);
  });

  it("uses a photograph that arrives after the page stopped waiting for it", async () => {
    let arrives: (id: string) => void = () => undefined;
    const asked: string[] = [];
    const outbox = page({ sender: { ...venue.sender, uploadPhoto: (venueId, picture, moved) => {
      asked.push("asked");
      return asked.length > 1 ? venue.sender.uploadPhoto(venueId, picture, moved) : new Promise((resolve) => { arrives = resolve; });
    } } });
    await outbox.write(SATURDAY, thing(1, "a gilt chair", { pictures: ["one"] }));
    await until(() => outbox.state().holds.get(nightKey(SATURDAY)) === "photograph");
    const late = await venue.sender.uploadPhoto(SATURDAY.venueId, new Blob(["one"]));
    arrives(late);
    await until(() => outbox.state().rows.every((row) => row.kind !== "thing" || row.photos.every((photo) => photo.fileId === late)));
    await outbox.send();
    expect(venue.night(SATURDAY.day).items.map((item) => item.photos.map((photo) => photo.id))).toEqual([[late]]);
    expect(asked).toHaveLength(1);
  });

  it("sends a photograph that the venue has let go once more by itself, and then asks", async () => {
    const outbox = page();
    venue.next(() => { venue.sweepPhotos(); });
    await outbox.write(SATURDAY, pictured());
    await outbox.send();
    expect(venue.arrived.filter((one) => one === "photograph")).toHaveLength(4);
    expect(venue.night(SATURDAY.day).items.map((item) => item.photos.length)).toEqual([2]);

    venue.next(() => { venue.sweepPhotos(); }, () => { venue.sweepPhotos(); });
    await outbox.write(SATURDAY, thing(2, "a wine glass", { pictures: ["three"] }));
    await outbox.send();
    expect(refused(outbox)).toEqual(["NIGHT_PHOTO_GONE"]);
    const [row] = outbox.state().rows;
    expect(row?.kind === "thing" && row.photos.map((photo) => photo.picture !== null)).toEqual([true]);
    await outbox.withoutPhotographs(row?.id ?? "");
    await outbox.send();
    expect(words()).toEqual(["a gilt chair", "a wine glass"]);
  });

  it("puts away anew what the venue has let go, also when the words are changed before that is done", async () => {
    const outbox = page();
    const one = thing(1, "a gilt chair", { pictures: ["one"] });
    venue.next(() => { venue.sweepPhotos(); });
    venue.nextPhoto("taken", refusal(503, NIGHT_PHOTO_NOT_STORED));
    await outbox.write(SATURDAY, one);
    await until(() => outbox.state().holds.size > 0 && outbox.state().sending === null);
    await outbox.write(SATURDAY, { ...one, words: "two gilt chairs" });
    await outbox.send();
    // The id it had before is not tried again: the venue has nothing under it.
    expect(venue.arrived).toEqual(["photograph", "thing a gilt chair", "photograph", "thing two gilt chairs"]);
    expect(venue.night(SATURDAY.day).items.map((item) => item.photos.length)).toEqual([1]);
  });

  it("puts a photograph away once, also when the page was opened again and the words changed since", async () => {
    const one = thing(1, "a gilt chair", { pictures: ["one", "two"] });
    const first = page();
    venue.nextPhoto("taken", new ApiError(0, "The photograph could not be stored.", NIGHT_PHOTO_NOT_STORED));
    await first.write(SATURDAY, one);
    await until(() => first.state().holds.size > 0 && first.state().sending === null);
    expect(venue.arrived).toEqual(["photograph"]);
    const later = page();
    await later.write(SATURDAY, { ...one, words: "two gilt chairs" });
    await later.send();
    expect(venue.arrived).toEqual(["photograph", "photograph", "thing two gilt chairs"]);
  });

  it("keeps the photographs of a thing that is on its way, whatever is pressed about them then", async () => {
    const outbox = page();
    venue.next(() => { venue.line = "one-way"; });
    await outbox.write(SATURDAY, thing(1, "a gilt chair", { pictures: ["one"] }));
    await outbox.send();
    expect(waiting(outbox).rows.map((row) => row.sent)).toEqual([true]);
    await outbox.withoutPhotographs(outbox.state().rows[0]?.id ?? "");
    venue.line = "up";
    await outbox.send();
    expect(refused(outbox)).toEqual([]);
    expect(venue.night(SATURDAY.day).items.map((item) => [item.words, item.photos.length])).toEqual([["a gilt chair", 1]]);
  });

  it("asks about a photograph that this device can no longer read, and about one the venue will not take", async () => {
    const outbox = page();
    const lost = Object.assign(new Blob(["one"], { type: "image/jpeg" }), { arrayBuffer: () => Promise.reject(new Error("gone")) });
    await outbox.write(SATURDAY, { ...thing(1, "a gilt chair"), photos: [newNightPhoto(lost)] });
    venue.nextPhoto(refusal(400, "VALIDATION_ERROR"));
    await outbox.write(SATURDAY, thing(2, "a wine glass", { pictures: ["two"] }));
    await outbox.send();
    expect(refused(outbox)).toEqual(["PHOTO_UNREADABLE", "PHOTO_NOT_TAKEN"]);
    expect(venue.arrived).toEqual([]);
  });

  it("keeps the photographs that the venue has with a thing that is changed, and sends only the new one", async () => {
    const outbox = page();
    await outbox.write(SATURDAY, pictured());
    await outbox.send();
    const [item] = venue.night(SATURDAY.day).items;
    const more = newNightPhoto(new Blob(["three"], { type: "image/jpeg" }));
    await outbox.write(SATURDAY, { ...thing(1, "two gilt chairs", { from: 1 }), photos: [...venuePhotos(item?.photos ?? []), more] });
    await outbox.send();
    expect(venue.arrived.filter((one) => one === "photograph")).toHaveLength(3);
    expect(venue.night(SATURDAY.day).items.map((one) => [one.words, one.photos.length])).toEqual([["two gilt chairs", 3]]);

    // One that cannot be stored is left out at the person's word, and the venue's own stay with the thing.
    const broken = new ApiError(0, "The photograph could not be stored.", NIGHT_PHOTO_NOT_STORED);
    venue.nextPhoto(broken, broken);
    const now = venue.night(SATURDAY.day).items[0]?.photos ?? [];
    await outbox.write(SATURDAY, { ...thing(1, "three gilt chairs", { from: 2 }), photos: [...venuePhotos(now), newNightPhoto(new Blob(["four"]))] });
    await until(() => outbox.state().holds.size > 0 && outbox.state().sending === null);
    await outbox.withoutPhotographs(outbox.state().rows[0]?.id ?? "");
    await outbox.send();
    expect(venue.night(SATURDAY.day).items.map((one) => [one.words, one.photos.length])).toEqual([["three gilt chairs", 3]]);
  });

  it("sends none with a thing that was used", async () => {
    const outbox = page();
    await outbox.write(SATURDAY, { ...pictured(), kind: "used" });
    await outbox.send();
    expect(venue.arrived).toEqual(["thing a gilt chair"]);
  });
});

describe("what the venue does not take", () => {
  it.each<readonly [string, number, string, string]>([
    ["a sign-in that has run out", 401, "UNAUTHORIZED", "signed-out"],
    ["a sign-in that may not", 403, "FORBIDDEN", "not-allowed"],
    ["too many at once", 429, "RATE_LIMITED", "too-many"],
    ["a venue that is down", 502, "BAD_GATEWAY", "venue"],
    ["a venue whose routes are not there", 404, "NOT_FOUND", "venue"],
  ])("leaves the press where it is for %s", async (_name, status, code, hold) => {
    const outbox = page();
    venue.next(refusal(status, code), refusal(status, code));
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.close(SATURDAY);
    await until(() => outbox.state().holds.size > 0 && outbox.state().sending === null);
    expect(outbox.state().holds.get(nightKey(SATURDAY))).toBe(hold);
    expect(refused(outbox)).toEqual([]);
    expect(waiting(outbox).rows).toHaveLength(2);
    await outbox.send();
    expect(venue.night(SATURDAY.day).close).not.toBeNull();
  });

  it("sets aside what is not this person's to change, and does not take that for a sign-in that may nothing", async () => {
    const outbox = page();
    venue.next(refusal(403, "NIGHT_ITEM_NOT_YOURS"));
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    expect(refused(outbox)).toEqual(["NIGHT_ITEM_NOT_YOURS"]);
    expect(outbox.state().holds.size).toBe(0);
  });

  it("is done with taking away what the venue no longer has", async () => {
    const outbox = page();
    await outbox.takeAway(SATURDAY, { itemId: thing(1, "").itemId, from: 1, words: "a gilt chair" });
    await outbox.send();
    expect(venue.arrived).toEqual(["remove"]);
    expect(outbox.state().rows).toEqual([]);
  });

  it("does not write over what a colleague made of it in the moment that it arrived", async () => {
    const answered = { once: false };
    const outbox = page({ sender: { ...venue.sender, writeItem: async (...asked) => {
      const night = await venue.sender.writeItem(...asked);
      if (answered.once) return night;
      answered.once = true;
      await aColleagueChanges("a chair, by the stairs");
      return venue.night(SATURDAY.day);
    } } });
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await until(() => outbox.state().rows.length === 0);
    // The form is still open as it was on a new thing: nobody has read the colleague's words in it.
    await outbox.write(SATURDAY, thing(1, "two gilt chairs"));
    await outbox.send();
    expect(refused(outbox)).toEqual(["NIGHT_ITEM_CHANGED"]);
    expect(words()).toEqual(["a chair, by the stairs"]);
  });

  it("keeps the moment of a press that was refused, also when it is corrected later", async () => {
    const outbox = page();
    venue.next(refusal(409, "NIGHT_FULL"));
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    const [row] = outbox.state().rows;
    await aMoment();
    await outbox.again(row?.id ?? "");
    await outbox.send();
    expect(venue.night(SATURDAY.day).items.map((item) => item.writtenAt)).toEqual([row?.at]);
  });

  it("tries no other night once the sign-in has run out, and says so of each", async () => {
    const outbox = page();
    venue.line = "down";
    await outbox.close(SATURDAY);
    await outbox.close(SUNDAY);
    await outbox.send();
    venue.line = "up";
    venue.next(refusal(401, "UNAUTHORIZED"));
    await outbox.send();
    expect(venue.arrived).toEqual([]);
    expect([...outbox.state().holds]).toEqual([[nightKey(SATURDAY), "signed-out"], [nightKey(SUNDAY), "signed-out"]]);
  });

  it("sets aside a thing that a colleague changed, whole, and puts theirs in its place only from the version that was read", async () => {
    const outbox = page();
    const heard: (string | null)[] = [];
    outbox.onNight((ref, night) => { heard.push(`${ref.day} ${night === null ? "read again" : String(night.items.length)}`); });
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    await venue.sender.writeItem(SATURDAY.venueId, SATURDAY.day, thing(1, "").itemId, { kind: "damage", words: "a chair, by the stairs", quantity: null, bookingId: null, spaceId: null, photoIds: [], writtenAt: "2027-06-05T22:00:00.000Z", revision: 1 });
    await outbox.write(SATURDAY, thing(1, "two gilt chairs", { from: 1, pictures: ["one"] }));
    await outbox.send();
    const [row] = outbox.state().rows;
    expect(row?.kind === "thing" && [row.refused?.code, row.thing.words, row.photos.length]).toEqual(["NIGHT_ITEM_CHANGED", "two gilt chairs", 1]);
    expect(words()).toEqual(["a chair, by the stairs"]);
    expect(waiting(outbox).waiting.things).toEqual([]);
    expect(waiting(outbox).refused).toHaveLength(1);
    expect(heard).toEqual(["2027-06-05 1", "2027-06-05 read again"]);
    await outbox.again(row?.id ?? "", { revision: 2 });
    await outbox.send();
    expect(words()).toEqual(["two gilt chairs"]);
    expect(outbox.state().rows).toEqual([]);
  });

  it("writes a thing that was taken away meanwhile as a new one, with the photographs of this device", async () => {
    const outbox = page();
    await outbox.write(SATURDAY, thing(1, "a gilt chair", { pictures: ["old"] }));
    await outbox.send();
    const old = venuePhotos(venue.night(SATURDAY.day).items[0]?.photos ?? []);
    await venue.sender.removeItem(SATURDAY.venueId, SATURDAY.day, thing(1, "").itemId, { revision: 1, removedAt: "2027-06-05T22:00:00.000Z" });
    const changed = thing(1, "two gilt chairs", { from: 1, pictures: ["one"] });
    await outbox.write(SATURDAY, { ...changed, photos: [...old, ...changed.photos] });
    await outbox.send();
    expect(refused(outbox)).toEqual(["NIGHT_ITEM_REMOVED"]);
    const row = outbox.state().rows[0]?.id ?? "";
    await Promise.all([outbox.asNew(row), outbox.asNew(row)]);
    await outbox.send();
    expect(venue.night(SATURDAY.day).items.map((item) => [item.words, item.photos.length, item.id === thing(1, "").itemId])).toEqual([["two gilt chairs", 1, false]]);
    expect(outbox.state().rows).toEqual([]);
  });

  it.each([
    { stands: "still waits here", sent: [false] },
    { stands: "is on its way", sent: [true] },
    { stands: "is with the venue", sent: [] },
  ])("takes a correction to a thing that was sent again without its photograph meanwhile, and $stands", async ({ sent }) => {
    const going = { on: true };
    const outbox = page({ alone: (work) => (going.on ? work() : Promise.resolve()) });
    venue.nextPhoto(refusal(400, "VALIDATION_ERROR"));
    await outbox.write(SATURDAY, thing(1, "a gilt chair", { pictures: ["one"] }));
    await outbox.send();
    expect(refused(outbox)).toEqual(["PHOTO_NOT_TAKEN"]);
    const row = outbox.state().rows[0]?.id ?? "";
    going.on = sent[0] !== false;
    if (sent[0] === true) venue.line = "down";
    await outbox.withoutPhotographs(row);
    await outbox.send();
    expect(outbox.state().rows.map((one) => one.sent)).toEqual(sent);

    const { itemId: _itemId, from: _from, photos, ...corrected } = thing(1, "two gilt chairs", { pictures: ["two"] });
    expect(await outbox.again(row, { thing: corrected, photos })).toEqual({ ok: true });
    going.on = true;
    venue.line = "up";
    await outbox.send();
    expect(venue.night(SATURDAY.day).items.map((item) => [item.words, item.photos.length])).toEqual([["two gilt chairs", 1]]);
    expect(outbox.state().rows).toEqual([]);
  });

  it("chooses between two times for the last guest, and lets a later press take the place of a refused one", async () => {
    const outbox = page();
    await venue.sender.lastGuest(SATURDAY.venueId, SATURDAY.day, { leftAt: "2027-06-05T22:30:00.000Z", was: null, writtenAt: "2027-06-05T22:30:00.000Z" });
    await outbox.lastGuest(SATURDAY, "2027-06-05T22:40:00.000Z", null);
    await outbox.send();
    expect(refused(outbox)).toEqual(["NIGHT_CHANGED"]);
    await outbox.again(outbox.state().rows[0]?.id ?? "", { was: "2027-06-05T22:30:00.000Z" });
    await outbox.send();
    expect(venue.night(SATURDAY.day).lastGuest?.leftAt).toBe("2027-06-05T22:40:00.000Z");

    await outbox.lastGuest(SATURDAY, "2027-06-05T22:50:00.000Z", null);
    await outbox.send();
    expect(refused(outbox)).toEqual(["NIGHT_CHANGED"]);
    await outbox.lastGuest(SATURDAY, "2027-06-05T22:55:00.000Z", "2027-06-05T22:40:00.000Z");
    await outbox.send();
    expect(venue.night(SATURDAY.day).lastGuest?.leftAt).toBe("2027-06-05T22:55:00.000Z");
    expect(outbox.state().rows).toEqual([]);
  });

  it("does not close a night that was opened again since, and closes it on a new press", async () => {
    const outbox = page();
    venue.line = "down";
    await outbox.close(SATURDAY);
    await outbox.send();
    await aMoment();
    // After that press a colleague closes the night, and opens it again.
    venue.line = "up";
    venue.signedIn = GRAHAM;
    await venue.sender.close(SATURDAY.venueId, SATURDAY.day, { key: COLLEAGUES_CLOSE, closedAt: new Date().toISOString() });
    await venue.sender.reopen(SATURDAY.venueId, SATURDAY.day, { closeId: venue.night(SATURDAY.day).close?.id ?? "", reopenedAt: new Date().toISOString() });
    venue.signedIn = ELAINE;
    await outbox.send();
    expect(refused(outbox)).toEqual(["NIGHT_REOPENED_SINCE"]);
    expect(venue.night(SATURDAY.day).close).toBeNull();
    await aMoment();
    await outbox.close(SATURDAY);
    await outbox.send();
    expect(venue.night(SATURDAY.day).close?.closedByName).toBe("Elaine");
    // The new press answers for the refused one.
    expect(outbox.state().rows).toEqual([]);
  });

  it("sends a press from a clock that ran ahead with a moment that is not to come", async () => {
    const ahead = new Date(Date.now() + 3_600_000).toISOString();
    const store = withBackend<NightRow>(device);
    await store.put("a", {
      id: "a", kind: "close", authorUserId: ELAINE.id, venueId: ELAINE.venueId, day: SATURDAY.day, at: ahead, order: ahead, sent: true, follows: null, version: 3,
      refused: { code: "NIGHT_CLOCK_AHEAD", message: "", at: ahead },
    });
    const outbox = page({ store });
    await outbox.send();
    expect(venue.arrived).toEqual([]);
    await outbox.again("a");
    await outbox.send();
    expect((venue.night(SATURDAY.day).close?.closedAt ?? ahead) <= new Date().toISOString()).toBe(true);
  });

  it("answers for what was pressed last where the one before it is refused", async () => {
    const outbox = page();
    venue.line = "down";
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.lastGuest(SATURDAY, "2027-06-05T22:40:00.000Z", null);
    await outbox.send();
    // The first has been on its way, and this device does not know what became of it.
    await outbox.write(SATURDAY, thing(1, "two gilt chairs"));
    venue.line = "up";
    venue.next(refusal(409, "NIGHT_FULL"), "taken", refusal(409, "NIGHT_FULL"));
    await outbox.send();
    expect(venue.arrived).toEqual(["guest 22:40"]);
    expect(outbox.state().rows.map((row) => row.kind === "thing" && [row.thing.words, row.revision, row.refused?.code])).toEqual([["two gilt chairs", null, "NIGHT_FULL"]]);
  });

  it("does not take away in silence a new thing that comes back changed as the person presses", async () => {
    const outbox = page();
    venue.line = "one-way";
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    venue.line = "up";
    await aColleagueChanges("a gilt chair, two legs");
    await outbox.send();
    expect(refused(outbox)).toEqual(["NIGHT_ITEM_CHANGED"]);
    // The page that was pressed on still had it as waiting.
    await outbox.takeAway(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    expect(words()).toEqual(["a gilt chair, two legs"]);
    expect(outbox.state().rows.map((row) => [row.kind, row.refused?.code])).toEqual([["remove", "NIGHT_ITEM_CHANGED"]]);
  });

  it.each([
    { when: "after it came back", early: false },
    { when: "while it waited", early: true },
  ])("does not take away in silence a new thing that was changed there, and changed again here $when", async ({ early }) => {
    const outbox = page();
    /** It gets a photograph too, which the store does not take: so this change stays unsent. */
    const changedAgain = async (): Promise<void> => { await outbox.write(SATURDAY, thing(1, "a gilt chair, one leg", { pictures: ["one"] })); };
    venue.nextPhoto(...Array.from({ length: 9 }, () => refusal(503, NIGHT_PHOTO_NOT_STORED)));
    venue.line = "one-way";
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    if (early) await changedAgain();
    venue.line = "up";
    await aColleagueChanges("a gilt chair, two legs");
    await outbox.send();
    if (!early) await changedAgain();
    await outbox.send();
    expect(outbox.state().rows.map((row) => row.kind === "thing" && [row.thing.words, row.sent, row.refused])).toEqual([["a gilt chair, one leg", false, null]]);
    await outbox.takeAway(SATURDAY, thing(1, "a gilt chair, one leg"));
    await outbox.send();
    expect(words()).toEqual(["a gilt chair, two legs"]);
    expect(outbox.state().rows.map((row) => [row.kind, row.refused?.code])).toEqual([["remove", "NIGHT_ITEM_CHANGED"]]);
  });

  it("forgets a thing taken away, and a close opened again, that the venue never took", async () => {
    const outbox = page();
    venue.line = "down";
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    await outbox.takeAway(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    venue.line = "up";
    venue.next(refusal(409, "NIGHT_OVER"));
    await outbox.send();
    expect(venue.arrived).toEqual([]);
    expect(outbox.state().rows).toEqual([]);

    venue.line = "down";
    await outbox.close(SATURDAY);
    await outbox.send();
    await outbox.reopen(SATURDAY, null);
    await outbox.send();
    expect(waiting(outbox).rows.map((row) => row.kind)).toEqual(["close", "reopen"]);
    venue.line = "up";
    venue.signedIn = GRAHAM;
    await venue.sender.close(SATURDAY.venueId, SATURDAY.day, { key: COLLEAGUES_CLOSE, closedAt: new Date().toISOString() });
    venue.signedIn = ELAINE;
    venue.next(refusal(409, "NIGHT_OVER"));
    await outbox.send();
    expect(outbox.state().rows).toEqual([]);
    // The one close that arrived is the colleague's, and nobody asked for it to be opened in the place of the refused one.
    expect(venue.arrived).toEqual(["close"]);
    expect(venue.night(SATURDAY.day).close?.closedByName).toBe("Graham");
  });
});

describe("a second tab", () => {
  it("sends each press once more at the most, and the venue has it once", async () => {
    const [one, two] = [page(), page()];
    venue.line = "down";
    await one.write(SATURDAY, thing(1, "a gilt chair"));
    await one.close(SATURDAY);
    await Promise.all([one.send(), two.send()]);
    venue.line = "up";
    await Promise.all([one.send(), two.send()]);
    expect(venue.night(SATURDAY.day).items.map((item) => item.revision)).toEqual([1]);
    expect(venue.night(SATURDAY.day).close).not.toBeNull();
    await Promise.all([one.send(), two.send()]);
    expect([one.state().rows, two.state().rows]).toEqual([[], []]);
    // Once from each tab, however often either looks.
    const times = (press: string): number => venue.arrived.filter((arrived) => arrived === press).length;
    expect(times("thing a gilt chair")).toBeLessThanOrEqual(2);
    expect(times("close")).toBeLessThanOrEqual(2);
    expect(new Set(venue.arrived)).toEqual(new Set(["thing a gilt chair", "close"]));
  });

  it("puts a change behind a thing that the other tab has just sent, rather than into it", async () => {
    const [one, two] = [page({ alone: () => Promise.resolve() }), page()];
    await one.write(SATURDAY, thing(1, "a gilt chair"));
    venue.line = "one-way";
    await two.send();
    // As this tab last saw it, it had never been sent.
    expect(one.state().rows.map((row) => row.sent)).toEqual([false]);
    await one.write(SATURDAY, thing(1, "two gilt chairs"));
    expect(one.state().rows.map((row) => row.kind === "thing" && [row.thing.words, row.sent])).toEqual([["a gilt chair", true], ["two gilt chairs", false]]);
    venue.line = "up";
    await two.send();
    expect(venue.night(SATURDAY.day).items.map((item) => [item.words, item.revision])).toEqual([["two gilt chairs", 2]]);
  });

  it("takes away a thing that the other tab has sent and settled in the meantime", async () => {
    const [one, two] = [page({ alone: () => Promise.resolve() }), page()];
    await one.write(SATURDAY, thing(1, "a gilt chair"));
    await two.send();
    expect(words()).toEqual(["a gilt chair"]);
    await one.takeAway(SATURDAY, thing(1, "a gilt chair"));
    await two.send();
    expect(words()).toEqual([]);
  });

  it("takes away a thing that the other tab settles in that very moment", async () => {
    // This tab's own look at the device tells it nothing: it goes by what it last knew.
    const blind = withBackend<NightRow>({ ...device, list: () => Promise.reject(new Error("no")) });
    const [one, two] = [page({ alone: () => Promise.resolve(), store: blind }), page()];
    await one.write(SATURDAY, thing(1, "a gilt chair"));
    await two.send();
    expect(one.state().rows).toHaveLength(1);
    await one.takeAway(SATURDAY, thing(1, "a gilt chair"));
    await two.send();
    expect(words()).toEqual([]);
  });

  it("takes away a thing whose change the other tab settles in that very moment", async () => {
    const two = page();
    await two.write(SATURDAY, thing(1, "a gilt chair"));
    await two.send();
    venue.line = "one-way";
    await two.write(SATURDAY, thing(1, "two gilt chairs", { from: 1 }));
    await two.send();
    const held = { silent: false };
    const one = page({ alone: () => Promise.resolve(), store: withBackend<NightRow>({ ...device, list: () => (held.silent ? Promise.reject(new Error("no")) : device.list()) }) });
    // Any press looks at the device first: this tab knows from then on that the change is on its way.
    await one.close(SUNDAY);
    expect(waiting(one).rows.map((row) => row.sent)).toEqual([true]);
    held.silent = true;
    venue.line = "up";
    await two.send();
    await one.takeAway(SATURDAY, { itemId: thing(1, "").itemId, from: 1, words: "two gilt chairs" });
    await two.send();
    expect(refused(two)).toEqual([]);
    expect(words()).toEqual([]);
  });

  it("takes away a refused thing that the other tab sends again in that very moment", async () => {
    const two = page();
    venue.next(refusal(409, "NIGHT_FULL"));
    await two.write(SATURDAY, thing(1, "a gilt chair"));
    await two.send();
    const held = { silent: false };
    const one = page({ alone: () => Promise.resolve(), store: withBackend<NightRow>({ ...device, list: () => (held.silent ? Promise.reject(new Error("no")) : device.list()) }) });
    // Any press looks at the device first: this tab knows of the refusal from then on.
    await one.close(SUNDAY);
    expect(refused(one)).toEqual(["NIGHT_FULL"]);
    held.silent = true;
    await two.again(two.state().rows[0]?.id ?? "");
    await two.send();
    expect(words()).toEqual(["a gilt chair"]);
    await one.takeAway(SATURDAY, thing(1, "a gilt chair"));
    await two.send();
    expect(words()).toEqual([]);
  });

  it("changes a thing that the other tab has sent since the form was opened on it", async () => {
    const [one, two] = [page({ alone: () => Promise.resolve() }), page()];
    await one.write(SATURDAY, thing(1, "a gilt chair"));
    await two.send();
    await one.write(SATURDAY, thing(1, "two gilt chairs"));
    await two.send();
    expect(venue.night(SATURDAY.day).items.map((item) => [item.words, item.revision])).toEqual([["two gilt chairs", 2]]);
    expect(two.state().rows).toEqual([]);
  });

  it("opens again a close that the other tab has settled, by asking which it was", async () => {
    const [one, two] = [page({ alone: () => Promise.resolve() }), page()];
    await one.close(SATURDAY);
    await two.send();
    await one.reopen(SATURDAY, null);
    await two.send();
    expect(venue.arrived).toEqual(["close", "read", "reopen"]);
    expect(venue.night(SATURDAY.day).close).toBeNull();
    // Pressed once more on a night that stands open, it asks, and that is all.
    await one.reopen(SATURDAY, null);
    await two.send();
    expect(venue.arrived).toEqual(["close", "read", "reopen", "read"]);
    expect(two.state().rows).toEqual([]);
  });

  it("goes on by itself where the browser gives no lock, and waits its turn where it does", async () => {
    vi.stubGlobal("navigator", { locks: { request: () => Promise.reject(new Error("dropped")) } });
    const outbox = createNightOutbox({ store: withBackend<NightRow>(device), sender: venue.sender });
    await outbox.close(SATURDAY);
    await outbox.send();
    expect(venue.night(SATURDAY.day).close).not.toBeNull();

    let open: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { open = resolve; });
    vi.stubGlobal("navigator", { locks: { request: async (_name: string, _how: unknown, work: () => Promise<void>) => { await held; await work(); } } });
    await outbox.write(SUNDAY, thing(1, "a gilt chair"));
    const sent = outbox.send();
    await aMoment();
    expect(venue.arrived).toEqual(["close"]);
    open();
    await sent;
    expect(words(SUNDAY.day)).toEqual(["a gilt chair"]);
  });
});

describe("the night the board has left", () => {
  it("stays the press's own, is said beside the new one, and is what it is sent to", async () => {
    const outbox = page();
    venue.line = "down";
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.close(SATURDAY);
    await outbox.send();
    const seen = waiting(outbox, SUNDAY);
    expect(seen.rows).toEqual([]);
    expect(seen.waiting.closedAt).toBeNull();
    expect(seen.otherNights.map((bundle) => [bundle.mine, bundle.day, bundle.waiting.length])).toEqual([[true, SATURDAY.day, 2]]);
    venue.line = "up";
    await outbox.close(SUNDAY);
    await outbox.send();
    expect([venue.night(SATURDAY.day).items.length, venue.night(SUNDAY.day).items.length]).toEqual([1, 0]);
    expect([venue.night(SATURDAY.day).close, venue.night(SUNDAY.day).close].every((close) => close !== null)).toBe(true);
  });
});

describe("what a device keeps", () => {
  it("sends from the page where nothing outlasts it, and says which presses would go with it", async () => {
    const outbox = page({ store: withBackend<NightRow>(device, false) });
    venue.line = "down";
    await outbox.write(SATURDAY, thing(1, "a gilt chair", { pictures: ["one"] }));
    await outbox.close(SATURDAY);
    await outbox.send();
    expect(outbox.state()).toMatchObject({ device: "keeps-nothing" });
    expect(outbox.state().onlyHere.size).toBe(2);
    venue.line = "up";
    await outbox.send();
    expect(venue.arrived).toEqual(["photograph", "thing a gilt chair", "close"]);
    expect(outbox.state().rows).toEqual([]);
  });

  it("keeps the order between what a full device holds and what it would not take", async () => {
    let full = false;
    const store = withBackend<NightRow>({
      ...device,
      put: (key, value) => (full ? Promise.reject(new DOMException("full", "QuotaExceededError")) : device.put(key, value)),
      putUnless: (key, value, guardKey, refuse) => (full ? Promise.reject(new DOMException("full", "QuotaExceededError")) : device.putUnless?.(key, value, guardKey, refuse) ?? Promise.resolve(false)),
    });
    const outbox = page({ store });
    venue.line = "down";
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    full = true;
    await outbox.write(SATURDAY, thing(2, "a wine glass", { pictures: ["one"] }));
    await outbox.write(SATURDAY, thing(2, "two wine glasses"));
    await outbox.close(SATURDAY);
    expect(outbox.state().device).toBe("could-not-keep");
    expect(outbox.state().onlyHere.size).toBe(2);
    venue.line = "up";
    await outbox.send();
    expect(venue.arrived).toEqual(["thing a gilt chair", "thing two wine glasses", "close"]);
    expect(outbox.state()).toMatchObject({ rows: [], device: "keeps" });
  });

  it("does not take a press off the page while the device still has it", async () => {
    const outbox = page({ store: withBackend<NightRow>({ ...device, deleteIf: () => Promise.reject(new Error("no")) }) });
    venue.next(refusal(409, "NIGHT_OVER"));
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await outbox.send();
    expect(await outbox.remove(outbox.state().rows[0]?.id ?? "")).toMatchObject({ ok: false });
    expect(outbox.state().rows).toHaveLength(1);
  });

  it("lets a colleague's press be taken off only after a day, and one's own only once it was refused", async () => {
    const row = (id: string, author: string, hoursAgo: number): NightRow => {
      const at = new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
      return { id, kind: "close", authorUserId: author, venueId: ELAINE.venueId, day: SATURDAY.day, at, order: at, sent: false, follows: null, refused: null, version: 0 };
    };
    const store = withBackend<NightRow>(device);
    for (const one of [row("new", GRAHAM.id, 2), row("old", GRAHAM.id, 30), row("mine", ELAINE.id, 30)]) await store.put(one.id, one);
    venue.line = "down";
    const outbox = page({ store });
    await outbox.send();
    expect([await outbox.remove("new"), await outbox.remove("old"), await outbox.remove("mine")].map((done) => done.ok)).toEqual([false, true, false]);
    expect(outbox.state().rows.map((one) => one.id).sort()).toEqual(["mine", "new"]);
  });
});

describe("while something is on screen", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("sends what waits when it opens, when the line comes back, by itself every half minute, and when its author signs in", async () => {
    vi.useFakeTimers();
    await page({ alone: () => Promise.resolve() }).write(SATURDAY, thing(1, "a gilt chair"));
    const outbox = page();
    const stop = outbox.watch();
    const stopTwo = outbox.watch();
    await vi.advanceTimersByTimeAsync(100);
    expect(words()).toEqual(["a gilt chair"]);

    venue.line = "down";
    await outbox.write(SATURDAY, thing(2, "a wine glass"));
    await vi.advanceTimersByTimeAsync(100);
    venue.line = "up";
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(100);
    expect(words()).toEqual(["a gilt chair", "a wine glass"]);

    venue.line = "down";
    await outbox.write(SATURDAY, thing(3, "a table leg"));
    await vi.advanceTimersByTimeAsync(100);
    venue.line = "up";
    stopTwo();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(words()).toHaveLength(3);

    venue.line = "down";
    await outbox.close(SATURDAY);
    await vi.advanceTimersByTimeAsync(100);
    signIn(GRAHAM);
    venue.line = "up";
    await vi.advanceTimersByTimeAsync(31_000);
    expect(venue.night(SATURDAY.day).close).toBeNull();
    expect(outbox.state().holds.size).toBe(0);
    signIn(ELAINE);
    // What stood in the way before is not said again until it is tried again.
    expect(outbox.state().holds.size).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(venue.night(SATURDAY.day).close).not.toBeNull();

    stop();
    venue.line = "down";
    await outbox.write(SATURDAY, thing(4, "a door handle"));
    await vi.advanceTimersByTimeAsync(100);
    venue.line = "up";
    await vi.advanceTimersByTimeAsync(120_000);
    expect(words()).toHaveLength(3);
  });

  it("sends what waits when somebody comes back to the page", async () => {
    vi.useFakeTimers();
    const outbox = page();
    const stop = outbox.watch();
    venue.line = "down";
    await outbox.write(SATURDAY, thing(1, "a gilt chair"));
    await vi.advanceTimersByTimeAsync(100);
    venue.line = "up";
    await vi.advanceTimersByTimeAsync(100);
    expect(words()).toEqual([]);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(100);
    expect(words()).toEqual(["a gilt chair"]);
    stop();
  });

  it("shows in one tab what was pressed in the other", async () => {
    const channels: { onmessage: (() => void) | null }[] = [];
    vi.stubGlobal("BroadcastChannel", class {
      onmessage: (() => void) | null = null;
      constructor() { channels.push(this); }
      postMessage(): void { for (const other of channels) if (other !== this) other.onmessage?.(); }
      close(): void { channels.splice(channels.indexOf(this), 1); }
    });
    const [one, two] = [page({ alone: () => Promise.resolve() }), page({ alone: () => Promise.resolve() })];
    const stops = [one.watch(), two.watch()];
    let changes = 0;
    two.subscribe(() => { changes += 1; });
    await one.write(SATURDAY, thing(1, "a gilt chair"));
    await until(() => two.state().rows.length === 1);
    expect(changes).toBeGreaterThan(0);
    for (const stop of stops) stop();
    expect(channels).toEqual([]);
  });
});
