import { z } from "zod";
import { ActionSchema, JsonValueSchema } from "./action.js";

// ---------------------------------------------------------------------------
// Action-log ingestion contract — G4 Slice 3 (03 §2).
//
// The web client flushes its append-only log to the API in batches. The
// Action envelope's JsonValueSchema recurses via z.lazy, so ingestion runs
// these bounds BEFORE that parse: an adversarial body can never drive the
// recursive descent (depth cap, iteratively measured) nor bloat a row
// (serialized byte cap). Fastify's bodyLimit gates raw request size
// upstream; these are the semantic per-action/per-batch caps.
// ---------------------------------------------------------------------------

export const ACTION_LOG_MAX_BATCH = 500;
/** The action-log route's body limit: the most one request may carry, in
 *  bytes of its raw UTF-8 body. The route sets it as its own bodyLimit and
 *  states it in its answers, so a sender knows what can never travel. */
export const ACTION_LOG_MAX_REQUEST_BYTES = 2_000_000;
/** Per action, the UTF-8 bytes of its JSON as PostgreSQL stores it
 *  (storedJsonBytes): what the log's read weighs and sends, so a stored row's
 *  payload and inverse never weigh more than this, numbers written out in
 *  full included. One gesture records every piece it touched, both ways: Lay
 *  out for 90 guests is one action of about 89 kB (9 rounds and 90 chairs), a
 *  fill over the room's most rounds about 340 kB. The rule that ties it to the
 *  request limit: the JSON that travels is never more than the stored form,
 *  and an action at this cap, in the largest batch envelope a request can
 *  have, still fits one request, so the schema never takes an action no
 *  request can carry. What one request can store stays bounded by the body
 *  limit however it is split. */
export const ACTION_MAX_BYTES = 1_900_000;
/** The action_log.revision column is a PostgreSQL integer. */
const REVISION_MAX = 2_147_483_647;
/** Nesting depth of the whole envelope (payload sits at depth 2). */
export const ACTION_MAX_DEPTH = 32;

/** How many bytes a text takes in UTF-8, the way a request body carries it,
 *  without encoding it. Half of a surrogate pair counts as the three bytes
 *  of the replacement character an encoder writes for it. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && isLowSurrogate(text.charCodeAt(index + 1))) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

function isLowSurrogate(unit: number): boolean {
  return unit >= 0xdc00 && unit <= 0xdfff;
}

/** How many characters PostgreSQL writes for a number that JSON.stringify
 *  wrote as `text`. jsonb keeps a number as numeric, and numeric writes it in
 *  full decimal, never with an exponent: as many places after the point as the
 *  text's own fraction digits less its exponent (none when that is negative),
 *  every digit before the point, and no minus sign on zero. So 1e308 is 309
 *  characters and 5e-324 is 326. */
function numericTextLength(text: string): number {
  const negative = text.startsWith("-");
  const unsigned = negative ? text.slice(1) : text;
  const [mantissa = "", exponentText] = unsigned.split(/[eE]/u);
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  const [whole = "", fraction = ""] = mantissa.split(".");
  const digits = whole + fraction;
  const point = whole.length + exponent;
  const scale = Math.max(0, fraction.length - exponent);
  let leadingZeros = 0;
  while (leadingZeros < Math.min(point, digits.length) && digits[leadingZeros] === "0") leadingZeros += 1;
  const integerLength = point <= leadingZeros ? 1 : point - leadingZeros;
  const zero = !/[1-9]/u.test(digits);
  return (negative && !zero ? 1 : 0) + integerLength + (scale > 0 ? scale + 1 : 0);
}

/** A value JSON.stringify leaves out of an object, or writes as null in an array. */
function isUnwritten(value: unknown): boolean {
  return value === undefined || typeof value === "function" || typeof value === "symbol";
}

/**
 * How many bytes a JSON value takes as PostgreSQL writes it out of a jsonb
 * column, in UTF-8: what the action log's read weighs and sends. That is the
 * JSON JSON.stringify writes, with a space after each ':' and ',', and each
 * number in full decimal (numericTextLength). It is never less than the JSON
 * that travels in a request. Walked with an explicit stack.
 */
export function storedJsonBytes(value: unknown): number {
  let bytes = 0;
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    let node = stack.pop();
    if (node !== null && typeof node === "object" && typeof (node as { toJSON?: unknown }).toJSON === "function") {
      node = (node as { toJSON: () => unknown }).toJSON();
    }
    if (node === null || isUnwritten(node)) {
      bytes += 4;
    } else if (typeof node === "string") {
      bytes += utf8ByteLength(JSON.stringify(node));
    } else if (typeof node === "number") {
      bytes += Number.isFinite(node) ? numericTextLength(JSON.stringify(node)) : 4;
    } else if (typeof node === "boolean") {
      bytes += node ? 4 : 5;
    } else if (Array.isArray(node)) {
      bytes += 2 + Math.max(0, node.length - 1) * 2;
      for (const child of node as unknown[]) stack.push(child);
    } else if (typeof node === "object") {
      const members = Object.entries(node).filter(([, child]) => !isUnwritten(child));
      bytes += 2 + Math.max(0, members.length - 1) * 2;
      for (const [key, child] of members) {
        bytes += utf8ByteLength(JSON.stringify(key)) + 2;
        stack.push(child);
      }
    } else if (typeof node === "bigint") {
      // JSON.stringify refuses a bigint, and so does the schema.
      bytes += node.toString().length;
    }
  }
  return bytes;
}

/** Why PostgreSQL cannot store this text in a jsonb or text column, or null:
 *  a NUL character, or half of a surrogate pair (an emoji cut in two). */
function unstorableText(text: string): "a NUL character" | "half of a surrogate pair" | null {
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit === 0) return "a NUL character";
    if (unit >= 0xd800 && unit <= 0xdbff) {
      if (!isLowSurrogate(text.charCodeAt(index + 1))) return "half of a surrogate pair";
      index += 1;
    } else if (isLowSurrogate(unit)) return "half of a surrogate pair";
  }
  return null;
}

/** The first text in a JSON value, keys included, that PostgreSQL cannot
 *  store, walked with an explicit stack. */
function firstUnstorableText(value: unknown): string | null {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const node = stack.pop();
    if (typeof node === "string") {
      const problem = unstorableText(node);
      if (problem !== null) return problem;
      continue;
    }
    if (node === null || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      for (const child of node) stack.push(child);
      continue;
    }
    for (const [key, child] of Object.entries(node)) {
      const problem = unstorableText(key);
      if (problem !== null) return problem;
      stack.push(child);
    }
  }
  return null;
}

/** Iterative nesting depth — an explicit stack, so a hostile chain returns
 *  a number instead of overflowing the call stack. Primitives are depth 1. */
export function jsonDepth(value: unknown): number {
  let deepest = 0;
  const stack: { readonly node: unknown; readonly depth: number }[] = [{ node: value, depth: 1 }];
  while (stack.length > 0) {
    const item = stack.pop();
    if (item === undefined) break;
    if (item.depth > deepest) deepest = item.depth;
    if (item.node === null || typeof item.node !== "object") continue;
    const children = Array.isArray(item.node) ? item.node : Object.values(item.node);
    for (const child of children) stack.push({ node: child, depth: item.depth + 1 });
  }
  return deepest;
}

/** Bounds first, envelope parse second — order is the whole point. Depth is
 *  measured before serialization so JSON.stringify's own recursion never
 *  sees a pathological chain either. Text PostgreSQL cannot store is refused
 *  here, so the route answers 400 for it rather than failing at the insert.
 *  Exported: AI proposals (slice 4) bound their ghost actions with the same
 *  discipline as ingestion. */
export const BoundedActionSchema = z.preprocess((input, ctx) => {
  const depth = jsonDepth(input);
  if (depth > ACTION_MAX_DEPTH) {
    ctx.addIssue({
      code: "custom",
      message: `action nesting depth ${String(depth)} exceeds ${String(ACTION_MAX_DEPTH)}`,
    });
    return z.NEVER;
  }
  const unstorable = firstUnstorableText(input);
  if (unstorable !== null) {
    ctx.addIssue({ code: "custom", message: `action text holds ${unstorable}, which cannot be stored` });
    return z.NEVER;
  }
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(input);
  } catch {
    serialized = undefined;
  }
  if (serialized === undefined || storedJsonBytes(input) > ACTION_MAX_BYTES) {
    ctx.addIssue({
      code: "custom",
      message: `action exceeds ${String(ACTION_MAX_BYTES)} bytes of UTF-8 JSON as PostgreSQL stores it`,
    });
    return z.NEVER;
  }
  return input;
}, ActionSchema);

export const ActionLogBatchSchema = z
  .object({
    batchId: z.uuid(),
    /** The configuration revision the client had when it flushed — anchors
     *  the audit trail to the save history without claiming causality. */
    revision: z.number().int().nonnegative().max(REVISION_MAX),
    actions: z
      .array(BoundedActionSchema)
      .min(1)
      .max(ACTION_LOG_MAX_BATCH)
      // Cross-batch retries dedup server-side by action id; duplicates
      // WITHIN one batch would leave the accepted/duplicates accounting to
      // Postgres's intra-statement conflict semantics. Forbidden outright.
      .superRefine((actions, ctx) => {
        // A uuid column holds one id however its letters are cased.
        const seen = new Set<string>();
        for (const [index, action] of actions.entries()) {
          const id = action.id.toLowerCase();
          if (seen.has(id)) {
            ctx.addIssue({
              code: "custom",
              message: `duplicate action id in batch: ${action.id}`,
              path: [index, "id"],
            });
          }
          seen.add(id);
        }
      }),
  })
  .strict();
export type ActionLogBatch = z.infer<typeof ActionLogBatchSchema>;

/** Depth-capped JsonValue for READ paths (audit pages, replay tooling):
 *  the same guard order as ingestion — the iterative depth measure runs
 *  before JsonValueSchema's recursive descent, so a pathological blob is
 *  rejected instead of overflowing the parser's call stack. */
export const BoundedJsonValueSchema = z.preprocess((input, ctx) => {
  const depth = jsonDepth(input);
  if (depth > ACTION_MAX_DEPTH) {
    ctx.addIssue({
      code: "custom",
      message: `nesting depth ${String(depth)} exceeds ${String(ACTION_MAX_DEPTH)}`,
    });
    return z.NEVER;
  }
  return input;
}, JsonValueSchema);
