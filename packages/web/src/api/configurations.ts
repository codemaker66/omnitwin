import { z } from "zod";
import { ConfigurationReviewStatusSchema, type EventInstructions, type GangwayReview, type GuestEnquiry, type PlannerEventKindSchema } from "@omnitwin/types";
import { api } from "./client.js";
import { trackedClaimSecret } from "../lib/tracked-claim-secret.js";
import { enquiryWasRefused } from "./enquiry-limit-words.js";
import { enquirySend } from "./enquiry-send-key.js";

// ---------------------------------------------------------------------------
// Response schemas — Zod validation at the API boundary
//
// Every response from the configurations API is now validated through a Zod
// schema before reaching application code. This catches contract drift (a
// renamed field, a missing column, a number where a string was expected)
// at the network boundary instead of deep in component code.
//
// Request types (BatchObjectInput, GuestEnquiryInput) remain plain interfaces
// because they are outbound payloads composed by application code, not parsed
// from untrusted JSON.
// ---------------------------------------------------------------------------

/**
 * Object metadata blob — JSON column on placed_objects.
 *
 * Used to round-trip scene-only state (cloth drape, group membership)
 * that doesn't have first-class columns. Forward-compatible: future
 * fields can be added here without DB migrations.
 */
export interface ObjectMetadata {
  readonly clothed?: boolean;
  readonly clothStyle?: "black" | "white" | null;
  readonly tableSetting?: "dinner" | null;
  /** DRESSING (C2): chair style dressed around this table. */
  readonly chairStyle?: string | null;
  /** DRESSING (C2): the centrepiece on this table. */
  readonly centerpiece?: string | null;
  readonly groupId?: string | null;
  /** Hallkeeper-visible seat/table label rendered in the planner. */
  readonly displayLabel?: string;
  /** Planner-authored note surfaced on the hallkeeper sheet. */
  readonly notes?: string;
  /** Said by the API in place of `notes`, to a reader a guest plan's notes
   *  are kept from: this piece holds one. Never sent back. */
  readonly noteHeld?: boolean;
  /** The put-back this piece stands by, if somebody put it back after it was
   *  taken away: a mark made new each time (PlacedObjectMetadataSchema in
   *  @omnitwin/types; lib/unheard-save). A save hands back the one it read. */
  readonly putBackAs?: string;
}

export const ObjectMetadataResponseSchema = z.object({
  clothed: z.boolean().optional(),
  clothStyle: z.enum(["black", "white"]).nullable().optional(),
  tableSetting: z.enum(["dinner"]).nullable().optional(),
  chairStyle: z.string().nullable().optional(),
  centerpiece: z.string().nullable().optional(),
  groupId: z.string().nullable().optional(),
  displayLabel: z.string().optional(),
  notes: z.string().optional(),
  // A mark, not the layout: anything but a boolean reads as absent.
  noteHeld: z.boolean().optional().catch(undefined),
  // A mark too: anything but a string reads as absent.
  putBackAs: z.string().optional().catch(undefined),
}).nullable();

const PlacedObjectResponseSchema = z.object({
  id: z.string(),
  configurationId: z.string(),
  assetDefinitionId: z.string(),
  positionX: z.string(),
  positionY: z.string(),
  positionZ: z.string(),
  rotationX: z.string(),
  rotationY: z.string(),
  rotationZ: z.string(),
  scale: z.string(),
  sortOrder: z.number(),
  metadata: ObjectMetadataResponseSchema,
});

export type PlacedObject = z.infer<typeof PlacedObjectResponseSchema>;

const ConfigurationResponseSchema = z.object({
  id: z.string(),
  spaceId: z.string(),
  venueId: z.string(),
  userId: z.string().nullable(),
  name: z.string(),
  isPublicPreview: z.boolean(),
  revision: z.number().int().min(1),
  // Keep the server timestamp for saved-state display after a clean reopen.
  // Older responses may omit it; never substitute the browser's load time.
  updatedAt: z.iso.datetime({ offset: true }).optional(),
  objects: z.array(PlacedObjectResponseSchema).optional(),
  // Event-level metadata (special instructions, day-of contact, phase
  // deadlines, access notes). Absent on legacy rows, null on cleared rows,
  // an object on populated rows. Typed as unknown so Zod preserves the
  // JSONB without stripping keys — the strong schema lives in
  // @omnitwin/types.ConfigurationMetadataSchema and is applied at the
  // component boundary that actually reads the fields. Without this
  // field, Zod's default object mode strips metadata entirely and the
  // Event Details panel loads blank on every reopen.
  metadata: z.unknown().optional(),
  // The review workflow's state (authenticated reads return the whole row).
  // A value this client does not know reads as absent rather than failing
  // the layout's load: the editor only needs to know when edits are refused.
  reviewStatus: ConfigurationReviewStatusSchema.optional().catch(undefined),
  // One of the venue's sample layouts (the row's is_template). Optional, and
  // anything but a boolean reads as absent: a label never fails a load.
  isTemplate: z.boolean().optional().catch(undefined),
  // A guest plan's notes go only to the browser that made it, so the public
  // read says which answer this is: true when the pieces carry their notes.
  // Absent from an API before this, and from the signed-in routes; anything
  // but true is "not said", never "included".
  notesIncluded: z.boolean().optional().catch(undefined),
  // Where the plan opens when that is not here: one that was saved in Trades
  // Hall Studio (lib/studio-open.ts). A word this client does not know
  // reads as absent, and the plan opens here.
  openIn: z.literal("studio").optional().catch(undefined),
  // The rest of the row that a write can change (the signed-in read returns
  // all of it). Shown nowhere: Event details holds two readings of a layout
  // against each other by them (lib/event-details-put-back, T-1016).
  state: z.unknown().optional(),
  layoutStyle: z.unknown().optional(),
  guestCount: z.unknown().optional(),
  visibility: z.unknown().optional(),
  submittedAt: z.unknown().optional(),
  approvedAt: z.unknown().optional(),
  reviewNote: z.unknown().optional(),
});

export type Configuration = z.infer<typeof ConfigurationResponseSchema>;

// A new public plan comes back with the secret that lets this browser, and
// only this browser, claim it into an account later (migration 0102). An API
// from before 0102 sends none, and the plan then stays a public draft.
const CreatedPublicConfigurationSchema = ConfigurationResponseSchema.extend({
  claimSecret: z.string().min(16).optional(),
});

export type CreatedPublicConfiguration = z.infer<typeof CreatedPublicConfigurationSchema>;

const PlacedObjectArraySchema = z.array(PlacedObjectResponseSchema);

const BatchSaveResponseSchema = z.object({
  objects: PlacedObjectArraySchema,
  revision: z.number().int().min(1),
});

export type BatchSaveResponse = z.infer<typeof BatchSaveResponseSchema>;

const GuestEnquiryResponseSchema = z.object({
  enquiryId: z.string(),
  message: z.string(),
});

export type GuestEnquiryResponse = z.infer<typeof GuestEnquiryResponseSchema>;

// ---------------------------------------------------------------------------
// Request types (outbound payloads — not schema-validated)
// ---------------------------------------------------------------------------

export interface BatchObjectInput {
  readonly id?: string;
  /** For a piece not yet answered, in place of `id` (the API refuses both at
   *  once): the identity this planner made for it the first time it was sent,
   *  which the API stores it under (lib/unheard-save). An API that does not
   *  know it drops it and gives the piece an id of its own. */
  readonly newId?: string;
  readonly assetDefinitionId: string;
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly rotationX: number;
  readonly rotationY: number;
  readonly rotationZ: number;
  readonly scale: number;
  readonly sortOrder: number;
  readonly metadata?: ObjectMetadata | null;
  /** The note this piece's note replaces, as the server last confirmed it to
   *  this browser (lib/guest-plan-notes.ts). The public save reads it and
   *  stores none of it. */
  readonly replacesNote?: string;
}

/** Re-export the canonical guest enquiry input type from @omnitwin/types. */
export type GuestEnquiryInput = GuestEnquiry;

// ---------------------------------------------------------------------------
// Public endpoints (no auth)
// ---------------------------------------------------------------------------

export async function createPublicConfig(spaceId: string, name?: string): Promise<CreatedPublicConfiguration> {
  return api.post("/public/configurations", { spaceId, name }, true, CreatedPublicConfigurationSchema);
}

/** How a batch save travels: `keepalive` lets one sent as the page hides or
 *  closes finish after the page has gone, when its body is small enough. */
export interface BatchSaveTransport {
  readonly keepalive?: boolean;
}

/** How a guest plan's save travels, and what it says of its notes. */
export interface BatchSaveOptions extends BatchSaveTransport {
  /** The document being saved was read with the plan's notes, so its notes
   *  are the whole truth: the store says so only for a plan loaded from a
   *  read that included them. The claim secret alone is not that word. */
  readonly notesIncluded?: boolean;
}

/**
 * A guest plan's notes go only to the browser that made the plan (final
 * review, TENANCY-3): the API returns them when a request carries the claim
 * secret that browser was given. Every anonymous read and save below presents
 * it for a plan made here, and nothing for any other plan, so a plan opened
 * from a link shows its layout without its notes.
 *
 * The secret says which browser is asking, not what the copy being saved was
 * read with (a page that read the plan without its notes keeps work on the
 * device). So a save's notes are taken as the whole truth only when it also
 * says so (BatchSaveOptions.notesIncluded).
 */
function asMaker(configId: string): { planClaimSecret?: string } {
  const secret = trackedClaimSecret(configId);
  return secret === null ? {} : { planClaimSecret: secret };
}

export async function publicBatchSave(
  configId: string,
  objects: readonly BatchObjectInput[],
  expectedRevision: number,
  options?: BatchSaveOptions,
): Promise<BatchSaveResponse> {
  return api.post(
    `/public/configurations/${configId}/objects/batch`,
    { expectedRevision, objects, ...(options?.notesIncluded === true ? { notesIncluded: true } : {}) },
    true,
    BatchSaveResponseSchema,
    { ...(options?.keepalive === true ? { keepalive: true } : {}), ...asMaker(configId) },
  );
}

export async function getPublicConfig(configId: string, signal?: AbortSignal): Promise<Configuration> {
  return api.get(`/public/configurations/${configId}`, ConfigurationResponseSchema, signal, asMaker(configId));
}

/**
 * Set the floor plan thumbnail on a public preview config.
 * Accepts a PNG or JPEG data URL of at most 270,000 characters; the planner
 * sends PLAN_THUMBNAIL's JPEG (lib/ortho-capture.ts).
 */
export async function updatePublicThumbnail(configId: string, thumbnailUrl: string): Promise<Configuration> {
  return api.post(`/public/configurations/${configId}/thumbnail`, { thumbnailUrl }, true, ConfigurationResponseSchema, asMaker(configId));
}

// ---------------------------------------------------------------------------
// Authenticated endpoints
// ---------------------------------------------------------------------------

/**
 * The signed-in read. It returns the whole row and every piece's note to
 * whoever it admits (the API's GET /configurations/:id withholds nothing), so
 * its answer is a read with the plan's notes whether or not the API says so:
 * the editor may save it through the signed-in route, which stores notes as
 * sent. The public read of the same plan says for itself (getPublicConfig).
 */
export async function getConfig(configId: string): Promise<Configuration> {
  const config = await api.get(`/configurations/${configId}`, ConfigurationResponseSchema);
  return { ...config, notesIncluded: true };
}

const ConfigurationSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  spaceId: z.string(),
  venueId: z.string(),
});

export type ConfigurationSummary = z.infer<typeof ConfigurationSummarySchema>;

/** Name and room of up to 100 layouts in one request. Layouts the caller may
 *  not open, or that no longer exist, are absent from the result. */
export async function getConfigSummaries(configIds: readonly string[]): Promise<ConfigurationSummary[]> {
  const ids = configIds.map((id) => encodeURIComponent(id)).join(",");
  return api.get(`/configurations/summaries?ids=${ids}`, z.array(ConfigurationSummarySchema));
}

/** Claims a public plan into the signed-in account with the secret its
 *  creating browser was given; lib/planner-claim.ts is the caller. */
export async function claimConfig(configId: string, claimSecret: string): Promise<Configuration> {
  return api.post(`/configurations/${configId}/claim`, { claimSecret }, undefined, ConfigurationResponseSchema);
}

/**
 * The signed-in save. For a guest plan the store sends it only for a document
 * read with the plan's notes (lib/guest-plan-notes signedInRoutesSuit), and
 * says so (`notesIncluded`). Once T-759's API half is live, the API takes the
 * notes as sent and settles each note of a guest plan's signed-in save that
 * does not say it; until then it takes every signed-in save as sent.
 *
 * That word is a protocol-version marker, not an authorization control. It
 * tells the API this save comes from a planner that reads a guest plan again
 * through the signed-in route before saving there, so a stale build, which
 * saved a copy read without the notes, cannot erase them. Everyone this route
 * admits may read and change every note anyway, so nothing may lean on it as
 * a guard. An API from before T-759 strips the key it does not know.
 */
export async function authBatchSave(
  configId: string,
  objects: readonly BatchObjectInput[],
  expectedRevision: number,
  options?: BatchSaveOptions,
): Promise<BatchSaveResponse> {
  return api.post(
    `/configurations/${configId}/objects/batch`,
    { expectedRevision, objects, ...(options?.notesIncluded === true ? { notesIncluded: true } : {}) },
    undefined,
    BatchSaveResponseSchema,
    options?.keepalive === true ? { keepalive: true } : undefined,
  );
}

// ---------------------------------------------------------------------------
// Event-level instructions — configurations.metadata.instructions
//
// The planner's human layer: special instructions, day-of contact, per-
// phase deadlines, access notes. Persists to the configurations.metadata
// JSONB column via the auth PATCH endpoint. Each key sent replaces the stored
// one whole and the others are kept (a shallow merge on the server), except
// instructions: they travel with the copy the Event details sheet opened with
// (`instructionsBase`), and the server merges them onto what it holds field by
// field, refusing a change that collides with one made elsewhere since
// (lib/event-details-conflict, T-935). No single key can be removed: the
// server refuses null for instructions and gangwayReview, and only a null for
// the whole value clears the column, every key with it. An eventKind of null
// is an answer, not a removal: the person skipped the question
// (lib/event-kind-record).
// ---------------------------------------------------------------------------

export interface ConfigMetadataInput {
  readonly instructions?: EventInstructions;
  /** The layout's gangway review, as lib/gangway-review-record writes it. */
  readonly gangwayReview?: GangwayReview;
  /** The kind of event the layout is for, as the planner asks it on first open; null when skipped (lib/event-kind-record). */
  readonly eventKind?: z.infer<typeof PlannerEventKindSchema> | null;
}

const PatchConfigResponseSchema = z.object({ id: z.string() }).loose();

export interface PatchConfigMetadataOptions {
  /** The instructions as the Event details sheet opened them, sent with its instructions (T-935). */
  readonly instructionsBase?: EventInstructions;
  /** The collisions a refused save was told of, sent back when the person chooses their own over them. */
  readonly instructionsToReplace?: readonly { readonly at: string; readonly stored?: unknown }[];
}

export async function patchConfigMetadata(
  configId: string,
  metadata: ConfigMetadataInput | null,
  signal?: AbortSignal,
  options: PatchConfigMetadataOptions = {},
): Promise<unknown> {
  const path = `/configurations/${configId}`;
  const body = { metadata, ...options };
  return signal === undefined
    ? api.patch(path, body, PatchConfigResponseSchema)
    : api.patch(path, body, PatchConfigResponseSchema, { signal });
}

// ---------------------------------------------------------------------------
// Guest enquiry
// ---------------------------------------------------------------------------

/**
 * Sends a guest's enquiry. One sent with a plan made in this browser carries
 * the plan's claim secret (asMaker), as the plan's reads and saves do: the API
 * then counts the plan as its own sender, apart from everyone else on the same
 * network (an open evening on the venue's Wi-Fi). Any other enquiry sends none
 * and is counted by the email address it gives (T-963).
 *
 * The same words sent again after no answer came carry the key they had, and
 * the API answers with the enquiry it already keeps, so the venue never gets
 * one enquiry twice (./enquiry-send-key.ts, T-1050).
 *
 * With `stopAfterMs` the request is given up when no answer has come by then,
 * and fails as any other that had none: it may have arrived, and the same
 * words sent again keep its key.
 */
export async function submitGuestEnquiry(
  input: GuestEnquiryInput, { stopAfterMs }: { readonly stopAfterMs?: number } = {},
): Promise<GuestEnquiryResponse> {
  const maker = input.configurationId === undefined ? {} : asMaker(input.configurationId);
  const send = enquirySend(input);
  const wait = new AbortController();
  const limit = stopAfterMs === undefined ? undefined : setTimeout(() => { wait.abort(); }, stopAfterMs);
  try {
    const answer = await api.post("/public/enquiries", input, true, GuestEnquiryResponseSchema,
      { ...maker, idempotencyKey: send.key, signal: wait.signal });
    send.arrived();
    return answer;
  } catch (error) {
    if (enquiryWasRefused(error)) send.refused();
    else send.unanswered();
    throw error;
  } finally {
    clearTimeout(limit);
  }
}
