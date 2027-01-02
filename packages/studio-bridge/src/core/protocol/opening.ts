import type { OutcomeCode, OutcomeKind } from "../../ports/studio-surface.js";
import { planDocumentDigest, planPieceCount } from "@omnitwin/types/plan-document";
import type { BridgeRecordV1, DeviceLook, PlanAbout, PlanBase, SetAsideNote, SetAsideWhy } from "../records/types.js";
import { NOBODY, scopeOf } from "../records/scope.js";
import { meaningOfLoadAnswer, type LoadMeaning } from "./answers.js";
import { judge } from "./judge.js";
import { asksAbout, isWithdrawing, judged, keep, noticeOnceRead, overtaken, readOnlyFor, standsAs } from "./judging.js";
import { answerOf, aboutOf, couldBeShown, fixedAsItOpened, furnished, loadedOf, newRecord, withoutWords, wouldCoverTheirEvent } from "./loaded.js";
import { hasUnsent, holdsAnything, isOutOfReach, waitsForRead } from "./phase.js";
import { saveFrom, sawCopy, stop } from "./saving.js";
import type { BridgeEvent, BridgeState, Loaded, Opened } from "./state.js";
import { TIMING } from "./timing.js";
import { askBeside, askSender, fly, land, sends, transmit, Turn, waitForTurn, withVenue } from "./turn.js";

// ---------------------------------------------------------------------------
// Opening (contract 3.4 to 3.9). One request, one look at the device, one
// judgement, and only then does Studio start. Whatever has to change in its
// records changes before it does.
// ---------------------------------------------------------------------------

const CLOSED: BridgeState = {
  phase: "opening", cause: null, reason: null, since: "",
  ref: "", person: NOBODY, scope: null, client: { bridge: "", studio: "" }, started: false, ended: false, personGone: false, signedInSince: false,
  online: true, visible: true, keptOn: "device", sender: "waiting", queued: false, asksOnceItSends: false,
  record: null, copy: null, changed: false, names: [], onlyHere: [], guests: { owes: false, isKept: false }, pageToken: null, beside: { olderOwn: false, olderNobodys: false, studioDraft: false }, nobodys: false, pastAside: null, goOnHere: false,
  flight: null, side: null, enquiryWaits: false, went: null, answer: null, noteAsked: null, requests: 0, stopped: null, paused: false, silent: false, lastLoss: "unreachable", notGiven: null, unchecked: false,
  read: null, readAgainFor: null, askedKnowing: null, shown: { ok: true }, landed: null, told: null, removal: null, theirs: null, pressing: null, send: null, over: null, aside: null,
  refused: null, newOpen: null, making: null, made: null, goesAlong: false, readOnly: null, signs: null, numbersOf: null, reload: null, comes: null, fixed: null, tookBack: false, notice: null, takes: null, passedOn: false, called: null, broughtBack: null, begunHere: null, askedToKeep: false, timers: {},
};

export function opened(from: Opened, at: string): ReturnType<Turn["done"]> {
  const { known, locks, takes = null, ...facts } = from;
  const turn = new Turn({ ...CLOSED, ...facts, takes: takes === null ? null : { plan: takes, at }, since: at, sender: locks ? "waiting" : "alone" }, at);
  if (known !== null) enter(turn, known.venueId, known.planId);
  fly(turn, "load");
  return turn.done();
}

/** The scope is known: from here on the page holds this one, and asks to be the plan's one sender. */
function enter(turn: Turn, venueId: string, planId: string): void {
  if (turn.state.scope !== null) return;
  const scope = scopeOf(turn.state.person, venueId, planId);
  turn.set({ scope });
  if (turn.state.sender === "alone") return;
  turn.set({ queued: true });
  turn.emit({ type: "hold", scope, take: false });
}

/**
 * Their own last save, set aside because a newer version came. The platform has it in the plan's history, so only the
 * newest is kept here, and it takes none of the ten places: whoever goes between two devices would fill them within
 * days, and then have none for work that is nowhere else.
 */
export const isLastSave = ({ why }: SetAsideNote): boolean => why === "own-last-save";

/** A version that is brought in is not their own save, so what stands here now is one of theirs only where they have saved since. */
function pastAside(record: BridgeRecordV1 | null): string | null {
  return record?.base?.ownLastSave === true ? record.setAside.find(isLastSave)?.id ?? null : null;
}

/** Whether this is the version that the last page of this tab made, when an earlier room was brought back there. */
const isBroughtBack = ({ broughtBack }: BridgeState, plan: string | undefined, revision: number | undefined): boolean => broughtBack !== null && broughtBack.plan === plan && broughtBack.revision === revision;

export function start(turn: Turn, kind: OutcomeKind, code: OutcomeCode = ""): void {
  const plan = kind === "plan" || kind === "empty" || kind === "refused" || (kind === "newer" && turn.state.record !== null);
  land(turn);
  // "The newer version is open" is no news to whoever asked for it. What else there is to say goes before it.
  const { broughtBack, notice, record } = turn.state;
  if (broughtBack !== null && isBroughtBack(turn.state, record?.about.id, record?.base?.revision) && (notice === null || notice.kind === "brought-in")) turn.set({ notice: { kind: "brought-back", from: broughtBack.from } });
  // An empty plan is a new one to whoever looks at it: of that one nothing is said, but of another with work in it.
  const { begunHere, copy } = turn.state;
  if (begunHere !== null && !holdsAnything(copy)) turn.set({ begunHere: begunHere.other === null ? null : { ...begunHere, at: null } });
  const about = turn.state.record?.about, base = turn.state.record?.base ?? null;
  turn.set(plan ? { started: true, fixed: about === undefined || base === null ? null : fixedAsItOpened(about, base), pageToken: base?.heldToken ?? null, pastAside: pastAside(turn.state.record) } : { ended: true });
  // "Try again" loads the page anew, and what they had asked for stands. Of a plan that they are not given nothing is asked any more.
  if (!plan && kind !== "unreachable") turn.set({ takes: null });
  if (plan) turn.timer("state", TIMING.stateEveryMs);
  turn.emit({ type: "start", kind, code });
  // What the sending tab knows of the saving is not on the device: a refusal, a pause, a connection that has gone.
  if (plan) askSender(turn);
}

function readFrom(meaning: Extract<LoadMeaning, { readonly kind: "whole" }>, turn: Turn, shown: BridgeState["shown"]): Loaded {
  const read = loadedOf(meaning.envelope);
  turn.set({ read, shown, answer: answerOf(meaning.envelope) });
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
    turn.set({ went: aboutOf(meaning.envelope, null).enquiry });
    const { scope, person } = turn.state;
    if (scope !== null && person !== NOBODY && plan.class !== "preview") turn.emit({ type: "in-an-account", scope });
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
      turn.set({ silent: true, lastLoss: meaning.why === "offline" ? "offline" : "unreachable", notGiven: meaning.why === "sign-in" || meaning.why === "too-many" ? meaning.why : null });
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
  const { stopped, readOnly, lastLoss, notGiven, online } = turn.state;
  if (readOnly === "newer-document") start(turn, "newer", "unsupported");
  // A sign-in library with no connection cannot answer either: then the connection is what is missing.
  else if (stopped === null) start(turn, "unreachable", lastLoss === "offline" || (notGiven === "sign-in" && !online) ? "offline" : notGiven === "sign-in" ? "sign-in-unchecked" : notGiven ?? "server");
  else if (stopped.cause === "signed-out") start(turn, "no-access", "sign-in");
  else if (stopped.cause === "no-access") start(turn, "no-access", "not-yours");
  else start(turn, "not-found", stopped.cause === "gone" ? "not-found" : "sign-in-or-not-found");
}

const kindFor = (pieces: number): OutcomeKind => (pieces === 0 ? "empty" : "plan");
const piecesOf = (look: DeviceLook): number => (look.copy === null || look.copy.kind === "fault" ? 0 : look.copy.pieces);

/** Whether the room can show the plan as it is stored: Studio's reader took it whole, and no number in it had to be another. */
const canShowIt = (turn: Turn, about: PlanAbout): boolean => turn.state.shown.ok && !about.decisions.some((decision) => decision.kind === "number-replaced");
/** The copy as `readOnlyFor` asks after it: null while it holds unsent work. */
const cleanly = (turn: Turn, look: DeviceLook, about: PlanAbout): { readonly pieces: number; readonly canShow: boolean } | null => (hasUnsent(turn.state) ? null : { pieces: piecesOf(look), canShow: canShowIt(turn, about) });
/** Studio starts on what this device keeps. */
const startOn = (turn: Turn, look: DeviceLook): void => { start(turn, turn.state.readOnly === "refused-layout" ? "refused" : kindFor(piecesOf(look))); };

/** The device's copy, with no word from the server on it (3.8; rows 3, 57 and 58). */
function fromDevice(turn: Turn, look: DeviceLook): void {
  if (look.copy === null || look.copy.kind === "fault" || look.bridge.kind !== "record") {
    withNothing(turn);
    return;
  }
  const { record } = look.bridge;
  const { stopped, readOnly, person } = turn.state;
  sawCopy(turn, look, record);
  // It has gone into an account since (8.7): all of it is there, and what was made here is no longer for whoever opens it with nobody signed in.
  // They are told what the platform says of it, as where nothing stands here, and nothing is offered that would lead back to this.
  if (person === NOBODY && record.about.class !== "preview" && !hasUnsent(turn.state)) {
    withNothing(turn);
    return;
  }
  turn.set({ unchecked: true, notice: record.base === null || stopped !== null ? null : { kind: "not-checked", since: record.base.checkedAt } });
  if (readOnly === "newer-document") {
    stop(turn, "refused", { kind: "newer-document" });
    start(turn, "newer", "unsupported");
    return;
  }
  turn.set({ readOnly: readOnlyFor(record.about, cleanly(turn, look, record.about)) });
  startOn(turn, look);
  if (stopped !== null || !sends(turn)) return;
  // Asked again with the waits of 4.5, and judged when it answers.
  turn.set({ flight: { request: null, waits: null, what: "load", save: null, send: null, tries: 0, waited: 0, atOnce: 0, fresh: false, again: false }, askedKnowing: withVenue(record) });
  waitForTurn(turn, null);
}

export function noteFor(turn: Turn, id: string, why: SetAsideWhy): SetAsideNote | null {
  const { record } = turn.state;
  if (why !== "own-last-save" && (record?.setAside ?? []).filter((note) => !isLastSave(note)).length >= TIMING.setAsideMax) return null;
  return { id, at: turn.at, until: new Date(Date.parse(turn.at) + TIMING.setAsideDays * 86_400_000).toISOString(), why: why === "mine" && record?.personDecides === "opened" ? "nobodys" : why };
}

/**
 * Whether something has to be put into Studio's records, a newer version over a copy with nothing unsent, or words
 * taken out; or into the bridge's own, that the notes it says could be shown are not in the plan any more. Only a page
 * that opens can do it, because Studio does not run in it yet: the tab that sends has asked for a reload, and when that
 * page comes back it is no longer the one that sends.
 */
function isBehind(look: DeviceLook, record: BridgeRecordV1, read: Loaded, landed: BridgeState["landed"]): boolean {
  const { verdict, record: now } = judge(look.copy, record, read, landed);
  return ["bring-in", "removed", "ask-after"].includes(verdict.kind) || (verdict.kind === "same" && couldBeShown(record) && !couldBeShown(now));
}

export function lookedAtOpening(turn: Turn, { look, shown, spareId }: Extract<BridgeEvent, { readonly type: "looked" }>): void {
  const { read, sender } = turn.state;
  if (turn.state.started) return;
  if (read === null) {
    turn.set({ shown });
    fromDevice(turn, look);
    return;
  }
  // Another tab sends for this plan and keeps its records: this one opens on them as they are, unless they are behind.
  if (sender === "waiting" && look.bridge.kind === "record" && look.copy !== null && look.copy.kind !== "fault" && !isBehind(look, look.bridge.record, read, turn.state.landed)) {
    const { record } = look.bridge;
    goesThroughAside(turn, read);
    sawCopy(turn, look, record);
    if (!standsAs(record.about, read.about)) turn.set({ asksOnceItSends: true });
    turn.set({ read: null });
    turn.set({ readOnly: readOnlyFor(record.about, cleanly(turn, look, read.about)) });
    startOn(turn, look);
    return;
  }
  if (overtaken(turn, look)) return;
  const landed = turn.state.landed;
  const { verdict, record } = judged(turn, look, read);
  turn.set({ read, landed });
  if (verdict.kind === "ask-after") {
    if (look.copy?.kind === "fault" || !saveFrom(turn, wordless(look), record, spareId, null, "asks-only")) cannotSay(turn);
    return;
  }
  if (verdict.kind === "removed") {
    const { removal, scope, reload } = turn.state;
    turn.set({ record });
    if (reload === "removed") beforeRemoval(turn, look, record);
    else if (removal?.count !== read.base.removals) askBeside(turn, "state");
    else if (scope !== null) turn.emit({ type: "clean", scope, read, notesRemovedAt: removal.notesAt, fate: verdict.fate });
    return;
  }
  const canShow = canShowIt(turn, read.about);
  if (verdict.kind === "place" || verdict.kind === "bring-in" || look.copy === null || look.copy.kind === "fault") {
    bringIn(turn, look, read, verdict.kind === "bring-in" && verdict.ownLastSave ? "own-last-save" : null, spareId, verdict.kind === "bring-in" && verdict.notesOnly);
    return;
  }
  goesThroughAside(turn, read);
  keep(turn, look, record);
  turn.set({ read: null, landed: null });
  if (verdict.kind === "choose") asksAbout(turn, read);
  const readOnly = readOnlyFor(read.about, verdict.kind === "same" ? { pieces: piecesOf(look), canShow } : null);
  turn.set({ readOnly });
  if (verdict.kind !== "same" && turn.state.notice === null && turn.state.record?.personDecides !== "opened" && look.copy.kind === "document" && look.copy.digest !== record.base?.digest) turn.set({ notice: { kind: "restored", at: look.writtenAt } });
  startOn(turn, look);
  if (verdict.kind === "same") return;
  if (readOnly === "saving-not-open") stop(turn, "saving-not-open");
  else if (readOnly !== null || verdict.kind === "choose" || !sends(turn)) return;
  // An earlier save is settled at once. Work that was only brought back goes within seconds: until then the saved version can be asked for in its place.
  else if (verdict.kind === "settle") saveFrom(turn, look, record, spareId, null, "settles");
  else turn.timer("latest", TIMING.latestMs);
}

/** The document with every listed text left out: a save that can only be refused, and asks what became of an earlier one (4.6). */
function wordless(look: DeviceLook): DeviceLook {
  if (look.copy?.kind !== "document") return look;
  const asked = withoutWords(look.copy.document);
  return { ...look, copy: { ...look.copy, document: asked, digest: planDocumentDigest(asked), texts: [], carriesNote: false } };
}

/** Nobody can say what became of an earlier save: its words are in doubt, and the person is asked. */
export function cannotSay(turn: Turn): void {
  turn.set({ landed: { state: "cannot-say" } });
  turn.look("open");
}

/**
 * A version set aside can be further back than the plan's own record here: one that a sign-out left without its record,
 * or that a tab put there which held an older reading by itself, once another tab had gone through the rest. Nobody says
 * whether it was notes or a name that went from the plan since, so it is gone through for both, each time that the plan
 * is opened. One that is not behind stays as it is.
 */
function goesThroughAside(turn: Turn, read: Loaded): void {
  const { scope } = turn.state;
  if (scope !== null) turn.emit({ type: "clean-aside", scope, read, notesRemovedAt: null });
}

/** The same version as was here, and this reader is shown less of it by now: no newer one has come. */
const showsLess = (was: PlanBase | null, now: PlanBase): boolean => was?.revision === now.revision && now.withheld.some((section) => !was.withheld.includes(section));

/** The server's version takes the place of a copy that holds nothing unsent. This device's own last save is set aside first (3.8). */
function bringIn(turn: Turn, look: DeviceLook, read: Loaded, why: SetAsideWhy | null, spareId: string, notesOnly: boolean): void {
  const { scope, aside } = turn.state;
  if (scope === null) return;
  const kept = look.bridge.kind === "record" ? look.bridge.record : null;
  turn.set({ record: kept });
  const unreadable = look.copy !== null && look.copy.kind === "fault" && look.copy.fault !== "room-missing";
  const covers = wouldCoverTheirEvent(look.copy, read.base);
  const reason = unreadable ? "unreadable" : covers ? "mine" : why;
  const note = aside === null && reason !== null ? noteFor(turn, spareId, reason) : null;
  if (note !== null) {
    turn.set({ aside: { note, kept: false, instead: isLastSave(note) ? (kept?.setAside ?? []).filter(isLastSave).map((one) => one.id) : [] } });
    turn.emit({ type: "set-aside", scope, note, version: "copy" });
    return;
  }
  if (covers && aside?.kept !== true && kept !== null) {
    // The device would not take it, and it is nowhere else: the plan opens as they had it, and what they may be shown of it waits.
    const as: BridgeRecordV1 = { ...kept, about: read.about, base: kept.base === null ? null : { ...kept.base, eventHeld: true } };
    keep(turn, look, as);
    turn.set({ read: null, landed: null, notice: { kind: "not-set-aside", whose: "mine", full: aside === null }, readOnly: readOnlyFor(read.about, null), reload: "notes" });
    startOn(turn, look);
    return;
  }
  goesThroughAside(turn, read);
  const setAside = aside?.kept === true ? [...(kept?.setAside ?? []).filter(({ id }) => !aside.instead.includes(id)), aside.note] : kept?.setAside ?? [];
  // The room that they brought back is a save of theirs, though the platform made it. What stood here before it is in the plan's history, and offered there.
  const base = isBroughtBack(turn.state, read.about.id, read.base.revision) ? { ...read.base, ownLastSave: true } : read.base;
  // A send that the tab with the lock has under way stays noted: this page only opens beside it.
  const record: BridgeRecordV1 = { ...newRecord(read.about, base), setAside, fromNobody: kept?.fromNobody ?? null, sending: sends(turn) ? null : kept?.sending ?? null };
  // A sign-out left the record alone, or only versions came along: nothing of the plan stood here that could be loaded again.
  const nothingHere = look.copy === null || (look.copy.kind === "fault" && look.copy.fault === "room-missing" && kept?.base === null);
  const notice: BridgeState["notice"] = look.copy === null || nothingHere || notesOnly ? null : look.copy.kind === "fault" ? { kind: "loaded-again" } : showsLess(kept?.base ?? null, read.base) ? null : { kind: "brought-in" };
  const pieces = planPieceCount(read.document);
  const canShow = canShowIt(turn, read.about);
  turn.set({ record, notice, readOnly: readOnlyFor(read.about, { pieces, canShow }) });
  turn.emit({ type: "place", placing: { scope, over: look.mark, put: { kind: "document", document: read.document, savedAt: read.base.savedAt }, record, orInTab: true } });
}

/** Set aside, or not: the server's version comes in all the same. A clean copy is in the plan's own history; a copy that nobody can read has no other place, and is gone if the device would not take it. */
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
  const { read, aside, scope } = turn.state;
  if (read === null || look.bridge.kind !== "record") {
    turn.look("open");
    return;
  }
  sawCopy(turn, look, look.bridge.record);
  const same = look.copy?.kind === "document" && look.copy.digest === read.base.digest;
  const readOnly = same ? turn.state.readOnly : "refused-layout";
  turn.set({ read: null, landed: null, aside: null, readOnly });
  // A record that only this tab has leaves the device's own as it was, and that one names them still.
  if (scope !== null && aside?.kept === true && turn.state.keptOn === "device") for (const id of aside.instead) turn.emit({ type: "forget-aside", scope, id });
  start(turn, readOnly === "refused-layout" ? "refused" : kindFor(planPieceCount(read.document)));
}

/** Words were taken out of the plan and nobody can say which: the copy opens as it is, and nothing of it is sent before that is known. */
function beforeRemoval(turn: Turn, look: DeviceLook, record: BridgeRecordV1): void {
  // What the load said of the plan is kept: another tab opens on this record, and has to know that the plan is closed.
  keep(turn, look, record);
  turn.set({ read: null, landed: null });
  turn.set({ readOnly: readOnlyFor(record.about, cleanly(turn, look, record.about)) });
  if (hasUnsent(turn.state)) stop(turn, "refused", { kind: "words-removed" });
  startOn(turn, look);
}

function loadedWhileOpen(turn: Turn, meaning: LoadMeaning, shown: BridgeState["shown"], notRead: (turn: Turn) => void): void {
  const { pressing } = turn.state;
  // A press that waits for the saved version is not left waiting: it says that it could not be read, and has done nothing.
  if (waitsForRead(turn.state) && meaning.kind !== "whole") {
    notRead(turn);
    return;
  }
  // The plan was withdrawn, and cannot be read now: that press is over, and what is in the way says so itself.
  if (isWithdrawing(pressing) && meaning.kind !== "whole" && meaning.kind !== "none") turn.set({ pressing: null });
  // It is somebody else's, or gone.
  if (turn.state.notice?.kind === "not-in-account" && meaning.kind === "denied" && isOutOfReach(meaning.cause)) turn.set({ notice: { kind: "not-in-account", known: true } });
  switch (meaning.kind) {
    case "whole":
      land(turn);
      // Pressed for in another tab, or before this one opened.
      if (turn.state.scope !== null && turn.state.person !== NOBODY && turn.state.record?.about.class === "preview" && meaning.envelope.plan.class !== "preview") turn.emit({ type: "in-an-account", scope: turn.state.scope });
      readFrom(meaning, turn, shown);
      turn.set({ silent: false, unchecked: false, notice: turn.state.notice?.kind === "not-checked" ? null : turn.state.notice });
      turn.look("judge");
      return;
    case "newer-document":
      land(turn);
      turn.set({ readOnly: "newer-document", unchecked: false, reload: "newer", notice: noticeOnceRead(turn.state.notice, meaning.envelope.plan.class, meaning.envelope.access.can.share) });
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
