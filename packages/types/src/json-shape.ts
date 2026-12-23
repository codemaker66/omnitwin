// ---------------------------------------------------------------------------
// A look over a value's shape, before any schema reads it.
//
// checkJsonShape answers three questions about a value in one walk: does it
// nest deeper than the caller takes, does a record in it hold a key the caller
// forbids, and is every number in it finite. The walk keeps its own stack, so
// it is as safe on a value a million levels deep as on a flat one; it looks at
// each value once and stops at the first it refuses. What it returns for a
// refusal is small whatever the value was.
//
// It imports nothing and knows no schema. A schema, a route or a reader calls
// it with its own limits on a value it has not parsed yet (a request's body as
// JSON.parse returned it, a stored document), and parses only what it takes.
//
// It is made for parsed JSON, which is a tree. Given any other value it still
// ends, but it counts what a tree would hold: a list or record met twice
// (shared by two places) is walked again each time, a list with holes is
// walked over its declared length, and a value that holds itself is walked
// until the depth limit refuses it. The optional budget of values (maxValues)
// bounds how many values the walk reads and looks at, for such a value as well
// as for a wide one. A list is never copied, and a record's members are read
// one at a time as the walk reaches them; but a record's own keys are listed
// in full when the walk enters it, so a record of very many keys costs that
// listing even when the budget stops the walk at its first members.
// ---------------------------------------------------------------------------

/** What the caller takes. */
export interface JsonShapeLimits {
  /** The deepest nesting taken, counted as jsonDepth counts it: a value that
   *  holds nothing is 1 (a text, a number, `[]`, `{}`), and each list or
   *  record round a value adds one, so `[1]` is 2 and `{"a":[1]}` is 3. A
   *  whole number of at least 1. */
  readonly maxDepth: number;
  /** Keys refused as a record's own key, wherever the record is. A key a
   *  record only inherits is not one of its own. */
  readonly forbiddenKeys: readonly string[];
  /** Optional: the most values taken, counted as the walk meets them: the
   *  whole value is one, and each member of each list or record one more, so
   *  `{"a":[1,2]}` holds 4. A list or record met twice counts twice, and a list
   *  counts every position up to its length, holes included. A whole number of
   *  at least 1; with none given, any number of values is taken. It bounds the
   *  values read and looked at, not the listing of one record's keys, which
   *  the walk makes in full when it enters the record. */
  readonly maxValues?: number;
}

export type JsonShapeRefusalReason = "too-deep" | "too-many-values" | "forbidden-key" | "non-finite-number";

/** Why a value was refused, and where. Never larger than a few lines: the
 *  path has at most `maxDepth` steps, a key in it is cut at
 *  JSON_SHAPE_PATH_KEY_MAX characters, and the message quotes nothing of the
 *  value but a forbidden key, cut the same way. Safe to send back as it is. */
export interface JsonShapeRefusal {
  readonly reason: JsonShapeRefusalReason;
  /** From the top of the value to what was refused: a record's key, or a
   *  list's position counted from 0. The value itself is `[]`. For a forbidden
   *  key the last step is that key; for a value too deep, the first value
   *  found past the limit; for too many values, the first value past the
   *  budget. */
  readonly path: readonly (string | number)[];
  readonly message: string;
}

/** The most characters of a record's key a refusal carries; a longer key is
 *  cut to these and ends in "...". */
export const JSON_SHAPE_PATH_KEY_MAX = 64;

/** One list or record the walk is inside. Its members are read one at a time,
 *  as the walk reaches them: a list's by position, a record's by its own
 *  enumerable keys (`keys`, in their own order). `taken` is how many of its
 *  members the walk has taken up. */
type OpenContainer =
  | { readonly list: readonly unknown[]; readonly record: null; readonly keys: null; taken: number }
  | { readonly list: null; readonly record: Readonly<Record<string, unknown>>; readonly keys: readonly string[]; taken: number };

function sizeOf(container: OpenContainer): number {
  return container.list === null ? container.keys.length : container.list.length;
}

function shortKey(key: string): string {
  return key.length > JSON_SHAPE_PATH_KEY_MAX ? `${key.slice(0, JSON_SHAPE_PATH_KEY_MAX)}...` : key;
}

/** Where the value in hand is: the member last taken up of each open list or
 *  record, outermost first. */
function pathTo(open: readonly OpenContainer[]): (string | number)[] {
  return open.map((container) => {
    const position = container.taken - 1;
    return container.list === null ? shortKey(container.keys[position] ?? "") : position;
  });
}

/**
 * Looks over `value` and returns null when it is within the limits, or the
 * first refusal in reading order: a value past the budget of `maxValues`, a
 * value nested deeper than `maxDepth`, a number that is not finite
 * (JSON.parse reads `1e999` as one), or a record holding one of
 * `forbiddenKeys` as its own key. A record's own keys are looked at before
 * its members.
 *
 * Lists are walked by position and every other object by its own enumerable
 * keys, as JSON.parse makes them. Nothing else about a value is judged: what
 * kind of value may stand where is the schema's to say, after this.
 *
 * Throws a RangeError when `maxDepth`, or `maxValues` when given, is not a
 * whole number of at least 1: a limit that cannot refuse anything is a
 * mistake in the caller.
 */
export function checkJsonShape(value: unknown, limits: JsonShapeLimits): JsonShapeRefusal | null {
  const { maxDepth, forbiddenKeys, maxValues } = limits;
  if (!Number.isInteger(maxDepth) || maxDepth < 1) {
    throw new RangeError("checkJsonShape: maxDepth must be a whole number of at least 1");
  }
  if (maxValues !== undefined && (!Number.isInteger(maxValues) || maxValues < 1)) {
    throw new RangeError("checkJsonShape: maxValues must be a whole number of at least 1");
  }
  let valuesTaken = 0;
  // The lists and records the walk is inside, outermost first. The value in
  // hand is a member of the last of them, so it sits one level below them all.
  const open: OpenContainer[] = [];
  let inHand = value;
  for (;;) {
    valuesTaken += 1;
    if (maxValues !== undefined && valuesTaken > maxValues) {
      return { reason: "too-many-values", path: pathTo(open), message: `holds more than ${String(maxValues)} values` };
    }
    if (open.length + 1 > maxDepth) {
      return { reason: "too-deep", path: pathTo(open), message: `nested deeper than ${String(maxDepth)} levels` };
    }
    if (typeof inHand === "number") {
      if (!Number.isFinite(inHand)) {
        return { reason: "non-finite-number", path: pathTo(open), message: "a number that is not finite" };
      }
    } else if (Array.isArray(inHand)) {
      open.push({ list: inHand, record: null, keys: null, taken: 0 });
    } else if (inHand !== null && typeof inHand === "object") {
      for (const key of forbiddenKeys) {
        if (Object.hasOwn(inHand, key)) {
          const named = shortKey(key);
          return { reason: "forbidden-key", path: [...pathTo(open), named], message: `forbidden record key: ${named}` };
        }
      }
      const record = inHand as Readonly<Record<string, unknown>>;
      open.push({ list: null, record, keys: Object.keys(record), taken: 0 });
    }
    // Step to the next member not yet looked at, leaving each list or record
    // that has none left. With nothing open, every value has been looked at.
    let innermost = open.at(-1);
    while (innermost !== undefined && innermost.taken >= sizeOf(innermost)) {
      open.pop();
      innermost = open.at(-1);
    }
    if (innermost === undefined) return null;
    inHand = innermost.list === null
      ? innermost.record[innermost.keys[innermost.taken] ?? ""]
      : innermost.list[innermost.taken];
    innermost.taken += 1;
  }
}
