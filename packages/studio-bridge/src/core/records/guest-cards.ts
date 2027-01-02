import { DINING_TABLE_ASSET_IDS } from "@omnitwin/types/plan-projection";
import { PLAN_GUEST_LIMITS, PLAN_GUEST_NO_NEEDS, PlanGuestCardSchema, planGuestHasNeeds, PlanWaitingGuestSchema, type PlanGuestCard, type PlanGuestNeeds, type PlanGuestSeat, type PlanGuestSet, type PlanWaitingGuest } from "@omnitwin/types/plan-guests";
import { asOneName } from "./guest-merge.js";
import { isCounter, isFields, parsed, type Fields } from "./studio-texts.js";

// ---------------------------------------------------------------------------
// Studio's two records of a plan's guests, `cards` and `people`, read as the
// set that the platform keeps, and written back from one (contract 7.4).
//
// The first has the name cards at the seats, the second whoever waits for one.
// Two things of a seated guest have no room in the first and stand in the
// second by the seat alone: that the chair is taken away for a wheelchair, and
// that the guest is a child.
//
// What does not travel is put back as it was: the names of tables, which
// guests are to be kept apart, the event's date that Studio reckons its own
// last day from. A record that is not exactly of the kind Studio writes is not
// read, and nothing is written over it: its names are nowhere else.
// ---------------------------------------------------------------------------

/** The exact texts, or null for a record that is not there. */
export interface GuestTexts { readonly cards: string | null; readonly people: string | null }
/** `slot`: Studio's own number for the room (rooms.ts), which every record of its guests carries. `room`: its text, that tells which table a chair stands at. `known`: the guests as the platform has them, as far as this device has heard. */
export interface GuestsOf { readonly slot: string; readonly room: string | null; readonly known: PlanGuestSet | null }

const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu;
const isId = (value: unknown): value is string => typeof value === "string" && ID.test(value);
const isIds = (value: unknown): value is readonly string[] => Array.isArray(value) && value.length <= PLAN_GUEST_LIMITS.cards && value.every(isId) && new Set(value).size === value.length;
const isMoment = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const onlyHas = (fields: Fields, names: readonly string[]): boolean => Object.keys(fields).every((name) => names.includes(name));

interface Kept extends Fields { readonly version: number; readonly revision: number; readonly eventDate: string | null; readonly updatedAt: string }
interface CardsRecord extends Kept { readonly entries: readonly Fields[]; readonly tableNames?: readonly unknown[] }
interface PeopleRecord extends Kept { readonly waiting: readonly Fields[]; readonly apart: readonly unknown[]; readonly chairsAway?: readonly string[]; readonly children?: readonly string[] }

/** What both records begin with. */
function isKept(record: unknown, versions: readonly number[], slot: string): record is Kept {
  return isFields(record) && typeof record["version"] === "number" && versions.includes(record["version"]) && record["planId"] === slot && isCounter(record["revision"])
    && (record["eventDate"] === null || (typeof record["eventDate"] === "string" && DAY.test(record["eventDate"]))) && isMoment(record["updatedAt"]);
}

function cardsIn(text: string, slot: string): CardsRecord | null {
  const record = parsed(text);
  if (!isKept(record, [1, 2], slot) || !onlyHas(record, ["version", "planId", "revision", "eventDate", "updatedAt", "entries", "tableNames"])) return null;
  const { entries, tableNames = [] } = record;
  // The second version is the one in which some guest has needs, and only that one.
  return Array.isArray(entries) && entries.length <= PLAN_GUEST_LIMITS.cards && entries.every(isFields) && Array.isArray(tableNames)
    && (record.version === 2) === entries.some((entry) => "needs" in entry) ? record as CardsRecord : null;
}

function peopleIn(text: string, slot: string): PeopleRecord | null {
  const record = parsed(text);
  if (!isKept(record, [1], slot) || !onlyHas(record, ["version", "planId", "revision", "eventDate", "updatedAt", "waiting", "apart", "chairsAway", "children"])) return null;
  const { waiting, apart, chairsAway = [], children = [] } = record;
  return Array.isArray(waiting) && waiting.length <= PLAN_GUEST_LIMITS.waiting && waiting.every(isFields) && Array.isArray(apart) && isIds(chairsAway) && isIds(children) ? record as PeopleRecord : null;
}

const trimmed = (value: unknown): unknown => (typeof value === "string" ? value.trim() : value);

/** A guest's needs as the platform has them, for the schema to judge. Studio leaves the whole of them out where there are none. */
function needsFrom(stored: unknown, { chairAway, child }: { readonly chairAway: boolean; readonly child: boolean }): unknown {
  if (stored === undefined) return { ...PLAN_GUEST_NO_NEEDS, child };
  if (!isFields(stored)) return stored;
  const { allergens, ...needs } = stored;
  // A chair is only away while somebody in a wheelchair has the seat.
  return { ...needs, guestAllergens: trimmed(allergens), chairAway: chairAway && needs["wheelchair"] === true, child };
}

/** Of somebody who waits, the two stand with their needs, and only where they are so. */
function waitingNeeds(stored: unknown): unknown {
  if (!isFields(stored)) return needsFrom(stored, { chairAway: false, child: false });
  const { chairAway = true, child = true, ...needs } = stored;
  return chairAway === true && child === true ? needsFrom(needs, { chairAway: "chairAway" in stored, child: "child" in stored }) : null;
}

/** The table that each chair of a room stands at: the nearest one that is set with it. */
function tablesOfChairs(room: string | null): (seatId: string) => string | null {
  const record = room === null ? undefined : parsed(room), pieces = isFields(record) && Array.isArray(record["objects"]) ? record["objects"].filter(isFields) : [];
  const at = (piece: Fields): readonly [number, number] => [Number(piece["positionX"]), Number(piece["positionZ"])];
  return (seatId) => {
    const chair = pieces.find((piece) => piece["id"] === seatId), group = chair?.["groupId"];
    if (chair === undefined || typeof group !== "string") return null;
    const [x, z] = at(chair);
    const far = pieces.filter((piece) => piece["groupId"] === group && typeof piece["assetDefinitionId"] === "string" && DINING_TABLE_ASSET_IDS.has(piece["assetDefinitionId"]))
      .map((table) => { const [tx, tz] = at(table); return { id: table["id"], far: Math.hypot(tx - x, tz - z) }; }).sort((one, other) => one.far - other.far);
    return isId(far[0]?.id) ? far[0].id : null;
  };
}

/** Everybody who is written down on this device. "guests-unreadable" for a record that Studio would not read either, or that holds what the platform does not take. */
export function readGuests({ cards, people }: GuestTexts, { slot, room, known }: GuestsOf): PlanGuestSet | "guests-unreadable" {
  const at = cards === null ? null : cardsIn(cards, slot), others = people === null ? null : peopleIn(people, slot);
  if ((cards !== null && at === null) || (people !== null && others === null)) return "guests-unreadable";
  const away = new Set(others?.chairsAway), young = new Set(others?.children), seats = new Set<unknown>();
  const seated: PlanGuestCard[] = [], waiting: PlanWaitingGuest[] = [], ids = new Set<string>();
  for (const entry of at?.entries ?? []) {
    const { tableId, seatId, name, needs, ...more } = entry;
    const card = PlanGuestCardSchema.safeParse({ tableId, seatId, guestName: trimmed(name), guestNeeds: needsFrom(needs, { chairAway: away.has(String(seatId)), child: young.has(String(seatId)) }) });
    if (!card.success || seats.has(seatId) || Object.keys(more).length > 0 || (needs !== undefined && !hasCardNeeds(card.data.guestNeeds))) return "guests-unreadable";
    seats.add(seatId);
    seated.push(card.data);
  }
  // A child's place that nobody has a name for yet stands nowhere but in that list, and there without its table. The
  // table may be one that somebody else has added, and that is not in this device's room yet: then the platform has it.
  const tableOf = tablesOfChairs(room), tables = new Map(known?.cards.map(({ seatId, tableId }) => [seatId, tableId]));
  for (const seatId of young) {
    const tableId = seats.has(seatId) ? null : tables.get(seatId) ?? tableOf(seatId);
    if (tableId !== null) seated.push({ tableId, seatId, guestName: "", guestNeeds: { ...PLAN_GUEST_NO_NEEDS, child: true } });
  }
  for (const person of others?.waiting ?? []) {
    const { id, name, needs, was, party, ...more } = person;
    const guest = PlanWaitingGuestSchema.safeParse({ id, guestName: trimmed(name), guestNeeds: waitingNeeds(needs), guestParty: trimmed(party ?? ""), was: was ?? null });
    if (!guest.success || ids.has(guest.data.id) || Object.keys(more).length > 0 || (needs !== undefined && !planGuestHasNeeds(guest.data.guestNeeds))) return "guests-unreadable";
    ids.add(guest.data.id);
    waiting.push(guest.data);
  }
  return { cards: seated, waiting };
}

/** Studio's card has no room for a chair that is taken away, nor for a child. */
const cardNeeds = ({ wheelchair, diet, halal, allergy, guestAllergens }: PlanGuestNeeds): Fields => ({ wheelchair, diet, halal, allergy, allergens: guestAllergens });
const hasCardNeeds = (needs: PlanGuestNeeds): boolean => planGuestHasNeeds({ ...needs, child: false });
const seatOf = ({ tableId, seatId }: PlanGuestSeat): PlanGuestSeat => ({ tableId, seatId });

/** What the two hold beside the guests, the names of tables and who is to be kept apart, with the days they had. Null for one that holds nothing else, or that cannot be read. */
export function besideGuests({ cards, people }: GuestTexts, slot: string): GuestTexts {
  const at = cards === null ? null : cardsIn(cards, slot), others = people === null ? null : peopleIn(people, slot);
  const text = (record: Kept, rest: Fields): string => JSON.stringify({ version: 1, planId: slot, revision: record.revision + 1, eventDate: record.eventDate, updatedAt: record.updatedAt, ...rest });
  return {
    cards: (at?.tableNames ?? []).length === 0 || at === null ? null : text(at, { entries: [], tableNames: at.tableNames }),
    people: others === null || others.apart.length === 0 ? null : text(others, { waiting: [], apart: others.apart }),
  };
}

const DAY_MS = 86_400_000;
/** When Studio takes away what was written down now, by its own reckoning: thirty days after the event, or ninety from now where nothing dates it. */
export const lastDay = (eventDate: string | null, now: number): number => (eventDate === null ? now + 90 * DAY_MS : Date.parse(`${eventDate}T00:00:00Z`) + 30 * DAY_MS);

/** When a set is written down on this device, and the date of its event as Studio has it. */
export interface WrittenDown {
  readonly eventDate: string | null;
  readonly now: number;
  /** Whose names were taken away for good, as `asOneName` has them: no note of who sits apart goes on naming one of them. */
  readonly gone?: ReadonlySet<string>;
}

/**
 * The two records with these guests in them, over those that are there. As Studio does it, the first is written also
 * with nobody in it, and the second is not there then: that somebody took the last guest away is told by it from a
 * record that is missing. A record that cannot be read is not written over.
 */
export function guestTexts(set: PlanGuestSet, over: GuestTexts, of: GuestsOf, { eventDate, now, gone }: WrittenDown): { readonly cards: string; readonly people: string | null } | "guests-unreadable" {
  const before = readGuests(over, of);
  if (before === "guests-unreadable") return before;
  const at = over.cards === null ? null : cardsIn(over.cards, of.slot), others = over.people === null ? null : peopleIn(over.people, of.slot);
  const head = (version: number, record: Kept | null): Fields => ({ version, planId: of.slot, revision: (record?.revision ?? 0) + 1, eventDate, updatedAt: new Date(now).toISOString() });
  const entries = set.cards.flatMap(({ guestName, guestNeeds, ...seat }) => {
    const needs = hasCardNeeds(guestNeeds) ? { needs: cardNeeds(guestNeeds) } : {};
    return guestName === "" && !hasCardNeeds(guestNeeds) ? [] : [{ ...seatOf(seat), name: guestName, ...needs }];
  });
  const tableNames = at?.tableNames ?? [];
  const cards = JSON.stringify({ ...head(entries.some((entry) => "needs" in entry) ? 2 : 1, at), entries, ...(tableNames.length === 0 ? {} : { tableNames }) });
  // What a list says of a seat that nobody here has a card for is no part of the set, and is left where it is.
  const told = new Set([...before.cards, ...set.cards].map(({ seatId }) => seatId));
  const seats = (now_: readonly PlanGuestCard[], was: readonly string[] | undefined): readonly string[] => [...now_.map(({ seatId }) => seatId), ...(was ?? []).filter((seatId) => !told.has(seatId))];
  const chairsAway = seats(set.cards.filter(({ guestNeeds }) => guestNeeds.chairAway), others?.chairsAway), children = seats(set.cards.filter(({ guestNeeds }) => guestNeeds.child), others?.children);
  const waiting = set.waiting.map(({ id, guestName, guestNeeds, guestParty, was }) => ({
    id, name: guestName,
    ...(planGuestHasNeeds(guestNeeds) ? { needs: { ...cardNeeds(guestNeeds), ...(guestNeeds.chairAway ? { chairAway: true } : {}), ...(guestNeeds.child ? { child: true } : {}) } } : {}),
    ...(was === null ? {} : { was: seatOf(was) }), ...(guestParty === "" ? {} : { party: guestParty }),
  }));
  const isGone = (name: unknown): boolean => typeof name === "string" && gone?.has(asOneName(name)) === true;
  const apart = (others?.apart ?? []).filter((pair) => !(Array.isArray(pair) && pair.some(isGone)));
  const people = waiting.length === 0 && apart.length === 0 && chairsAway.length === 0 && children.length === 0 ? null
    : JSON.stringify({ ...head(1, others), waiting, apart, ...(chairsAway.length === 0 ? {} : { chairsAway }), ...(children.length === 0 ? {} : { children }) });
  return { cards, people };
}
