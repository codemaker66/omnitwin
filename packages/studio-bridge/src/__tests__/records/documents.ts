import type { PlanDocumentV1 } from "@omnitwin/types/plan-document";
import { PLAN_DOCUMENT_LIMITS, PlanDocumentV1Schema, withNotesWithheld } from "@omnitwin/types/plan-document";
import { TABLE_SETTING_TOKENS } from "@omnitwin/types";
import { documentOf, piece, pieceId } from "../../model/protocol/made-up.js";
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

export const heldMember = fixtures.documentFixture("held-member");
export const heldBase = fixtures.documentFixture("held-base");

/** Every plan of the platform's own fixtures, as a reader who is shown notes has it and as one by link does. */
export const FIXTURES: readonly Given[] = [
  ...[...fixtures.PLAN_FIXTURE_NAMES, ...fixtures.REPORTED_FIXTURE_NAMES].map((name) => whole(name, fixtures.reportedFixture(name).document)),
  ...fixtures.DOCUMENT_FIXTURE_NAMES.map((name) => whole(name, fixtures.documentFixture(name).document)),
].flatMap((given) => [given, whole(`${given.name}, by link`, withNotesWithheld(given.document))]);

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

/** `count` loose chairs, and none of them alike. */
export const chairs = (count: number): PlanDocumentV1 => documentOf(...Array.from({ length: count }, (_, index) => chair(index + 1, { positionX: index / 128 })));

export const WRITTEN: readonly Given[] = [stackOfTen, everyService, exactNumbers, threeStates, atEveryBound, emptyLists];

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
  return whole(`generated ${String(seed)}`, {
    ...documentOf(), room: {
      pieces,
      tableSets: maybe(0.3) ? null : groups.map((groupId) => ({ groupId, ids: [...pieces.filter((made) => made.groupId === groupId).map((made) => made.id), ...(maybe(0.3) ? [id()] : [])] })),
    },
    rigidGroups: maybe(0.3) ? null : { current: rows.slice(0, cut), prior: rows.slice(cut) },
    counts: { plannedGuests: maybe() ? null : 1 + below(999) },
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
