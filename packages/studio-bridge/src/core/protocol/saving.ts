import { PlanSaveRequestSchema, type PlanSaveRequest, type PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { planSaveId } from "@omnitwin/types/plan-save-id";
import type { PlanReader } from "@omnitwin/types";
import type { BridgeRecordV1, ComposeResult, DeviceLook, PlanBase, UnansweredSave } from "../records/types.js";
import { isDeviceOnly, isOfTheEvent, isSent } from "../records/names.js";
import { meaningOfSaveAnswer, type SaveMeaning } from "./answers.js";
import { copyDigest, keptFromNobody, onceThere } from "./judge.js";
import { asCopyWasRead, baseAfterSave, couldBeShown, digestAsGiven, layoutOf, withNotesOver, withoutHeldEvent, withOwnNotes, wouldTakeANote } from "./loaded.js";
import { asksOfWords, hasOlderWork, hasUnsent, isLeftOver, isLocked, isOfTheVenue, isOutOfReach } from "./phase.js";
import type { BridgeEvent, BridgeState, Loaded, SaveAnswer, SaveInFlight } from "./state.js";
import { TIMING } from "./timing.js";
import { CHANGED_WORDS } from "./words.js";
import { askAgain, askSender, flySaveOnceKept, fly, land, sends, transmit, waitForTurn, type Turn } from "./turn.js";

// ---------------------------------------------------------------------------
// Saving (contract 4.1 to 4.5): when a save is due, what is in it, and what
// each answer does. The document is read from the device's records each time;
// the one thing repeated letter for letter is a save nobody has answered.
// ---------------------------------------------------------------------------

type Stop = NonNullable<BridgeState["stopped"]>;

export function stop(turn: Turn, cause: Stop["cause"], reason: Stop["reason"] = null): void {
  turn.set({ stopped: { cause, reason }, silent: false, paused: false });
  turn.timer("saving-shown", null);
}

/** Whether the first change here must wait for the person: the plan is still its rows, and the older planner has changes to them on this device (row 15). */
function asksFirst(state: BridgeState): boolean {
  return hasOlderWork(state) && state.record?.about.format === 1 && !state.goOnHere;
}

/** A record of the plan's is gone or cannot be read (rows 16, 22, 44). Nothing is sent from a guess, nothing is seeded, and a press under way is over. */
export function fault(turn: Turn): void {
  land(turn);
  turn.set({ pressing: null, aside: null });
  turn.timer("quiet", null);
  turn.timer("latest", null);
  stop(turn, "refused", { kind: "fault" });
  turn.set({ reload: "fault" });
}

export const liftedByAChange = ({ cause, reason }: Stop): boolean => cause === "too-large"
  || (cause === "refused" && (reason === null || ["placement", "held", "note-there", "document", "identity"].includes(reason.kind)));

export function committed(turn: Turn, event: Extract<BridgeEvent, { readonly type: "committed" }>): void {
  const { keptOn, onlyHere } = turn.state;
  // One record holds the event and what somebody wrote down beside it: which of them was changed it does not say.
  const own = [...event.names.filter(isDeviceOnly), ...(event.names.includes("event") ? event.present.filter(isOfTheEvent) : [])];
  turn.set({ names: event.present, onlyHere: keptOn === "tab" ? [...new Set([...onlyHere, ...own])] : onlyHere });
  if (!event.names.some(isSent) || turn.state.ended) return;
  const { stopped, notice, reload } = turn.state;
  turn.set({ changed: true, begunHere: null, ...(notice?.kind === "restored" ? {} : { notice: null }) });
  // A change may clear what refused the document: it is composed and judged again. No other stop is a change's to lift.
  if (stopped !== null && liftedByAChange(stopped)) turn.set({ stopped: null, reload: reload === "identity" ? null : reload });
  if (!turn.state.askedToKeep) {
    turn.set({ askedToKeep: true });
    turn.emit({ type: "keep-storage" });
  }
  // A tab that does not send looks at its own change all the same: when it comes to nothing, no other tab has anything to tell it.
  due(turn);
  askSender(turn);
}

/** A save is owed: a second and a half after the last change, and no later than five seconds after the first. */
export function due(turn: Turn): void {
  turn.timer("quiet", TIMING.quietMs);
  if (!turn.running("latest")) turn.timer("latest", TIMING.latestMs);
}

/** The time has come. A save already on its way is not hurried: what was changed since goes after it, and is looked at now, because an undo may have left nothing to save. */
export function saveNow(turn: Turn): void {
  turn.timer("quiet", null);
  turn.timer("latest", null);
  // A press goes by what it found when it was made: nothing else is looked at until it is done.
  if (turn.state.started && turn.state.pressing === null) turn.look(mayGo(turn) ? "send" : "peek");
}

function mayGo(turn: Turn): boolean {
  const { started, flight, pressing, stopped } = turn.state;
  return started && flight === null && pressing === null && stopped === null && !asksOfWords(turn.state) && sends(turn);
}

/** After an answer: whatever was changed meanwhile goes now, unless its own time is still to come. */
export function goOn(turn: Turn): void {
  if (mayGo(turn) && hasUnsent(turn.state) && !turn.running("quiet") && !turn.running("latest")) turn.look("send");
}

/** How many there are of each piece, with those that stand in a stack. */
function countsOf({ room }: PlanSentDocumentV1): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  const add = (id: string): void => { counts[id] = (counts[id] ?? 0) + 1; };
  for (const { assetDefinitionId, stacked } of room.pieces) {
    add(assetDefinitionId);
    for (const member of stacked ?? []) add(member.assetDefinitionId);
  }
  return counts;
}

/** What a look tells whoever looked. */
export function sawCopy(turn: Turn, look: DeviceLook, record: BridgeRecordV1): void {
  const { copy } = look;
  const { signs } = turn.state;
  const digest = copyDigest(copy);
  // A second digest of the whole plan, and most of the time the version it was made from has it already.
  const room = copy?.kind !== "document" || !isOfTheVenue({ record }) ? null : record.base !== null && digest === record.base.digest ? record.base.layout : layoutOf(copy.document);
  turn.set({
    record, copy: { digest, mark: look.mark, pieces: copy === null || copy.kind === "fault" ? 0 : copy.pieces, event: copy === null || copy.kind === "fault" ? "none" : copy.event, brief: copy?.kind === "document" ? copy.document.brief : null, counts: copy?.kind === "document" ? countsOf(copy.document) : {}, room },
    changed: false, names: look.names, keptOn: look.keptOn, signs: signs === null || signs.of !== null ? signs : { ...signs, of: digest },
  });
}

function refusalOfCopy(copy: Extract<ComposeResult, { readonly kind: "refused" }>): Stop {
  return { cause: "refused", reason: copy.why === "held-piece-missing" ? { kind: "held" } : { kind: "document" } };
}

/** In how many bytes the request goes, exactly as it is sent. */
const bytesOf = (body: PlanSaveRequest): number => new TextEncoder().encode(JSON.stringify(body)).length;

/** The unanswered saves with one more: at most twenty, and past that the oldest id goes and its texts stay (4.4). */
function withSave(record: BridgeRecordV1, save: UnansweredSave): Pick<BridgeRecordV1, "unanswered" | "dropped"> {
  const all = [...record.unanswered.filter((sent) => sent.saveId !== save.saveId), save];
  const over = all.slice(0, Math.max(0, all.length - TIMING.unansweredMax));
  if (over.length === 0) return { unanswered: all, dropped: record.dropped };
  return { unanswered: all.slice(over.length), dropped: { any: true, texts: [...record.dropped.texts, ...over.flatMap((sent) => sent.texts)] } };
}

/**
 * The version that saves nobody has answered named: what the copy descends from or, for "Keep mine", the version the
 * choice was about. Sent against that one again, a save can only be refused or be the one that landed, because the plan
 * is past it; and the answer says which.
 */
function namedByUnanswered({ base, choice, unanswered: [first] }: BridgeRecordV1): PlanBase | null {
  return base !== null && first?.chosen === true && first.expectedRevision === choice?.revision ? { ...base, ...choice } : base;
}

/**
 * The save of what a look found: its document against the version it descends from, or, for "Keep mine", against
 * exactly the version the person was shown. The answer is false when there is none to send, and the state then says why.
 * "settles": an earlier save has no answer and the plan has moved on, so this one asks what became of it. "asks-only":
 * the same, with every listed text left out.
 */
export function saveFrom(turn: Turn, look: DeviceLook, record: BridgeRecordV1 | null, spareId: string, over: Loaded | null, as: "saves" | "settles" | "asks-only" = "saves"): boolean {
  const { copy: found } = look;
  const asksOnly = as === "asks-only";
  if (found === null || found.kind === "fault" || record === null) {
    fault(turn);
    return false;
  }
  sawCopy(turn, look, record);
  if (asksOfWords({ record }) && !asksOnly) return false;
  const target = over !== null ? asCopyWasRead(over, record.base, found.event) : as === "saves" ? record.base : namedByUnanswered(record);
  // Before they have chosen, nothing goes by itself. Of work that this tab has only just heard was opened in another, they are asked; and so they are of a version brought back there that the plan has gone on from: sent, it could only be refused, or be told that it was stored once.
  const isAsked = record.personDecides === "opened" || (record.personDecides && record.base !== null && record.about.revision > record.base.revision);
  if (target === null || (over === null && as === "saves" && (record.choice !== null || isAsked))) {
    if (record.choice === null && isAsked) fly(turn, "load");
    return false;
  }
  if (over === null && !asksOnly && !hasUnsent(turn.state)) return false;
  if (asksFirst(turn.state)) return refuse(turn, { cause: "refused", reason: { kind: "earlier-planner" } });
  // "Keep mine" goes against the version they were shown, and that one may have been read after words were taken out. This copy still has them (4.6).
  if (over !== null && record.base !== null && over.base.removals !== record.base.removals) {
    turn.set({ reload: "removed" });
    return refuse(turn, { cause: "refused", reason: { kind: "words-removed" } });
  }
  const copy = found.kind === "document" ? withoutHeldEvent(over === null ? found : withNotesOver(found, target), target) : found;
  const { limits } = record.about;
  const pieces = copy.pieces;
  if (pieces > limits.pieces) return refuse(turn, { cause: "too-large", reason: { kind: "pieces", pieces, limit: limits.pieces } });
  if (copy.kind === "refused") return refuse(turn, refusalOfCopy(copy));
  if (over !== null && wouldTakeANote(copy, target)) return refuse(turn, { cause: "refused", reason: { kind: "note-there" } });
  const { readOnly } = turn.state;
  if (readOnly === "saving-not-open") return refuse(turn, { cause: "saving-not-open", reason: null });
  if (readOnly === "newer-document") return refuse(turn, { cause: "refused", reason: { kind: "newer-document" } });
  // Work of a tab beside it goes from here all the same: it was made where the numbers stay, and once it is saved the plan wears its signs.
  if (readOnly !== null && readOnly !== "older-table-numbers") return false;
  const { refused } = turn.state;
  if (refused !== null && copy.digest === refused.digest && over === null && !asksOnly) {
    if (refused.why.reason?.kind === "identity") turn.set({ reload: "identity" });
    return refuse(turn, refused.why);
  }

  const unread = target.withheld.includes("notes");
  const saveId = unread && copy.carriesNote ? spareId
    : planSaveId({ planId: record.about.id, expectedRevision: target.revision, digest: copy.digest, withheld: target.withheld });
  const against = record.unanswered.filter((save) => save.expectedRevision === target.revision);
  const body: PlanSaveRequest = {
    expectedRevision: target.revision, baseDigest: target.digest, previousSaveIds: against.map((save) => save.saveId).filter((id) => id !== saveId),
    withheld: target.withheld, removals: target.removals, digest: copy.digest, document: copy.document, client: turn.state.client,
  };
  const bytes = bytesOf(body);
  if (bytes > limits.bodyBytes) return refuse(turn, { cause: "too-large", reason: { kind: "size", bytes, limit: limits.bodyBytes } });
  if (!PlanSaveRequestSchema.safeParse(body).success) return refuse(turn, { cause: "refused", reason: { kind: "document" } });

  // One that asks what became of "Keep mine" is that choice still, whichever version it was about.
  const save: SaveInFlight = { saveId, body, chosen: over !== null || against.some((sent) => sent.chosen), asksOnly };
  // The same save may have gone before: from this device's last page, or, with no lock to be had, from another tab. A refusal then says nothing of that one.
  const before = record.unanswered.some((sent) => sent.saveId === saveId) || (turn.state.sender === "alone" && turn.state.keptOn === "device");
  const entry: UnansweredSave = { saveId, expectedRevision: target.revision, digest: copy.digest, texts: copy.texts, chosen: save.chosen };
  const kept: BridgeRecordV1 = asksOnly ? record : { ...record, ...withSave({ ...record, unanswered: against }, entry) };
  turn.set({ record: kept, stopped: null, paused: false });
  flySaveOnceKept(turn, save, before ? 1 : 0);
  if (turn.state.scope !== null) {
    turn.emit({ type: "record", scope: turn.state.scope, record: kept });
    if (over !== null && record.personDecides === "opened") turn.emit({ type: "sent-for-nobody", scope: turn.state.scope, texts: copy.texts });
  }
  return true;
}

function refuse(turn: Turn, why: Stop): false {
  stop(turn, why.cause, why.reason);
  return false;
}

/** The device has kept the save's id, or the send's key, or has said that it does not keep this work: the words say so before it goes. A record written just before it, for something else, says neither. */
export function recorded(turn: Turn, { ok, saveIds, sendKey }: Extract<BridgeEvent, { readonly type: "recorded" }>): void {
  if (!ok) turn.set({ keptOn: "tab" });
  const { flight } = turn.state;
  if (flight?.waits !== "record") return;
  const named = flight.send === null ? flight.save?.asksOnly !== false || saveIds.includes(flight.save.saveId) : flight.send.key === sendKey;
  if (named) transmit(turn);
}

/** The save did not land and no longer can: only an earlier sending of it that nobody answered could have. */
function forgetSave(turn: Turn, save: SaveInFlight, tries: number): void {
  const { record, scope } = turn.state;
  if (record === null || scope === null || tries > 0) return;
  const without = { ...record, unanswered: record.unanswered.filter((sent) => sent.saveId !== save.saveId) };
  turn.set({ record: without });
  turn.emit({ type: "record", scope, record: without });
}

function accepted(turn: Turn, save: SaveInFlight, answer: Extract<SaveMeaning, { readonly kind: "ok" }>["answer"]): void {
  const { record, scope, theirs, copy, flight } = turn.state;
  if (record === null || scope === null) return;
  // Stored before this page first sent it: a page that is gone sent it, on a device with no room to note it. Words may have been taken out of it since, and nothing here says so.
  const unknown = answer.replayed && flight?.tries === 0 && save.body.removals > 1 ? record.unanswered.find(({ saveId }) => saveId === save.saveId) : undefined;
  land(turn);
  turn.timer("saving-shown", null);
  turn.set({ silent: false, stopped: null, paused: false, unchecked: false, refused: null });
  // Another tab has taken words out of what is kept here since this was sent, or has put the plan here as another reader has it: what was sent is no version to go on from. It has those words still, or lacks the notes.
  if (record.base !== null && record.base.revision < answer.revision && !save.asksOnly
    && (unknown !== undefined || record.base.removals !== save.body.removals || record.base.withheld.includes("notes") !== save.body.withheld.includes("notes"))) {
    const landed: UnansweredSave = { saveId: save.saveId, expectedRevision: save.body.expectedRevision, digest: save.body.digest, texts: (unknown ?? record.base).texts, chosen: save.chosen };
    const kept: BridgeRecordV1 = {
      ...record, base: unknown === undefined ? record.base : { ...record.base, removals: 0 },
      unanswered: [landed], dropped: { any: false, texts: record.dropped.texts }, personDecides: false, fromNobody: save.chosen ? keptFromNobody(record) : record.fromNobody,
    };
    turn.set({ record: kept, landed: { state: "landed", saveId: save.saveId, revision: answer.revision } });
    turn.emit({ type: "record", scope, record: kept });
    fly(turn, "load");
    return;
  }
  const target = theirs === null || (record.base?.revision === save.body.expectedRevision && !save.chosen) ? record.base : asCopyWasRead(theirs, record.base, copy?.event ?? "none");
  const { document, digest, withheld } = save.body;
  // Another tab has settled it already, and may have gone through that version since, or on to a later one: what it wrote stands. Or the version that stands under this save's id is not known to be what was sent. The plan is read, and judged by its digest.
  const settledSince = record.base !== null && record.base.revision >= answer.revision;
  if (target === null || settledSince || save.asksOnly || answer.digest !== digestAsGiven(document, digest, withheld)) {
    turn.set({ landed: { state: "landed", saveId: save.saveId, revision: answer.revision } });
    fly(turn, "load");
    return;
  }
  const base = withOwnNotes(baseAfterSave(target, answer, document), record.base?.texts ?? []);
  const kept: BridgeRecordV1 = {
    ...record, about: { ...record.about, format: 2 }, base,
    // They all named the revision this save has taken: none of them can land any more.
    unanswered: [], dropped: onceThere({ ...record, unanswered: [] }, base), choice: null, personDecides: false, fromNobody: save.chosen ? keptFromNobody(record) : record.fromNobody,
  };
  turn.set({
    record: kept, theirs: null, aside: null, landed: null, told: null, goOnHere: true, tookBack: false,
    notice: turn.state.notice?.kind === "words-changed" ? turn.state.notice : null,
    copy: copy?.digest === digest ? { ...copy, digest: base.digest } : copy,
    // Somebody had made the very same change: the version that a reload was to open is what stands on this screen.
    reload: turn.state.reload === "newer" ? null : turn.state.reload,
  });
  turn.emit({ type: "record", scope, record: kept });
  // What else of the work that they opened stands with nobody is named now.
  if (kept.fromNobody !== record.fromNobody) turn.look("peek");
  // "Mine" took the place of a version with held pieces that this page's Studio was never told of: the store takes no more until the page is loaded again (3.7).
  if (save.chosen && base.heldToken !== record.base?.heldToken && base.heldToken !== turn.state.pageToken) turn.set({ reload: "held" });
  // They are shown the plan's notes now, and this copy was read without them: they come in when the page is loaded again.
  else if (turn.state.reload === null && couldBeShown(kept)) turn.set({ reload: "notes" });
  // Somebody has saved on top of it since: judged like any newer version. And a plan that was kept as its rows until now may be one that can be sent from here on: only a load says so.
  // So it is where the version that "Mine" took the place of was read by the plan's link alone, and another tab has read since that the plan is theirs: there may be more of it to show them.
  if (answer.currentRevision > answer.revision || (record.about.format === 1 && record.about.canSend === null && isTheirOwn(record.about.reader))
    || (save.chosen && theirs?.about.reader === "link" && record.about.reader !== "link")) fly(turn, "load");
  else goOn(turn);
}

/** Those who can send a plan at all: its owner and its venue, by their sign-in. */
const isTheirOwn = (reader: PlanReader): boolean => reader === "owner" || reader === "venue";

/** The table of 4.5, carried out. */
export function answeredSave(turn: Turn, event: SaveAnswer): void {
  const { flight, started } = turn.state;
  const save = flight?.save ?? null;
  if (flight === null || save === null) return;
  const meaning = meaningOfSaveAnswer(event.answer, event.withToken);
  // Asked at opening what became of an earlier save. Any answer but these leaves it unsaid, and Studio does not wait for more.
  if (!started && meaning.kind !== "ok" && meaning.kind !== "conflict" && meaning.kind !== "removed") {
    land(turn);
    turn.set({ landed: { state: "cannot-say" } });
    turn.look("open");
    return;
  }
  if (meaning.kind !== "lost" && meaning.kind !== "wait") turn.set({ silent: false });
  switch (meaning.kind) {
    case "ok":
      accepted(turn, save, meaning.answer);
      return;
    case "lost":
      turn.set({ lastLoss: event.answer.kind === "none" && event.answer.why === "failed" ? "offline" : "unreachable" });
      waitForTurn(turn, null);
      return;
    case "wait":
      turn.set({ paused: true });
      waitForTurn(turn, meaning.seconds);
      // The server refused it before it stored anything: what goes after the pause is the newest layout. "Keep mine" goes again as it was, so its id stays.
      if (flight.tries === 0 && !save.chosen) forgetSave(turn, save, 0);
      return;
    case "retry-now":
      if (flight.atOnce < TIMING.retryAtOnce) transmit(turn, { atOnce: flight.atOnce + 1 });
      else waitForTurn(turn, null);
      return;
    case "altered":
      if (!flight.again) {
        transmit(turn, { again: true });
        return;
      }
      notTaken(turn, save, flight.tries, meaning.then === "too-large"
        ? { cause: "too-large", reason: { kind: "size", bytes: bytesOf(save.body), limit: turn.state.record?.about.limits.bodyBytes ?? 0 } } : { cause: "refused", reason: { kind: "document" } });
      return;
    case "denied":
      if (meaning.cause === "signed-out" && !flight.fresh && event.answer.kind === "response" && event.answer.status === 401) {
        transmit(turn, { fresh: true });
        return;
      }
      // Asked for before anything is said of an earlier save, so a sending that nobody answered is still owed its answer.
      forgetSave(turn, save, flight.tries);
      if (flight.tries === 0) land(turn);
      else turn.set({ flight: { ...flight, request: null, waits: null, fresh: false } });
      stop(turn, meaning.cause, meaning.sentence === null ? null : { kind: "said", sentence: meaning.sentence });
      return;
    case "conflict":
      // Of one that went before, the platform may not know any more whether it landed: its words may have been on the plan then (4.6).
      forgetSave(turn, save, meaning.details.previousSaveLanded.state === "cannot-say" ? flight.tries : 0);
      turn.set({ told: { revision: meaning.details.currentRevision, at: meaning.details.changedAt, by: meaning.details.changedBy?.you === true ? CHANGED_WORDS.you : meaning.details.changedBy?.name ?? null }, theirs: null, landed: meaning.details.previousSaveLanded });
      fly(turn, "load");
      return;
    case "removed":
      forgetSave(turn, save, 0);
      turn.set({ removal: { count: meaning.details.removals, notesAt: meaning.details.notesRemovedAt } });
      fly(turn, "load");
      return;
    case "locked":
      // A sending that nobody answered is refused now, and can land once the plan has been withdrawn.
      forgetSave(turn, save, flight.tries);
      fly(turn, "load");
      return;
    case "not-open":
      // Said before anything is said of an earlier sending.
      forgetSave(turn, save, flight.tries);
      land(turn);
      stop(turn, "saving-not-open");
      return;
    case "not-furnished":
      // Remembered as refused: the same layout does not go a second time.
      notTaken(turn, save, 0, { cause: "refused", reason: { kind: "not-furnished" } });
      return;
    case "identity-taken":
      notTaken(turn, save, 0, { cause: "refused", reason: { kind: "identity", ids: meaning.ids } });
      turn.set({ reload: "identity" });
      return;
    case "refused":
      notTaken(turn, save, flight.tries, { cause: "refused", reason: meaning.why === "placement" ? { kind: "placement", pieces: meaning.paths.length } : { kind: meaning.why } });
      return;
  }
}

/** Refused as it is: the same document is not sent again. */
function notTaken(turn: Turn, save: SaveInFlight, tries: number, why: Stop): void {
  forgetSave(turn, save, tries);
  land(turn);
  turn.set({ refused: { digest: save.body.digest, why } });
  stop(turn, why.cause, why.reason);
}

/** The wait is over. After a pause with nothing owed the newest layout goes, and otherwise the same request again. */
export function retryDue(turn: Turn): void {
  const { flight, paused, record } = turn.state;
  if (flight === null) return;
  turn.set({ paused: false });
  if (paused && flight.save !== null && record?.unanswered.some((sent) => sent.saveId === flight.save?.saveId) !== true && !flight.save.chosen) {
    land(turn);
    saveNow(turn);
    return;
  }
  askAgain(turn);
}

/** Whatever held sending back may be over: what is owed goes at once. */
export function sendAgain(turn: Turn): void {
  if (!sends(turn) || !turn.state.started) return;
  const { flight, stopped } = turn.state;
  if (stopped?.reason?.kind === "fault") return;
  turn.set({ stopped: null, refused: null });
  if (flight === null) {
    // Opened while the plan could not be read, or with a send that had no answer: it is read first. So it is after an ended sign-in, or a plan that was not open to them, which may have refused a reading that was owed.
    if (turn.state.unchecked || isLeftOver(turn.state) || stopped?.cause === "signed-out" || isOutOfReach(stopped?.cause ?? null)) fly(turn, "load");
    else if (hasUnsent(turn.state) && !isLocked(turn.state)) saveNow(turn);
    return;
  }
  if (flight.request === null && flight.waits !== "record") retryDue(turn);
}
