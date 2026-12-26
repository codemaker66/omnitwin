import type { PlanDocumentV1, PlanPiece, PlanStackMember } from "../../plan-document.js";
import { TABLE_SETTING_TOKENS } from "../../plan-table-service.js";
import type { PlanDecision } from "../../plan-rows.js";
import { documentFixture, reportedFixture } from "../plan-fixtures/read.js";

// ---------------------------------------------------------------------------
// The plans that came with saving, each with what it must come to in Studio.
// They are written here from a description, and so is what is expected: neither
// is made by a function that they are there to try. The kit for Studio's own
// tests writes them out as files (packages/studio-bridge/scripts/pack-kit.mjs).
// Everything in them is made up.
// ---------------------------------------------------------------------------

/** The ids of furniture that Studio's catalogue has. */
export const KIND = {
  roundTable: "a1ef4d89-7786-5878-bee1-87b3fac28200",
  chair: "ea8b110e-b4a6-5185-8ee3-932d77508721",
  theatreChair: "7f1fb7a2-5210-57b1-9108-11255c059520",
  platform: "dec6b24b-d72c-5e5e-a883-cc9deed2f322",
  lectern: "dfcdcdec-a772-5703-bdaa-af4d44d1e0f9",
} as const;

export interface Expected {
  readonly outcome: "plan" | "empty" | "refused";
  /** Once saving is open. Until then every plan is view only. */
  readonly readOnly: "too-many-pieces" | "older-table-numbers" | null;
  readonly issues: readonly { readonly index: number; readonly reason: string }[];
  /** For a plan that is refused: what its inspection drawing holds. */
  readonly draw: {
    /** Pieces that stand on the floor, chairs at tables among them. */
    readonly topLevel: number;
    readonly diningTables: number;
    readonly chairsAtTables: number;
    /** How many pieces stand in each stack, its base among them. */
    readonly stacks: readonly number[];
    /** The number Studio gives each dining table, by its id. */
    readonly tableNumbers: Readonly<Record<string, number>>;
  };
  /** How many rows the older planner's desks read of it. */
  readonly rows: number;
}

export interface SamplePlan {
  readonly about: string;
  readonly room: { readonly venueSlug: string; readonly spaceSlug: string };
  readonly plan: { readonly id: string; readonly name: string; readonly guestCount: number };
  /** 1 for a plan the older planner keeps as rows, 2 for one saved as a document. */
  readonly format: 1 | 2;
  readonly document: PlanDocumentV1;
  /** What the answer says of the stored values that the document does not carry as they were. */
  readonly decisions?: readonly PlanDecision[];
  readonly expect: Expected;
}

const GRAND_HALL = { venueSlug: "trades-hall-glasgow", spaceSlug: "grand-hall" };
const twelve = (count: number): string => String(count).padStart(12, "0");
/** Each plan has a number of its own, and its pieces' ids hold it. */
const ids = (plan: number) => (count: number): string => `f1c70000-${String(plan).padStart(4, "0")}-4000-8000-${twelve(count)}`;
const planId = (plan: number): string => `f1c70000-${String(plan).padStart(4, "0")}-4000-9000-${twelve(0)}`;

const standing = (id: string, assetDefinitionId: string, positionX: number, positionZ: number, more: Partial<PlanPiece> = {}): PlanPiece =>
  ({ id, assetDefinitionId, positionX, positionY: 0, positionZ, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, ...more });
const count = <Item>(length: number, make: (index: number) => Item): Item[] => Array.from({ length }, (_, index) => make(index));

function documentOf(pieces: readonly PlanPiece[], more: { readonly tableSets?: PlanDocumentV1["room"]["tableSets"]; readonly rigidGroups?: PlanDocumentV1["rigidGroups"] } = {}): PlanDocumentV1 {
  return {
    schema: "plan-document.v1", frame: "real_m_v1", room: { pieces: [...pieces], tableSets: more.tableSets ?? null },
    rigidGroups: more.rigidGroups ?? null, counts: { plannedGuests: null }, brief: null,
  };
}

interface Told { readonly topLevel: number; readonly diningTables?: number; readonly chairsAtTables?: number; readonly stacks?: readonly number[]; readonly tables?: readonly string[]; readonly rows: number }
const expected = ({ topLevel, diningTables = 0, chairsAtTables = 0, stacks = [], tables = [], rows }: Told, more: Partial<Expected> = {}): Expected => ({
  outcome: "plan", readOnly: null, issues: [],
  draw: { topLevel, diningTables, chairsAtTables, stacks, tableNumbers: Object.fromEntries(tables.map((id, index) => [id, index + 1])) }, rows, ...more,
});

const tablesIn = (document: PlanDocumentV1): readonly string[] => document.room.pieces.filter((piece) => piece.assetDefinitionId === KIND.roundTable).map(({ id }) => id);

/** Chairs in a circle about a table, each looking at it. */
const CHAIR_FROM_CENTRE = 1.19;
function around(id: (count: number) => string, first: number, chairs: number, x: number, z: number, groupId: string): PlanPiece[] {
  return count(chairs, (index) => {
    const turn = (index * 2 * Math.PI) / chairs;
    return standing(id(first + index), KIND.chair, x + Math.sin(turn) * CHAIR_FROM_CENTRE, z + Math.cos(turn) * CHAIR_FROM_CENTRE, { rotationY: turn, groupId });
  });
}

const member = (id: string, base: PlanPiece, more: Partial<PlanStackMember> = {}): PlanStackMember => {
  const { stacked: _stacked, sortOrder: _sortOrder, ...rest } = base;
  return { ...rest, id, groupId: null, ...more };
};
/** A base and, on it from the bottom up, as many more of the same. */
function stack(id: (count: number) => string, first: number, pieces: number, x: number, z: number, assetDefinitionId: string = KIND.chair): PlanPiece {
  const base = standing(id(first), assetDefinitionId, x, z, { groupId: null });
  return { ...base, stacked: count(pieces - 1, (index) => member(id(first + 1 + index), base)) };
}

// --- At the edge of the room -----------------------------------------------

const EDGE_ABOUT = "A table with four chairs, and two chairs by the walls";
function atTheEdge(plan: number, x: number): SamplePlan {
  const id = ids(plan);
  const document = documentOf([
    standing(id(1), KIND.roundTable, 0, 0, { groupId: "set-edge" }), ...around(id, 2, 4, 0, 0, "set-edge"),
    standing(id(6), KIND.chair, x, 2), standing(id(7), KIND.chair, 4, 5.295),
  ]);
  const drawn = { topLevel: 7, diningTables: 1, chairsAtTables: 4, tables: [id(1)], rows: 7 };
  const inside = x < 10.571;
  return {
    about: `${EDGE_ABOUT}: one at ${x.toFixed(3)} m along the room, ${inside ? "the last place that Studio reads" : "a millimetre past the last place that Studio reads"}, and one at 5.295 m across it.`,
    room: GRAND_HALL, plan: { id: planId(plan), name: "Chairs by the walls", guestCount: 6 }, format: 2, document,
    expect: inside ? expected(drawn) : expected({ ...drawn, topLevel: 6 }, { outcome: "refused", issues: [{ index: 5, reason: "outside" }] }),
  };
}

function zeroScale(): SamplePlan {
  const { document, room, plan } = reportedFixture("dinner");
  // The first chair of the last table.
  const at = 28;
  const pieces = document.room.pieces.map((piece, index) => (index === at ? { ...piece, scale: 0 } : piece));
  return {
    about: "The dinner for 32, with one chair whose size is stored as nothing. A room with a piece that cannot be drawn is not opened for work.",
    room, plan: { ...plan, id: planId(3), name: "A dinner with a chair of no size" }, format: 2, document: { ...document, room: { ...document.room, pieces } },
    expect: expected({ topLevel: 36, diningTables: 4, chairsAtTables: 31, tables: tablesIn(document), rows: 37 }, { outcome: "refused", issues: [{ index: at, reason: "scale" }] }),
  };
}

// --- What is drawn ---------------------------------------------------------

function nineTables(): SamplePlan {
  const id = ids(4);
  const tables = count(9, (index) => {
    const [x, z, groupId] = [[-6, 0, 6][index % 3] ?? 0, [-3, 0, 3][Math.floor(index / 3)] ?? 0, `set-nine-${String(index + 1)}`];
    const first = index * 10 + 1;
    return [standing(id(first), KIND.roundTable, x, z, { groupId, clothed: true, clothStyle: "white", tableSetting: "dinner" }), ...around(id, first + 1, 8, x, z, groupId)];
  });
  return {
    about: "Nine dressed round tables with eight chairs each, a lectern, and five chairs stacked by the wall. The room, its miniature and an invitation draw the same.",
    room: GRAND_HALL, plan: { id: planId(4), name: "Nine tables", guestCount: 72 }, format: 2,
    document: documentOf([...tables.flat(), standing(id(91), KIND.lectern, 9.4, 0), stack(id, 101, 5, -9.8, 4.6)]),
    expect: expected({ topLevel: 83, diningTables: 9, chairsAtTables: 72, stacks: [5], tables: tables.map(([table]) => table?.id ?? ""), rows: 87 }),
  };
}

function olderTable2(): SamplePlan {
  const id = ids(5);
  return {
    about: "An older plan of two tables whose Table 1 was taken away: the table that is left still wears the label Table 2, and Studio counts it as its first.",
    room: GRAND_HALL, plan: { id: planId(5), name: "The second of two tables", guestCount: 4 }, format: 1,
    document: documentOf([standing(id(1), KIND.roundTable, 3, 0, { groupId: "set-second", label: "Table 2" }), ...around(id, 2, 4, 3, 0, "set-second"), standing(id(6), KIND.lectern, -8, 0)]),
    expect: expected({ topLevel: 6, diningTables: 1, chairsAtTables: 4, tables: [id(1)], rows: 6 }, { readOnly: "older-table-numbers" }),
  };
}

function emptyDocument(): SamplePlan {
  return {
    about: "A plan saved as a document with nothing in it, whose list of table sets is there and empty.",
    room: GRAND_HALL, plan: { id: planId(6), name: "Nothing yet", guestCount: 0 }, format: 2, document: documentOf([], { tableSets: [] }),
    expect: expected({ topLevel: 0, rows: 0 }, { outcome: "empty" }),
  };
}

function formerTheatre(): SamplePlan {
  const id = ids(7);
  const [rows, pitch] = [8, 1.12];
  // Eight chairs to a row, four either side of the aisle, all looking at the stage.
  const chairs = count(64, (index) => {
    const side = index % 2 === 1 ? 1 : -1;
    return standing(id(index + 1), KIND.theatreChair, 5.74 - Math.floor(index / 8) * pitch, side * (0.85 + 0.51 * Math.floor((index % 8) / 2)), { rotationY: -Math.PI / 2, groupId: null });
  });
  return {
    about: `Sixty-four chairs in ${String(rows)} rows, as Studio's own theatre once laid them, some of them in the way of the main doors. Studio knows the pattern and can move them: it does so when someone asks.`,
    room: GRAND_HALL, plan: { id: planId(7), name: "A talk, as first laid out", guestCount: 64 }, format: 2, document: documentOf(chairs),
    expect: expected({ topLevel: 64, rows: 64 }),
  };
}

function stackOfTen(): SamplePlan {
  const id = ids(8);
  return {
    about: "Ten chairs in one stack: a base and nine on it, each a chair of its own.",
    room: GRAND_HALL, plan: { id: planId(8), name: "Ten chairs, stacked", guestCount: 0 }, format: 2, document: documentOf([stack(id, 1, 10, 8, 4.2)]),
    expect: expected({ topLevel: 1, stacks: [10], rows: 10 }),
  };
}

function rigidGroups(): SamplePlan {
  const id = ids(9);
  const elsewhere = ids(99);
  return {
    about: "Two platforms that move as one, three chairs that move as one, and a chair by itself. Of the layout before, two groups are kept: one of pieces that are gone, and one of the chair by itself and a piece that is gone.",
    room: GRAND_HALL, plan: { id: planId(9), name: "Platforms that move as one", guestCount: 4 }, format: 2,
    document: documentOf(
      [standing(id(1), KIND.platform, -6, -0.61), standing(id(2), KIND.platform, -6, 0.61), ...count(4, (index) => standing(id(3 + index), KIND.chair, 2, index))],
      { rigidGroups: { current: [[id(1), id(2)], [id(3), id(4), id(5)]], prior: [[elsewhere(1), elsewhere(2)], [id(6), elsewhere(3)]] } },
    ),
    expect: expected({ topLevel: 6, rows: 6 }),
  };
}

// --- How much there may be -------------------------------------------------

/** `length` chairs in lines of 46, wall to wall. */
const crowd = (id: (count: number) => string, length: number, more: Partial<PlanPiece> = {}): PlanPiece[] =>
  count(length, (index) => standing(id(index + 1), KIND.chair, -10.125 + (index % 46) * 0.45, -4.83 + Math.floor(index / 46) * 0.46, more));

function overCeiling(): SamplePlan {
  return {
    about: "An older plan of 1,012 chairs, twelve more than a save may have. It opens whole, to look at.",
    room: GRAND_HALL, plan: { id: planId(10), name: "More chairs than fit", guestCount: 1012 }, format: 1, document: documentOf(crowd(ids(10), 1012)),
    expect: expected({ topLevel: 1012, rows: 1012 }, { readOnly: "too-many-pieces" }),
  };
}

function atTheCeiling(): SamplePlan {
  const id = ids(11);
  return {
    about: "A thousand pieces, as many as a save may have: a table with four chairs, 985 loose chairs and ten in one stack.",
    room: GRAND_HALL, plan: { id: planId(11), name: "As many as may be", guestCount: 999 }, format: 2,
    document: documentOf([...crowd(id, 985), standing(id(986), KIND.roundTable, 0, 0, { groupId: "set-last" }), ...around(id, 987, 4, 0, 0, "set-last"), stack(id, 991, 10, 9.8, 4.9)]),
    expect: expected({ topLevel: 991, diningTables: 1, chairsAtTables: 4, stacks: [10], tables: [id(986)], rows: 1000 }),
  };
}

function atEveryBound(): SamplePlan {
  const id = ids(12);
  const words = { notes: "n".repeat(500), label: "l".repeat(80), chairStyle: "s".repeat(40), centerpiece: "c".repeat(80), groupId: "g".repeat(120), clothed: false, clothStyle: "white" } as const;
  return {
    about: "A thousand chairs, each with every text as long as it may be: about a megabyte and a half.",
    room: GRAND_HALL, plan: { id: planId(12), name: "Every text at its bound", guestCount: 1000 }, format: 2, document: documentOf(crowd(id, 1000, words)),
    expect: expected({ topLevel: 1000, rows: 1000 }),
  };
}

// --- What is kept to the last digit ----------------------------------------

function everyService(): SamplePlan {
  const id = ids(13);
  const tables = TABLE_SETTING_TOKENS.map((tableSetting, index) => standing(id(index + 1), KIND.roundTable, -9.4 + (index % 10) * 2, -4 + Math.floor(index / 10) * 1.3, { tableSetting }));
  return {
    about: `A round table for each of the ${String(TABLE_SETTING_TOKENS.length)} services a table can be laid with. The tables stand closer than tables can: this plan is for the records, and not to be drawn.`,
    room: GRAND_HALL, plan: { id: planId(13), name: "Every service", guestCount: 0 }, format: 2, document: documentOf(tables),
    expect: expected({ topLevel: 65, diningTables: 65, tables: tables.map((table) => table.id), rows: 65 }),
  };
}

function exactNumbers(): SamplePlan {
  const id = ids(14);
  return {
    about: "Numbers that no rounding leaves as they are: a third of a metre, a turn of forty radians, one of 1,200, and a size of 0.0004.",
    room: GRAND_HALL, plan: { id: planId(14), name: "To the last digit", guestCount: 0 }, format: 2,
    document: documentOf([
      standing(id(1), KIND.chair, 1 / 3, -1 / 3), standing(id(2), KIND.chair, 2, 0, { rotationY: 40 }),
      standing(id(3), KIND.chair, 4, 0, { rotationY: 1200 }), standing(id(4), KIND.chair, 6, 0, { scale: 0.0004 }),
    ]),
    expect: expected({ topLevel: 4, rows: 4 }),
  };
}

const PLANS = {
  "centre-at-limit": () => atTheEdge(1, 10.57), "centre-past-limit": () => atTheEdge(2, 10.572), "zero-scale": zeroScale, "nine-tables": nineTables, "older-table-2": olderTable2,
  "empty-document": emptyDocument, "former-theatre": formerTheatre, "stack-of-ten": stackOfTen, "rigid-groups": rigidGroups,
  "over-ceiling": overCeiling, "at-the-ceiling": atTheCeiling, "at-every-bound": atEveryBound, "every-service": everyService, "exact-numbers": exactNumbers,
} as const;
export type SamplePlanName = keyof typeof PLANS;
export const SAMPLE_PLAN_NAMES = Object.keys(PLANS) as readonly SamplePlanName[];
export const samplePlan = (name: SamplePlanName): SamplePlan => PLANS[name]();

// --- The plans written first -----------------------------------------------

/** What the plans of ../plan-fixtures come to. Their files stay as they were written, so what is expected of them stands here. */
const FIRST: Readonly<Record<string, Told>> = {
  dinner: { topLevel: 37, diningTables: 4, chairsAtTables: 32, rows: 37 },
  theatre: { topLevel: 43, rows: 43 },
  "group-id-odd": { topLevel: 15, diningTables: 3, chairsAtTables: 12, rows: 15 },
  "held-member": { topLevel: 6, diningTables: 1, chairsAtTables: 4, stacks: [5], rows: 10 },
  "held-base": { topLevel: 6, diningTables: 1, chairsAtTables: 4, stacks: [3], rows: 8 },
};
const NOTHING: Told = { topLevel: 0, rows: 0 };
export const FIRST_PLAN_NAMES = [...Object.keys(FIRST), "empty"] as readonly string[];

export function firstPlan(name: string): SamplePlan {
  const told = FIRST[name];
  if (name === "held-member" || name === "held-base") {
    const { about, room, plan, document } = documentFixture(name);
    return { about, room, plan: { ...plan, id: planId(name === "held-base" ? 21 : 20) }, format: 2, document, expect: expected({ ...told ?? NOTHING, tables: tablesIn(document) }) };
  }
  const { about, room, plan, document, decisions } = reportedFixture(name as "dinner");
  return {
    // A plan written without an id gets one of its own; the other keeps its file's, which an opaque group is made from.
    about, room, plan: decisions.length === 0 ? { ...plan, id: planId(22 + FIRST_PLAN_NAMES.indexOf(name)) } : plan, format: 1, document, decisions,
    expect: told === undefined ? expected(NOTHING, { outcome: "empty" }) : expected({ ...told, tables: tablesIn(document) }),
  };
}
