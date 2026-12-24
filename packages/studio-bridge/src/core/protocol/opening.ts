import type { OutcomeCode, OutcomeKind } from "../../ports/studio-surface.js";
import { planDocumentDigest, planPieceCount } from "@omnitwin/types/plan-document";
import type { PlanListedTextField } from "@omnitwin/types/plan-texts";
import type { BridgeRecordV1, DeviceLook, SetAsideNote, SetAsideWhy } from "../records/types.js";
import { NOBODY, scopeOf } from "../records/scope.js";
import { meaningOfLoadAnswer, type LoadMeaning } from "./answers.js";
import { judge } from "./judge.js";
import { judged, keep, overtaken, readOnlyFor } from "./judging.js";
import { aboutOf, furnished, loadedOf, newRecord } from "./loaded.js";
import { hasUnsent } from "./phase.js";
import { saveFrom, sawCopy, stop } from "./saving.js";
import type { BridgeEvent, BridgeState, Loaded, Opened } from "./state.js";
import { TIMING } from "./timing.js";
import { askBeside, fly, land, sends, transmit, Turn, waitForTurn } from "./turn.js";

// ---------------------------------------------------------------------------
// Opening (contract 3.4 to 3.9). One request, one look at the device, one
// judgement, and only then does Studio start. Whatever has to change in its
// records changes before it does.
// ---------------------------------------------------------------------------

const CLOSED: BridgeState = {
  phase: "opening", cause: null, reason: null, since: "",
  ref: "", person: NOBODY, scope: null, client: { bridge: "", studio: "" }, started: false, ended: false, personGone: false,
  online: true, visible: true, keptOn: "device", sender: "waiting",
  record: null, copy: null, changed: false, names: [], pageToken: null, beside: { earlierPlanner: false, studioDraft: false }, goOnHere: false,
  flight: null, side: null, requests: 0, stopped: null, paused: false, silent: false, lastLoss: "unreachable", unchecked: false,
  read: null, readAgainFor: null, shown: { ok: true }, landed: null, told: null, removal: null, theirs: null, pressing: null, aside: null,
  refused: null, newOpen: null, making: null, readOnly: null, reload: null, notice: null, askedToKeep: false, timers: {},
};

export function opened(from: Opened, at: string): ReturnType<Turn["done"]> {
  const { known, locks, ...facts } = from;
  const turn = new Turn({ ...CLOSED, ...facts, since: at, sender: locks ? "waiting" : "alone" }, at);
  if (known !== null) enter(turn, known.venueId, known.planId);
  fly(turn, "load");
  return turn.done();
}

/** The scope is known: from here on the page holds this one, and asks to be the plan's one sender. */
function enter(turn: Turn, venueId: string, planId: string): void {
  if (turn.state.scope !== null) return;
  const scope = scopeOf(turn.state.person, venueId, planId);
  turn.set({ scope });
  if (turn.state.sender !== "alone") turn.emit({ type: "hold", scope });
}

export function start(turn: Turn, kind: OutcomeKind, code: OutcomeCode = ""): void {
  const plan = kind === "plan" || kind === "empty" || kind === "refused" || (kind === "newer" && turn.state.record !== null);
  land(turn);
  turn.set(plan ? { started: true, pageToken: turn.state.record?.base?.heldToken ?? null } : { ended: true });
  if (plan) turn.timer("state", TIMING.stateEveryMs);
  turn.emit({ type: "start", kind, code });
  // What the sending tab knows of the saving is not on the device: a refusal, a pause, a connection that has gone.
  if (plan && turn.state.sender === "waiting") turn.emit({ type: "ask-sender", action: "facts" });
}

function readFrom(meaning: Extract<LoadMeaning, { readonly kind: "whole" }>, turn: Turn, shown: BridgeState["shown"]): Loaded {
  const read = loadedOf(meaning.envelope);
  turn.set({ read, shown });
  return read;
}

export function answeredLoad(turn: Turn, event: Extract<BridgeEvent, { readonly type: "answered" }>, notRead: (turn: Turn) => void): void {
  const { flight, started } = turn.state;
  if (flight === null) return;
  const meaning = meaningOfLoadAnswer(event.answer, event.withToken);
  if (meaning.kind === "denied" && meaning.cause === "signed-out" && !flight.fresh && event.answer.kind === "response" && event.answer.status === 401) {
    transmit(turn, { fresh: true });
    return;
  }
  if (meaning.kind === "whole" || meaning.kind === "newer-document") {
    const { plan, venue } = meaning.envelope;
    enter(turn, venue.id, plan.id);
    turn.emit({ type: "remember", plan: { planId: plan.id, code: plan.code, venueId: venue.id } });
    // This browser made the plan, and was read as a stranger because the code alone did not say which one it is (row 9).
    if (event.better && meaning.envelope.access.as === "link") {
      transmit(turn);
      return;
    }
  }
  if (started) loadedWhileOpen(turn, meaning, event.shown, notRead);
  else loadedAtOpening(turn, meaning, event.shown);
}

function loadedAtOpening(turn: Turn, meaning: LoadMeaning, shown: BridgeState["shown"]): void {
  switch (meaning.kind) {
    case "whole":
      if (!furnished(aboutOf(meaning.envelope, null))) {
        start(turn, "other-planner", "room-not-furnished");
        return;
      }
      readFrom(meaning, turn, shown);
      break;
    case "newer-document":
      turn.set({ readOnly: "newer-document" });
      break;
    case "none":
      turn.set({ silent: true, lastLoss: meaning.why === "offline" ? "offline" : "unreachable" });
      break;
    case "denied":
      stop(turn, meaning.cause, meaning.sentence === null ? null : { kind: "said", sentence: meaning.sentence });
      break;
    case "bad-reference":
      stop(turn, "sign-in-or-not-found");
      break;
  }
  if (turn.state.scope === null) withNothing(turn);
  else turn.look("open");
}

/** No plan from the server and none on the device: Studio is not started, and nothing is drawn in its place. */
function withNothing(turn: Turn): void {
  const { stopped, readOnly, lastLoss } = turn.state;
  if (readOnly === "newer-document") start(turn, "newer", "unsupported");
  else if (stopped === null) start(turn, "unreachable", lastLoss === "offline" ? "offline" : "server");
  else if (stopped.cause === "signed-out") start(turn, "no-access", "sign-in");
  else if (stopped.cause === "no-access") start(turn, "no-access", "not-yours");
  else start(turn, "not-found", stopped.cause === "gone" ? "not-found" : "sign-in-or-not-found");
}

const kindFor = (pieces: number): OutcomeKind => (pieces === 0 ? "empty" : "plan");
const piecesOf = (look: DeviceLook): number => (look.copy === null || look.copy.kind === "fault" ? 0 : look.copy.pieces);

/** The copy as `readOnlyFor` asks after it: null while it holds unsent work. */
const cleanly = (turn: Turn, look: DeviceLook): { readonly pieces: number; readonly canShow: boolean } | null => (hasUnsent(turn.state) ? null : { pieces: piecesOf(look), canShow: true });

/** The device's copy, with no word from the server on it (3.8; rows 3, 57 and 58). */
function fromDevice(turn: Turn, look: DeviceLook): void {
  if (look.copy === null || look.copy.kind === "fault" || look.bridge.kind !== "record") {
    withNothing(turn);
    return;
  }
  const { record } = look.bridge;
  const { stopped, readOnly } = turn.state;
  sawCopy(turn, look, record);
  turn.set({ unchecked: true, notice: record.base === null || stopped !== null ? null : { kind: "not-checked", since: record.base.checkedAt } });
  if (readOnly === "newer-document") {
    stop(turn, "refused", { kind: "newer-document" });
    start(turn, "newer", "unsupported");
    return;
  }
  turn.set({ readOnly: readOnlyFor(record.about, cleanly(turn, look)) });
  start(turn, kindFor(piecesOf(look)));
  if (stopped !== null || !sends(turn)) return;
  // Asked again with the waits of 4.5, and judged when it answers.
  turn.set({ flight: { request: null, waits: null, what: "load", save: null, tries: 0, waited: 0, atOnce: 0, fresh: false, again: false } });
  waitForTurn(turn, null);
}

export function noteFor(turn: Turn, id: string, why: SetAsideWhy): SetAsideNote | null {
  if ((turn.state.record?.setAside.length ?? 0) >= TIMING.setAsideMax) return null;
  return { id, at: turn.at, until: new Date(Date.parse(turn.at) + TIMING.setAsideDays * 86_400_000).toISOString(), why };
}

/**
 * Whether something has to be put into Studio's records: a newer version over a copy with nothing unsent, or words
 * taken out. Only a page that opens can do it, because Studio does not run in it yet: the tab that sends has asked for
 * a reload, and when that page comes back it is no longer the one that sends.
 */
function isBehind(look: DeviceLook, record: BridgeRecordV1, read: Loaded, landed: BridgeState["landed"]): boolean {
  return ["bring-in", "removed", "ask-after"].includes(judge(look.copy, record, read, landed).verdict.kind);
}

export function lookedAtOpening(turn: Turn, look: DeviceLook, spareId: string): void {
  const { read, sender, shown } = turn.state;
  if (turn.state.started) return;
  if (read === null) {
    fromDevice(turn, look);
    return;
  }
  // Another tab sends for this plan and keeps its records: this one opens on them as they are, unless they are behind.
  if (sender === "waiting" && look.bridge.kind === "record" && look.copy !== null && look.copy.kind !== "fault" && !isBehind(look, look.bridge.record, read, turn.state.landed)) {
    const { record } = look.bridge;
    sawCopy(turn, look, record);
    turn.set({ read: null });
    turn.set({ readOnly: readOnlyFor(record.about, cleanly(turn, look)) });
    start(turn, kindFor(piecesOf(look)));
    return;
  }
  if (overtaken(turn, look)) return;
  const landed = turn.state.landed;
  const { verdict, record } = judged(turn, look, read);
  turn.set({ read, landed });
  if (verdict.kind === "ask-after") {
    if (!saveFrom(turn, wordless(look), record, spareId, null, true)) cannotSay(turn);
    return;
  }
  if (verdict.kind === "removed") {
    const { removal, scope, reload } = turn.state;
    turn.set({ record });
    if (reload === "removed") beforeRemoval(turn, look, record);
    else if (removal?.count !== read.base.removals) askBeside(turn, "state");
    else if (scope !== null) turn.emit({ type: "clean", scope, server: read.base, notesRemovedAt: removal.notesAt, fate: verdict.fate });
    return;
  }
  const canShow = shown.ok && !read.about.decisions.some((decision) => decision.kind === "number-replaced");
  if (verdict.kind === "place" || verdict.kind === "bring-in" || look.copy === null || look.copy.kind === "fault") {
    bringIn(turn, look, read, verdict.kind === "bring-in" && verdict.ownLastSave ? "own-last-save" : null, spareId);
    return;
  }
  keep(turn, look, record);
  turn.set({ read: null, landed: null, theirs: verdict.kind === "choose" ? read : null });
  const readOnly = readOnlyFor(read.about, verdict.kind === "same" ? { pieces: piecesOf(look), canShow } : null);
  turn.set({ readOnly });
  if (verdict.kind !== "same" && turn.state.notice === null && look.copy.kind === "document" && look.copy.digest !== record.base?.digest) turn.set({ notice: { kind: "restored", at: look.writtenAt } });
  start(turn, readOnly === "refused-layout" ? "refused" : kindFor(piecesOf(look)));
  if (verdict.kind === "same") return;
  if (readOnly === "saving-not-open") stop(turn, "saving-not-open");
  else if (readOnly !== null || verdict.kind === "choose" || !sends(turn)) return;
  // An earlier save is settled at once. Work that was only brought back goes within seconds: until then the saved version can be asked for in its place.
  else if (verdict.kind === "settle") saveFrom(turn, look, record, spareId, null);
  else turn.timer("latest", TIMING.latestMs);
}

/** The document with every listed text left out: a save that can only be refused, and asks what became of an earlier one (4.6). */
function wordless(look: DeviceLook): DeviceLook {
  if (look.copy?.kind !== "document") return look;
  const { document } = look.copy;
  const bare = <T extends { readonly [Field in PlanListedTextField]?: string | null | undefined }>(piece: T): T => {
    const { notes: _notes, label: _label, chairStyle: _style, centerpiece: _centre, ...rest } = piece;
    return rest as T;
  };
  const pieces = document.room.pieces.map((piece) => {
    const base = bare(piece);
    return base.stacked === undefined ? base : { ...base, stacked: base.stacked.map(bare) };
  });
  const asked = { ...document, room: { ...document.room, pieces } };
  return { ...look, copy: { ...look.copy, document: asked, digest: planDocumentDigest(asked), texts: [], carriesNote: false } };
}

/** Nobody can say what became of an earlier save: its words are in doubt, and the person is asked. */
export function cannotSay(turn: Turn): void {
  turn.set({ landed: { state: "cannot-say" } });
  turn.look("open");
}

/** The server's version takes the place of a copy that holds nothing unsent. This device's own last save is set aside first (3.8). */
function bringIn(turn: Turn, look: DeviceLook, read: Loaded, why: SetAsideWhy | null, spareId: string): void {
  const { scope, aside, shown } = turn.state;
  if (scope === null) return;
  const kept = look.bridge.kind === "record" ? look.bridge.record : null;
  turn.set({ record: kept });
  const unreadable = look.copy !== null && look.copy.kind === "fault" && look.copy.fault !== "room-missing";
  const reason = unreadable ? "unreadable" : why;
  const note = aside === null && reason !== null ? noteFor(turn, spareId, reason) : null;
  if (note !== null) {
    turn.set({ aside: { note, kept: false } });
    turn.emit({ type: "set-aside", scope, note, version: "copy" });
    return;
  }
  const setAside = [...(kept?.setAside ?? []), ...(aside?.kept === true ? [aside.note] : [])];
  const record: BridgeRecordV1 = { ...newRecord(read.about, read.base), setAside };
  const notice: BridgeState["notice"] = look.copy === null ? null : look.copy.kind === "fault" ? { kind: "loaded-again" } : { kind: "brought-in" };
  const pieces = planPieceCount(read.document);
  const canShow = shown.ok && !read.about.decisions.some((decision) => decision.kind === "number-replaced");
  turn.set({ record, notice, readOnly: readOnlyFor(read.about, { pieces, canShow }) });
  turn.emit({ type: "place", placing: { scope, over: look.mark, put: { kind: "document", document: read.document, savedAt: read.base.savedAt }, record, orInTab: true } });
}

/** Set aside, or not: a clean copy is in the plan's own history, so the server's version comes in all the same. */
export function asideAtOpening(turn: Turn, mark: string | null): void {
  const { aside } = turn.state;
  if (aside !== null) turn.set({ aside: { ...aside, kept: mark !== null } });
  turn.look("open");
}

export function placedAtOpening(turn: Turn, as: "placed" | "moved" | "refused"): void {
  if (as === "refused") {
    turn.set({ record: null });
    start(turn, "unreachable", "device");
  } else {
    turn.look(as === "moved" ? "open" : "placed");
  }
}

/** The first look at what was placed. Records that do not make the same document again are looked at, and never saved. */
export function sawPlaced(turn: Turn, look: DeviceLook): void {
  const { read } = turn.state;
  if (read === null || look.bridge.kind !== "record") {
    turn.look("open");
    return;
  }
  sawCopy(turn, look, look.bridge.record);
  const same = look.copy?.kind === "document" && look.copy.digest === read.base.digest;
  const readOnly = same ? turn.state.readOnly : "refused-layout";
  turn.set({ read: null, landed: null, aside: null, readOnly });
  start(turn, readOnly === "refused-layout" ? "refused" : kindFor(planPieceCount(read.document)));
}

/** Words were taken out of the plan and nobody can say which: the copy opens as it is, and nothing of it is sent before that is known. */
function beforeRemoval(turn: Turn, look: DeviceLook, record: BridgeRecordV1): void {
  // What the load said of the plan is kept: another tab opens on this record, and has to know that the plan is closed.
  keep(turn, look, record);
  turn.set({ read: null, landed: null });
  turn.set({ readOnly: readOnlyFor(record.about, cleanly(turn, look)) });
  if (hasUnsent(turn.state)) stop(turn, "refused", { kind: "words-removed" });
  start(turn, kindFor(piecesOf(look)));
}

function loadedWhileOpen(turn: Turn, meaning: LoadMeaning, shown: BridgeState["shown"], notRead: (turn: Turn) => void): void {
  const { pressing } = turn.state;
  // A press that waits for the saved version is not left waiting: it says that it could not be read, and has done nothing.
  if (pressing !== null && pressing !== "withdraw-and-keep" && meaning.kind !== "whole") {
    notRead(turn);
    return;
  }
  // The plan was withdrawn, and cannot be read now: that press is over, and what is in the way says so itself.
  if (meaning.kind !== "whole" && meaning.kind !== "none") turn.set({ pressing: null });
  switch (meaning.kind) {
    case "whole":
      land(turn);
      readFrom(meaning, turn, shown);
      turn.set({ silent: false, unchecked: false, notice: turn.state.notice?.kind === "not-checked" ? null : turn.state.notice });
      turn.look("judge");
      return;
    case "newer-document":
      land(turn);
      turn.set({ readOnly: "newer-document", unchecked: false, reload: "newer" });
      if (hasUnsent(turn.state)) stop(turn, "refused", { kind: "newer-document" });
      return;
    case "none":
      turn.set({ lastLoss: meaning.why === "offline" ? "offline" : "unreachable" });
      waitForTurn(turn, meaning.seconds);
      return;
    case "denied":
      land(turn);
      stop(turn, meaning.cause, meaning.sentence === null ? null : { kind: "said", sentence: meaning.sentence });
      return;
    case "bad-reference":
      land(turn);
      stop(turn, "refused", { kind: "document" });
      return;
  }
}
