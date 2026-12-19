import {
  EventInstructionsSchema,
  emptyEventInstructions,
  normalizeProtectedPremises,
  type EventInstructions,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// Event details: a save changes only what its sheet changed (T-935)
//
// The Event details sheet reads a layout's instructions once, when it opens,
// and sends the whole set back when it saves. Two people with the sheet open,
// or a client's sheet filled in from their remembered allergy note, used to
// put their opening copy back over anything saved meanwhile, a colleague's
// allergy note included. A save now carries the copy its sheet opened with
// (the base) beside the edited copy, and the route merges them onto the
// instructions as stored when it writes, field by field:
//
//   - a field the sheet left as it opened keeps what is stored now;
//   - a field changed on the sheet and nowhere else takes the sheet's value;
//   - a field changed on the sheet and elsewhere, to different values, is a
//     collision: nothing is written, and the sheet is told where.
//
// Objects are merged key by key, so two people may change different dietary
// counts, or the contact's phone and email. A list (phase deadlines, doors),
// a piece of text, a number and a block added or removed whole are each one
// value. All three copies are compared as the sheet holds them: parsed with
// their defaults, the Martyn's Law record normalised, so a key that an older
// record lacks is never taken for a change.
// ---------------------------------------------------------------------------

export type InstructionsMerge =
  | { readonly kind: "merged"; readonly instructions: EventInstructions }
  | {
    readonly kind: "conflict";
    /** The fields of the instructions (the sheet's sections) where the save collided, in the schema's order. */
    readonly sections: readonly string[];
    /** The base with the stored value at each collision. A save sent with it puts the sheet's own values
     *  there, and still keeps every change made elsewhere that it did not collide with. */
    readonly baseToOverwrite: EventInstructions;
  };

/** The answer to a save whose sheet sent no base: an open page from before the base existed. Nothing is written. */
export const INSTRUCTIONS_BASE_REQUIRED_BODY = {
  error: "This page is out of date, so these event details were not saved. Copy anything you typed, then reload the page and save again.",
  code: "INSTRUCTIONS_BASE_REQUIRED",
} as const;

/** The answer to a save that collided with a change made elsewhere. Nothing is written. */
export function instructionsChangedBody(merge: Extract<InstructionsMerge, { kind: "conflict" }>): {
  readonly error: string;
  readonly code: "INSTRUCTIONS_CHANGED";
  readonly details: { readonly sections: readonly string[]; readonly baseToOverwrite: EventInstructions };
} {
  return {
    error: "These event details were changed elsewhere after they were opened, in a part this save changes too. Nothing was saved.",
    code: "INSTRUCTIONS_CHANGED",
    details: { sections: merge.sections, baseToOverwrite: merge.baseToOverwrite },
  };
}

/**
 * Stored instructions as the sheet would hold them on opening: parsed with
 * their defaults, the Martyn's Law record normalised. Anything that does not
 * read as instructions (none stored, or a value written from outside the
 * route) is the empty set, which is what the sheet opens with then.
 */
export function settledInstructions(value: unknown): EventInstructions {
  const parsed = EventInstructionsSchema.safeParse(value);
  return parsed.success ? settle(parsed.data) : emptyEventInstructions();
}

/** Merges a sheet's save onto the instructions as stored now. See the note at the top. */
export function mergeInstructions(base: EventInstructions, mine: EventInstructions, current: EventInstructions): InstructionsMerge {
  const was = plain(settle(base));
  const now = plain(settle(current));
  const collisions: (readonly string[])[] = [];
  const merged = mergeValue(was, plain(settle(mine)), now, [], collisions);
  if (collisions.length === 0) return { kind: "merged", instructions: settle(EventInstructionsSchema.parse(merged)) };
  const collided = new Set(collisions.map((path) => path[0]));
  let overwrite = was;
  for (const path of collisions) overwrite = withValueAt(overwrite, path, valueAt(now, path));
  return {
    kind: "conflict",
    sections: Object.keys(EventInstructionsSchema.shape).filter((section) => collided.has(section)),
    baseToOverwrite: settle(EventInstructionsSchema.parse(overwrite)),
  };
}

function settle(instructions: EventInstructions): EventInstructions {
  return { ...instructions, protectedPremises: normalizeProtectedPremises(instructions.protectedPremises) };
}

/** As JSON holds it: an absent key and a key holding undefined are the same. */
function plain(value: EventInstructions): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Equal as JSON values, whatever the order of an object's keys. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

function mergeValue(base: unknown, mine: unknown, current: unknown, path: readonly string[], collisions: (readonly string[])[]): unknown {
  if (sameValue(mine, base)) return current;
  if (sameValue(current, base) || sameValue(current, mine)) return mine;
  if (isRecord(base) && isRecord(mine) && isRecord(current)) {
    const out: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(current)])) {
      const value = mergeValue(base[key], mine[key], current[key], [...path, key], collisions);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  collisions.push(path);
  return current;
}

function valueAt(root: unknown, path: readonly string[]): unknown {
  let at = root;
  for (const key of path) at = isRecord(at) ? at[key] : undefined;
  return at;
}

/** A copy of `root` holding `value` at `path`, or nothing there when `value` is undefined. */
function withValueAt(root: unknown, path: readonly string[], value: unknown): unknown {
  const [key, ...rest] = path;
  if (key === undefined) return value;
  const record = isRecord(root) ? root : {};
  const next = withValueAt(record[key], rest, value);
  const others = Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
  return next === undefined ? others : { ...others, [key]: next };
}
