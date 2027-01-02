import type { PlanAround } from "@omnitwin/types/plan-around";
import { refusalOf, type Heard } from "./answers.js";
import type { BridgeState } from "./state.js";

// ---------------------------------------------------------------------------
// A press that chooses this plan for one of the acts of its event (contract
// 6.8): a machine of its own, beside the diary's.
//
// The platform keeps the version that stands there. So a press waits for the
// last change to be saved and names the version on this page, at each asking the
// one that stands on it then: where another one stands there by now, nothing is
// chosen.
//
// What an act goes by the diary says, and nobody else. After every answer it is
// read again, and until it has been, nothing here claims to know it.
// ---------------------------------------------------------------------------

/** The waits before a second and a third asking. After that they are told, and press again if they like. */
const WAITS_MS = [1_000, 3_000] as const;
/** How long a press waits for the last change to be saved. */
const SAVED_WITHIN_MS = 10_000;

/** Why a press came to nothing. "no-answer": nobody can tell whether it did. "unread": it did not, and the diary has not been read since. */
export type ActTrouble = "offline" | "unsaved" | "changed" | "no-answer" | "busy" | "signed-out" | "not-theirs" | "not-there" | "refused" | "unread";

export interface Act { readonly eventId: string; readonly actId: string }

export interface ActAsk {
  readonly request: number;
  readonly act: Act;
  /** The version that they had before them. */
  readonly revision: number;
  /** A sign-in that was not taken is shown once more with a new token. */
  readonly fresh: boolean;
}

export interface ActsState {
  /** Pressed for and not settled, the first of them first: one is asked for after another. */
  readonly pressed: readonly Act[];
  /** How often the first of them has been asked for. */
  readonly tries: number;
  readonly ask: ActAsk | null;
  /** What the first of them waits for: the last change to be saved, or the time to ask again. */
  readonly waitsFor: "the-save" | "the-next-try" | null;
  /** This plan was chosen for these, and the diary has not said so yet. */
  readonly chosen: readonly string[];
  readonly troubles: Readonly<Record<string, ActTrouble>>;
  readonly requests: number;
}

export const NO_ACTS: ActsState = { pressed: [], tries: 0, ask: null, waitsFor: null, chosen: [], troubles: {}, requests: 0 };

/** Whoever is here is told nothing of the diary, or it is not known who is here. */
export const actsForgotten = ({ requests }: ActsState): ActsState => ({ ...NO_ACTS, requests });

/**
 * A press is being carried out: this page is not loaded again before it has come to its end. And where it came to nothing
 * because the plan has a newer version, that version is not loaded under the words that say so. Words that were taken out
 * of the plan are gone from the page as soon as the press is settled, whatever stands there to be read.
 */
export const holdsReload = ({ pressed, troubles }: ActsState, reload: BridgeState["reload"]): boolean => pressed.length > 0 || (reload === "newer" && Object.values(troubles).includes("changed"));
export const isChosen = ({ pressed, chosen }: ActsState, actId: string): boolean => chosen.includes(actId) || pressed.some((act) => act.actId === actId);

/** How this page stands to the platform. `stands`: the version on it, once everything that they see is saved. `canBeSaved`: nothing stands between their last change and the platform but time. */
export interface Place { readonly online: boolean; readonly isBehind: boolean; readonly stands: number | null; readonly canBeSaved: boolean }

export type ActsEvent =
  | { readonly type: "pressed"; readonly act: Act }
  | { readonly type: "saved" | "waited" }
  | { readonly type: "answered"; readonly request: number; readonly answer: Heard }
  /** The diary was read, or could not be. */
  | { readonly type: "read"; readonly known: PlanAround }
  | { readonly type: "unread" };

export type ActsEffect =
  | { readonly type: "ask"; readonly ask: ActAsk }
  | { readonly type: "wait"; readonly afterMs: number }
  | { readonly type: "read-the-diary" }
  /** The plan's own machine finds out how it stands. */
  | { readonly type: "check-plan" };

export interface Acted { readonly state: ActsState; readonly effects: readonly ActsEffect[] }

const still = (state: ActsState): Acted => ({ state, effects: [] });
const and = (first: ActsEffect, { state, effects }: Acted): Acted => ({ state, effects: [first, ...effects] });

const troubled = (state: ActsState, why: ActTrouble, acts: readonly Act[]): ActsState =>
  ({ ...state, troubles: { ...state.troubles, ...Object.fromEntries(acts.map(({ actId }) => [actId, why])) } });
/** What keeps the first from being asked for keeps the others too. */
const allEnd = (state: ActsState, why: ActTrouble): ActsState => ({ ...troubled(state, why, state.pressed), pressed: [], tries: 0, ask: null, waitsFor: null });

function goesOn(state: ActsState, at: Place, fresh = false): Acted {
  const [act] = state.pressed, now = { ...state, ask: null, waitsFor: null };
  if (act === undefined) return still({ ...now, tries: 0 });
  if (!at.online) return still(allEnd(now, "offline"));
  // The version that they pressed for is not the plan any more, and nobody chooses one that they have not seen.
  if (at.isBehind) return still(allEnd(now, "changed"));
  if (at.stands === null) {
    return at.canBeSaved ? { state: { ...now, waitsFor: "the-save" }, effects: [{ type: "wait", afterMs: SAVED_WITHIN_MS }] } : still(allEnd(now, "unsaved"));
  }
  const ask: ActAsk = { request: state.requests + 1, act, revision: at.stands, fresh };
  return { state: { ...now, ask, tries: state.tries + 1, requests: ask.request }, effects: [{ type: "ask", ask }] };
}

/** The first of them is settled, and the next one is asked for. */
const settled = (state: ActsState, at: Place): Acted => goesOn({ ...state, pressed: state.pressed.slice(1), tries: 0 }, at);

export function onActs(state: ActsState, event: ActsEvent, at: Place): Acted {
  switch (event.type) {
    case "pressed": {
      const { act } = event;
      if (isChosen(state, act.actId)) return still(state);
      const { [act.actId]: _, ...troubles } = state.troubles, now = { ...state, troubles, pressed: [...state.pressed, act] };
      return state.pressed.length === 0 ? goesOn(now, at) : still(now);
    }
    case "saved": return state.waitsFor === "the-save" ? goesOn(state, at) : still(state);
    case "waited":
      if (state.waitsFor === "the-save") return still(allEnd(state, "unsaved"));
      return state.waitsFor === null ? still(state) : goesOn(state, at);
    case "answered": return state.ask?.request === event.request ? answered(state, state.ask, event.answer, at) : still(state);
    case "read": return still(seen(state, event.known, at));
    case "unread": {
      if (state.chosen.length === 0) return still(state);
      return still({ ...state, chosen: [], troubles: { ...state.troubles, ...Object.fromEntries(state.chosen.map((actId) => [actId, "unread" as const])) } });
    }
  }
}

/** The diary says what each goes by. What was said of a press that came to what it was made for, and of an act that is gone, is over. */
function seen(state: ActsState, { events, revision }: PlanAround, { stands }: Place): ActsState {
  const acts = new Map(events.flatMap((event) => (event.acts ?? []).map((act) => [act.id, act] as const)));
  const troubles = Object.fromEntries(Object.entries(state.troubles).filter(([actId, why]) => {
    const act = acts.get(actId);
    const goesByIt = act?.layout?.isThisPlan === true && !act.layout.hasChanged;
    // What was asked for was saved. Of any other press the change they made may not be: that it goes by the version before it is no answer to that one.
    return act !== undefined && why !== "unread" && !(goesByIt && (why === "no-answer" || revision === stands));
  }));
  return { ...state, chosen: [], troubles };
}

function answered(state: ActsState, ask: ActAsk, answer: Heard, at: Place): Acted {
  const ends = (why: ActTrouble): Acted => settled(troubled(state, why, [ask.act]), at);
  const waits = (last: ActTrouble): Acted => {
    const wait = WAITS_MS[state.tries - 1];
    return wait === undefined ? and({ type: "read-the-diary" }, ends(last)) : { state: { ...state, ask: null, waitsFor: "the-next-try" }, effects: [{ type: "wait", afterMs: wait }] };
  };
  const lost = (): Acted => waits("no-answer");
  const signedOut = (): Acted => (ask.fresh ? and({ type: "check-plan" }, still(allEnd(state, "signed-out"))) : goesOn({ ...state, tries: state.tries - 1 }, at, true));
  if (answer.kind === "no-token") return answer.signedOut ? signedOut() : lost();
  if (answer.kind === "none") return lost();
  // The version that it names is chosen, by this press or by the one before it whose answer was lost.
  if (answer.status === 200 || answer.status === 201) return answer.isJson ? and({ type: "read-the-diary" }, settled({ ...state, chosen: [...state.chosen, ask.act.actId] }, at)) : lost();
  const refusal = refusalOf(answer);
  switch (refusal?.status) {
    case 401: return signedOut();
    case 403: return and({ type: "read-the-diary" }, ends("not-theirs"));
    case 404: return and({ type: "check-plan" }, and({ type: "read-the-diary" }, ends("not-there")));
    // Another version stands there by now. It may be one of their own, saved since, and then that is the one: the page finds out first.
    case 409: return refusal.code === "CONFIGURATION_CHANGED_DURING_FREEZE" ? and({ type: "check-plan" }, waits("changed")) : and({ type: "read-the-diary" }, ends("refused"));
    case 400: return ends("refused");
    case 429: return still(allEnd(state, "busy"));
    default: return lost();
  }
}
