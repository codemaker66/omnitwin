import type { PlanHistoryEntry } from "@omnitwin/types/plan-earlier";
import { PlanBroughtBackAnswerSchema, PlanHistoryAnswerSchema, PlanVersionAnswerSchema } from "@omnitwin/types/plan-earlier";
import { readAnswer } from "@omnitwin/types/plan-answer";
import type { HistoryRequest } from "../../ports/index.js";
import { placeDocument } from "../records/place.js";
import { refusalOf, type Heard } from "./answers.js";

// ---------------------------------------------------------------------------
// The plan's earlier versions (contract, "Earlier versions of a plan"): a
// machine of its own, as the one for the links is. It reads the list, one
// version, and every save of a sitting, and asks the platform to bring a
// version back. One thing is asked at a time.
//
// The platform makes the save that brings a room back, never this page: so the
// page asks only while nothing of its own is unsaved, and then opens again on
// the plan as it stands. The same request may be sent twice. It is done once.
// ---------------------------------------------------------------------------

/** The waits before a second and a third asking. After that the person is told, and presses again if they like. */
const WAITS_MS = [1_000, 3_000] as const;

export type HistoryWhat = "list" | "more" | "saves" | "version" | "bring-back";

/** Why the last thing asked for came to nothing. "no-answer": nobody can tell whether it did. */
export type HistoryTrouble =
  | { readonly why: "offline" | "no-answer"; readonly what: HistoryWhat }
  | { readonly why: "busy"; readonly what: HistoryWhat; readonly seconds: number | null }
  | { readonly why: "changed" | "locked" | "not-open" | "held-note" | "unfit" | "refused" | "unreadable" | "not-there" | "goes-by-another" | "signed-out" | "not-theirs" };

export interface HistoryAsk {
  readonly request: number;
  readonly what: HistoryWhat;
  readonly does: HistoryRequest;
  /** How often it has been asked. */
  readonly tries: number;
  /** A sign-in that was not taken is shown once more with a new token. */
  readonly fresh: boolean;
}

/** Entries as they were read, the newest first; `before` asks for the ones that follow. */
interface Lines { readonly entries: readonly PlanHistoryEntry[]; readonly before: number | null }
export interface HistoryList extends Lines { readonly current: number; readonly begins: "with-the-plan" | "after-the-older-planner" | "when-first-sent" }

/**
 * A version that they look at: `room` is what stood in it, as Studio keeps a room. `notesThatGo` are the notes that go if it
 * takes the place of `over`, the version the plan stood at when they were counted.
 */
export interface LookedAt { readonly revision: number; readonly savedAt: string; readonly room: string; readonly over: number; readonly notesThatGo: number }

/** The version that went, as the plan says of it: by the plan's own version, or by the number that the venue has it under. Or the one that an act of the event goes by. */
export type Sought = { readonly revision: number | null; readonly version: number | null } | { readonly actId: string };

export interface HistoryState {
  readonly isOpen: boolean;
  /** Null until it has been read. */
  readonly list: HistoryList | null;
  /** The sitting whose saves are shown one by one: the version it ended with, and the one it began with. */
  readonly sitting: (Lines & { readonly of: number; readonly first: number }) | null;
  readonly version: LookedAt | null;
  readonly ask: HistoryAsk | null;
  /** They asked for the version that went to the venue, or that an act goes by: it opens as soon as the list has been read as far back as it stands. */
  readonly seeks: Sought | null;
  /** The list is to be read again as soon as nothing else is asked. */
  readonly isStale: boolean;
  /** They came back to a page that may have slept for an hour: what stands in the list as the newest may not be. */
  readonly hasSlept: boolean;
  readonly trouble: HistoryTrouble | null;
  /** What was to be read and was not, the list aside: "Try again" asks for this. */
  readonly missed: Pick<HistoryAsk, "what" | "does"> | null;
  /** The last asking had no answer, and the next one comes by itself. */
  readonly waits: boolean;
  /** A room was brought back, and this page is about to open on it. */
  readonly isBack: boolean;
  /** Askings to bring a version back whose answer never came: over which version, and when each version asked for had been saved. They may have been carried out. */
  readonly unsure: { readonly over: number; readonly from: readonly string[] } | null;
  readonly requests: number;
}

export const NOT_LOOKING_BACK: HistoryState = { isOpen: false, list: null, sitting: null, version: null, ask: null, seeks: null, isStale: false, hasSlept: false, trouble: null, missed: null, waits: false, isBack: false, unsure: null, requests: 0 };

export type HistoryEvent =
  /** "sought": the sheet opens at the version that went to the venue last, or at the one that an act goes by. "moved": the plan has another version by now than the list was read at. */
  | { readonly type: "sought"; readonly which: Sought }
  | { readonly type: "opened" | "shut" | "looked-again" | "waited" | "moved" | "more" }
  /** The version they look at would take the place of a later one than its notes were counted for. */
  | { readonly type: "count-again" }
  /** The saves of the sitting that ended with this version, one by one; null puts them away. */
  | { readonly type: "saves"; readonly of: number | null }
  /** Null goes back to the list. */
  | { readonly type: "look"; readonly revision: number | null }
  /** The version they look at takes the place of the one on screen, which is `over`. */
  | { readonly type: "bring-back"; readonly over: number; readonly online: boolean }
  | { readonly type: "answered"; readonly request: number; readonly answer: Heard };

export type HistoryEffect =
  | { readonly type: "ask"; readonly ask: HistoryAsk }
  | { readonly type: "wait"; readonly afterMs: number }
  /** The plan's own machine finds out how it stands, and says so at the plan's line. */
  | { readonly type: "check-plan" }
  /** This version stands at the platform, made from the one that was saved at `from`. */
  | { readonly type: "brought-back"; readonly revision: number; readonly from: string };

export interface LookedBack { readonly state: HistoryState; readonly effects: readonly HistoryEffect[] }

const still = (state: HistoryState): LookedBack => ({ state, effects: [] });

function asks(state: HistoryState, what: HistoryWhat, does: HistoryRequest, tries = 1, fresh = false): LookedBack {
  const ask: HistoryAsk = { request: state.requests + 1, what, does, tries, fresh };
  // What became of a press stands over what is read after it.
  const trouble = what === "list" && !wasReading(state.trouble) ? state.trouble : null;
  return { state: { ...state, ask, requests: ask.request, waits: false, trouble, missed: null, ...(what === "list" ? { isStale: false } : {}) }, effects: [{ type: "ask", ask }] };
}

const readsList = (state: HistoryState): LookedBack => asks(state, "list", { what: "list", before: null, each: false });

/** A press that changes the plan is waited for; anything that is only read gives way to the next thing asked for. */
const isBringing = ({ ask, isBack }: HistoryState): boolean => isBack || ask?.what === "bring-back";

/** Nothing is asked any more: a list that is to be read again is read now, for a sheet that somebody looks at. */
function rests(state: HistoryState): LookedBack {
  const now = { ...state, ask: null, waits: false };
  return now.isStale && now.isOpen ? readsList(now) : still(now);
}

/** Which is the one: by the plan's own version, where that is known, and by the venue's number for it. A platform that numbers none of them is taken at the newest that went. */
function isTheOne(sought: Sought, entry: PlanHistoryEntry): boolean {
  if ("actId" in sought) return entry.acts.some(({ id }) => id === sought.actId);
  const { revision, version } = sought;
  return entry.sentAt !== null && (revision === null ? version === null || entry.sentVersion === null || entry.sentVersion === version : entry.revision === revision);
}

/** On to the version that is sought, as far back as the list goes. Then it is one like any other that they look at. */
function seeksOn(state: HistoryState): LookedBack {
  const { seeks, list } = state;
  if (seeks === null || list === null) return rests(state);
  const found = list.entries.find((entry) => isTheOne(seeks, entry));
  if (found !== undefined) return asks({ ...state, seeks: null }, "version", { what: "version", revision: found.revision });
  return list.before === null ? rests({ ...state, seeks: null, trouble: { why: "actId" in seeks ? "goes-by-another" : "not-there" } }) : asks(state, "more", { what: "list", before: list.before, each: false });
}

/** What they asked for goes first, and then the list. */
const readsWhatWasMissed = (state: HistoryState): LookedBack => (state.missed === null ? rests(state) : asks(state, state.missed.what, state.missed.does));

/** What was being read gives way. A list that was, is read after it. */
const givesWay = (state: HistoryState): HistoryState => ({ ...state, ask: null, isStale: state.isStale || state.ask?.what === "list", trouble: null, missed: null });

/** An asking to bring a room back that left, and of which nobody can say what became of it. */
const doubted = ({ unsure, version }: HistoryState, { does }: HistoryAsk): HistoryState["unsure"] =>
  (does.what !== "bring-back" ? unsure : { over: does.expectedRevision, from: [...new Set([...unsure?.from ?? [], version?.savedAt ?? ""])] });

/** Nothing of what was read stays. That a room may have been brought back is kept in mind: the list says so once it can be read again. */
export const forgotten = (state: HistoryState): HistoryState =>
  ({ ...NOT_LOOKING_BACK, isOpen: state.isOpen, requests: state.requests, unsure: state.ask === null ? state.unsure : doubted(state, state.ask) });

const inTheList = ({ list, sitting }: HistoryState, revision: number): PlanHistoryEntry | undefined =>
  [...(list?.entries ?? []), ...(sitting?.entries ?? [])].find((entry) => entry.revision === revision);

export function lookBack(state: HistoryState, event: HistoryEvent): LookedBack {
  if (event.type === "answered") return state.ask?.request === event.request ? answered(state, state.ask, meaningOf(state.ask, event.answer)) : still(state);
  // What became of a press with the sheet shut is told first, by whichever button they open it: the plan's line sends them here for it.
  if (event.type === "opened" || (event.type === "sought" && (isBringing(state) || (!state.isOpen && state.trouble !== null)))) return isBringing(state) ? still({ ...state, isOpen: true }) : readsWhatWasMissed({ ...givesWay(state), trouble: state.trouble, missed: state.missed, isOpen: true, isStale: true });
  if (event.type === "sought") return state.isOpen && state.seeks !== null && state.ask !== null ? still(state) : readsList({ ...givesWay(state), version: null, sitting: null, isOpen: true, seeks: event.which });
  // Also with the sheet shut: a room that is being brought back is asked for until somebody can say what became of it.
  if (event.type === "waited") return state.ask === null || !state.waits ? still(state) : asks(state, state.ask.what, state.ask.does, state.ask.tries + 1);
  if (!state.isOpen) return still(state);
  switch (event.type) {
    // What was only read goes. A room that is being brought back is brought back, and stands there when the sheet is opened again.
    case "shut": return still(isBringing(state) ? { ...state, isOpen: false } : { ...NOT_LOOKING_BACK, unsure: state.unsure, requests: state.requests });
    // Neither may take away what they were told of something that could not be read: that is asked for again.
    case "moved": return state.ask === null && !state.isBack ? readsWhatWasMissed({ ...state, isStale: true }) : still({ ...state, isStale: true });
    // The list is read once more, and what they were waiting for is asked for again.
    case "looked-again": {
      const awake = { ...state, isStale: true, hasSlept: state.list !== null };
      return state.ask === null && !state.isBack ? readsWhatWasMissed(awake) : still(awake);
    }
    default:
  }
  if (isBringing(state)) return still(state);
  switch (event.type) {
    case "count-again": return state.ask === null && state.version !== null ? asks(state, "version", { what: "version", revision: state.version.revision }) : still(state);
    case "more": {
      const { list, sitting } = state;
      if (sitting !== null) return sitting.before === null ? still(state) : asks(givesWay(state), "saves", { what: "list", before: sitting.before, each: true });
      return list === null || list.before === null ? still(state) : asks(givesWay(state), "more", { what: "list", before: list.before, each: false });
    }
    case "saves": {
      const line = event.of === null ? undefined : state.list?.entries.find(({ revision }) => revision === event.of);
      if (event.of !== null && (line === undefined || line.saves < 2)) return still(state);
      const now = { ...givesWay(state), seeks: null, sitting: line === undefined ? null : { of: line.revision, first: line.first, entries: [], before: line.revision + 1 } };
      return line === undefined ? rests(now) : asks(now, "saves", { what: "list", before: line.revision + 1, each: true });
    }
    case "look": {
      if (event.revision === null) return rests({ ...givesWay(state), version: null });
      return inTheList(state, event.revision) === undefined ? still(state) : asks({ ...givesWay(state), seeks: null, version: null }, "version", { what: "version", revision: event.revision });
    }
    case "bring-back": {
      const { version } = state;
      if (version === null) return still(state);
      if (!event.online) return still({ ...state, trouble: { why: "offline", what: "bring-back" } });
      // One that this page has gone on from cannot be brought back over any more.
      const unsure = state.unsure?.over === event.over ? state.unsure : null;
      return asks({ ...givesWay(state), unsure }, "bring-back", { what: "bring-back", revision: version.revision, expectedRevision: event.over });
    }
  }
}

/** One that is over once something can be read again. What became of a press to bring a version back is not. */
export const wasReading = (trouble: HistoryTrouble | null): boolean => trouble !== null && ("what" in trouble ? trouble.what !== "bring-back" : ["signed-out", "not-theirs"].includes(trouble.why));

type Meaning =
  | { readonly kind: "read"; readonly page: HistoryList }
  | { readonly kind: "version"; readonly version: LookedAt }
  | { readonly kind: "brought-back"; readonly revision: number }
  | { readonly kind: "lost" }
  | { readonly kind: "trouble"; readonly trouble: HistoryTrouble };

/** Like every answer it speaks only when it is ours; anything else has said nothing. */
function meaningOf({ what, does }: HistoryAsk, answer: Heard): Meaning {
  const trouble = (of: HistoryTrouble): Meaning => ({ kind: "trouble", trouble: of });
  if (answer.kind === "no-token") return answer.signedOut ? trouble({ why: "signed-out" }) : { kind: "lost" };
  if (answer.kind === "none") return { kind: "lost" };
  if (answer.status === 200 && answer.isJson) {
    if (does.what === "list") {
      const read = readAnswer(PlanHistoryAnswerSchema, answer.json);
      return read.success ? { kind: "read", page: read.data.data } : { kind: "lost" };
    }
    if (does.what === "bring-back") {
      const read = readAnswer(PlanBroughtBackAnswerSchema, answer.json);
      return read.success ? { kind: "brought-back", revision: read.data.data.revision } : { kind: "lost" };
    }
    const read = readAnswer(PlanVersionAnswerSchema, answer.json);
    if (!read.success || read.data.data.revision !== does.revision) return { kind: "lost" };
    const { revision, savedAt, document, current: over, notesThatGo } = read.data.data;
    return { kind: "version", version: { revision, savedAt, over, notesThatGo, room: placeDocument(document, "", savedAt, { room: null, event: null }).room } };
  }
  const refusal = refusalOf(answer);
  if (refusal === null) return { kind: "lost" };
  switch (refusal.code) {
    case "REVISION_CONFLICT": return trouble({ why: "changed" });
    case "CONFIG_LOCKED": return trouble({ why: "locked" });
    case "SAVING_NOT_OPEN":
    case "ROOM_NOT_FURNISHED": return trouble({ why: "not-open" });
    case "HELD_PIECE_OMITTED": return trouble({ why: "held-note" });
    case "PLAN_VERSION_UNREADABLE": return trouble({ why: "unreadable" });
    case "PLAN_VERSION_NOT_FOUND": return trouble({ why: "not-there" });
    case "PLAN_HISTORY_NOT_YOURS":
    case "PLAN_NOT_YOURS":
    case "PLAN_NOT_FOUND": return trouble({ why: "not-theirs" });
    // Something else came in between, words that were taken out among it: the same is asked once more.
    case "RETRY":
    case "WORDS_REMOVED": return { kind: "lost" };
    default:
  }
  switch (refusal.status) {
    case 401: return trouble({ why: "signed-out" });
    case 403: return trouble({ why: "not-theirs" });
    case 422: return trouble({ why: "unfit" });
    // A reason that this page has no words for. It was refused all the same, and nobody is left to wonder whether it was done.
    case 400:
    case 409:
    case 413: return what === "bring-back" ? trouble({ why: "refused" }) : { kind: "lost" };
    case 429: return trouble({ why: "busy", what, seconds: refusal.seconds });
    default: return { kind: "lost" };
  }
}

/** The first page read again over what was read before it: what follows it is still what it was, where the two meet. */
function readAgain(was: HistoryList | null, page: HistoryList): HistoryList {
  const last = page.entries.at(-1)?.revision;
  if (was === null || page.before === null || last === undefined || !was.entries.some(({ revision }) => revision === last)) return page;
  const older = was.entries.filter(({ revision }) => revision < last);
  return older.length === 0 ? page : { ...page, entries: [...page.entries, ...older], before: was.before };
}

const back = (state: HistoryState, revision: number, from: string): LookedBack =>
  ({ state: { ...state, ask: null, waits: false, isBack: true, trouble: null, unsure: null }, effects: [{ type: "brought-back", revision, from }] });

/** What the list says of an asking that had no answer: null while it may still be carried out. */
function settled(state: HistoryState, { current, entries }: HistoryList): LookedBack | null {
  const { unsure, trouble } = state;
  if (unsure === null || current <= unsure.over) return null;
  const next = entries.find(({ revision }) => revision === unsure.over + 1), from = next?.broughtBack?.savedAt ?? null;
  const isIt = from !== null && unsure.from.includes(from);
  if (isIt && current === unsure.over + 1) return back(state, current, from);
  // It was, and somebody has gone on from there; or the list does not reach that far, or shows this reader nothing of that version.
  const maySay = !isIt && entries.some(({ first, revision }) => first <= unsure.over + 1 && unsure.over + 1 <= revision);
  return seeksOn({ ...state, unsure: maySay ? null : unsure, trouble: trouble === null || wasReading(trouble) ? null : { why: "changed" } });
}

const missedOf = ({ what, does }: HistoryAsk): HistoryState["missed"] => (what === "list" ? null : { what, does });

function answered(state: HistoryState, ask: HistoryAsk, meaning: Meaning): LookedBack {
  // What became of a press stands over a list that could not be read after it.
  const stands = ask.what === "list" && !wasReading(state.trouble) ? state.trouble : null;
  switch (meaning.kind) {
    case "read": {
      const { page } = meaning;
      const { list, sitting } = state;
      if (ask.what === "saves" && sitting !== null) {
        const saves = page.entries.filter(({ revision }) => revision >= sitting.first && revision <= sitting.of);
        const isAll = saves.length < page.entries.length || saves.at(-1)?.revision === sitting.first;
        return rests({ ...state, sitting: { ...sitting, entries: [...sitting.entries, ...saves], before: isAll ? null : page.before } });
      }
      if (ask.what === "more" && list !== null) return seeksOn({ ...state, list: { ...list, entries: [...list.entries, ...page.entries], before: page.before, begins: page.begins } });
      const now = readAgain(list, page);
      // The sitting that was opened may have gone on since, or ended: then its saves are not all there.
      const read = { ...state, list: now, hasSlept: false, sitting: now.entries.some(({ revision, first }) => revision === sitting?.of && first === sitting.first) ? sitting : null };
      return settled(read, now) ?? seeksOn(read);
    }
    case "version": return rests({ ...state, version: meaning.version });
    case "brought-back": return back(state, meaning.revision, state.version?.savedAt ?? "");
    case "trouble": {
      const { trouble } = meaning;
      if (trouble.why === "signed-out" && !ask.fresh) return asks(state, ask.what, ask.does, ask.tries, true);
      // Whoever may not see the plan any more is shown nothing of what it held.
      if (trouble.why === "signed-out" || trouble.why === "not-theirs") {
        return { state: { ...forgotten({ ...state, ask: null }), trouble }, effects: [{ type: "check-plan" }] };
      }
      if (ask.what !== "bring-back") return still({ ...state, ask: null, waits: false, trouble: stands ?? trouble, missed: "what" in trouble ? missedOf(ask) : null });
      const now = rests({ ...state, trouble, isStale: state.isStale || state.unsure !== null || trouble.why === "changed" });
      return ["changed", "locked", "not-open"].includes(trouble.why) ? { ...now, effects: [{ type: "check-plan" }, ...now.effects] } : now;
    }
    case "lost": {
      const wait = WAITS_MS[ask.tries - 1], unsure = doubted(state, ask);
      if (wait !== undefined) return { state: { ...state, unsure, waits: true }, effects: [{ type: "wait", afterMs: wait }] };
      if (ask.what !== "bring-back") return still({ ...state, ask: null, waits: false, trouble: stands ?? { why: "no-answer", what: ask.what }, missed: missedOf(ask) });
      // Whether it was brought back, the list and the plan itself say as soon as they can be asked.
      const now = rests({ ...state, unsure, trouble: { why: "no-answer", what: "bring-back" }, isStale: true });
      return { ...now, effects: [{ type: "check-plan" }, ...now.effects] };
    }
  }
}
