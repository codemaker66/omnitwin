import { PlanPaperSchema, type PlanPaper } from "@omnitwin/types/plan-paper";
import { isRecord, refusalOf, type Heard } from "./answers.js";

// ---------------------------------------------------------------------------
// The plan on paper (contract 6.7): a machine of its own, as the links have
// theirs. It writes nothing anywhere, so an answer that is lost has done no
// harm, and it is asked for again.
//
// The platform draws what it holds. So a press waits for the last change to be
// saved, and where that does not come nobody is given a paper that leaves it
// out without a word.
// ---------------------------------------------------------------------------

/** The waits before a second and a third asking. After that the person is told, and presses again if they like. */
const WAITS_MS = [1_000, 3_000] as const;
/** How long "asked for too often" stands where the platform names no time. The words are "a few minutes". */
const REST_S = 300;
/** How long a press waits for the last change to be saved. */
const SAVED_WITHIN_MS = 10_000;

export type PaperTrouble =
  | { readonly why: "offline" | "no-answer" | "unsaved" | "room-gone" | "signed-out" | "not-theirs" | "not-sent" | "changed" }
  | { readonly why: "busy"; readonly seconds: number | null };

export interface PaperAsk {
  readonly request: number;
  readonly tries: number;
  /** A sign-in that was not taken is shown once more with a new token. */
  readonly fresh: boolean;
}

/** A paper that was made, and what the page knew of the plan as it asked for it: whether that still holds is seen beside the version. */
export type MadePaper = PlanPaper & { readonly knows: string };

export interface PaperState {
  readonly ask: PaperAsk | null;
  /** What a press waits for: the last change to be saved, or the time to ask again. */
  readonly waitsFor: "the-save" | "the-next-try" | null;
  /** The file stands in this page and nowhere else, until the sheet is shut. */
  readonly file: MadePaper | null;
  readonly trouble: PaperTrouble | null;
  readonly requests: number;
}

export const NO_PAPER: PaperState = { ask: null, waitsFor: null, file: null, trouble: null, requests: 0 };

/** One is being made, or stands there to be taken away. */
export const isAtPaper = ({ ask, waitsFor, file }: PaperState): boolean => ask !== null || waitsFor !== null || file !== null;
const isMaking = ({ ask, waitsFor }: PaperState): boolean => ask !== null || waitsFor !== null;

export type PaperEvent =
  /** `isSaved`: the platform has all that they see. `canBeSaved`: nothing stands between their last change and the platform but time. */
  | { readonly type: "pressed"; readonly online: boolean; readonly isSaved: boolean; readonly canBeSaved: boolean }
  /** `overtaken`: words that may stand on the file have been taken out of the plan. */
  | { readonly type: "saved" | "waited" | "shut" | "not-sent" | "overtaken" }
  /** They take the file away after all, or are signed in again. */
  | { readonly type: "over"; readonly why: "not-sent" | "signed-out" }
  | { readonly type: "answered"; readonly request: number; readonly answer: Heard; readonly knows: string };

export type PaperEffect =
  | { readonly type: "ask"; readonly ask: PaperAsk }
  | { readonly type: "wait"; readonly afterMs: number }
  /** The plan's own machine finds out how it stands with whoever is here. */
  | { readonly type: "check-plan" };

export interface Papered { readonly state: PaperState; readonly effects: readonly PaperEffect[] }

const still = (state: PaperState): Papered => ({ state, effects: [] });
/** What was said is over. */
const without = (state: PaperState, why: PaperTrouble["why"]): Papered => still(state.trouble?.why === why ? { ...state, trouble: null } : state);
const ends = (state: PaperState, trouble: PaperTrouble): Papered => still({ ...state, ask: null, waitsFor: null, file: null, trouble });

function asks(state: PaperState, tries = 1, fresh = false): Papered {
  const ask: PaperAsk = { request: state.requests + 1, tries, fresh };
  return { state: { ...state, ask, waitsFor: null, file: null, trouble: null, requests: ask.request }, effects: [{ type: "ask", ask }] };
}

export function onPaper(state: PaperState, event: PaperEvent): Papered {
  switch (event.type) {
    case "pressed": {
      if (isMaking(state)) return still(state);
      if (!event.online) return ends(state, { why: "offline" });
      if (event.isSaved) return asks(state);
      if (!event.canBeSaved) return ends(state, { why: "unsaved" });
      return { state: { ...state, waitsFor: "the-save", file: null, trouble: null }, effects: [{ type: "wait", afterMs: SAVED_WITHIN_MS }] };
    }
    case "saved": return state.waitsFor === "the-save" ? asks(state) : still(state);
    case "waited":
      if (state.waitsFor === "the-save") return ends(state, { why: "unsaved" });
      return state.waitsFor === null || state.ask === null ? without(state, "busy") : asks(state, state.ask.tries + 1, state.ask.fresh);
    case "not-sent": return still(state.file === null ? state : { ...state, trouble: { why: "not-sent" } });
    case "over": return without(state, event.why);
    case "overtaken": return still(state.file === null ? state : { ...state, file: null, trouble: { why: "changed" } });
    case "shut": return still({ ...NO_PAPER, requests: state.requests });
    case "answered": return state.ask?.request === event.request ? answered(state, state.ask, event) : still(state);
  }
}

function answered(state: PaperState, ask: PaperAsk, { answer, knows }: { readonly answer: Heard; readonly knows: string }): Papered {
  const lost = (): Papered => {
    const wait = WAITS_MS[ask.tries - 1];
    return wait === undefined ? ends(state, { why: "no-answer" }) : { state: { ...state, waitsFor: "the-next-try" }, effects: [{ type: "wait", afterMs: wait }] };
  };
  const signedOut = (): Papered => (ask.fresh ? checked(ends(state, { why: "signed-out" })) : asks(state, ask.tries, true));
  if (answer.kind === "no-token") return answer.signedOut ? signedOut() : lost();
  if (answer.kind === "none") return lost();
  if (answer.status === 200) {
    const read = PlanPaperSchema.safeParse(answer.isJson && isRecord(answer.json) ? answer.json["data"] : undefined);
    return read.success ? still({ ...state, ask: null, file: { ...read.data, knows }, trouble: null }) : lost();
  }
  const refusal = refusalOf(answer);
  switch (refusal?.status) {
    case 401: return signedOut();
    case 403: return checked(ends(state, { why: "not-theirs" }));
    // Any other 404 is of an address that this platform does not have, and says nothing of the plan.
    case 404: return refusal.code === "PLAN_NOT_FOUND" ? checked(ends(state, { why: "not-theirs" })) : lost();
    case 409: return refusal.code === "PLAN_ROOM_NOT_IN_USE" ? ends(state, { why: "room-gone" }) : lost();
    case 429: return { ...ends(state, { why: "busy", seconds: refusal.seconds }), effects: [{ type: "wait", afterMs: (refusal.seconds ?? REST_S) * 1_000 }] };
    default: return lost();
  }
}

const checked = ({ state }: Papered): Papered => ({ state, effects: [{ type: "check-plan" }] });
