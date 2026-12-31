import type { z } from "zod";

// ---------------------------------------------------------------------------
// How a page reads what the platform answers
//
// The shapes of the answers are strict, and hold the platform to them: it sends
// what they name and nothing else. A page cannot be as strict. It stays open
// for a whole day while the platform is released under it, so an answer may
// have grown since the page was made. A strict page would take that for no
// answer at all: a save that is on the platform would be sent again and again,
// and the plan said to be on this device alone.
//
// So a page leaves out what it does not know by name, and reads the rest as
// strictly as before. Whatever an older page may not overlook is therefore
// never sent as one more field: it is a new value of a list that the shape
// names (a reason, a part that is withheld), or a new name for the answer, and
// both are refused here.
// ---------------------------------------------------------------------------

/** The value without the keys that nobody named at that place. Everything else in it is the very same. */
function without(value: unknown, [step, ...rest]: readonly PropertyKey[], keys: readonly string[]): unknown {
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return value.map((one: unknown, at) => (at === step ? without(one, rest, keys) : one));
  const entries = Object.entries(value);
  return Object.fromEntries(step === undefined ? entries.filter(([key]) => !keys.includes(key)) : entries.map(([key, one]) => [key, key === step ? without(one, rest, keys) : one]));
}

/** An answer, read by its strict shape once what a later release has added to it is left out. */
export function readAnswer<T>(schema: z.ZodType<T>, answer: unknown): z.ZodSafeParseResult<T> {
  const read = schema.safeParse(answer);
  if (read.success) return read;
  const known = read.error.issues.reduce((left, issue) => (issue.code === "unrecognized_keys" ? without(left, issue.path, issue.keys) : left), answer);
  return known === answer ? read : schema.safeParse(known);
}
