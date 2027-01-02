import { PLAN_GUEST_NO_NEEDS, PlanGuestsSaveRequestSchema, type PlanGuestCard, type PlanGuestNeeds, type PlanGuestSet, type PlanWaitingGuest } from "@omnitwin/types/plan-guests";
import { describe, expect, it } from "vitest";
import { guestTexts, readGuests, type GuestsOf, type GuestTexts } from "../../core/records/guest-cards.js";
import { asOneName } from "../../core/records/guest-merge.js";

// ---------------------------------------------------------------------------
// Studio's two records of a plan's guests, read as the set that the platform
// keeps, and written back from one. The records here are as Studio writes them.
// ---------------------------------------------------------------------------

type Entry = Readonly<Record<string, unknown>>;
const SLOT = "46182ec0-35de-4218-a8dd-000000000100", WHEN = "2026-12-24T12:00:00.000Z", NOW = Date.parse("2026-12-26T09:30:00.000Z");
const id = (kind: number, n: number): string => `${String(kind)}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const table = (n: number): string => id(1, n), seat = (n: number): string => id(2, n), guest = (n: number): string => id(3, n);
/** A six-foot round table, and a Chiavari chair. */
const TABLE = "aec69e97-d577-5931-ba13-8258dbdd9050", CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721";

const NEEDS = { wheelchair: false, diet: "", halal: false, allergy: false, allergens: "" };
const needs = (more: Partial<PlanGuestNeeds>): PlanGuestNeeds => ({ ...PLAN_GUEST_NO_NEEDS, ...more });
const head = { version: 1, planId: SLOT, revision: 4, eventDate: "2027-02-12", updatedAt: WHEN };
const cards = (entries: readonly Entry[], more: Entry = {}): string => JSON.stringify({ ...head, version: entries.some((entry) => "needs" in entry) ? 2 : 1, entries, ...more });
const people = (more: Entry): string => JSON.stringify({ ...head, revision: 7, waiting: [], apart: [], ...more });
const piece = (pieceId: string, assetDefinitionId: string, groupId: string | null, positionX: number): Entry => ({ id: pieceId, assetDefinitionId, groupId, positionX, positionY: 0, positionZ: 0, rotationY: 0 });
/** Two tables pushed together as one group, and the chair at the second. */
const ROOM = JSON.stringify({ rev: 3, when: WHEN, objects: [piece(table(1), TABLE, "g", 0), piece(table(2), TABLE, "g", 3), piece(seat(9), CHAIR, "g", 2.1), piece(seat(8), CHAIR, null, 2)], groups: [] });

const HERE: GuestsOf = { slot: SLOT, room: null, known: null };
const IN_ROOM: GuestsOf = { ...HERE, room: ROOM };
const read = (texts: Partial<GuestTexts>, of: GuestsOf = HERE): PlanGuestSet | "guests-unreadable" => readGuests({ cards: null, people: null, ...texts }, of);
const write = (set: PlanGuestSet, over: Partial<GuestTexts> = {}, of: GuestsOf = HERE): GuestTexts => {
  const texts = guestTexts(set, { cards: null, people: null, ...over }, of, { eventDate: "2027-02-12", now: NOW });
  if (texts === "guests-unreadable") throw new Error("The records could not be read");
  return texts;
};
const held = (text: string | null): Entry => JSON.parse(String(text)) as Entry;

const isla: PlanGuestCard = { tableId: table(1), seatId: seat(1), guestName: "Isla Munro", guestNeeds: needs({}) };
const rory: PlanGuestCard = { tableId: table(1), seatId: seat(2), guestName: "Rory Baird", guestNeeds: needs({ wheelchair: true, chairAway: true, allergy: true, guestAllergens: "Peanuts" }) };
const ewan: PlanWaitingGuest = { id: guest(1), guestName: "Ewan Reid", guestNeeds: needs({ diet: "vegan", child: true }), guestParty: "The Reids", was: { tableId: table(1), seatId: seat(3) } };

describe("Studio's records of its guests, read", () => {
  it("nobody where there is no record", () => {
    expect(read({})).toEqual({ cards: [], waiting: [] });
  });

  it("everybody who has a seat, with what the other record says of their chair and that they are a child", () => {
    const entries = [
      { tableId: table(1), seatId: seat(1), name: "Isla Munro" },
      { tableId: table(1), seatId: seat(2), name: "Rory Baird", needs: { ...NEEDS, wheelchair: true, allergy: true, allergens: "Peanuts" } },
      { tableId: table(1), seatId: seat(3), name: "", needs: { ...NEEDS, diet: "vegetarian", halal: true } },
    ];
    expect(read({ cards: cards(entries), people: people({ chairsAway: [seat(2)], children: [seat(1)] }) })).toEqual({
      cards: [{ ...isla, guestNeeds: needs({ child: true }) }, rory, { tableId: table(1), seatId: seat(3), guestName: "", guestNeeds: needs({ diet: "vegetarian", halal: true }) }], waiting: [],
    });
  });

  it("everybody who waits for a seat, with whom they came with and the seat they had", () => {
    const waiting = [
      { id: guest(1), name: "Ewan Reid", needs: { ...NEEDS, diet: "vegan", child: true }, was: { tableId: table(1), seatId: seat(3) }, party: "The Reids" },
      { id: guest(2), name: "Morag Kerr" },
      { id: guest(3), name: "", needs: { ...NEEDS, wheelchair: true, chairAway: true } },
    ];
    expect(read({ people: people({ waiting }) })).toEqual({
      cards: [], waiting: [ewan, { id: guest(2), guestName: "Morag Kerr", guestNeeds: needs({}), guestParty: "", was: null }, { id: guest(3), guestName: "", guestNeeds: needs({ wheelchair: true, chairAway: true }), guestParty: "", was: null }],
    });
  });

  it("a chair is not away while nobody in a wheelchair has the seat", () => {
    expect(read({ cards: cards([{ tableId: table(1), seatId: seat(1), name: "Isla Munro" }]), people: people({ chairsAway: [seat(1), seat(2)] }) })).toEqual({ cards: [isla], waiting: [] });
  });

  it("a child's place without a name stands at the nearest table that its chair is set with", () => {
    expect(read({ people: people({ children: [seat(9)] }) }, IN_ROOM)).toEqual({ cards: [{ tableId: table(2), seatId: seat(9), guestName: "", guestNeeds: needs({ child: true }) }], waiting: [] });
  });

  it("and where this device's room has no such table yet, at the one the platform has it at: it was not taken away", () => {
    const place: PlanGuestCard = { tableId: table(5), seatId: seat(5), guestName: "", guestNeeds: needs({ child: true }) };
    expect(read({ people: people({ children: [seat(5)] }) }, { ...IN_ROOM, known: { cards: [place], waiting: [] } })).toEqual({ cards: [place], waiting: [] });
    // A chair that stands by itself, or that nobody knows, has no table to name.
    expect(read({ people: people({ children: [seat(5), seat(8)] }) }, IN_ROOM)).toEqual({ cards: [], waiting: [] });
  });

  const entry = { tableId: table(1), seatId: seat(1), name: "Isla Munro" }, waits = { id: guest(1), name: "Ewan Reid" };
  it.each<[string, Partial<GuestTexts>]>([
    ["cards that are no JSON", { cards: "{" }],
    ["cards of a later version", { cards: cards([entry], { version: 3 }) }],
    ["cards of another room", { cards: cards([entry], { planId: id(9, 9) }) }],
    ["cards with something more in them", { cards: cards([entry], { more: 1 }) }],
    ["a card with something more on it", { cards: cards([{ ...entry, more: 1 }]) }],
    ["a card for nobody", { cards: cards([{ ...entry, name: " " }]) }],
    ["two cards at one seat", { cards: cards([entry, { ...entry, name: "Rory Baird" }]) }],
    ["needs that are none", { cards: cards([{ ...entry, needs: NEEDS }]) }],
    ["needs under the version that has none", { cards: cards([{ ...entry, needs: { ...NEEDS, halal: true } }], { version: 1 }) }],
    ["the version with needs, and nobody has any", { cards: cards([entry], { version: 2 }) }],
    ["a need that nobody knows", { cards: cards([{ ...entry, needs: { ...NEEDS, halal: true, kosher: true } }]) }],
    ["a name of more than eighty letters", { cards: cards([{ ...entry, name: "a".repeat(81) }]) }],
    ["cards without the day they were written", { cards: cards([entry], { updatedAt: "yesterday" }) }],
    ["people that are no JSON", { people: "" }],
    ["people of a later version", { people: people({ version: 2 }) }],
    ["a waiting guest with something more", { people: people({ waiting: [{ ...waits, more: 1 }] }) }],
    ["a waiting guest twice", { people: people({ waiting: [waits, waits] }) }],
    ["a waiting guest who is nobody", { people: people({ waiting: [{ ...waits, name: "" }] }) }],
    ["a chair away without a wheelchair, for somebody who waits", { people: people({ waiting: [{ ...waits, needs: { ...NEEDS, halal: true, chairAway: false } }] }) }],
    ["a child's place twice", { people: people({ children: [seat(1), seat(1)] }) }],
  ])("%s are not read, and never written over", (_what, texts) => {
    expect(read(texts)).toBe("guests-unreadable");
    expect(guestTexts({ cards: [isla], waiting: [] }, { cards: null, people: null, ...texts }, HERE, { eventDate: null, now: NOW })).toBe("guests-unreadable");
  });
});

describe("a set of guests, written down for Studio", () => {
  it("as Studio writes it: the cards, and beside them who waits, whose chair is away and who is a child", () => {
    const { cards: at, people: others } = write({ cards: [isla, rory, { tableId: table(2), seatId: seat(4), guestName: "", guestNeeds: needs({ child: true }) }], waiting: [ewan] });
    expect(held(at)).toEqual({
      version: 2, planId: SLOT, revision: 1, eventDate: "2027-02-12", updatedAt: "2026-12-26T09:30:00.000Z",
      entries: [{ tableId: table(1), seatId: seat(1), name: "Isla Munro" }, { tableId: table(1), seatId: seat(2), name: "Rory Baird", needs: { ...NEEDS, wheelchair: true, allergy: true, allergens: "Peanuts" } }],
    });
    expect(held(others)).toEqual({
      version: 1, planId: SLOT, revision: 1, eventDate: "2027-02-12", updatedAt: "2026-12-26T09:30:00.000Z",
      waiting: [{ id: guest(1), name: "Ewan Reid", needs: { ...NEEDS, diet: "vegan", child: true }, was: { tableId: table(1), seatId: seat(3) }, party: "The Reids" }], apart: [], chairsAway: [seat(2)], children: [seat(4)],
    });
  });

  it("nobody: the first record says so, as Studio writes it once a person has taken the last guest away, and the second is not there", () => {
    const { cards: first, people: second } = write({ cards: [], waiting: [] }, { cards: cards([{ tableId: table(1), seatId: seat(1), name: "Isla Munro" }]), people: people({ waiting: [{ id: guest(1), name: "Ewan Reid" }], children: [seat(1)] }) });
    expect([held(first), second]).toEqual([{ version: 1, planId: SLOT, revision: 5, eventDate: "2027-02-12", updatedAt: "2026-12-26T09:30:00.000Z", entries: [] }, null]);
  });

  it("no note of who sits apart goes on naming somebody who was taken away for good, whoever the other one is", () => {
    const over: GuestTexts = { cards: null, people: people({ apart: [["Isla Munro", "Rory Baird"], ["Ewan Reid", "  isla  MUNRO "], ["Ewan Reid", "Rory Baird"]] }) };
    const texts = guestTexts({ cards: [rory], waiting: [ewan] }, over, HERE, { eventDate: null, now: NOW, gone: new Set([asOneName("Isla Munro")]) });
    if (texts === "guests-unreadable") throw new Error("The records could not be read");
    expect(held(texts.people)["apart"]).toEqual([["Ewan Reid", "Rory Baird"]]);
  });

  it("leaves what does not travel where it is: the tables' names, who is kept apart, and a seat that the set does not speak of", () => {
    const over = {
      cards: cards([{ tableId: table(1), seatId: seat(1), name: "Isla Munro" }], { tableNames: [{ tableId: table(1), name: "The bride's table" }] }),
      people: people({ apart: [["Isla Munro", "Rory Baird"]], chairsAway: [seat(1), seat(7)], children: [seat(1), seat(6)] }),
    };
    const { cards: at, people: others } = write({ cards: [], waiting: [] }, over);
    expect(held(at)).toMatchObject({ version: 1, revision: 5, entries: [], tableNames: [{ tableId: table(1), name: "The bride's table" }] });
    expect(held(others)).toMatchObject({ revision: 8, waiting: [], apart: [["Isla Munro", "Rory Baird"]], chairsAway: [seat(7)], children: [seat(6)] });
  });

  it("is read back as it was, whatever it holds: 400 made-up sets, over the records of the one before", () => {
    let number = 20270101;
    const next = (below: number): number => { number = (Math.imul(number, 1103515245) + 12345) >>> 0; return Math.floor((number / 4294967296) * below); };
    const some = (): PlanGuestNeeds => {
      const wheelchair = next(3) === 0, allergy = next(3) === 0;
      return { wheelchair, chairAway: wheelchair && next(2) === 0, diet: (["", "", "vegetarian", "vegan"] as const)[next(4)] ?? "", halal: next(5) === 0, child: next(4) === 0, allergy, guestAllergens: allergy && next(2) === 0 ? "Peanuts, sesame" : "" };
    };
    const name = (): string => ["", "Isla Munro", "Łukasz Żak", "Zoë O'Hara", "Nan"][next(5)] ?? "";
    const isSomebody = ({ guestName, guestNeeds: has }: { readonly guestName: string; readonly guestNeeds: PlanGuestNeeds }): boolean => guestName !== "" || has.wheelchair || has.diet !== "" || has.halal || has.child || has.allergy;
    const bySeat = ({ cards: at, waiting }: PlanGuestSet): PlanGuestSet => ({ cards: [...at].sort((one, other) => one.seatId.localeCompare(other.seatId)), waiting });
    let texts: GuestTexts = { cards: null, people: null }, known: PlanGuestSet | null = null;
    for (let story = 0; story < 400; story += 1) {
      const set: PlanGuestSet = {
        cards: Array.from({ length: next(7) }, (_, n) => ({ tableId: table(next(3)), seatId: seat(n), guestName: name(), guestNeeds: some() })).filter(isSomebody),
        waiting: Array.from({ length: next(4) }, (_, n) => ({ id: guest(n), guestName: name(), guestNeeds: some(), guestParty: next(2) === 0 ? "" : "The Munros", was: next(2) === 0 ? null : { tableId: table(1), seatId: seat(next(9)) } })).filter(isSomebody),
      };
      texts = write(set, texts, { ...HERE, known });
      const back = read(texts, { ...HERE, known: set });
      if (back === "guests-unreadable") throw new Error(`Story ${String(story)} cannot be read`);
      expect(bySeat(back)).toEqual(bySeat(set));
      expect(PlanGuestsSaveRequestSchema.safeParse({ saveId: guest(story), expectedRevision: story, removals: 0, removal: false, noticeVersion: "1", ...back }).success).toBe(true);
      known = set;
    }
  });
});
