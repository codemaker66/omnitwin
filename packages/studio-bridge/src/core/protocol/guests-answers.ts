import { readAnswer } from "@omnitwin/types/plan-answer";
import {
  PlanGuestCardSchema, PlanGuestsDayAnswerSchema, PlanGuestsDayPassedDetailsSchema, PlanGuestsLoadSchema, PlanGuestsMarkSchema, PlanGuestsSaveAnswerSchema, PlanNoticeNeededDetailsSchema, PlanWaitingGuestSchema, type PlanGuestEvent, type PlanGuestsDayPassedDetails, type PlanGuestsLoad,
  type PlanGuestsMark,
} from "@omnitwin/types/plan-guests";
import { deniedOf, isRecord, refusalOf, type Heard } from "./answers.js";

// ---------------------------------------------------------------------------
// What the platform says of a plan's guests, in a load and after a save
// (contract 7.4). As with the plan itself, an answer that is not ours says
// nothing, and what was sent stays unanswered.
// ---------------------------------------------------------------------------

/** The guests that came with a load of the plan. */
export interface CameGuests {
  /** The plan's version in the same answer: the room that these guests have their seats in. */
  readonly planRevision: number;
  /** The platform's time of it. */
  readonly at: string;
  /** Null: keeping them is not open, or it is a plan that keeps none. "unreadable": there are some, in a shape that a later release has given them. */
  readonly guests: PlanGuestsLoad | null | "unreadable";
}

/** Who asked may not have the plan, or nobody could tell who it was. */
type NotGiven = { readonly kind: "lost" } | { readonly kind: "unsent" } | { readonly kind: "wait"; readonly seconds: number | null } | { readonly kind: "signed-out" } | { readonly kind: "denied" };

/** A save sends everybody as this page knows them. What a later release tells of a guest would go with it, so nobody is read here who has more to them. Beside the guests it may say what it likes. */
function hasMore(sent: unknown): boolean {
  if (!isRecord(sent)) return false;
  const { cards, waiting } = sent;
  return (Array.isArray(cards) && cards.some((card) => !PlanGuestCardSchema.safeParse(card).success)) || (Array.isArray(waiting) && waiting.some((guest) => !PlanWaitingGuestSchema.safeParse(guest).success));
}

/** The guests in the answer to a load, or null where it is no load's. */
export function guestsInLoad(answer: Heard): CameGuests | null {
  if (answer.kind !== "response" || answer.status !== 200 || !answer.isJson || !isRecord(answer.json)) return null;
  const { data } = answer.json;
  if (!isRecord(data) || !isRecord(data["plan"]) || typeof data["plan"]["revision"] !== "number" || typeof data["serverNow"] !== "string") return null;
  const came = { planRevision: data["plan"]["revision"], at: data["serverNow"] }, sent = data["guestCards"] ?? null;
  if (sent === null) return { ...came, guests: null };
  const read = readAnswer(PlanGuestsLoadSchema, sent);
  return { ...came, guests: read.success && !hasMore(sent) ? read.data : "unreadable" };
}

/** The guests' mark in the answer that says how the plan stands. Null: none are kept with it. Undefined where it is no such answer, or says it in a way that nobody here can read. */
export function guestsInState(answer: Heard): PlanGuestsMark | null | undefined {
  if (answer.kind !== "response" || answer.status !== 200 || !answer.isJson || !isRecord(answer.json) || !isRecord(answer.json["data"])) return undefined;
  const sent = answer.json["data"]["guestCards"] ?? null;
  if (sent === null) return null;
  const read = readAnswer(PlanGuestsMarkSchema, sent);
  return read.success ? read.data : undefined;
}

function notGiven(answer: Heard): NotGiven {
  if (answer.kind === "no-token") return answer.signedOut ? { kind: "signed-out" } : { kind: "unsent" };
  const refusal = refusalOf(answer);
  if (refusal === null) return { kind: "lost" };
  const denied = deniedOf(refusal, true);
  if (denied !== null) return { kind: denied.cause === "signed-out" ? "signed-out" : "denied" };
  return refusal.status === 429 || refusal.code === "RETRY" ? { kind: "wait", seconds: refusal.seconds } : { kind: "lost" };
}

export type GuestsRead = { readonly kind: "read"; readonly came: CameGuests } | NotGiven;

export function meaningOfGuestsRead(answer: Heard): GuestsRead {
  const came = guestsInLoad(answer);
  return came === null ? notGiven(answer) : { kind: "read", came };
}

export type GuestsSaved =
  | { readonly kind: "ok"; readonly revision: number; readonly removals: number; readonly removeOn: string | null }
  | NotGiven
  /** The platform has others than this device knew of, or this person may not see them any more: a load says which. */
  | { readonly kind: "read-again" }
  | { readonly kind: "closed" }
  /** The words that somebody has to have read are of another version than this page has. */
  | { readonly kind: "other-notice" }
  | ({ readonly kind: "day-passed" } & PlanGuestsDayPassedDetails)
  | { readonly kind: "refused" };

export type GuestsDaySaid =
  | { readonly kind: "ok"; readonly event: PlanGuestEvent | null; readonly removeOn: string | null }
  | NotGiven
  | { readonly kind: "read-again" }
  | { readonly kind: "closed" }
  /** The venue has the event in its diary, and its day there is the one that counts. */
  | { readonly kind: "in-diary" }
  /** Whoever was at an event of that day is not kept any more. */
  | { readonly kind: "over" }
  | { readonly kind: "refused" };

/** What became of the day that somebody said. */
export function meaningOfGuestsDay(answer: Heard): GuestsDaySaid {
  if (answer.kind === "response" && answer.status === 200) {
    const read = answer.isJson ? readAnswer(PlanGuestsDayAnswerSchema, answer.json) : null;
    return read?.success === true ? { kind: "ok", event: read.data.data.event, removeOn: read.data.data.removeOn } : { kind: "lost" };
  }
  switch (refusalOf(answer)?.code) {
    case "GUESTS_DAY_IN_DIARY": return { kind: "in-diary" };
    case "GUESTS_DAY_PASSED": return { kind: "over" };
    case "GUESTS_INVALID": return { kind: "refused" };
    case "GUESTS_CONFLICT":
    case "GUESTS_NOT_YOURS": return { kind: "read-again" };
    case "GUESTS_NOT_OPEN":
    case "GUESTS_NEED_AN_ACCOUNT": return { kind: "closed" };
    default: return notGiven(answer);
  }
}

/** What became of a save. Whatever is refused was not made. */
export function meaningOfGuestsSaved(answer: Heard): GuestsSaved {
  if (answer.kind === "response" && answer.status === 200) {
    const read = answer.isJson ? readAnswer(PlanGuestsSaveAnswerSchema, answer.json) : null;
    return read?.success === true ? { kind: "ok", revision: read.data.data.revision, removals: read.data.data.removals, removeOn: read.data.data.removeOn } : { kind: "lost" };
  }
  const refusal = refusalOf(answer);
  switch (refusal?.code) {
    case "GUESTS_REMOVED":
    case "GUESTS_CONFLICT":
    case "GUESTS_NOT_YOURS": return { kind: "read-again" };
    case "GUESTS_NOT_OPEN":
    case "GUESTS_NEED_AN_ACCOUNT": return { kind: "closed" };
    case "NOTICE_NEEDED": return readAnswer(PlanNoticeNeededDetailsSchema, refusal.details).success ? { kind: "other-notice" } : { kind: "lost" };
    case "GUESTS_DAY_PASSED": {
      const read = readAnswer(PlanGuestsDayPassedDetailsSchema, refusal.details);
      return read.success ? { kind: "day-passed", ...read.data } : { kind: "lost" };
    }
    default: return refusal !== null && [400, 413, 422].includes(refusal.status) ? { kind: "refused" } : notGiven(answer);
  }
}
