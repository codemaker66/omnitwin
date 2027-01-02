import { describe, expect, it, onTestFinished } from "vitest";
import { memoryBackend, withBackend } from "../idb-cache.js";
import { bundleWords, nightOnDevice, nightWorkOf, readNightRows, tellOfThisPage, type NightRow } from "../night-kept.js";

const HALL = "hall";
const TZ = "Europe/London";
const SHOWN = { venueId: HALL, day: "2027-06-06" };
/** 10:00 on Sunday 6 June at the venue. */
const NOW = Date.parse("2027-06-06T09:00:00.000Z");

let made = 0;

type About =
  | { readonly kind: "thing"; readonly itemId: string; readonly words?: string; readonly photos?: number }
  | { readonly kind: "remove"; readonly itemId: string }
  | { readonly kind: "guest"; readonly leftAt: string | null }
  | { readonly kind: "close" }
  | { readonly kind: "reopen" };

function row(about: About, more: { readonly by?: string; readonly venueId?: string; readonly day?: string; readonly at?: string; readonly refused?: boolean } = {}): NightRow {
  made += 1;
  const by = more.by ?? "Elaine";
  const base = {
    id: `row-${String(made)}`, authorUserId: by.toLowerCase(), ...(by === "" ? {} : { authorName: by }), venueId: more.venueId ?? HALL, day: more.day ?? SHOWN.day,
    at: more.at ?? "2027-06-05T23:42:00.000Z", order: String(made).padStart(6, "0"), sent: false, follows: null, version: 0,
    refused: more.refused === true ? { code: "NIGHT_OVER", message: "", at: "2027-06-06T08:00:00.000Z" } : null,
  };
  if (about.kind === "thing") {
    return {
      ...base, kind: "thing", itemId: about.itemId, revision: null, photosAgain: false,
      thing: { kind: "damage", words: about.words ?? "a gilt chair", quantity: null, bookingId: null, spaceId: null },
      photos: Array.from({ length: about.photos ?? 0 }, (_one, index) => ({ id: `p${String(index)}`, picture: null, fileId: null })),
    };
  }
  if (about.kind === "remove") return { ...base, kind: "remove", itemId: about.itemId, revision: 1, words: "a gilt chair" };
  if (about.kind === "guest") return { ...base, kind: "guest", leftAt: about.leftAt, was: null };
  return about.kind === "close" ? { ...base, kind: "close" } : { ...base, kind: "reopen", closeId: null };
}

const seen = (rows: readonly NightRow[], person: string | null = "elaine") => nightOnDevice(rows, SHOWN, person);

describe("what is on this device beside a night", () => {
  it("reads the rows in the order they were pressed, and leaves alone what it does not know", async () => {
    const backend = memoryBackend();
    const store = withBackend<NightRow>(backend);
    const [first, second] = [row({ kind: "close" }), row({ kind: "reopen" })];
    await store.put(second.id, second);
    await store.put(first.id, first);
    await backend.put("other", { storedAt: "", value: { ...first, id: 3 } });
    await backend.put("bare", { storedAt: "", value: "words" });
    await backend.put("newer", { storedAt: "", value: { ...first, id: "row-of-another-kind", kind: "lent" } });
    expect((await readNightRows(store)).map((one) => one.id)).toEqual([first.id, second.id]);
  });

  it("counts once what is on the device and still on this page", async () => {
    const store = withBackend<NightRow>(memoryBackend());
    const [kept, loose] = [row({ kind: "close" }), row({ kind: "reopen" })];
    await store.put(kept.id, kept);
    tellOfThisPage(() => [kept, loose]);
    onTestFinished(() => { tellOfThisPage(() => []); });
    expect(await nightWorkOf("elaine", store)).toEqual({ waiting: 2, refused: 0, onlyHere: { waiting: 2, refused: 0 } });
  });

  it("lays over the night the last thing pressed about each thing, with the moment it was first written", () => {
    const rows = [
      row({ kind: "thing", itemId: "a" }, { at: "2027-06-05T23:10:00.000Z" }), row({ kind: "thing", itemId: "b", photos: 2 }), row({ kind: "guest", leftAt: "2027-06-05T22:40:00.000Z" }),
      row({ kind: "thing", itemId: "a", words: "two gilt chairs" }), row({ kind: "remove", itemId: "c" }), row({ kind: "remove", itemId: "b" }), row({ kind: "guest", leftAt: null }),
      row({ kind: "close" }, { at: "2027-06-06T00:02:00.000Z" }),
    ];
    expect(seen(rows).waiting).toEqual({
      things: [{ id: "a", kind: "damage", words: "two gilt chairs", quantity: null, bookingId: null, spaceId: null, photos: 0, writtenAt: "2027-06-05T23:10:00.000Z" }],
      takenAway: ["c", "b"], lastGuest: { leftAt: null }, closedAt: "2027-06-06T00:02:00.000Z", reopenedAt: null,
    });
  });

  it("says a close taken back here as no close, and one after an opening beside it", () => {
    const [close, reopen, again] = [row({ kind: "close" }), row({ kind: "reopen" }, { at: "2027-06-06T00:10:00.000Z" }), row({ kind: "close" }, { at: "2027-06-06T00:20:00.000Z" })];
    expect(seen([close, reopen]).waiting).toMatchObject({ closedAt: null, reopenedAt: "2027-06-06T00:10:00.000Z" });
    expect(seen([close, reopen, again]).waiting).toMatchObject({ closedAt: "2027-06-06T00:20:00.000Z", reopenedAt: "2027-06-06T00:10:00.000Z" });
  });

  it("parts a person's own from a colleague's, tonight's from another night's, and another venue's from both", () => {
    const rows = [
      row({ kind: "close" }), row({ kind: "thing", itemId: "a" }, { day: "2027-06-05" }), row({ kind: "thing", itemId: "b" }, { by: "Graham" }),
      row({ kind: "close" }, { by: "Graham", day: "2027-06-05" }), row({ kind: "close" }, { by: "Morag", venueId: "elsewhere" }),
      row({ kind: "thing", itemId: "c" }, { day: "2027-06-05", refused: true }), row({ kind: "thing", itemId: "d" }, { refused: true }),
    ];
    const read = seen(rows);
    expect(read.rows.map((one) => one.kind)).toEqual(["close"]);
    expect(read.refused.map((one) => one.kind === "thing" && one.itemId)).toEqual(["d", "c"]);
    expect(read.theirs.map((bundle) => [bundle.by.authorName, bundle.waiting.length])).toEqual([["Graham", 1]]);
    expect(read.otherNights.map((bundle) => [bundle.by.authorName, bundle.mine, bundle.day])).toEqual([["Elaine", true, "2027-06-05"], ["Graham", false, "2027-06-05"]]);
    expect(read.elsewhere).toBe(1);
  });

  it("shows nobody's as one's own while nobody is signed in", () => {
    expect(seen([row({ kind: "close" })], null)).toMatchObject({ rows: [], waiting: { closedAt: null }, theirs: [{ mine: false }] });
  });
});

describe("in words", () => {
  const wordsOf = (rows: readonly NightRow[], person = "graham"): readonly string[] => {
    const read = seen(rows, person);
    return [...read.theirs, ...read.otherNights].map((bundle) => bundleWords(bundle, NOW, TZ));
  };

  it("says a colleague's by name, by what it holds and by which night, and when it goes", () => {
    expect(wordsOf([
      row({ kind: "thing", itemId: "a" }), row({ kind: "thing", itemId: "a", words: "two" }), row({ kind: "thing", itemId: "b" }), row({ kind: "remove", itemId: "c" }),
      row({ kind: "guest", leftAt: null }), row({ kind: "close" }, { at: "2027-06-06T00:02:00.000Z" }),
    ])).toEqual([
      "Elaine saved 2 things, 1 thing taken away, when the last guest left and the close for the night of Sun 6 Jun on this device at 01:02. They are sent when Elaine signs in here.",
    ]);
    expect(wordsOf([row({ kind: "close" }, { by: "", at: "2027-06-04T23:42:00.000Z", day: "2027-06-04" })])).toEqual([
      "A colleague saved the close for the night of Fri 4 Jun on this device yesterday at 00:42. It is sent when they sign in here.",
    ]);
  });

  it("says one's own of another night, which the board no longer shows", () => {
    expect(wordsOf([row({ kind: "thing", itemId: "a" }, { day: "2027-06-05" }), row({ kind: "close" }, { day: "2027-06-05" })], "elaine")).toEqual([
      "What you pressed for the night of Sat 5 Jun waits on this device: 1 thing and the close. They are sent when the connection allows.",
    ]);
  });

  it("says what holds one's own up where that is not the connection", () => {
    const [bundle] = seen([row({ kind: "close" }, { day: "2027-06-05" })], "elaine").otherNights;
    expect(bundle === undefined ? "" : bundleWords(bundle, NOW, TZ, "Your sign-in has run out.")).toBe(
      "What you pressed for the night of Sat 5 Jun waits on this device: the close. Your sign-in has run out.",
    );
  });

  it("says that a colleague's was not taken, and leaves the reason to them", () => {
    expect(wordsOf([row({ kind: "thing", itemId: "a" }, { refused: true })])).toEqual([
      "Elaine saved 1 thing for the night of Sun 6 Jun on this device at 00:42, and the venue did not take it. They read why when they sign in here.",
    ]);
  });
});
