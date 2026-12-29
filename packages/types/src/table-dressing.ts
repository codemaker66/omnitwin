import { z } from "zod";
import { CANONICAL_ASSETS } from "./asset-catalogue.js";
import { TABLE_SERVICE_PARTS, isTableSettingToken, type TableServicePart } from "./plan-table-service.js";

// ---------------------------------------------------------------------------
// What a table is dressed with, in words
//
// In the planner a table is given its linen, its place setting, a chair style
// and a centrepiece, kept with the piece (placed_objects.metadata). The words
// a crew reads for them are made here and nowhere else: `pieceDressing` for one
// table, `lineDressing` for the tables that one line of the setup sheet counts,
// and `dressingWords` (sheet-brief.ts) for the line as it is read, on the page,
// on paper and in the handoff pack.
//
// They stand on a line in a field of their own, apart from the planner's
// notes: a note may be an allergy, so a sheet sends its reader to its notes,
// and a note is taken out when its time is up. Neither is true of a tablecloth.
// ---------------------------------------------------------------------------

// --- Which tables can be dressed --------------------------------------------

/** A catalogue piece as far as the rules below need to know it. */
export interface TableSource {
  readonly category: string;
  readonly slug: string;
}

/** The linen colours a planner can choose for a table. */
export type TableLinenStyle = "black" | "white";
/** The cloth a catalogue piece is made with: "included" where its colour is not recorded. */
export type IntrinsicTableLinenStyle = TableLinenStyle | "included";

const INTRINSIC_TABLE_LINEN: Readonly<Record<string, IntrinsicTableLinenStyle>> = {
  "poseur-table-black": "black",
  "poseur-table-white": "white",
  "trestle-6ft-black": "black",
  "trestle-6ft-white": "white",
  "trestle-4ft-black": "black",
  "trestle-4ft-white": "white",
  "round-table-6ft-black": "black",
  "round-table-6ft-white": "white",
  "round-cafe-table-white": "white",
  "square-cafe-table-white": "white",
  "ceremony-table": "white",
  // The supplied export contains cloth geometry but no texture/colour evidence.
  "cake-cutting-table": "included",
};

const SERVICE_TABLE_SLUGS: ReadonlySet<string> = new Set([
  "cake-cutting-table", "ceremony-table",
]);

/** Standing-height poseur tables are tables, but they are not seated dining. */
export function isPoseurTableItem(item: TableSource): boolean {
  return item.category === "table" && item.slug.startsWith("poseur-table");
}

/**
 * True only for tables that support seated dining workflows such as chair
 * groups, dinner place settings, dining-capacity counts and seating targets.
 */
export function isDiningTableItem(item: TableSource): boolean {
  return item.category === "table" && !isPoseurTableItem(item)
    && !SERVICE_TABLE_SLUGS.has(item.slug);
}

/**
 * Linen authored into the catalogue variant itself, rather than added as a
 * scene overlay. Exact slugs preserve linen tools for bare tables while
 * preventing another cloth being drawn over imported dressed geometry.
 */
export function intrinsicTableLinenStyle(item: TableSource): IntrinsicTableLinenStyle | null {
  if (item.category !== "table") return null;
  return Object.hasOwn(INTRINSIC_TABLE_LINEN, item.slug) ? INTRINSIC_TABLE_LINEN[item.slug] ?? null : null;
}

/** True when a generic table-cloth overlay may be applied to this item. */
export function canApplyTableLinenToItem(item: TableSource): boolean {
  return item.category === "table" && intrinsicTableLinenStyle(item) === null;
}

// --- One table --------------------------------------------------------------

/** What a table can be dressed with, in the order a crew lays it and a line says it. */
export const TABLE_DRESSING_PARTS = ["linen", "setting", "chairs", "centrepiece"] as const;
export type TableDressingPart = (typeof TABLE_DRESSING_PARTS)[number];

/** One part of a table's dressing, ready to read: "White linen", "Chairs: Chiavari gold". */
export interface DressingWord {
  readonly part: TableDressingPart;
  readonly words: string;
}

/** What one table is dressed with. */
export interface PieceDressing {
  /**
   * The linen chosen for it on the plan. Null where none is, which the plan
   * keeps for "None" and for a table nobody has chosen anything for alike.
   */
  readonly linen: TableLinenStyle | null;
  /** In the order of TABLE_DRESSING_PARTS, never empty. */
  readonly says: readonly DressingWord[];
}

/** A placed piece as the API reads it: its catalogue id where it has one, and what the catalogue calls it. */
export interface DressedPieceSource {
  readonly assetDefinitionId?: string;
  readonly assetName: string;
  readonly assetCategory: string;
}

const LINEN_WORDS: Readonly<Record<TableLinenStyle, string>> = { white: "White linen", black: "Black linen" };

/** The planner's own limits for the two typed fields (PlacedObjectMetadataSchema). */
const CHAIR_STYLE_MOST = 40;
const CENTREPIECE_MOST = 80;

/** The rule for a table reads its slug. A piece the catalogue does not know has none, and is taken for an ordinary table. */
function slugOf(piece: DressedPieceSource): string {
  const own = CANONICAL_ASSETS.find((asset) => asset.id === piece.assetDefinitionId)
    ?? CANONICAL_ASSETS.find((asset) => asset.name === piece.assetName);
  return own?.slug ?? "";
}

/** Typed words as a note's are read: the blanks around them gone, nothing else changed. Null when nothing is left. */
function typed(value: unknown, most: number): string | null {
  if (typeof value !== "string") return null;
  // A row can hold more than the planner lets anybody type. Never half a character: PostgreSQL refuses one in a sheet.
  const words = value.trim().slice(0, most).replace(/[\uD800-\uDBFF]$/u, "").trim();
  return words.length === 0 ? null : words;
}

/** "plates", "plates and cutlery", "plates, cutlery and glasses". */
function listed(parts: readonly string[]): string {
  const last = parts.at(-1) ?? "";
  return parts.length < 2 ? last : `${parts.slice(0, -1).join(", ")} and ${last}`;
}

const SERVICE_PART_NAMES = Object.keys(TABLE_SERVICE_PARTS) as readonly TableServicePart[];

/** What a service lays, by the number it names its parts with; null for the older planner's "dinner" and for anything else. */
function serviceParts(token: unknown): readonly TableServicePart[] | null {
  if (!isTableSettingToken(token) || token === "dinner") return null;
  const service = Number(token.slice("service-".length));
  return SERVICE_PART_NAMES.filter((part) => (service & TABLE_SERVICE_PARTS[part]) !== 0);
}

/**
 * The place setting. A service stands beside `tableSetting`, which says
 * "dinner" when the service has plates (plan-projection.ts). Where the two
 * disagree, the service was left behind by an older plan and `tableSetting` is
 * what the planner shows.
 */
function settingWords(tableSetting: unknown, serviceToken: unknown): string | null {
  const dinner = tableSetting === "dinner";
  const parts = serviceParts(serviceToken);
  if (parts !== null && parts.includes("plates") === dinner) {
    return parts.length === 0 ? null : `Place setting: ${listed(parts)}`;
  }
  return dinner ? "Dinner place setting" : null;
}

/**
 * What the plan dresses this piece with, or null when that is nothing. Only
 * what the planner offers for the piece is said: linen on a table that has no
 * cloth of its own, the rest on a table people dine at. Anything else in its
 * details was left there by another table and shows nowhere on the plan.
 */
export function pieceDressing(piece: DressedPieceSource, details: unknown): PieceDressing | null {
  if (piece.assetCategory !== "table" || typeof details !== "object" || details === null) return null;
  const held = details as Readonly<Record<string, unknown>>;
  const item: TableSource = { category: "table", slug: slugOf(piece) };
  const dining = isDiningTableItem(item);
  // A cloth with no colour recorded is black, as the planner draws it.
  const linen = !canApplyTableLinenToItem(item) || held["clothed"] !== true ? null
    : held["clothStyle"] === "white" ? "white" : "black";
  const setting = dining ? settingWords(held["tableSetting"], held["serviceToken"]) : null;
  const chairs = dining ? typed(held["chairStyle"], CHAIR_STYLE_MOST) : null;
  const centrepiece = dining ? typed(held["centerpiece"], CENTREPIECE_MOST) : null;
  const says: DressingWord[] = [
    ...(linen === null ? [] : [{ part: "linen" as const, words: LINEN_WORDS[linen] }]),
    ...(setting === null ? [] : [{ part: "setting" as const, words: setting }]),
    ...(chairs === null ? [] : [{ part: "chairs" as const, words: `Chairs: ${chairs}` }]),
    ...(centrepiece === null ? [] : [{ part: "centrepiece" as const, words: `Centrepiece: ${centrepiece}` }]),
  ];
  return says.length === 0 ? null : { linen, says };
}

/**
 * Whether a piece that comes with a table by rule is the hall's black cloth
 * ("Black Round Table Linen", hallkeeper-accessories.ts), which is not laid
 * where the planner chose white.
 */
export function isBlackLinen(accessoryName: string): boolean {
  return /^black\b.*\b(?:linen|cloth|tablecloth)$/iu.test(accessoryName.trim());
}

// --- The tables of one line -------------------------------------------------

/**
 * One thing that some or all of a line's tables are dressed with. It says how
 * many tables and which, not a finished sentence: the paper puts several of the
 * sheet's lines on one, and "2 of 4 tables" in one part of the room and none of
 * four in another is 2 of 8 there.
 */
export const TableDressingSchema = z.object({
  part: z.enum(TABLE_DRESSING_PARTS),
  /** Ready to read: "White linen", "Centrepiece: low white florals". */
  words: z.string().min(1).max(200),
  /** How many of the line's tables have it. */
  tables: z.number().int().positive(),
  /** Those tables by name, where each has one that no other table of the line has. */
  names: z.array(z.string().min(1).max(80)).optional(),
});
export type TableDressing = z.infer<typeof TableDressingSchema>;

/** One table of a line: the planner's name for it, and what it is dressed with. */
export interface LineTable {
  readonly name: string | null;
  readonly dressing: PieceDressing | null;
}

/**
 * The parts in their order; of one part, what most tables have first, then by
 * the words. The same plan then reads the same whatever order its pieces come
 * back in.
 */
export function inDressingOrder<T extends { readonly part: TableDressingPart; readonly words: string; readonly tables: number }>(entries: Iterable<T>): T[] {
  return [...entries].sort((a, b) => TABLE_DRESSING_PARTS.indexOf(a.part) - TABLE_DRESSING_PARTS.indexOf(b.part)
    || b.tables - a.tables
    || (a.words < b.words ? -1 : a.words > b.words ? 1 : 0));
}

/** What the tables of one line of the sheet are dressed with; empty where none of them is. */
export function lineDressing(tables: readonly LineTable[]): TableDressing[] {
  const wearing = new Map<string, number>();
  for (const { name } of tables) if (name !== null) wearing.set(name, (wearing.get(name) ?? 0) + 1);
  const said = new Map<string, DressingWord & { readonly of: LineTable[] }>();
  for (const table of tables) for (const { part, words } of table.dressing?.says ?? []) {
    const key = `${part}|${words}`;
    const entry = said.get(key) ?? { part, words, of: [] };
    entry.of.push(table);
    said.set(key, entry);
  }
  return inDressingOrder([...said.values()].map(({ part, words, of }): TableDressing => {
    const names = of.flatMap(({ name }) => (name !== null && wearing.get(name) === 1 ? [name] : []));
    return {
      part, words, tables: of.length,
      ...(names.length === of.length ? { names: names.sort((a, b) => a.localeCompare(b, "en-GB", { numeric: true })) } : {}),
    };
  }));
}
