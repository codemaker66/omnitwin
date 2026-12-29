import type { PlanDocumentV1 } from "@omnitwin/types/plan-document";
import { PLAN_BRIEF_LIMITS, PLAN_BRIEF_ROOMS, type PlanActivity, type PlanBrief, type PlanBriefRoom, type PlanFlowLink } from "@omnitwin/types/plan-brief";
import { PLAN_DOCUMENT_LIMITS, planDocumentShown, PlanDocumentV1Schema } from "@omnitwin/types/plan-document";
import { TABLE_SETTING_TOKENS } from "@omnitwin/types";
import { placeDocument, type PlacedTexts } from "../../core/records/place.js";
import { activity, briefOf, documentOf, PLAN, piece, pieceId } from "../../model/protocol/made-up.js";
import { numbersFrom } from "../../model/protocol/walk.js";
import { beside } from "./beside.js";
import { kind, link } from "./studio.js";

// ---------------------------------------------------------------------------
// The documents the records are tried on: the platform's own fixtures, a few
// written for a rule each, and any number of generated ones. Every one of them
// is a document by the shared schema, or it is not given out.
// ---------------------------------------------------------------------------

interface Fixtures {
  readonly PLAN_FIXTURE_NAMES: readonly string[];
  readonly REPORTED_FIXTURE_NAMES: readonly string[];
  readonly DOCUMENT_FIXTURE_NAMES: readonly string[];
  reportedFixture(name: string): { readonly document: PlanDocumentV1 };
  documentFixture(name: string): { readonly document: PlanDocumentV1; readonly asLink: PlanDocumentV1; readonly heldForLink: readonly string[] };
}
const fixtures = await beside<Fixtures>("types/src/__tests__/plan-fixtures/read.ts");

type Piece = PlanDocumentV1["room"]["pieces"][number];
type Member = NonNullable<Piece["stacked"]>[number];
export interface Given { readonly name: string; readonly document: PlanDocumentV1 }

const whole = (name: string, document: PlanDocumentV1): Given => ({ name, document: PlanDocumentV1Schema.parse(document) });

export const SAVED = "2026-12-24T09:30:00.000Z";
/** A document as Studio's records have it, over a room and an event that stood there before. */
export const asStudioHas = (document: PlanDocumentV1, room: string | null = null, event: string | null = null): PlacedTexts => placeDocument(document, PLAN, SAVED, { room, event });
/** The document as somebody with no more than its link is given it. */
export const byLink = (document: PlanDocumentV1): PlanDocumentV1 => planDocumentShown(document, ["notes", "brief"]);

export const heldMember = fixtures.documentFixture("held-member");
export const heldBase = fixtures.documentFixture("held-base");

/** Every plan of the platform's own fixtures, as a reader who is shown notes has it and as one by link does. */
export const FIXTURES: readonly Given[] = [
  ...[...fixtures.PLAN_FIXTURE_NAMES, ...fixtures.REPORTED_FIXTURE_NAMES].map((name) => whole(name, fixtures.reportedFixture(name).document)),
  ...fixtures.DOCUMENT_FIXTURE_NAMES.map((name) => whole(name, fixtures.documentFixture(name).document)),
].flatMap((given) => [given, whole(`${given.name}, by link`, byLink(given.document))]);

const CHAIR = kind("chiavari-chair");
const TABLE = kind("round-table-6ft");
const chair = (count: number, more: Partial<Piece> = {}): Piece => piece(count, { assetDefinitionId: CHAIR, positionZ: 0, ...more });
const member = (count: number, more: Partial<Member> = {}): Member => ({ ...chair(count), ...more }) as Member;
const beyond = (document: PlanDocumentV1, more: Partial<Omit<PlanDocumentV1, "room">> & { readonly tableSets?: PlanDocumentV1["room"]["tableSets"] }): PlanDocumentV1 => {
  const { tableSets = document.room.tableSets, ...rest } = more;
  return { ...document, ...rest, room: { ...document.room, tableSets } };
};

export const stackOfTen = whole("a stack of ten chairs", documentOf(chair(1, { stacked: Array.from({ length: 9 }, (_, level) => member(level + 2, { label: `Level ${String(level + 2)}` })) })));
export const everyService = whole("a table laid with each of the 65 services", documentOf(...TABLE_SETTING_TOKENS.map((tableSetting, index) => piece(index + 1, { assetDefinitionId: TABLE, positionZ: 0, tableSetting }))));
const NUMBERS = { positionX: 0.1 + 0.2, positionY: 5e-324, positionZ: -2.220446049250313e-16, rotationY: 94.24777960769379, scale: 1.0000000000000002 };
export const exactNumbers = whole("numbers no rounding leaves as they are", documentOf(chair(1, NUMBERS), chair(2, { rotationY: -7 * Math.PI, positionX: 1 / 3 })));
export const threeStates = whole("absent, null and a value", documentOf(
  chair(1),
  chair(2, { groupId: null, clothed: null, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null }),
  chair(3, { sortOrder: 0, groupId: "a-group", clothed: false, clothStyle: "black", tableSetting: "service-0", chairStyle: "", centerpiece: "", notes: "", label: "0" }),
  chair(4, { stacked: [member(5), member(6, { groupId: null, clothed: null }), member(7, { clothed: true, notes: "", chairStyle: "" })] }),
));
export const atEveryBound = whole("every text and list at its bound", beyond(
  documentOf(
    chair(1, { notes: "n".repeat(500), label: "l".repeat(80), chairStyle: "s".repeat(40), centerpiece: "c".repeat(80), groupId: "g".repeat(120), positionX: 99_999.999, positionY: -99_999.999, rotationX: 999.9, rotationY: 999_999.9, scale: 100, sortOrder: Number.MAX_SAFE_INTEGER }),
    chair(2, { notes: "\u{1F384}".repeat(500), label: "\u{1F384}".repeat(80), scale: 0, stacked: Array.from({ length: PLAN_DOCUMENT_LIMITS.stackMembers }, (_, level) => member(level + 3)) }),
  ),
  {
    tableSets: [{ groupId: "\u{1F384}".repeat(120), ids: Array.from({ length: PLAN_DOCUMENT_LIMITS.tableSetIds }, (_, index) => pieceId(index)) }],
    rigidGroups: { current: [[pieceId(1), pieceId(2)]], prior: [Array.from({ length: PLAN_DOCUMENT_LIMITS.rigidGroupIds - 2 }, (_, index) => pieceId(index + 3))] },
    counts: { plannedGuests: 999_999 },
  },
));
export const emptyLists = whole("nothing in any list", beyond(documentOf(), { tableSets: [], rigidGroups: { current: [], prior: [] } }));

const way = (from: PlanBriefRoom, to: PlanBriefRoom, more: Partial<PlanFlowLink> = {}): PlanFlowLink => ({ from, to, kind: "all", unit: "everyone", amount: 0, time: "", end: "", duration: 10, fold: 0, endFold: 0, ...more });
const eventOf = (more: Partial<PlanBrief>): PlanDocumentV1 => ({ ...documentOf(chair(1)), brief: briefOf(more) });
export const anEvent = whole("an event with everything somebody can give", eventOf({
  title: "Drummond and Hay", date: "2027-06-12", guests: "96", exclusive: true,
  schedule: [
    activity(1, { room: "saloon", use: "Drinks", time: "18:00", setup: "15:30", finish: "19:00", layout: "reception", guests: "110" }), activity(2, { covers: "96", coversReview: true }),
    activity(3, { use: "Dancing", time: "01:30", fold: 1, layout: "" }), activity(4, { room: "stairs", use: "Photographs", time: "", layout: "" }),
  ],
  flow: { start: "saloon", total: 110, links: [
    way("saloon", "grand-hall", { kind: "timed", unit: "percent", amount: 100, time: "18:55", duration: 720 }), way("grand-hall", "stairs", { kind: "window", unit: "people", amount: 12, time: "01:30", end: "01:10", endFold: 1 }), way("stairs", "grand-hall"),
  ] },
}));
export const eventAtEveryBound = whole("an event at every bound", eventOf({
  title: "\u{1F384}".repeat(PLAN_BRIEF_LIMITS.title / 2), date: "2096-02-29", guests: "999999",
  schedule: Array.from({ length: PLAN_BRIEF_LIMITS.activities }, (_, index) => activity(index + 1, { room: index % 2 === 0 ? "north" : "south", use: "u".repeat(PLAN_BRIEF_LIMITS.use), guests: "999999", covers: "999999" })),
  flow: { start: "south", total: 999_999, links: Array.from({ length: PLAN_BRIEF_LIMITS.links }, (_, index) => (index % 2 === 0 ? way("north", "south", { unit: "people", amount: 999_999 }) : way("south", "north"))) },
}));

/** `count` loose chairs, and none of them alike. */
export const chairs = (count: number): PlanDocumentV1 => documentOf(...Array.from({ length: count }, (_, index) => chair(index + 1, { positionX: index / 128 })));

export const WRITTEN: readonly Given[] = [stackOfTen, everyService, exactNumbers, threeStates, atEveryBound, emptyLists, anEvent, eventAtEveryBound];

const TEXTS = ["Table 4", "by the door", "", " a space at each end ", "Zoë", "\u{1F384}\u{1F384}", "食物", "line\nbreak", "\"quoted\"", "</script>", "__proto__", "null"];

/** Any document the schema takes; with `drawn`, any that Studio can draw besides: its own furniture, on its floor, upright, and chairs in stacks only by themselves. */
export function generated(seed: number, drawn = false): Given {
  const random = numbersFrom(seed);
  const below = (count: number): number => Math.floor(random() * count);
  const one = <Item>(items: readonly Item[]): Item => items[below(items.length)] as Item;
  const maybe = (chance = 0.5): boolean => random() < chance;
  let made = 0;
  const id = (): string => pieceId((seed % 997) * 100_000 + (made += 1));
  const slugs = Object.values(link.catalogue).map((known) => known.id);
  const groups = Array.from({ length: below(4) }, (_, index) => `group-${String(seed)}-${String(index)}`);
  const spread = (reach: number): number => one([0, 0.1 + 0.2, random() * reach, -random() * reach, Math.round(random() * reach * 1000) / 1000]);
  const words = (): object => ({
    ...(maybe(0.4) ? { chairStyle: one([null, ...TEXTS]) } : {}),
    ...(maybe(0.4) ? { centerpiece: one([null, ...TEXTS]) } : {}),
    ...(maybe(0.3) ? { label: one(TEXTS.filter((text) => text !== "")) } : {}),
    ...(maybe(0.2) ? { noteHeld: true } : maybe(0.4) ? { notes: one(TEXTS) } : {}),
  });
  const standing = (assetDefinitionId: string, more: object): object => ({
    id: id(), assetDefinitionId,
    positionX: spread(drawn ? 10 : 90_000), positionY: 0, positionZ: spread(drawn ? 5 : 90_000), rotationX: drawn ? 0 : spread(900), rotationY: spread(30), rotationZ: drawn ? 0 : spread(900),
    scale: drawn ? 1 : random() * 100,
    ...(maybe() ? { sortOrder: below(5000) } : {}),
    ...(maybe() ? { clothed: one([null, true, false]) } : {}), ...(maybe() ? { clothStyle: one([null, "white", "black"]) } : {}),
    ...(maybe() ? { tableSetting: one([null, ...TABLE_SETTING_TOKENS]) } : {}),
    ...words(), ...more,
  });
  const pieces = Array.from({ length: below(24) }, () => {
    if (maybe(0.2)) {
      const chairStyle = one(["chiavari", null]);
      return standing(CHAIR, { chairStyle, ...(maybe() ? { groupId: null } : {}), stacked: Array.from({ length: 1 + below(4) }, () => standing(CHAIR, { chairStyle, ...(maybe() ? { groupId: null } : {}) })) });
    }
    return standing(drawn ? one(slugs) : id(), maybe(0.6) ? { groupId: one([null, ...groups]) } : {});
  }) as Piece[];
  const ids = pieces.flatMap((made) => [made.id, ...(made.stacked ?? []).map((above) => above.id)]);
  const rows = Array.from({ length: Math.min(3, Math.floor(ids.length / 2)) }, (_, index) => ids.slice(index * 2, index * 2 + 2));
  const cut = below(rows.length + 1);
  const clock = (): string => (maybe() ? "" : `${String(below(24)).padStart(2, "0")}:${String(below(60)).padStart(2, "0")}`);
  const people = (): string => (maybe() ? "" : String(1 + below(999)));
  const happens = (index: number): PlanActivity => {
    const covers = people();
    return activity((seed % 997) * 100 + index, {
      room: one(Object.keys(PLAN_BRIEF_ROOMS) as PlanBriefRoom[]), use: one(TEXTS.map((text) => text.trim()).filter((text) => text !== "")), time: clock(), fold: one([0, 1]), setup: clock(), finish: clock(),
      layout: one(["", "theatre", "classroom", "dinner", "reception"]), guests: people(), covers, coversReview: covers !== "" && maybe(),
    });
  };
  const eventful = (): PlanBrief | null => {
    const schedule = Array.from({ length: below(5) }, (_, index) => happens(index));
    const [first, second] = [...new Set(schedule.map(({ room }) => room))];
    return briefOf({
      title: one(TEXTS).trim(), date: maybe() ? "" : `2027-${String(1 + below(12)).padStart(2, "0")}-${String(1 + below(28)).padStart(2, "0")}`, guests: people(), exclusive: maybe(0.2), schedule,
      ...(first !== undefined && second !== undefined && maybe() ? { flow: { start: second, total: below(999), links: [way(first, second), way(second, first, { unit: "percent", amount: 1 + below(100) })] } } : {}),
    });
  };
  return whole(`generated ${String(seed)}`, {
    ...documentOf(), room: {
      pieces,
      tableSets: maybe(0.3) ? null : groups.map((groupId) => ({ groupId, ids: [...pieces.filter((made) => made.groupId === groupId).map((made) => made.id), ...(maybe(0.3) ? [id()] : [])] })),
    },
    rigidGroups: maybe(0.3) ? null : { current: rows.slice(0, cut), prior: rows.slice(cut) },
    counts: { plannedGuests: maybe() ? null : 1 + below(999) },
    brief: maybe(0.4) ? null : eventful(),
  });
}

/** The document as the device sends it back when nothing was changed: without the marks, which are the server's. */
export function unmarked(document: PlanDocumentV1): PlanDocumentV1 {
  const bare = <Marked extends { readonly noteHeld?: true | undefined }>({ noteHeld: _mark, ...rest }: Marked): Omit<Marked, "noteHeld"> => rest;
  return { ...document, room: { ...document.room, pieces: document.room.pieces.map((one) => {
    const base = bare(one);
    return base.stacked === undefined ? base : { ...base, stacked: base.stacked.map(bare) };
  }) } };
}

/** The pieces and stack members the server marked. */
export const heldIn = (document: PlanDocumentV1): readonly string[] => document.room.pieces.flatMap((one) => [one, ...(one.stacked ?? [])]).flatMap((one) => (one.noteHeld === true ? [one.id] : []));
