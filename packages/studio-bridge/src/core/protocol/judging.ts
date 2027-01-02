import { planPieceCount } from "@omnitwin/types/plan-document";
import type { PlanClass } from "@omnitwin/types/plan-envelope";
import type { ReadOnlyReason, TableSign } from "../../ports/studio-surface.js";
import type { BridgeRecordV1, DeviceLook, PlanAbout, PlanBase } from "../records/types.js";
import type { WithVenue } from "./answers.js";
import { judge, knowingWhoIsThere, type Verdict } from "./judge.js";
import { fixedAsItOpened } from "./loaded.js";
import { cannotRead, hasUnsent } from "./phase.js";
import { fault, saveFrom, sawCopy, stop } from "./saving.js";
import { settledSend } from "./sending.js";
import type { BridgeState, Loaded } from "./state.js";
import { signsHere, wouldChange } from "./signs.js";
import { fly, sends, withVenue, type Turn } from "./turn.js";

// ---------------------------------------------------------------------------
// A version the server has just given, met while Studio runs (contract 3.10,
// 4.4, 4.5). Nothing of Studio's is written here: what only a reload can bring
// in waits for one.
// ---------------------------------------------------------------------------

/**
 * Why the plan can only be looked at, by what the load said and by what the plan itself forbids (3.4). The review
 * comes first. `clean` is the plan as it stands on the server; unsent work is never closed by what is in it, because
 * changing it is what saves it. `signs`: what Studio last said of its own.
 */
export function readOnlyFor(about: PlanAbout, clean: { readonly pieces: number; readonly canShow: boolean } | null, signs: readonly TableSign[] | null = null): ReadOnlyReason | null {
  const reason = about.viewReason;
  if (reason !== null && reason !== "saving-not-open" && reason !== "room-not-furnished") return reason;
  if (clean !== null) {
    if (!clean.canShow) return "refused-layout";
    if (clean.pieces > about.limits.pieces) return "too-many-pieces";
    // Adopted as it stands, its tables would be numbered anew.
    if (wouldChange(about, signs)) return "older-table-numbers";
  }
  return reason === "saving-not-open" ? reason : null;
}

/** Somebody who is shown less of the plan than it has goes by a token that only a load changes: their page is loaded again. */
const isShownAll = ({ withheld, heldIds, eventHeld }: PlanBase): boolean => withheld.length === 0 && heldIds.length === 0 && eventHeld !== true;

/** Whether a newer version can come into the page as it stands (3.10). Where the page would be another one for it, in anything that it was told as it opened, it is loaded again. Words taken out (`removals`) have brought that about before this is asked: said here too, because nothing may bring them back. */
export function couldComeIn({ started, fixed, record, shown, readOnly }: BridgeState, { about, base: next, document }: Loaded): boolean {
  const base = record?.base ?? null;
  return started && shown.ok && about.format === 2 && base !== null && base.removals === next.removals && isShownAll(base) && isShownAll(next)
    && fixed === fixedAsItOpened(about, next) && readOnly === readOnlyFor(about, { pieces: planPieceCount(document), canShow: true });
}

/**
 * A plan read before this device recorded a later version of it, as another tab's save is: what it says has been
 * overtaken, and the plan is read once more. So it is where a later version is only known of here and not taken in, where
 * words were taken out of the plan since, and where another tab has recorded other contents under the same number since
 * this one last looked: the older planner changes a piece so, and nobody can tell which reading is the later.
 * The same again is how the platform now stands.
 *
 * Whether the venue has the plan moves without a new version. Where the device says something else of it than this
 * reading, and the page did not know that yet when it asked, another tab may have sent the plan or taken it back
 * meanwhile: nobody can tell which came later, and what is asked for from here on is the later one. The same where
 * another tab has begun to send it since: what was read before that says nothing of how it went.
 */
export function overtaken(turn: Turn, look: DeviceLook): boolean {
  const { read, readAgainFor, record, askedKnowing } = turn.state;
  const kept = look.bridge.kind === "record" ? look.bridge.record : null;
  const isSentSince = record !== null && kept !== null && kept.sending !== null && kept.sending.key !== record.sending?.key;
  if (read !== null && kept !== null && ((!standsAs(kept.about, read.about) && !standsAs(kept.about, askedKnowing)) || isSentSince)) {
    turn.set({ read: null, record: isSentSince ? { ...record, sending: kept.sending } : record });
    fly(turn, "load");
    turn.set({ askedKnowing: withVenue(kept) });
    return true;
  }
  const base = kept?.base ?? null;
  const known = base === null ? 0 : Math.max(base.revision, kept?.about.revision ?? 0);
  if (read === null || readAgainFor === known) return false;
  const wordsWentSince = base !== null && read.base.removals < base.removals;
  if (!wordsWentSince && read.base.revision > known) return false;
  const seen = record?.base ?? null;
  if (!wordsWentSince && read.base.revision === known && (base === null || base.revision < known || base.digest === read.base.digest || seen === null || seen.digest === base.digest)) return false;
  turn.set({ read: null, readAgainFor: known });
  fly(turn, "load");
  return true;
}

export const standsAs = (one: WithVenue, other: WithVenue | null): boolean => other !== null && one.reviewStatus === other.reviewStatus && one.sentAt === other.sentAt;

/** The version a load gave is judged against the copy, and the record keeps what that settled. */
export function judged(turn: Turn, look: DeviceLook, read: Loaded): { readonly verdict: Verdict; readonly record: BridgeRecordV1 } {
  const judgement = judge(look.copy, look.bridge.kind === "record" ? look.bridge.record : null, read, turn.state.landed);
  turn.set({ read: null, landed: null, unchecked: false });
  return { ...judgement, record: settledSend(turn, knowingWhoIsThere(judgement.record, read.base.texts), look.bridge.kind === "record" ? look.bridge.record.about : null) };
}

/** Taken back from the venue: the press is over once the plan has been read again. */
export const isWithdrawing = (pressing: BridgeState["pressing"]): boolean => pressing === "withdraw-and-keep" || pressing === "withdraw";

/** Kept on the device, and in this state, when it is not what stands there already. */
export function keep(turn: Turn, look: DeviceLook, record: BridgeRecordV1): void {
  sawCopy(turn, look, record);
  const { scope } = turn.state;
  if (scope !== null && look.copy !== null && (look.bridge.kind !== "record" || JSON.stringify(look.bridge.record) !== JSON.stringify(record))) turn.emit({ type: "record", scope, record });
  // The work of nobody's that they had opened is known only now to be saved: what else of it stands with nobody is named.
  if (record.fromNobody?.rest === null && look.bridge.kind === "record" && look.bridge.record.fromNobody?.rest !== null) turn.look("peek");
}

/** What the plan allows now. Work that was owed goes on at once when a lock has gone; a plan that was only looked at opens for changes after a reload (5.2). */
export function allow(turn: Turn, read: Loaded, look: DeviceLook, owed: boolean): ReadOnlyReason | null {
  const { readOnly } = turn.state;
  if (cannotRead(turn.state)) return readOnly;
  const now = readOnlyFor(read.about, hasUnsent(turn.state) || look.copy?.kind !== "document" ? null : { pieces: look.copy.pieces, canShow: true }, signsHere(turn.state));
  if (now === null && readOnly !== null && !owed) turn.set({ reload: "opened" });
  else turn.set({ readOnly: now, reload: turn.state.reload === "opened" ? null : turn.state.reload });
  return now;
}

/**
 * After every event: with nothing unsent here, a plan whose tables would be numbered anew is only to look at. So it is
 * whichever comes last: what Studio says of its signs, another version that a tab beside this one has brought in, or the
 * end of work that was undone again. A page closed for that opens by a reload, and is offered one when a newer version has
 * come since, or when another room stands here by now whose numbers stay as they are. For what was so already when it was
 * closed it is offered none, or the page would load for ever: a newer version that was known of and cannot be had, because
 * the plan is gone or the sign-in has ended, and signs that say one thing as Studio starts and another a moment later.
 */
export function goesByItsNumbers(turn: Turn): void {
  const { started, readOnly, record, copy, reload, numbersOf, signs } = turn.state;
  if (!started || record === null || copy === null) return;
  // Signs were said, and the look that tells which room they are of is still to come: it judges, or the page would say one thing and then the other.
  if (signs !== null && signs.of === null) return;
  const now = { revision: record.about.revision, digest: copy.digest };
  const changes = (): boolean => wouldChange(record.about, signsHere(turn.state));
  if (readOnly === "older-table-numbers") {
    if (numbersOf === null) turn.set({ numbersOf: now });
    else if (reload === null && record.base !== null && now.revision > Math.max(record.base.revision, numbersOf.revision)) turn.set({ reload: "newer" });
    else if (reload === null && (now.revision !== numbersOf.revision || now.digest !== numbersOf.digest) && !hasUnsent(turn.state) && !changes()) turn.set({ reload: "opened" });
  } else if (readOnly === null && !hasUnsent(turn.state) && changes()) turn.set({ readOnly: "older-table-numbers", numbersOf: now });
}

/**
 * The choice is about this version from here on, and so is what the page says. When somebody saves again while it stands,
 * the person is told of that change in place of the one before it; and where they had been told that the version before it
 * could not be kept here, that is over too: to go on without a version is said of the one they were shown.
 */
export function asksAbout(turn: Turn, read: Loaded): void {
  const { told, theirs, notice } = turn.state;
  const { revision, digest, savedAt } = read.base;
  const another = theirs !== null && (theirs.base.revision !== revision || theirs.base.digest !== digest);
  // A refused save has said who it was, where this reader may know. A plain reading says when. Of a version written over in place, under the same number, nobody can say either.
  if (told?.revision !== revision) turn.set({ told: { revision, at: savedAt, by: null } });
  else if (another) turn.set({ told: { revision, at: null, by: null } });
  if (another && notice?.kind === "not-set-aside" && notice.whose === "theirs") turn.set({ notice: null });
  // Loaded again, the page would ask the same: no reload brings it in any more.
  if (turn.state.reload === "newer") turn.set({ reload: null });
  turn.set({ theirs: read });
}

/** What is said of an account, once the platform has said whose the plan is. */
export const noticeOnceRead = (notice: BridgeState["notice"], planClass: PlanClass, canShare: boolean): BridgeState["notice"] =>
  notice?.kind !== "not-in-account" && notice?.kind !== "in-account" ? notice : planClass === "owned" && canShare ? { kind: "in-account" } : { ...notice, kind: "not-in-account", known: true };

export function judgedWhileOpen(turn: Turn, look: DeviceLook, spareId: string): void {
  const { read } = turn.state;
  if (read === null) return;
  if (look.copy === null || look.copy.kind === "fault" || look.bridge.kind !== "record") {
    turn.set({ read: null });
    fault(turn);
    return;
  }
  const owed = hasUnsent(turn.state);
  const { verdict, record } = judged(turn, look, read);
  const removed = verdict.kind === "removed" || verdict.kind === "ask-after";
  keep(turn, look, record);
  // Read since, and with the venue still as it was sent then: now it is known.
  if (turn.state.notice?.kind === "not-withdrawn") turn.set({ notice: { ...turn.state.notice, known: true } });
  // Whose it is now has been read.
  turn.set({ notice: noticeOnceRead(turn.state.notice, read.about.class, read.about.canShare) });
  turn.set({ stopped: null });
  const now = allow(turn, read, look, owed || turn.state.pressing === "withdraw-and-keep");
  if (isWithdrawing(turn.state.pressing)) turn.set({ pressing: null });
  if (removed) {
    // The words leave the device's records, and those are Studio's while it runs: at the next opening, before it starts.
    turn.set({ reload: "removed" });
    if (hasUnsent(turn.state)) stop(turn, "refused", { kind: "words-removed" });
    return;
  }
  if (verdict.kind === "same") {
    turn.timer("saving-shown", null);
    turn.set({ theirs: null, silent: false, told: null });
    // The version that a reload was to open is what stands on this screen: somebody else made the very same change, or another tab has opened it meanwhile.
    if (turn.state.reload === "newer" && !cannotRead(turn.state)) turn.set({ reload: null });
    if (record.base?.heldToken !== turn.state.pageToken) turn.set({ reload: "held" });
    return;
  }
  if (verdict.kind === "bring-in") {
    if (verdict.notesOnly) turn.timer("saving-shown", null);
    // The one that came in before it is not the newer one any more.
    else if (turn.state.notice?.kind === "came-in" || turn.state.notice?.kind === "brought-in") turn.set({ notice: null });
    turn.set({ reload: verdict.notesOnly ? "notes" : "newer", comes: !verdict.notesOnly && couldComeIn(turn.state, read) ? read : null, theirs: null, ...(verdict.notesOnly ? { silent: false, told: null } : {}) });
    return;
  }
  if (verdict.kind === "choose") {
    asksAbout(turn, read);
    turn.timer("saving-shown", null);
  } else {
    // While an earlier save is asked after, the version its choice was about is not this one.
    turn.set({ theirs: verdict.kind === "settle" ? null : read });
  }
  if (now === "saving-not-open") stop(turn, "saving-not-open");
  else if (now === null && verdict.kind !== "choose" && sends(turn)) saveFrom(turn, look, record, spareId, null, verdict.kind === "settle" ? "settles" : "saves");
}
