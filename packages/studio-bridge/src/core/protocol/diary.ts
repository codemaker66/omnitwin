import { PlanAroundSchema, type PlanAround } from "@omnitwin/types/plan-around";
import { isRecord, refusalOf, type Heard } from "./answers.js";

// ---------------------------------------------------------------------------
// What the venue's diary says of a plan's event (contract 6.8): a machine of
// its own, beside the plan's. Nothing on the page waits for it and nobody
// pressed for it. So it never says that it is reading, and where no answer
// comes it says nothing at all: a line that is not there claims nothing.
// ---------------------------------------------------------------------------

/** The waits before a second and a third asking. */
const WAITS_MS = [5_000, 30_000] as const;
/** And then every so often, on a page that stays in front: the office may have its plan open all day. */
const AGAIN_MS = 300_000;
/** How old what it knows may be when they come back to the page. */
const FRESH_MS = 60_000;

export interface DiaryAsk {
  readonly request: number;
  readonly tries: number;
  /** A sign-in that was not taken is shown once more with a new token. */
  readonly fresh: boolean;
}

export interface DiaryState {
  readonly ask: DiaryAsk | null;
  /** It waits for the time to ask again. */
  readonly waits: boolean;
  readonly known: PlanAround | null;
  /** When it was read, by a clock that only goes on. */
  readonly readAt: number | null;
  readonly requests: number;
}

export const NO_DIARY: DiaryState = { ask: null, waits: false, known: null, readAt: null, requests: 0 };

export type DiaryEvent =
  /** The plan stands open, they have come back to it, or somebody is here again whom it is told to. */
  | { readonly type: "looked"; readonly at: number }
  /** Something of it was changed from here: what is being read may be from before that. */
  | { readonly type: "changed" }
  | { readonly type: "waited" }
  | { readonly type: "answered"; readonly request: number; readonly at: number; readonly answer: Heard };

export type DiaryEffect = { readonly type: "ask"; readonly ask: DiaryAsk } | { readonly type: "wait"; readonly afterMs: number };

export interface Diaried { readonly state: DiaryState; readonly effects: readonly DiaryEffect[] }

const still = (state: DiaryState): Diaried => ({ state, effects: [] });
/** Nothing is being asked now, and it is asked again in a while. */
const rests = (state: DiaryState): Diaried => ({ state: { ...state, ask: null, waits: false }, effects: [{ type: "wait", afterMs: AGAIN_MS }] });
/** Whoever is here is told nothing of it, or it is not known who is here. */
export const forgotten = ({ requests }: DiaryState): DiaryState => ({ ...NO_DIARY, requests });

function asks(state: DiaryState, tries = 1, fresh = false): Diaried {
  const ask: DiaryAsk = { request: state.requests + 1, tries, fresh };
  return { state: { ...state, ask, waits: false, requests: ask.request }, effects: [{ type: "ask", ask }] };
}

export function onDiary(state: DiaryState, event: DiaryEvent): Diaried {
  switch (event.type) {
    case "looked":
      if (state.ask !== null && !state.waits) return still(state);
      return state.readAt !== null && event.at - state.readAt < FRESH_MS ? still(state) : asks(state);
    case "changed": return asks(state);
    case "waited": return state.ask === null ? asks(state) : state.waits ? asks(state, state.ask.tries + 1, state.ask.fresh) : still(state);
    case "answered": return state.ask?.request === event.request ? answered(state, state.ask, event.answer, event.at) : still(state);
  }
}

function answered(state: DiaryState, ask: DiaryAsk, answer: Heard, at: number): Diaried {
  const lost = (): Diaried => {
    const wait = WAITS_MS[ask.tries - 1];
    // What it knew before still stands: it is no older than the last time that they were told.
    return wait === undefined ? rests(state) : { state: { ...state, waits: true }, effects: [{ type: "wait", afterMs: wait }] };
  };
  const signedOut = (): Diaried => (ask.fresh ? still(forgotten(state)) : asks(state, ask.tries, true));
  if (answer.kind === "no-token") return answer.signedOut ? signedOut() : lost();
  if (answer.kind === "none") return lost();
  if (answer.status === 200) {
    const read = PlanAroundSchema.safeParse(answer.isJson && isRecord(answer.json) ? answer.json["data"] : undefined);
    return rests(read.success ? { ...state, known: read.data, readAt: at } : state);
  }
  switch (refusalOf(answer)?.status) {
    case 401: return signedOut();
    case 400:
    case 403:
    case 404: return still(forgotten(state));
    default: return lost();
  }
}
