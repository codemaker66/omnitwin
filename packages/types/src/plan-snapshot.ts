import { z } from "zod";
import type { TableShape } from "./asset-catalogue.js";
import { PlanDocumentV1Schema, PlanIdSchema, StoredPlanDocumentV1Schema, type PlanDocumentV1 } from "./plan-document.js";
import { PlanEnvelopeV1Schema } from "./plan-envelope.js";
import type { FloorPlanPoint } from "./space.js";

// ---------------------------------------------------------------------------
// The plan as it went to the venue, frozen with its version (T-1052).
//
// It stands in the key `plan` of the payload that a version's event sheet is
// stored as (configuration_sheet_snapshots.payload), and holds everything a
// reader needs to show the plan as it was then: the document, its room, and
// every kind of thing that stands in it. The sheet's own schema does not know
// the key and drops it, so no reader of a sheet is given a plan by accident:
// whoever wants it asks readFrozenPlan.
//
// The document holds no note, no mark that a piece has one, and nothing the
// server alone keeps. An erasure is the one thing that changes its words
// afterwards; the digest beside it names the version and stays, so the two
// need not agree and are not held together here.
//
// The contract is docs/engineering/studio-bridge.md, section 6.3.
// ---------------------------------------------------------------------------

export const PLAN_SNAPSHOT_SCHEMA = "plan-snapshot.v1";

/** The key of a sheet version's stored payload that the frozen plan stands in. */
export const FROZEN_PLAN_KEY = "plan";

/** What a kind of piece was when the plan was frozen. */
export interface FrozenCatalogueEntry {
  /** Null for a thing the canonical catalogue does not have, as is `tableShape`. */
  readonly slug: string | null;
  readonly name: string;
  readonly category: string;
  readonly widthM: number;
  readonly depthM: number;
  readonly heightM: number;
  readonly seatCount: number | null;
  readonly tableShape: TableShape | null;
}

export interface PlanSnapshotV1 {
  readonly schema: typeof PLAN_SNAPSHOT_SCHEMA;
  readonly configurationId: string;
  /** The version of the event sheet this stands in. */
  readonly version: number;
  /** The plan's revision that was frozen. */
  readonly revision: number;
  /** Of `document` as it was frozen (planContentDigest). It names the version and never changes again. */
  readonly contentDigest: string;
  readonly cause: "review-submit" | "enquiry";
  readonly frozenAt: string;
  /** `role` is the one they acted in, at the plan's venue. */
  readonly frozenBy: { readonly userId: string | null; readonly role: string };
  readonly venue: { readonly id: string; readonly slug: string; readonly name: string };
  readonly space: {
    readonly id: string; readonly slug: string; readonly name: string;
    readonly widthM: number; readonly lengthM: number; readonly heightM: number;
    readonly floorPlanOutline: readonly FloorPlanPoint[] };
  /** Every kind of piece in `document`, by its catalogue id. */
  readonly catalogue: Readonly<Record<string, FrozenCatalogueEntry>>;
  readonly document: PlanDocumentV1;
  /** What the plan says of its tables and counts, once that is worked out at the freeze. */
  readonly facts: null;
}

const TABLE_SHAPES = ["round", "rectangular"] as const satisfies readonly TableShape[];

const CatalogueEntrySchema = z.strictObject({
  slug: z.string().nullable(), name: z.string(), category: z.string(),
  widthM: z.number(), depthM: z.number(), heightM: z.number(),
  seatCount: z.number().int().nullable(), tableShape: z.enum(TABLE_SHAPES).nullable(),
});

/**
 * A document as a version keeps it: what travels and what is stored, both at once. So it has no note and no mark of one,
 * which a stored document cannot hold, and nothing the server alone keeps (`carried`), which never travels.
 */
const FrozenDocumentSchema = PlanDocumentV1Schema.superRefine((document, context) => {
  if (context.issues.length > 0) return;
  const kept = StoredPlanDocumentV1Schema.safeParse(document);
  if (kept.success) return;
  for (const issue of kept.error.issues) context.addIssue({ code: "custom", path: [...issue.path], message: issue.message });
});

/** Strict at every level. */
export const PlanSnapshotV1Schema: z.ZodType<PlanSnapshotV1> = z.strictObject({
  schema: z.literal(PLAN_SNAPSHOT_SCHEMA),
  configurationId: PlanIdSchema,
  version: z.number().int().min(1),
  revision: z.number().int().min(1),
  contentDigest: z.string().regex(/^[0-9a-f]{64}$/u, "Not a digest"),
  cause: z.enum(["review-submit", "enquiry"]),
  frozenAt: z.iso.datetime(),
  frozenBy: z.strictObject({ userId: PlanIdSchema.nullable(), role: z.string() }),
  // The venue and the room as the load of a plan answers them.
  venue: PlanEnvelopeV1Schema.shape.venue,
  space: PlanEnvelopeV1Schema.shape.space,
  catalogue: z.record(PlanIdSchema, CatalogueEntrySchema),
  document: FrozenDocumentSchema,
  facts: z.null(),
}).superRefine((plan, context) => {
  if (context.issues.length > 0) return;
  // Everything that stands in the room can be read without the live catalogue. A stack is of one kind, so its base says it.
  const missing = new Set(plan.document.room.pieces.map((piece) => piece.assetDefinitionId).filter((id) => !Object.hasOwn(plan.catalogue, id)));
  for (const id of missing) context.addIssue({ code: "custom", path: ["catalogue", id], message: "A kind of piece in the plan is not in its catalogue" });
});

/**
 * The frozen plan inside a version's stored payload; null when it has none or it cannot be read. A version made before
 * plans were frozen has none, and neither does a plan kept as rows.
 */
export function readFrozenPlan(payload: unknown): PlanSnapshotV1 | null {
  if (typeof payload !== "object" || payload === null || !Object.hasOwn(payload, FROZEN_PLAN_KEY)) return null;
  const read = PlanSnapshotV1Schema.safeParse((payload as Readonly<Record<string, unknown>>)[FROZEN_PLAN_KEY]);
  return read.success ? read.data : null;
}
