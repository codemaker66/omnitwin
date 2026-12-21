import { createHash } from "node:crypto";

// ---------------------------------------------------------------------------
// What a state of the planner is, as the ordering search names it.
//
// The search reaches the same state by many strings of moves and must know it
// has met it. Two states are one when everything the planner can ever do next
// is the same, so the key of a state is its tree of values with every name the
// planner only compares for equality renamed by first appearance:
//   - row ids and identities, in one name space (a row brought back is its own
//     identity), numbered in the order a fixed walk of the tree meets them;
//   - local ids (the planner tests their prefix), in a space of their own;
//   - marks of put-backs, in a third;
//   - work values (a table's spot and centrepiece), in a fourth: equal values
//     stay equal, which is all the planner tests of them;
//   - revisions, by rank, with a gap between two ranks capped at three (the
//     planner compares revisions for equality, order and a gap of one or two).
// Then the least of four images is taken: the two pages swapped, the two
// tables swapped, both. The key is the first 128 bits of a SHA-1 of that text.
// Everything here is plain data: no planner, no clock, no rig.
// ---------------------------------------------------------------------------

/** The names the planner compares only for equality. */
export type NamedRole = "id" | "local" | "mark" | "work";
export type Role = NamedRole | "revision" | "person" | "table";

/** A value with a meaning for the key. A revision may name a scope, and ranks are then taken within it. */
export interface Tagged {
  readonly "~role": Role;
  readonly value: string | number;
  readonly scope?: string;
}

/** A record keyed by page or by table: swapping the two pages or tables exchanges the keys. */
export interface Labelled {
  readonly "~labelled": "person" | "table";
  readonly entries: { readonly [label: string]: KeyNode };
}

export type KeyNode = null | boolean | number | string | Tagged | Labelled | readonly KeyNode[] | { readonly [field: string]: KeyNode };

/** The most one gap between two revisions counts for. */
export const REVISION_GAP_CAP = 3;

export const rowId = (value: string): Tagged => ({ "~role": "id", value });
export const localId = (value: string): Tagged => ({ "~role": "local", value });
export const markOf = (value: string): Tagged => ({ "~role": "mark", value });
export const workValue = (value: string): Tagged => ({ "~role": "work", value });
export const revisionOf = (value: number, scope = ""): Tagged => ({ "~role": "revision", value, scope });
export const personOf = (value: string): Tagged => ({ "~role": "person", value });
export const tableOf = (value: string): Tagged => ({ "~role": "table", value });
export const byPerson = (entries: { readonly [label: string]: KeyNode }): Labelled => ({ "~labelled": "person", entries });
export const byTable = (entries: { readonly [label: string]: KeyNode }): Labelled => ({ "~labelled": "table", entries });

function isList(node: KeyNode): node is readonly KeyNode[] {
  return Array.isArray(node);
}

function isTagged(node: KeyNode): node is Tagged {
  return typeof node === "object" && node !== null && !isList(node) && "~role" in node;
}

function isLabelled(node: KeyNode): node is Labelled {
  return typeof node === "object" && node !== null && !isList(node) && "~labelled" in node;
}

// --- renaming ----------------------------------------------------------------------------------------------------

/** Every revision a tree names, by scope. */
function collectRevisions(node: KeyNode, into: Map<string, Set<number>>): void {
  if (node === null || typeof node !== "object") return;
  if (isList(node)) {
    for (const item of node) collectRevisions(item, into);
  } else if (isTagged(node)) {
    if (node["~role"] === "revision" && typeof node.value === "number") {
      const scope = node.scope ?? "";
      const known = into.get(scope) ?? new Set<number>();
      known.add(node.value);
      into.set(scope, known);
    }
  } else if (isLabelled(node)) {
    for (const value of Object.values(node.entries)) collectRevisions(value, into);
  } else {
    for (const value of Object.values(node)) collectRevisions(value, into);
  }
}

/** The ranks of some revisions: the least is 0, and each next one is the gap above it, at most `REVISION_GAP_CAP`. */
export function rankRevisions(revisions: Iterable<number>): ReadonlyMap<number, number> {
  const sorted = [...new Set(revisions)].sort((one, other) => one - other);
  const ranks = new Map<number, number>();
  let rank = 0;
  let previous: number | undefined;
  for (const revision of sorted) {
    if (previous !== undefined) rank += Math.min(revision - previous, REVISION_GAP_CAP);
    ranks.set(revision, rank);
    previous = revision;
  }
  return ranks;
}

interface Naming {
  readonly spaces: Readonly<Record<NamedRole, Map<string, number>>>;
  readonly ranks: ReadonlyMap<string, ReadonlyMap<number, number>>;
}

function nameOf(naming: Naming, role: NamedRole, value: string): number {
  const space = naming.spaces[role];
  const known = space.get(value);
  if (known !== undefined) return known;
  space.set(value, space.size);
  return space.size - 1;
}

function writeNumber(value: number): string {
  return Object.is(value, -0) ? "0" : String(value);
}

function write(node: KeyNode, naming: Naming): string {
  if (node === null) return "null";
  if (typeof node === "boolean") return node ? "true" : "false";
  if (typeof node === "number") return writeNumber(node);
  if (typeof node === "string") return JSON.stringify(node);
  if (isList(node)) return `[${node.map((item) => write(item, naming)).join(",")}]`;
  if (isTagged(node)) {
    const role = node["~role"];
    if (role === "revision") {
      const rank = naming.ranks.get(node.scope ?? "")?.get(Number(node.value));
      return `<r${String(rank ?? "?")}>`;
    }
    if (role === "person") return `<p${String(node.value)}>`;
    if (role === "table") return `<t${String(node.value)}>`;
    const letter = role === "id" ? "i" : role === "local" ? "l" : role === "mark" ? "m" : "w";
    return `<${letter}${String(nameOf(naming, role, String(node.value)))}>`;
  }
  if (isLabelled(node)) {
    const body = Object.keys(node.entries).sort().map((label) => `${JSON.stringify(label)}:${write(node.entries[label] ?? null, naming)}`);
    return `L${node["~labelled"]}{${body.join(",")}}`;
  }
  const body = Object.keys(node).sort().map((field) => `${JSON.stringify(field)}:${write(node[field] ?? null, naming)}`);
  return `{${body.join(",")}}`;
}

/** The text of a tree with every name renamed by first appearance, walked in a fixed order (lists in order, fields and labels sorted). */
export function canonicalText(node: KeyNode): string {
  const revisions = new Map<string, Set<number>>();
  collectRevisions(node, revisions);
  const ranks = new Map<string, ReadonlyMap<number, number>>();
  for (const [scope, values] of revisions) ranks.set(scope, rankRevisions(values));
  const naming: Naming = {
    spaces: { id: new Map<string, number>(), local: new Map<string, number>(), mark: new Map<string, number>(), work: new Map<string, number>() },
    ranks,
  };
  return write(node, naming);
}

/** The first 128 bits of a SHA-1 of a text, as 32 lowercase hex digits. */
export function keyHash(text: string): string {
  return createHash("sha1").update(text, "utf8").digest("hex").slice(0, 32);
}

// --- symmetry ----------------------------------------------------------------------------------------------------

/** The two pages and the two tables the search may swap. */
export interface Symmetry {
  readonly persons: readonly [string, string];
  readonly tables: readonly [string, string];
}

export const DEFAULT_SYMMETRY: Symmetry = { persons: ["A", "B"], tables: ["T", "U"] };

export type Image = "same" | "pages-swapped" | "tables-swapped" | "both-swapped";

export const IMAGES: readonly Image[] = ["same", "pages-swapped", "tables-swapped", "both-swapped"];

function swapped(label: string, pair: readonly [string, string]): string {
  return label === pair[0] ? pair[1] : label === pair[1] ? pair[0] : label;
}

function relabel(node: KeyNode, persons: boolean, tables: boolean, symmetry: Symmetry): KeyNode {
  if (node === null || typeof node !== "object") return node;
  if (isList(node)) return node.map((item) => relabel(item, persons, tables, symmetry));
  if (isTagged(node)) {
    if (node["~role"] === "person" && persons && typeof node.value === "string") return { ...node, value: swapped(node.value, symmetry.persons) };
    if (node["~role"] === "table" && tables && typeof node.value === "string") return { ...node, value: swapped(node.value, symmetry.tables) };
    return node;
  }
  if (isLabelled(node)) {
    const kind = node["~labelled"];
    const on = kind === "person" ? persons : tables;
    const pair = kind === "person" ? symmetry.persons : symmetry.tables;
    const entries: Record<string, KeyNode> = {};
    for (const [label, value] of Object.entries(node.entries)) entries[on ? swapped(label, pair) : label] = relabel(value, persons, tables, symmetry);
    return { "~labelled": kind, entries };
  }
  const record: Record<string, KeyNode> = {};
  for (const [field, value] of Object.entries(node)) record[field] = relabel(value, persons, tables, symmetry);
  return record;
}

/** The tree as it would be with the pages and the tables swapped as the image says. */
export function imageOf(node: KeyNode, symmetry: Symmetry, image: Image): KeyNode {
  return relabel(node, image === "pages-swapped" || image === "both-swapped", image === "tables-swapped" || image === "both-swapped", symmetry);
}

export interface CanonicalKey {
  readonly text: string;
  readonly hash: string;
  readonly image: Image;
}

function keyOf(node: KeyNode, image: Image): CanonicalKey {
  const text = canonicalText(node);
  return { text, hash: keyHash(text), image };
}

/** The key of a state: the least hash among its images, or of the tree itself when `symmetry` is null. */
export function canonicalKey(node: KeyNode, symmetry: Symmetry | null = DEFAULT_SYMMETRY): CanonicalKey {
  let best = keyOf(node, "same");
  if (symmetry === null) return best;
  for (const image of IMAGES) {
    if (image === "same") continue;
    const candidate = keyOf(imageOf(node, symmetry, image), image);
    if (candidate.hash < best.hash) best = candidate;
  }
  return best;
}
