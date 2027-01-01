import { PLAN_GUEST_NO_NEEDS, type PlanGuestCard, type PlanGuestNeeds, type PlanGuestSet, type PlanWaitingGuest } from "@omnitwin/types/plan-guests";
import { beforeEach, describe, expect, it } from "vitest";
import { guestTexts, readGuests, type GuestsOf, type GuestTexts } from "../../core/records/guest-cards.js";
import { beside, storageOver } from "./beside.js";

// ---------------------------------------------------------------------------
// The guests' records held to Studio's own store, run as it stands: what the
// bridge writes Studio opens, and what somebody then writes in Studio the
// bridge reads.
// ---------------------------------------------------------------------------

interface Needs { readonly wheelchair: boolean; readonly diet: string; readonly halal: boolean; readonly allergy: boolean; readonly allergens: string; readonly chairAway?: boolean; readonly child?: boolean }
interface Person { readonly id: string; readonly name: string; readonly needs?: Needs; readonly was?: unknown; readonly party?: string }
interface Draft { readonly error: string | null; readonly token: string; readonly groups: string[][]; readonly needs: Needs[][]; readonly tableNames: string[]; readonly waiting: readonly Person[]; readonly apart: readonly (readonly string[])[]; readonly unplaced: readonly unknown[] }
interface Store {
  readonly HALL_PLAN: string;
  readonly cardStorageKey: (plan: string) => string;
  readonly peopleStorageKey: (plan: string) => string;
  readonly readCardDraft: (plan: string, tables: readonly unknown[], more: { readonly people: true }) => Draft;
  readonly saveNamesNow: (plan: string, tables: readonly unknown[], groups: readonly (readonly string[])[], token: string, needs: readonly (readonly Needs[])[], names: readonly string[], current: undefined, people: unknown) => { readonly error: string | null };
}

const kept = new Map<string, string>();
// The store asks for both each time it is called, so they stand for as long as this file runs.
for (const [name, value] of Object.entries({ localStorage: storageOver(kept), location: new URL("https://venue.example/studio/index.html") })) Object.defineProperty(globalThis, name, { value, configurable: true });
const studio = await beside<Store>("studio/nameCardStore.js");
const SLOT = studio.HALL_PLAN, KEYS = { cards: studio.cardStorageKey(SLOT), people: studio.peopleStorageKey(SLOT), room: studio.cardStorageKey(SLOT).replace("cards/", "room/") };

const id = (kind: number, n: number): string => `${String(kind)}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const table = (n: number): string => id(1, n), seat = (n: number): string => id(2, n), guest = (n: number): string => id(3, n);
const CHAIRS = 6, TABLES = 2;
const round = (n: number, of: number): readonly [number, number] => [Math.sin((2 * Math.PI * (n + 0.5)) / of) * 1.2, -Math.cos((2 * Math.PI * (n + 0.5)) / of) * 1.2];
const piece = (pieceId: string, assetDefinitionId: string, groupId: string, [positionX, positionZ]: readonly [number, number]): unknown => ({ id: pieceId, assetDefinitionId, groupId, positionX, positionY: 0, positionZ, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 });
const ROOM = JSON.stringify({ rev: 3, when: "2026-12-24T12:00:00.000Z", groups: [], objects: Array.from({ length: TABLES }, (_, t) => [
  piece(table(t), "aec69e97-d577-5931-ba13-8258dbdd9050", `g${String(t)}`, [t * 4, 0]),
  ...Array.from({ length: CHAIRS }, (__, n) => { const [x, z] = round(n, CHAIRS); return piece(seat(t * CHAIRS + n), "ea8b110e-b4a6-5185-8ee3-932d77508721", `g${String(t)}`, [x + t * 4, z]); }),
]).flat() });
const AT = Array.from({ length: TABLES }, (_, t) => ({ id: table(t), number: t + 1, seats: CHAIRS, seatIds: Array.from({ length: CHAIRS }, (__, n) => seat(t * CHAIRS + n)) }));

const HERE: GuestsOf = { slot: SLOT, room: ROOM, known: null };
const texts = (): GuestTexts => ({ cards: kept.get(KEYS.cards) ?? null, people: kept.get(KEYS.people) ?? null });
function put(set: PlanGuestSet): void {
  const written = guestTexts(set, texts(), HERE, { eventDate: null, now: Date.now() });
  if (written === "guests-unreadable") throw new Error("The records could not be read");
  for (const name of ["cards", "people"] as const) if (written[name] === null) kept.delete(KEYS[name]); else kept.set(KEYS[name], written[name]);
}
const draft = (): Draft => studio.readCardDraft(SLOT, AT, { people: true });
/** As the planner's editor writes: all of it, with what was changed. */
function types(change: (now: { groups: string[][]; needs: Needs[][]; waiting: Person[] }) => void): void {
  const before = draft(), now = { groups: before.groups.map((row) => [...row]), needs: before.needs.map((row) => [...row]), waiting: [...before.waiting] };
  change(now);
  const seats = (has: (needs: Needs) => boolean): readonly string[] => now.needs.flatMap((row, t) => row.flatMap((one, n) => (has(one) ? [seat(t * CHAIRS + n)] : [])));
  const own = ({ wheelchair, diet, halal, allergy, allergens }: Needs): Needs => ({ wheelchair, diet, halal, allergy, allergens });
  const saved = studio.saveNamesNow(SLOT, AT, now.groups, before.token, now.needs.map((row) => row.map(own)), before.tableNames, undefined, {
    waiting: now.waiting, apart: before.apart, chairsAway: seats((one) => one.wheelchair && one.chairAway === true), children: seats((one) => one.child === true),
  });
  expect(saved.error).toBeNull();
}

const needs = (more: Partial<PlanGuestNeeds>): PlanGuestNeeds => ({ ...PLAN_GUEST_NO_NEEDS, ...more });
const card = (n: number, guestName: string, more: Partial<PlanGuestNeeds> = {}): PlanGuestCard => ({ tableId: table(Math.floor(n / CHAIRS)), seatId: seat(n), guestName, guestNeeds: needs(more) });
const waits = (n: number, guestName: string, more: Partial<PlanGuestNeeds> = {}, guestParty = ""): PlanWaitingGuest => ({ id: guest(n), guestName, guestNeeds: needs(more), guestParty, was: null });
const bySeat = ({ cards, waiting }: PlanGuestSet): PlanGuestSet => ({ cards: [...cards].sort((one, other) => one.seatId.localeCompare(other.seatId)), waiting });
const SET: PlanGuestSet = {
  cards: [card(0, "Isla Munro"), card(1, "Rory Baird", { wheelchair: true, chairAway: true, allergy: true, guestAllergens: "Peanuts" }), card(3, "", { diet: "vegetarian" }), card(7, "Nan Reid", { child: true }), card(8, "", { child: true })],
  waiting: [waits(1, "Ewan Reid", { diet: "vegan", child: true }, "The Reids"), waits(2, "Morag Kerr", { wheelchair: true, chairAway: true })],
};

beforeEach(() => {
  kept.clear();
  kept.set(KEYS.room, ROOM);
});

describe("the guests' records and Studio's own store", () => {
  it("opens what the bridge has written, every guest at their seat with what they need", () => {
    put(SET);
    const { error, groups, needs: has, waiting, unplaced } = draft();
    expect(error).toBeNull();
    expect(unplaced).toEqual([]);
    expect(groups).toEqual([["Isla Munro", "Rory Baird", "", "", "", ""], ["", "Nan Reid", "", "", "", ""]]);
    expect(has[0]?.[1]).toEqual({ wheelchair: true, diet: "", halal: false, allergy: true, allergens: "Peanuts", chairAway: true });
    expect([has[0]?.[3]?.diet, has[1]?.[1]?.child, has[1]?.[2]?.child, has[0]?.[0]?.child]).toEqual(["vegetarian", true, true, undefined]);
    expect(waiting.map(({ name, party, needs: one }) => [name, party, one?.child, one?.chairAway])).toEqual([["Ewan Reid", "The Reids", true, undefined], ["Morag Kerr", undefined, undefined, true]]);
  });

  it("writes nothing that the bridge reads otherwise: saved again as it was, it is the same set", () => {
    put(SET);
    types(() => undefined);
    expect(bySeat(readGuests(texts(), HERE) as PlanGuestSet)).toEqual(bySeat(SET));
  });

  it("is read after somebody has gone on in it: a name, a need, a child's place, somebody who waits no longer", () => {
    put(SET);
    types((now) => {
      const [first, second] = now.groups, [one, two] = now.needs;
      if (first === undefined || second === undefined || one === undefined || two === undefined) return;
      first[4] = "  Ewan Reid ";
      one[4] = { ...now.waiting[0]?.needs as Needs };
      now.waiting.splice(0, 1);
      first[0] = "";
      two[5] = { ...two[5] as Needs, child: true };
      one[1] = { ...one[1] as Needs, chairAway: false };
    });
    expect(bySeat(readGuests(texts(), HERE) as PlanGuestSet)).toEqual({
      cards: [card(1, "Rory Baird", { wheelchair: true, allergy: true, guestAllergens: "Peanuts" }), card(3, "", { diet: "vegetarian" }), card(4, "Ewan Reid", { diet: "vegan", child: true }), card(7, "Nan Reid", { child: true }), card(8, "", { child: true }), card(11, "", { child: true })],
      waiting: [waits(2, "Morag Kerr", { wheelchair: true, chairAway: true })],
    });
  });

  it("is emptied by taking everybody off, and the bridge then reads nobody", () => {
    put(SET);
    types((now) => {
      now.groups = now.groups.map((row) => row.map(() => ""));
      now.needs = now.needs.map((row) => row.map(() => ({ wheelchair: false, diet: "", halal: false, allergy: false, allergens: "" })));
      now.waiting = [];
    });
    expect(readGuests(texts(), HERE)).toEqual({ cards: [], waiting: [] });
  });

  it("shows a guest whose seat is not in this room as one to be seated, and loses nobody", () => {
    put({ cards: [card(0, "Isla Munro"), { ...card(0, "Hamish Orr", { halal: true }), tableId: table(7), seatId: seat(70) }], waiting: [] });
    expect(draft().unplaced).toMatchObject([{ name: "Hamish Orr", was: { tableId: table(7), seatId: seat(70) } }]);
  });
});
