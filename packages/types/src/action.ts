import { z } from "zod";

// ---------------------------------------------------------------------------
// The Action envelope — G4 (03 §1 principle 1).
//
// Every mutation in the product serializes to this one shape:
//   Action { id, actor, intent, payload, inverse, provenance, ts }
// It is the contract for undo provenance, the append-only audit log, session
// replay, and — later — the copilot's tool API and sync. Payload/inverse are
// intent-specific but must always be JSON values (serializable by
// construction); a CRDT layer can adopt the envelope without changes.
// ---------------------------------------------------------------------------

export const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T/;

/** Who performed the mutation. `ref` identifies the concrete user/agent. */
export const ACTION_ACTOR_KINDS = ["operator", "ai", "system"] as const;
export type ActionActorKind = (typeof ACTION_ACTOR_KINDS)[number];

export const ActionActorSchema = z
  .object({
    kind: z.enum(ACTION_ACTOR_KINDS),
    ref: z.string().trim().min(1).max(255).optional(),
  })
  .strict();
export type ActionActor = z.infer<typeof ActionActorSchema>;

/** Namespaced lowercase verb, e.g. `object.place`, `history.undo`. */
export const ACTION_INTENT_PATTERN = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$/;

/** The action_log.intent column's width (varchar(160) in the API's schema). */
export const ACTION_INTENT_MAX_LENGTH = 160;

/** Where the mutation came from (surface/tool), distinct from who did it. */
export const ActionProvenanceSchema = z
  .object({
    surface: z.string().trim().min(1).max(64),
    tool: z.string().trim().min(1).max(64).optional(),
  })
  .strict();
export type ActionProvenance = z.infer<typeof ActionProvenanceSchema>;

/** JSON value — payloads are serializable by construction. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/** Keys that must never appear in ingested JSON records: JSON.parse creates
 *  them as OWN properties, and any later spread/merge/assign over the blob
 *  turns them into prototype pollution. Enforced at every nesting depth. */
export const FORBIDDEN_JSON_KEYS = ["__proto__", "constructor", "prototype"] as const;

/** The guard runs BEFORE the record parse: zod's record parser rebuilds
 *  objects with plain assignment, where a `__proto__` key silently becomes
 *  the new object's prototype instead of an own property — a post-parse
 *  refine would never see it. */
const SafeJsonRecordSchema = z.preprocess((input, ctx) => {
  if (input !== null && typeof input === "object" && !Array.isArray(input)) {
    for (const key of FORBIDDEN_JSON_KEYS) {
      if (Object.hasOwn(input, key)) {
        ctx.addIssue({
          code: "custom",
          message: `forbidden record key: ${key}`,
        });
        return z.NEVER;
      }
    }
  }
  return input;
}, z.record(z.string(), z.lazy(() => JsonValueSchema)));

// Input is `unknown` (not JsonValue): the record branch's pre-parse pollution
// guard is a preprocess whose input type is deliberately wide — the schema
// validates arbitrary input down to JsonValue output.
export const JsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(JsonValueSchema),
    SafeJsonRecordSchema,
  ]),
);

export const ActionSchema = z
  .object({
    id: z.uuid(),
    actor: ActionActorSchema,
    intent: z
      .string()
      .max(ACTION_INTENT_MAX_LENGTH)
      .regex(ACTION_INTENT_PATTERN, "intent must be a namespaced lowercase verb, e.g. object.place"),
    /** Never null: the log's payload column holds a value for every action. */
    // A plain check, not a type guard: the payload's type stays JsonValue.
    payload: JsonValueSchema.refine((value): boolean => value !== null, "payload must not be null."),
    /** Intent-specific inverse; null only for log-management records
     *  (e.g. `log.summarized`) that do not represent a document mutation. */
    inverse: JsonValueSchema.nullable(),
    provenance: ActionProvenanceSchema,
    ts: z
      .string()
      .regex(ISO_DATE_TIME, "ts must be an ISO datetime.")
      .refine(isStorableInstant, "ts must be a real date in the years 1 to 9999."),
  })
  .strict();

/** A time the log can store: one that names a real instant, in a year a
 *  PostgreSQL timestamp holds and a four-digit ISO year can write. */
function isStorableInstant(ts: string): boolean {
  const ms = Date.parse(ts);
  if (!Number.isFinite(ms)) return false;
  const year = new Date(ms).getUTCFullYear();
  return year >= 1 && year <= 9999;
}
export type Action = z.infer<typeof ActionSchema>;
