// ---------------------------------------------------------------------------
// The parts of the ordering search that need no rig: who owns a state, the file
// a layer is handed on in, the time guard of a job, and the bookkeeping of the
// search around a known order. A state is reached only by replaying its string
// of moves, one byte a move, so a layer is a list of strings and their keys.
// ---------------------------------------------------------------------------

const HASH = /^[0-9a-f]{32}$/u;

// --- who owns a state -----------------------------------------------------------------------------------------------

/** The shard that expands a state: the first four bytes of its key, taken as a number, modulo the number of shards. */
export function ownerShard(hash: string, shards: number): number {
  if (!HASH.test(hash)) throw new RangeError(`not a key: ${hash}`);
  if (!Number.isInteger(shards) || shards < 1) throw new RangeError(`not a number of shards: ${String(shards)}`);
  return Number.parseInt(hash.slice(0, 8), 16) % shards;
}

// --- the file a layer is handed on in -------------------------------------------------------------------------------

export class FrontierFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FrontierFormatError";
  }
}

/** What a file of states says of itself, on its first line. Files of different runs never meet. */
export interface FrontierHeader {
  readonly format: 1;
  readonly sweep: string;
  readonly layer: number;
  readonly shard: number;
  readonly shards: number;
  /** A hash of the alphabet's text, so that strings of one alphabet are never read as another's. */
  readonly alphabet: string;
  readonly head: string;
  readonly master: string;
  /** How many states follow: a file cut short is told by it. */
  readonly count: number;
  /** True for the states a job left for the next stage of the same layer. */
  readonly leftover: boolean;
}

/** A state of a layer: its key, the string of moves that reaches it, and the moves it need not try (a sleep set, often empty). */
export interface FrontierEntry {
  readonly hash: string;
  readonly moves: readonly number[];
  readonly sleep: readonly number[];
}

export interface Frontier {
  readonly header: FrontierHeader;
  readonly entries: readonly FrontierEntry[];
}

function toHex(bytes: readonly number[]): string {
  return bytes.map((byte) => {
    if (!Number.isInteger(byte) || byte < 0 || byte > 255) throw new FrontierFormatError(`not a byte: ${String(byte)}`);
    return byte.toString(16).padStart(2, "0");
  }).join("");
}

function fromHex(text: string): number[] {
  if (text.length % 2 !== 0 || !/^[0-9a-f]*$/u.test(text)) throw new FrontierFormatError(`not bytes in hex: ${text}`);
  const bytes: number[] = [];
  for (let at = 0; at < text.length; at += 2) bytes.push(Number.parseInt(text.slice(at, at + 2), 16));
  return bytes;
}

export function encodeEntry(entry: FrontierEntry): string {
  if (!HASH.test(entry.hash)) throw new FrontierFormatError(`not a key: ${entry.hash}`);
  return `${entry.hash}\t${toHex(entry.moves)}\t${toHex(entry.sleep)}`;
}

export function decodeEntry(line: string): FrontierEntry {
  const parts = line.split("\t");
  const [hash, moves, sleep] = parts;
  if (parts.length !== 3 || hash === undefined || moves === undefined || sleep === undefined || !HASH.test(hash)) {
    throw new FrontierFormatError(`not a state: ${line}`);
  }
  return { hash, moves: fromHex(moves), sleep: fromHex(sleep) };
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function readHeader(line: string): FrontierHeader {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    throw new FrontierFormatError("the first line is not a header");
  }
  if (typeof raw !== "object" || raw === null) throw new FrontierFormatError("the first line is not a header");
  const header = raw as Record<string, unknown>;
  const { format, sweep, layer, shard, shards, alphabet, head, master, count, leftover } = header;
  if (format !== 1) throw new FrontierFormatError(`format ${String(format)} is not one this reads`);
  if (typeof sweep !== "string" || typeof alphabet !== "string" || typeof head !== "string" || typeof master !== "string"
    || !isCount(layer) || !isCount(shard) || !isCount(shards) || !isCount(count) || typeof leftover !== "boolean" || shards < 1 || shard >= shards) {
    throw new FrontierFormatError("the header is incomplete");
  }
  return { format: 1, sweep, layer, shard, shards, alphabet, head, master, count, leftover };
}

/** A file of states: a header line, then one line a state. */
export function writeFrontier(header: Omit<FrontierHeader, "count" | "format">, entries: readonly FrontierEntry[]): string {
  const full: FrontierHeader = { format: 1, ...header, count: entries.length };
  return `${JSON.stringify(full)}\n${entries.map((entry) => `${encodeEntry(entry)}\n`).join("")}`;
}

export function readFrontier(text: string): Frontier {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const first = lines[0];
  if (first === undefined) throw new FrontierFormatError("the file is empty");
  const header = readHeader(first);
  const entries = lines.slice(1).map(decodeEntry);
  if (entries.length !== header.count) {
    throw new FrontierFormatError(`the header says ${String(header.count)} states and the file holds ${String(entries.length)}: the file is cut short`);
  }
  return { header, entries };
}

/** The shorter string first, and among strings of one length the least. */
function compareMoves(one: readonly number[], other: readonly number[]): number {
  if (one.length !== other.length) return one.length - other.length;
  for (let at = 0; at < one.length; at += 1) {
    const difference = (one[at] ?? 0) - (other[at] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * Every producer's file for one owner shard of one layer, as one list: a state met by several producers is kept once, by
 * its shortest string and, among equals, its least, so that the answer does not depend on the order the files came in.
 * Files of different runs, layers, shards or alphabets are refused.
 */
export function mergeFrontiers(files: readonly Frontier[]): FrontierEntry[] {
  const first = files[0];
  if (first === undefined) return [];
  for (const file of files) {
    const one = file.header;
    const base = first.header;
    if (one.sweep !== base.sweep || one.layer !== base.layer || one.shard !== base.shard || one.shards !== base.shards
      || one.alphabet !== base.alphabet || one.head !== base.head || one.master !== base.master) {
      throw new FrontierFormatError("these files are not of one run, layer and shard");
    }
  }
  const kept = new Map<string, FrontierEntry>();
  for (const file of files) {
    for (const entry of file.entries) {
      const known = kept.get(entry.hash);
      if (known === undefined || compareMoves(entry.moves, known.moves) < 0) kept.set(entry.hash, entry);
    }
  }
  return [...kept.values()].sort((one, other) => compareMoves(one.moves, other.moves));
}

/** Keeps only the entries that belong to this owner shard. */
export function ownedBy(entries: readonly FrontierEntry[], shard: number, shards: number): FrontierEntry[] {
  return entries.filter((entry) => ownerShard(entry.hash, shards) === shard);
}

// --- the guard of a job -----------------------------------------------------------------------------------------------

/** A job stops taking new chunks of parents this long after it started, and leaves the rest for the next stage of the layer. */
export const JOB_LIMIT_MS = 50 * 60_000;

export interface Expanded<T> {
  /** How many parents were expanded. */
  readonly done: number;
  /** The parents left for the next stage. */
  readonly leftover: readonly T[];
}

/**
 * Expands parents in chunks, and stops taking a new chunk once `limitMs` have passed since `startMs`, so that a job never
 * runs to its timeout and loses what it wrote.
 */
export function expandWithin<T>(
  parents: readonly T[], chunkSize: number, startMs: number, limitMs: number, now: () => number, expand: (chunk: readonly T[]) => void,
): Expanded<T> {
  if (!Number.isInteger(chunkSize) || chunkSize < 1) throw new RangeError(`not a chunk size: ${String(chunkSize)}`);
  let done = 0;
  while (done < parents.length && now() - startMs < limitMs) {
    expand(parents.slice(done, done + chunkSize));
    done = Math.min(done + chunkSize, parents.length);
  }
  return { done, leftover: parents.slice(done) };
}

// --- the search around a known order -----------------------------------------------------------------------------------

/**
 * The product search follows a known order b of moves, with j moves of it consumed and e edits spent. A state reached at
 * (j, e) is dropped if the same state was reached at the same j with as few edits or fewer.
 */
export class ProductSeen {
  readonly #fewest = new Map<string, number>();

  /** True if this state at this j and e is new or beats what was seen: the search goes on from it. */
  offer(hash: string, j: number, edits: number): boolean {
    const key = `${hash}:${String(j)}`;
    const known = this.#fewest.get(key);
    if (known !== undefined && known <= edits) return false;
    this.#fewest.set(key, edits);
    return true;
  }

  get size(): number {
    return this.#fewest.size;
  }
}

export type ProductKind = "match" | "substitute" | "insert" | "delete";

/** A step of the product search: the move played (none for a deletion), and where the search stands after it. */
export interface ProductStep {
  readonly kind: ProductKind;
  readonly move: number | null;
  readonly j: number;
  readonly edits: number;
}

/**
 * The steps from a point of the product search: the anchor's next move if it is enabled (no edit); any other enabled move in
 * its place (one edit, the anchor's move spent); any enabled move put in before it (one edit, the anchor's move still to
 * come); and the anchor's move left out, nothing played (one edit). No step spends more than `maxEdits` edits in all.
 */
export function productSteps(anchor: readonly number[], j: number, edits: number, enabled: readonly number[], maxEdits: number): ProductStep[] {
  const steps: ProductStep[] = [];
  const next = anchor[j];
  if (next !== undefined && enabled.includes(next)) steps.push({ kind: "match", move: next, j: j + 1, edits });
  if (edits >= maxEdits) return steps;
  for (const move of enabled) {
    if (next !== undefined && move !== next) steps.push({ kind: "substitute", move, j: j + 1, edits: edits + 1 });
    steps.push({ kind: "insert", move, j, edits: edits + 1 });
  }
  if (next !== undefined) steps.push({ kind: "delete", move: null, j: j + 1, edits: edits + 1 });
  return steps;
}
