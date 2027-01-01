import {
  ConfigurationReviewStatusSchema, readPlanLoadResponse, type ConfigurationReviewStatus, type PlanEnvelopeHead, type PlanEnvelopeV1,
} from "@omnitwin/types";
import {
  PLAN_REFUSAL_CODES, PlanNewAnswerSchema, PlanNewOpenAnswerSchema, PlanSaveAnswerSchema, PlanStateAnswerSchema,
  RevisionConflictDetailsSchema, WordsRemovedDetailsSchema,
  type PlanNewAnswer, type PlanSaveAnswer, type PlanStateAnswer, type RevisionConflictDetails, type WordsRemovedDetails,
} from "@omnitwin/types/plan-save";
import { readAnswer } from "@omnitwin/types/plan-answer";
import { PlanEnquiryAnswerSchema, PlanSendAnswerSchema, PlanWithVenueDetailsSchema, type PlanSendAnswer } from "@omnitwin/types/plan-send";
import type { NetworkAnswer } from "../../ports/index.js";
import type { EnquiryField } from "../../ports/studio-surface.js";
import type { EnquiryStop } from "./enquiry.js";
import type { SendStop } from "./state.js";

// ---------------------------------------------------------------------------
// What an answer means (contract 4.5, as functions).
//
// An answer speaks only when it is ours: the JSON of this API, in a shape this
// bridge knows. A redirect, a page of HTML, a body cut short, a status with no
// code of ours: none of them has said anything about the save, so each counts
// as no answer, and what was sent stays unanswered.
// ---------------------------------------------------------------------------

/** What became of a request: an answer, or no token to send it with. */
export type Heard = NetworkAnswer | { readonly kind: "no-token"; readonly signedOut: boolean };

export type DeniedCause = "signed-out" | "sign-in-or-not-found" | "no-access" | "gone";

export type SaveMeaning =
  | { readonly kind: "ok"; readonly answer: PlanSaveAnswer["data"] }
  | { readonly kind: "lost" }
  | { readonly kind: "wait"; readonly seconds: number | null }
  | { readonly kind: "retry-now" }
  /** Changed or cut on its way, as far as can be told: sent once more, and then what it says stands. */
  | { readonly kind: "altered"; readonly then: "document" | "too-large" }
  | { readonly kind: "denied"; readonly cause: DeniedCause; readonly sentence: string | null }
  | { readonly kind: "conflict"; readonly details: RevisionConflictDetails }
  | { readonly kind: "removed"; readonly details: WordsRemovedDetails }
  | { readonly kind: "locked" }
  | { readonly kind: "not-open" }
  | { readonly kind: "not-furnished" }
  | { readonly kind: "identity-taken"; readonly ids: readonly string[] }
  | { readonly kind: "refused"; readonly why: "placement" | "held" | "document"; readonly paths: readonly string[] };

export interface Refusal { readonly status: number; readonly code: string; readonly sentence: string; readonly details: unknown; readonly seconds: number | null; readonly currentStatus: unknown }

/** Whether an answer's data is of this plan. */
export const namesPlan = (json: unknown, planId: string): boolean => isRecord(json) && isRecord(json["data"]) && json["data"]["id"] === planId;

export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A refusal in the house's shape, or null for anything else. */
export function refusalOf(answer: Heard): Refusal | null {
  if (answer.kind !== "response" || !answer.isJson || !isRecord(answer.json)) return null;
  const { error, code, details, currentStatus } = answer.json;
  const seconds = secondsOf(details) ?? secondsOf(answer.json);
  return typeof error === "string" && typeof code === "string" ? { status: answer.status, code, sentence: error, details, seconds, currentStatus } : null;
}

/** How long a busy platform asks for. The plan's own routes say it among the details, and the older ones, a send's among them, beside the code. */
function secondsOf(said: unknown): number | null {
  const seconds = isRecord(said) ? said["retryAfterSeconds"] : undefined;
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

const strings = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** Where a refused document fails: each path as text, never what stood there. Pieces outside the room are told by their row alone. */
function pathsOf(details: unknown): readonly string[] {
  const listed = (name: string): readonly unknown[] => (isRecord(details) && Array.isArray(details[name]) ? details[name] as readonly unknown[] : []);
  return [
    ...listed("issues").flatMap((issue) => (isRecord(issue) && Array.isArray(issue["path"]) ? [(issue["path"] as readonly unknown[]).map(String).join(".")] : [])),
    ...listed("invalid").flatMap((piece) => (isRecord(piece) && typeof piece["index"] === "number" ? [`document.room.pieces.${String(piece["index"])}`] : [])),
  ];
}

/** The refusals of whoever asks, said the same way by a load, a state read and a save (3.1, 3.2). */
export function deniedOf(refusal: Refusal, withToken: boolean): { readonly cause: DeniedCause; readonly sentence: string | null } | null {
  if (refusal.status === 401) return { cause: "signed-out", sentence: null };
  // Only PLAN_NOT_YOURS speaks of the plan. Any other 403 refuses the sign-in, in the server's own sentence.
  if (refusal.status === 403) return refusal.code === "PLAN_NOT_YOURS" ? { cause: "no-access", sentence: null } : { cause: "signed-out", sentence: refusal.sentence };
  // A plan is gone only when the code says so, to a request that carried a token.
  if (refusal.status === 404 && refusal.code === "PLAN_NOT_FOUND") return { cause: withToken ? "gone" : "sign-in-or-not-found", sentence: null };
  return null;
}

function conflictMeaning(refusal: Refusal): SaveMeaning {
  switch (refusal.code) {
    case "RETRY": return { kind: "retry-now" };
    case "SAVING_NOT_OPEN": return { kind: "not-open" };
    case "ROOM_NOT_FURNISHED": return { kind: "not-furnished" };
    case "CONFIG_LOCKED": return { kind: "locked" };
    case "NOTE_HELD":
    case "HELD_PIECE_OMITTED": return { kind: "refused", why: "held", paths: [] };
    case "PIECE_IDENTITY_TAKEN": {
      const ids = strings(isRecord(refusal.details) ? refusal.details["identities"] : undefined);
      return ids.length > 0 ? { kind: "identity-taken", ids } : { kind: "refused", why: "document", paths: [] };
    }
    case "REVISION_CONFLICT": {
      const details = readAnswer(RevisionConflictDetailsSchema, refusal.details);
      return details.success ? { kind: "conflict", details: details.data } : { kind: "lost" };
    }
    case "WORDS_REMOVED": {
      const details = readAnswer(WordsRemovedDetailsSchema, refusal.details);
      return details.success ? { kind: "removed", details: details.data } : { kind: "lost" };
    }
    default: return { kind: "lost" };
  }
}

/** The table of 4.5. `withToken` is whether the request carried one: it decides what a missing plan can mean. */
export function meaningOfSaveAnswer(answer: Heard, withToken: boolean): SaveMeaning {
  if (answer.kind === "no-token") return answer.signedOut ? { kind: "denied", cause: "signed-out", sentence: null } : { kind: "lost" };
  if (answer.kind === "response" && answer.status === 200) {
    const read = answer.isJson ? readAnswer(PlanSaveAnswerSchema, answer.json) : null;
    return read?.success === true ? { kind: "ok", answer: read.data.data } : { kind: "lost" };
  }
  const refusal = refusalOf(answer);
  if (refusal === null) return { kind: "lost" };
  const denied = deniedOf(refusal, withToken);
  if (denied !== null) return { kind: "denied", ...denied };
  const ours = (PLAN_REFUSAL_CODES as readonly string[]).includes(refusal.code);
  switch (refusal.status) {
    case 400: return refusal.code === "DIGEST_MISMATCH" || !ours ? { kind: "altered", then: "document" } : { kind: "refused", why: "document", paths: pathsOf(refusal.details) };
    case 413: return { kind: "altered", then: "too-large" };
    case 422: return { kind: "refused", why: refusal.code === "PLACEMENT_OUT_OF_BOUNDS" ? "placement" : "document", paths: pathsOf(refusal.details) };
    case 429: return { kind: "wait", seconds: refusal.seconds };
    case 409: return conflictMeaning(refusal);
    default: return { kind: "lost" };
  }
}

export type LoadMeaning =
  | { readonly kind: "whole"; readonly envelope: PlanEnvelopeV1 }
  /** The document is of a shape this bridge cannot read: the plan is looked at, and never saved. */
  | { readonly kind: "newer-document"; readonly envelope: PlanEnvelopeHead }
  /** "sign-in": it was not answered because nobody could say who asks. That refuses nobody (3.1). "too-many": it asks for a wait. */
  | { readonly kind: "none"; readonly why: "offline" | "server" | "sign-in" | "too-many"; readonly seconds: number | null }
  | { readonly kind: "denied"; readonly cause: DeniedCause; readonly sentence: string | null }
  /** What the address names is no plan's id and no code. */
  | { readonly kind: "bad-reference" };

export function meaningOfLoadAnswer(answer: Heard, withToken: boolean): LoadMeaning {
  if (answer.kind === "no-token") return answer.signedOut ? { kind: "denied", cause: "signed-out", sentence: null } : { kind: "none", why: "sign-in", seconds: null };
  if (answer.kind === "none") return { kind: "none", why: answer.why === "failed" ? "offline" : "server", seconds: null };
  if (answer.status === 200 && answer.isJson) {
    try {
      const read = readPlanLoadResponse(answer.json);
      return read.kind === "whole" ? { kind: "whole", envelope: read.envelope } : { kind: "newer-document", envelope: read.envelope };
    } catch {
      return { kind: "none", why: "server", seconds: null };
    }
  }
  const refusal = refusalOf(answer);
  if (refusal === null) return { kind: "none", why: "server", seconds: null };
  const denied = deniedOf(refusal, withToken);
  if (denied !== null) return { kind: "denied", ...denied };
  if (refusal.status === 400 && refusal.code === "VALIDATION_ERROR") return { kind: "bad-reference" };
  // Said only to a request that carried a token: one without asks nothing of the sign-in service.
  if (refusal.status === 503 && refusal.code === "SIGN_IN_UNAVAILABLE" && withToken) return { kind: "none", why: "sign-in", seconds: null };
  return refusal.status === 429 ? { kind: "none", why: "too-many", seconds: refusal.seconds } : { kind: "none", why: "server", seconds: null };
}

/** The state read, or null for an answer that says nothing of the plan. A refusal is met again by the load or the save it leads to. */
export function readStateAnswer(answer: Heard): PlanStateAnswer["data"] | null {
  if (answer.kind !== "response" || answer.status !== 200 || !answer.isJson) return null;
  const read = readAnswer(PlanStateAnswerSchema, answer.json);
  return read.success ? read.data.data : null;
}

/** Whether the server has just said that a new plan can be made and saved. No answer is a no. */
export function readNewOpenAnswer(answer: Heard): boolean {
  if (answer.kind !== "response" || answer.status !== 200 || !answer.isJson) return false;
  const read = readAnswer(PlanNewOpenAnswerSchema, answer.json);
  return read.success && read.data.data.open;
}

export type MakeMeaning =
  | { readonly kind: "made"; readonly answer: PlanNewAnswer["data"] }
  /** The platform said no, in its own shape. */
  | { readonly kind: "refused" }
  /** Nobody can say whether it was made, or it is not its turn yet. */
  | { readonly kind: "unsaid"; readonly seconds: number | null };

/** The contract names no status for a plan just made, and this API answers 201 where a request makes something. */
export function meaningOfMakeAnswer(answer: Heard): MakeMeaning {
  if (answer.kind === "response" && answer.isJson && (answer.status === 200 || answer.status === 201)) {
    const read = readAnswer(PlanNewAnswerSchema, answer.json);
    if (read.success) return { kind: "made", answer: read.data.data };
  }
  const refusal = refusalOf(answer);
  if (refusal === null || !saysNo(answer) || refusal.code === "RETRY") return { kind: "unsaid", seconds: null };
  return refusal.status === 429 ? { kind: "unsaid", seconds: refusal.seconds } : { kind: "refused" };
}

/** What became of a plan that somebody begins. Whoever waits for it with nothing on screen yet is told more than that it was not made. */
export type BeginMeaning =
  | Extract<MakeMeaning, { readonly kind: "made" }>
  | { readonly kind: "signed-out"; readonly sentence: string | null }
  /** The id is a plan's already, and not theirs. */
  | { readonly kind: "taken" }
  /** Plans cannot be made now, by anybody. */
  | { readonly kind: "closed" }
  | { readonly kind: "wait"; readonly seconds: number | null }
  /** Nobody can say whether it was made. */
  | { readonly kind: "unsaid"; readonly why: "server" | "sign-in" };

export function meaningOfBegin(answer: Heard): BeginMeaning {
  if (answer.kind === "no-token") return answer.signedOut ? { kind: "signed-out", sentence: null } : { kind: "unsaid", why: "sign-in" };
  if (answer.kind === "none") return { kind: "unsaid", why: "server" };
  const made = meaningOfMakeAnswer(answer);
  if (made.kind === "made") return made;
  const refusal = refusalOf(answer);
  switch (refusal === null ? "" : `${String(refusal.status)} ${refusal.code}`) {
    case "409 SAVING_NOT_OPEN":
    case "409 ROOM_NOT_FURNISHED": return { kind: "closed" };
    case "409 PLAN_ID_TAKEN": return { kind: "taken" };
    case "503 SIGN_IN_UNAVAILABLE": return { kind: "unsaid", why: "sign-in" };
    default: break;
  }
  if (refusal?.status === 401) return { kind: "signed-out", sentence: null };
  if (refusal?.status === 403) return { kind: "signed-out", sentence: refusal.sentence };
  return refusal?.status === 429 ? { kind: "wait", seconds: refusal.seconds } : { kind: "unsaid", why: "server" };
}

/** How a plan stands with its venue, as the answer to a send has it. */
export interface WithVenue { readonly reviewStatus: ConfigurationReviewStatus; readonly sentAt: string | null }

export type SendMeaning =
  | { readonly kind: "sent"; readonly answer: PlanSendAnswer["data"] }
  /** `left` is false for one that nobody can have taken: it had no token to go with, or nobody could say whose it was. */
  | { readonly kind: "lost"; readonly left: boolean }
  | { readonly kind: "wait"; readonly seconds: number | null }
  | { readonly kind: "retry-now" }
  | { readonly kind: "signed-out"; readonly sentence: string | null }
  /** Not sent. `asked` is whether its key was looked for first: a refusal before that says nothing of an earlier sending. */
  | { readonly kind: "stopped"; readonly why: SendStop; readonly asked: boolean; readonly stands: WithVenue | null };

/**
 * What the older route says to a send. It has codes of its own: FORBIDDEN there is no access, where on the plan's own
 * routes a 403 that does not speak of the plan refuses the sign-in.
 */
export function meaningOfSendAnswer(answer: Heard, withToken: boolean): SendMeaning {
  if (answer.kind === "no-token") return answer.signedOut ? { kind: "signed-out", sentence: null } : { kind: "lost", left: false };
  if (answer.kind === "response" && answer.status === 200) {
    const read = answer.isJson ? readAnswer(PlanSendAnswerSchema, answer.json) : null;
    return read?.success === true ? { kind: "sent", answer: read.data.data } : { kind: "lost", left: true };
  }
  const refusal = refusalOf(answer);
  if (refusal === null) return { kind: "lost", left: true };
  const stopped = (why: SendStop, asked: boolean, stands: WithVenue | null = null): SendMeaning => ({ kind: "stopped", why, asked, stands });
  switch (`${String(refusal.status)} ${refusal.code}`) {
    case "400 VALIDATION_ERROR": return stopped("failed", false);
    case "403 FORBIDDEN": return stopped("no-access", false);
    case "404 NOT_FOUND": return withToken ? stopped("gone", false) : { kind: "signed-out", sentence: null };
    case "409 PLAN_FORMAT_NEWER": return stopped("failed", false);
    case "409 IDEMPOTENCY_KEY_REUSED": return stopped("failed", true);
    case "409 SENDING_NOT_OPEN": return stopped("not-open", true);
    case "409 PLAN_MOVED": return stopped("moved", true);
    case "409 WORDS_REMOVED": return stopped("words-removed", true);
    case "409 INVALID_TRANSITION": {
      const [status, details] = [ConfigurationReviewStatusSchema.safeParse(refusal.currentStatus), readAnswer(PlanWithVenueDetailsSchema, refusal.details)];
      return stopped("already-there", true, status.success ? { reviewStatus: status.data, sentAt: details.data?.sentAt ?? null } : null);
    }
    case "409 RETRY": return { kind: "retry-now" };
    case "503 SIGN_IN_UNAVAILABLE": return { kind: "lost", left: false };
    default: break;
  }
  if (refusal.status === 429) return { kind: "wait", seconds: refusal.seconds };
  if (refusal.status === 401) return { kind: "signed-out", sentence: null };
  return refusal.status === 403 ? { kind: "signed-out", sentence: refusal.sentence } : { kind: "lost", left: true };
}

export type EnquiryMeaning =
  /** `at` and `revision`: null where the message was kept and no version with it, by a platform from before it could be. */
  | { readonly kind: "arrived"; readonly at: string | null; readonly revision: number | null }
  | { readonly kind: "lost" }
  /** A conflict with something else that was written at that moment: nothing was kept. */
  | { readonly kind: "again" }
  /** `isHourly`: too many enquiries, and not a flood of requests. */
  | { readonly kind: "wait"; readonly seconds: number | null; readonly isHourly: boolean }
  | { readonly kind: "field"; readonly field: EnquiryField }
  /** `asked`: as for a send. */
  | { readonly kind: "stopped"; readonly why: EnquiryStop; readonly asked: boolean };

/** What the public route says to an enquiry that brings its plan. Nobody signs in for it, so nothing here speaks of a sign-in. */
export function meaningOfEnquiryAnswer(answer: Heard): EnquiryMeaning {
  if (answer.kind !== "response") return { kind: "lost" };
  if (answer.status === 200 || answer.status === 201) {
    const read = answer.isJson ? readAnswer(PlanEnquiryAnswerSchema, answer.json) : null;
    if (read?.success === true) return { kind: "arrived", at: read.data.data.plan.sentAt, revision: read.data.data.plan.snapshot.revision };
    const data = isRecord(answer.json) ? answer.json["data"] : null;
    return isRecord(data) && typeof data["enquiryId"] === "string" && data["plan"] === undefined ? { kind: "arrived", at: null, revision: null } : { kind: "lost" };
  }
  const refusal = refusalOf(answer);
  if (refusal === null) return { kind: "lost" };
  if (refusal.status === 429) return { kind: "wait", seconds: refusal.seconds, isHourly: isRecord(refusal.details) && ["plan", "email", "network"].includes(String(refusal.details["limit"])) };
  const stopped = (why: EnquiryStop, asked: boolean): EnquiryMeaning => ({ kind: "stopped", why, asked });
  switch (`${String(refusal.status)} ${refusal.code}`) {
    // Of its shape alone, and the same each time it is asked: nothing of it was ever kept.
    case "400 VALIDATION_ERROR": {
      const field = fieldRefused(refusal.details);
      return field === null ? stopped("failed", true) : { kind: "field", field };
    }
    case "403 FORBIDDEN": return stopped("no-access", false);
    case "404 NOT_FOUND": return stopped("gone", false);
    // A key is made for one press, so something did go under it.
    case "409 IDEMPOTENCY_KEY_REUSED": return stopped("failed", false);
    case "409 SENDING_NOT_OPEN": return stopped("not-open", true);
    case "409 PLAN_MOVED": return stopped("moved", true);
    case "409 WORDS_REMOVED": return stopped("words-removed", true);
    case "409 INVALID_TRANSITION": return stopped("already-there", true);
    case "409 RETRY": return { kind: "again" };
    default: return { kind: "lost" };
  }
}

const ENQUIRY_FIELDS: readonly EnquiryField[] = ["email", "name", "phone", "message"];
/** Which of the fields somebody typed in the platform does not take. */
function fieldRefused(details: unknown): EnquiryField | null {
  const issues: readonly unknown[] = Array.isArray(details) ? details : [];
  const named = issues.flatMap((issue) => (isRecord(issue) && Array.isArray(issue["path"]) ? [(issue["path"] as readonly unknown[])[0]] : []));
  return ENQUIRY_FIELDS.find((field) => named.includes(field)) ?? null;
}

/**
 * Where the review stands after a withdrawal, in the platform's own words: withdrawn, or the state that it was refused
 * from. Null where the answer names none, and what it says is then read from the plan.
 */
export function standsAfterWithdrawal(answer: Heard): ConfigurationReviewStatus | null {
  const refusal = refusalOf(answer);
  const data = answer.kind === "response" && answer.status === 200 && isRecord(answer.json) ? answer.json["data"] : null;
  const said = ConfigurationReviewStatusSchema.safeParse(refusal?.code === "INVALID_TRANSITION" ? refusal.currentStatus : isRecord(data) ? data["reviewStatus"] : null);
  return said.success ? said.data : null;
}

/** Whether the platform itself refused what was asked. An answer cut short, a redirect and somebody else's page say nothing of it. */
export function saysNo(answer: Heard): boolean {
  const refusal = refusalOf(answer);
  return refusal !== null && refusal.status >= 400 && refusal.status < 500;
}
