import type { FastifyBaseLogger, FastifyRequest } from "fastify";
import {
  PLAN_BODY_LIMIT_BYTES,
  PLAN_DOCUMENT_LIMITS,
  jsonDepth,
  planDocumentDigest,
  type PlanReader,
  type StoredPlanDocumentV1,
} from "@omnitwin/types";
import {
  PLAN_SAVE_LIMITS,
  PlanNewRequestSchema,
  PlanSaveRequestSchema,
  planSaveIssues,
  type PlanNewAnswer,
  type PlanNewRequest,
  type PlanRefusalBody,
  type PlanSaveAnswer,
  type PlanSaveRequest,
  type PlanSentDocumentV1,
} from "@omnitwin/types/plan-save";
import { planSaveIdKind, planSaveIdStands } from "@omnitwin/types/plan-save-id";
import type { Database } from "../db/client.js";
import { optionalSignIn, type OptionalSignIn } from "../middleware/optional-sign-in.js";
import { PLAN_CLAIM_SECRET_HEADER } from "./configuration-claim-secrets.js";
import { PlanIdRefSchema, openPlanFor, planNotOpenedAnswer, type PlanCaller, type PlanOpening, type ReadPlanSwitches } from "./plan-access.js";

// ---------------------------------------------------------------------------
// Whether a save of a plan document is taken up at all (T-926)
//
// Steps 1 to 3 of the contract's order of work (docs/engineering/
// studio-bridge.md, 4.3): the size, the shape, the digest and the save's id,
// then the sign-in, the plan and the caller. Of the plan it only reads: no
// transaction is held when it answers, and nothing is stored for the plan or
// charged. The sign-in is the one every route shares: a person's first
// signed-in request may make or link their account, here as anywhere.
//
// The order is the point. A request that fails two checks gets the earlier
// answer, so what is refused for its shape costs no read, and somebody who may
// not open a plan learns from a save exactly what the load already tells them
// and nothing of what the plan would have answered next.
//
// A refusal names where a save is wrong and by which rule, never the value
// that stood there, and nothing here writes a log line: a plan's words are a
// person's.
// ---------------------------------------------------------------------------

/** What an entry in the history that holds a document says of where it came from: a save, or an earlier version that was brought back. */
export const DOCUMENT_VERSION = { saved: "plan_document", broughtBack: "plan_document_back" } as const;
export const DOCUMENT_VERSIONS: readonly string[] = Object.values(DOCUMENT_VERSION);

/** A refusal's body: the words of the house's envelope and nothing else. */
type Refused<Status extends number> = { readonly kind: "refused"; readonly status: Status; readonly body: PlanRefusalBody };

export type AdmittedSave =
  | {
    readonly kind: "admitted";
    readonly planId: string;
    readonly saveId: string;
    readonly request: PlanSaveRequest;
    readonly caller: PlanCaller;
    readonly reader: PlanReader;
    /** The address the save came from: what a maker's or a link reader's allowance is counted by. */
    readonly address: string;
    /** The size of the save's body as sent. */
    readonly bytes: number;
    /** A save that brings an earlier version back (services/plan-earlier.ts): which one, and what it held. */
    readonly back?: { readonly revision: number; readonly document: StoredPlanDocumentV1 };
  }
  // 500 is the sign-in's own, when no token can be verified here at all: the load answers the same.
  | Refused<400 | 401 | 403 | 404 | 413 | 422 | 500 | 503>;

export type AdmittedNewPlan =
  | { readonly kind: "admitted"; readonly request: PlanNewRequest; readonly caller: PlanCaller; readonly address: string }
  | Refused<400 | 401 | 403 | 413 | 500 | 503>;

export type PlanSaveOutcome =
  | { readonly kind: "saved"; readonly answer: PlanSaveAnswer["data"] }
  | Refused<400 | 401 | 403 | 404 | 409 | 422 | 429>;

export type PlanNewOutcome =
  | { readonly kind: "made"; readonly answer: PlanNewAnswer["data"] }
  | Refused<400 | 401 | 403 | 404 | 409 | 429>;

/** What the routes do once a request is admitted: `closedSaving` can only refuse, and services/plan-document-write.ts stores a save and makes a plan. */
export interface PlanSaving {
  save(admitted: Extract<AdmittedSave, { readonly kind: "admitted" }>, log: FastifyBaseLogger): Promise<PlanSaveOutcome>;
  make(request: PlanNewRequest, caller: PlanCaller, address: string, log: FastifyBaseLogger): Promise<PlanNewOutcome>;
  /** Whether a plan can be made and saved now. */
  open(log: FastifyBaseLogger): Promise<boolean>;
  switches: ReadPlanSwitches;
}

/** What is read of a request. A test gives these parts with no server. */
export type SaveRequestParts = Pick<FastifyRequest, "headers" | "params" | "body" | "ip">;

/** The two things an admission reads that are not in the request itself. */
export interface AdmissionReads {
  /** The sign-in, as the load takes it: nobody, somebody, or a token that does not stand. */
  readonly signIn: (request: SaveRequestParts) => Promise<OptionalSignIn>;
  /** The plan and who the caller is to it, as the load finds them. */
  readonly open: (planId: string, caller: PlanCaller) => Promise<PlanOpening>;
}

export const refused = <Status extends number>(status: Status, code: string, error: string, details?: unknown): Refused<Status> =>
  ({ kind: "refused", status, body: details === undefined ? { error, code } : { error, code, details } });

/**
 * A body over a limit, in the framework's own words. The framework's refusal of one over the general limit is answered
 * with this too (answerPlanError, routes/plans.ts), so that the two are refused alike: a device goes by the status.
 */
export const BODY_TOO_LARGE: Refused<413> = refused(413, "FST_ERR_CTP_BODY_TOO_LARGE", "Request body is too large");

/** A save, or a new plan, that no switch lets through yet. */
export const SAVING_NOT_OPEN: Refused<409> = refused(409, "SAVING_NOT_OPEN", "Saving this plan is not open yet. Your changes stay on this device.");

/** The deepest a valid request to make a plan nests, as jsonDepth counts: an object of plain values. */
const NEW_PLAN_DEPTH = 2;

/** The size the request declares, or null for one that declares none. Nothing here reads the body. */
function declaredBytes(request: SaveRequestParts): number | null {
  const declared = Number(request.headers["content-length"]);
  return Number.isFinite(declared) && declared > 0 ? declared : null;
}

/** The size of a body shown to nest no deeper than its schema: as declared, or measured, which is then safe to do. */
function bytesOf(request: SaveRequestParts): number {
  return declaredBytes(request) ?? Buffer.byteLength(JSON.stringify(request.body ?? null));
}

/** Whoever sends no token can only be the browser that made a plan or a reader by its link: the smaller limit is theirs whatever the plan. */
function overTheSmallerLimitAtOnce(request: SaveRequestParts): boolean {
  return request.headers.authorization === undefined && (declaredBytes(request) ?? 0) > PLAN_BODY_LIMIT_BYTES.byLink;
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * How many pieces a body holds, counting every stack member, read off whatever was sent and before any schema reads
 * a piece. Null when the body holds no list of pieces, which is then the schema's to refuse.
 */
function piecesSent(body: Readonly<Record<string, unknown>>): number | null {
  const document = body["document"];
  const room = isObject(document) ? document["room"] : undefined;
  const pieces = isObject(room) ? room["pieces"] : undefined;
  if (!Array.isArray(pieces)) return null;
  let count = 0;
  for (const piece of pieces as readonly unknown[]) {
    const stacked = isObject(piece) ? piece["stacked"] : undefined;
    count += 1 + (Array.isArray(stacked) ? stacked.length : 0);
  }
  return count;
}

/**
 * Whether the document holds words that not every reader of its plan is given: a note, or what the plan is for. The id
 * of a save worked out from them would say whether somebody guessed them right.
 */
export function planCarriesWithheldWords(document: PlanSentDocumentV1): boolean {
  return document.brief !== null || planCarriesNote(document);
}

/** Whether a piece or a stack member carries a note. An empty note is no note. */
export function planCarriesNote(document: PlanSentDocumentV1): boolean {
  const noted = (piece: { readonly notes?: string | undefined }): boolean => piece.notes !== undefined && piece.notes !== "";
  return document.room.pieces.some((piece) => noted(piece) || (piece.stacked ?? []).some(noted));
}

function callerOf(request: SaveRequestParts, signIn: Exclude<OptionalSignIn, { readonly kind: "refused" }>): PlanCaller {
  const secret = request.headers[PLAN_CLAIM_SECRET_HEADER];
  return { user: signIn.kind === "somebody" ? signIn.user : null, claimSecret: typeof secret === "string" ? secret : null };
}

/**
 * Steps 1 to 3 for a save, over whatever reads it is given. In this order, each before the next:
 *
 *   the smaller size limit, at once, when no token is sent (the general limit is the framework's, before this);
 *   the plan's id; that the body is an object; the save's id in its header; how deep the body nests;
 *   how many pieces it holds; the request's schema;
 *   that the digest is the document's, and the save's id this save's;
 *   the sign-in; the plan and the caller; the smaller size limit for the browser that made the plan and a reader by link.
 */
export async function admitPlanSaveWith(reads: AdmissionReads, request: SaveRequestParts): Promise<AdmittedSave> {
  if (overTheSmallerLimitAtOnce(request)) return BODY_TOO_LARGE;

  const planId = PlanIdRefSchema.safeParse((request.params as { readonly id?: unknown }).id);
  if (!planId.success) return refused(400, "VALIDATION_ERROR", "Not a plan's id");
  const { body } = request;
  if (!isObject(body)) return refused(400, "VALIDATION_ERROR", "A save is a JSON object");
  const saveId = request.headers["idempotency-key"];
  if (typeof saveId !== "string" || planSaveIdKind(saveId) === null) {
    return refused(400, "VALIDATION_ERROR", "The Idempotency-Key header is not a save's id");
  }
  // Before any schema, and before anything else that walks the body by calling itself.
  if (jsonDepth(body) > PLAN_SAVE_LIMITS.depth) return refused(400, "VALIDATION_ERROR", "A save nests no deeper than a plan document");

  // The schema does not hold a document to the number of pieces, because a plan that already has more still opens.
  if ((piecesSent(body) ?? 0) > PLAN_DOCUMENT_LIMITS.pieces) {
    return refused(422, "PLAN_DOCUMENT_INVALID", "This plan document cannot be saved as it is", {
      issues: [{ path: ["document", "room", "pieces"], rule: "too_big" }],
    });
  }
  const parsed = PlanSaveRequestSchema.safeParse(body);
  if (!parsed.success) {
    const { code, details } = planSaveIssues(parsed.error);
    return refused(422, code, "This plan document cannot be saved as it is", details);
  }
  const save = parsed.data;

  if (planDocumentDigest(save.document) !== save.digest) {
    return refused(400, "DIGEST_MISMATCH", "The digest is not that of the document received");
  }
  const named = { planId: planId.data, expectedRevision: save.expectedRevision, digest: save.digest, withheld: save.withheld };
  if (!planSaveIdStands(saveId, named, planCarriesNote(save.document))) {
    return refused(400, "DIGEST_MISMATCH", "The save's id is not that of the save received");
  }

  const signIn = await reads.signIn(request);
  if (signIn.kind === "refused") return { kind: "refused", status: signIn.refusal.status, body: signIn.refusal.body };
  const caller = callerOf(request, signIn);
  const opening = await reads.open(planId.data, caller);
  if (opening.kind !== "open") return { kind: "refused", ...planNotOpenedAnswer(opening.kind, caller.user) };

  const { reader } = opening;
  const bytes = bytesOf(request);
  if ((reader === "maker" || reader === "link") && bytes > PLAN_BODY_LIMIT_BYTES.byLink) return BODY_TOO_LARGE;

  return { kind: "admitted", planId: planId.data, saveId, request: save, caller, reader, address: request.ip, bytes };
}

/** The reads of a real request: the sign-in as the load takes it, and the plan in one read-only transaction. */
function readsOf(db: Database): AdmissionReads {
  return {
    signIn: (request) => optionalSignIn(request as FastifyRequest),
    open: (planId, caller) => db.transaction(
      (tx) => openPlanFor(tx, { id: planId }, caller),
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ),
  };
}

/** Steps 1 to 3 of the contract's 4.3 for a save: no transaction held when it answers, and nothing stored for the plan or charged. */
export function admitPlanSave(db: Database, request: FastifyRequest): Promise<AdmittedSave> {
  return admitPlanSaveWith(readsOf(db), request);
}

/**
 * The same for a request to make a plan: the size, the shape, the sign-in. There is no plan yet to read. A shape
 * that is not `{ id, venueSlug, spaceSlug }`, with `eventId` beside them or not, is a bad request, said without what
 * was sent. Whether there is such an event is asked later, with the plan (plan-for-event.ts).
 */
export async function admitNewPlanWith(reads: Pick<AdmissionReads, "signIn">, request: SaveRequestParts): Promise<AdmittedNewPlan> {
  if (overTheSmallerLimitAtOnce(request)) return BODY_TOO_LARGE;
  const { body } = request;
  if (!isObject(body)) return refused(400, "VALIDATION_ERROR", "A request to make a plan is a JSON object");
  if (jsonDepth(body) > NEW_PLAN_DEPTH) return refused(400, "VALIDATION_ERROR", "A request to make a plan holds plain values only");
  const parsed = PlanNewRequestSchema.safeParse(body);
  if (!parsed.success) return refused(400, "VALIDATION_ERROR", "A request to make a plan names its id, its venue and its room, and the event it is for where it is for one");

  const signIn = await reads.signIn(request);
  if (signIn.kind === "refused") return { kind: "refused", status: signIn.refusal.status, body: signIn.refusal.body };
  return { kind: "admitted", request: parsed.data, caller: callerOf(request, signIn), address: request.ip };
}

export function admitNewPlan(request: FastifyRequest): Promise<AdmittedNewPlan> {
  return admitNewPlanWith({ signIn: (parts) => optionalSignIn(parts as FastifyRequest) }, request);
}
