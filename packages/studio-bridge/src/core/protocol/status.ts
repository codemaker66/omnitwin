import type { Action, ActionId, OutcomeCode, OutcomeKind, Status } from "../../ports/studio-surface.js";
import { standingLines } from "../records/names.js";
import { NOBODY } from "../records/scope.js";
import type { Went } from "./enquiry.js";
import { enquiredLines, isAnotherThanWent } from "./enquired.js";
import { placesOf } from "./loaded.js";
import { lastAside, offered, toAccount } from "./offered.js";
import { asksOfWords, hasNobodysWork, hasOlderWork, hasUnsent, isLocked, isOutOfReach, isOver, isOwed, isWhoseItIs, isWithheld, mayLookBack, opensByItself } from "./phase.js";
import { askedAbout } from "./question.js";
import type { BridgeRecordV1 } from "../records/types.js";
import type { BridgeState } from "./state.js";
import {
  ACTION_WORDS, ASIDE_WORDS, BEGIN_WORDS, CHANGED_WORDS, day, FOR_THE_VENUE, inThisTab, kindsIn, moment, NOBODYS_WORDS, NOTICE_WORDS, OVER_THE_LOCK, READ_ONLY_WORDS, REASON_WORDS, RELOAD_WORDS, RESTORE_WORDS, SEE_WHAT_WAS_APPROVED, signedInAs, SEND_WORDS, STANDING_WORDS, STATE_WORDS, showTheirs, TO_AN_ACCOUNT, tooManyToChange, WHEN_GONE, whenOf, withTheVenue,
} from "./words.js";

// ---------------------------------------------------------------------------
// What the person is told, from what is known (contract 5). It decides
// nothing: the state it describes is worked out in phase.ts.
// ---------------------------------------------------------------------------

/** The device's records of the plan are gone, so nothing of it is said to be kept anywhere, and no sign-in would save it. */
const hasNoRecords = ({ reload }: BridgeState): boolean => reload === "fault";

const isAtTheVenue = ({ record }: BridgeState): boolean => record?.about.reader === "venue";

/** Where a refusal can be put right on the spot, the short words come first and the reason says the rest. */
function wordsOf(state: BridgeState): string {
  const { phase, cause, reason } = state;
  switch (phase) {
    case "opening": return STATE_WORDS.opening;
    case "saved": return STATE_WORDS.saved;
    case "saving": return STATE_WORDS.saving;
    case "changed-elsewhere": return isWhoseItIs(state) ? STATE_WORDS.notSaved : STATE_WORDS.changed;
    case "view-only": return readOnlyWords(state) ?? READ_ONLY_WORDS["saving-not-open"];
    case "not-saved": break;
  }
  if (hasNoRecords(state)) return STATE_WORDS.notSavedYet;
  if (cause === "paused") return STATE_WORDS.paused;
  if (cause === "offline" || cause === "unreachable") return STATE_WORDS.offline;
  return reason?.kind === "placement" || reason?.kind === "held" || reason?.kind === "fault" ? STATE_WORDS.notSavedYet : STATE_WORDS.notSaved;
}

function readOnlyWords(state: BridgeState): string | null {
  const { readOnly, copy, record } = state;
  if (readOnly === null) return asksOfWords(state) ? READ_ONLY_WORDS["words-in-doubt"] : null;
  // What it was closed for is over, and only a reload is still to come.
  if (isOver(state)) return READ_ONLY_WORDS["newer-document"];
  if (readOnly === "sent" || readOnly === "in-review") return isAtTheVenue(state) ? FOR_THE_VENUE.sent : withTheVenue(record === null ? "the venue" : venueOf(record));
  return readOnly === "too-many-pieces" && copy !== null && record !== null ? tooManyToChange(copy.pieces, record.about.limits.pieces) : READ_ONLY_WORDS[readOnly];
}

function inDoubt({ record }: BridgeState): string {
  const words = record?.inDoubt ?? [];
  const { named, more } = askedAbout(words);
  return REASON_WORDS.wordsInDoubt(placesOf(words), named, more);
}

function reasonWords(state: BridgeState): string | null {
  const { cause, reason, record } = state;
  switch (reason?.kind) {
    case "placement": return REASON_WORDS.outside(reason.pieces);
    case "held": return REASON_WORDS.held;
    case "note-there": return REASON_WORDS.noteThere;
    case "document":
    case "identity": return REASON_WORDS.document;
    case "pieces": return REASON_WORDS.tooManyPieces(reason.pieces, reason.limit);
    case "size": return REASON_WORDS.tooLarge(reason.bytes, reason.limit, record?.about.reader === "link" || record?.about.reader === "maker");
    case "fault": return REASON_WORDS.fault;
    case "earlier-planner": return REASON_WORDS.earlierPlanner;
    case "words-removed": return state.keptOn === "tab" ? REASON_WORDS.wordsRemovedInTab : state.phase === "changed-elsewhere" ? CHANGED_WORDS.wordsFirst : REASON_WORDS.wordsRemoved;
    case "not-furnished": return REASON_WORDS.notFurnished;
    case "newer-document": return REASON_WORDS.newerDocument;
    case "sign-in": return REASON_WORDS.signedOutChoosing;
    case "said": return reason.sentence;
    case undefined: break;
  }
  switch (cause) {
    case "signed-out": return REASON_WORDS.signedOut;
    case "no-access": return REASON_WORDS.noAccess;
    case "gone": return REASON_WORDS.gone;
    case "sign-in-or-not-found": return hasUnsent(state) && !hasNoRecords(state) ? REASON_WORDS.signInOrNotFound : REASON_WORDS.signInToOpen;
    case "saving-not-open": return REASON_WORDS.savingNotOpen;
    // Where something else holds the plan as well, the answer alone does not open it.
    case "words-in-doubt": return state.readOnly === null ? `${inDoubt(state)} ${REASON_WORDS.answerFirst}` : inDoubt(state);
    default: return null;
  }
}

/** The words as they are true of where the work is kept. Versions set aside are on the device either way. */
const keptIn = (state: BridgeState): ((words: string) => string) => (state.keptOn === "tab" ? inThisTab : (words) => words);

function changedWords(state: BridgeState, wallNow: number): readonly string[] {
  const { cause, readOnly, record } = state;
  const why = reasonWords(state);
  // Nobody's work is not called theirs.
  const opened = record?.personDecides === "opened";
  if (cause === "sent") {
    const sent = CHANGED_WORDS.sent;
    const line = readOnly !== null && readOnly in sent ? sent[readOnly as keyof typeof sent] : sent.sent;
    return [line === sent.sent && isAtTheVenue(state) ? FOR_THE_VENUE.stopped : line, opened ? CHANGED_WORDS.madeByNobody : CHANGED_WORDS.since, ...(why === null ? [] : [why])];
  }
  if (isWhoseItIs(state)) return [why ?? CHANGED_WORDS.fromNobody];
  const { at, by } = toldOfIt(state);
  const saves = (record?.choice?.revision ?? 0) - (record?.base?.revision ?? Infinity);
  return [saves === 0 && record?.personDecides === true ? CHANGED_WORDS.differs : CHANGED_WORDS.by(by, at === null ? null : whenOf(at, wallNow)), ...(saves > 1 ? [CHANGED_WORDS.further(saves)] : []), why ?? (opened ? CHANGED_WORDS.fromNobody : CHANGED_WORDS.asked), ...(why === null && mayLookBack(state) ? [CHANGED_WORDS.staysThere(theirsOf(state))] : [])];
}

function noticeWords(state: BridgeState, wallNow: number): readonly string[] {
  const says = NOTICE_WORDS;
  const { notice } = state;
  const kept = keptIn(state);
  switch (notice?.kind) {
    case undefined: return [];
    case "restored": return [kept(says.restored(notice.at === null ? null : moment(notice.at, wallNow)))];
    case "not-checked": return [says.notChecked(moment(notice.since, wallNow))];
    case "brought-in": return [says.broughtIn];
    case "came-in": return [says.cameIn];
    case "brought-back": return [says.broughtBack(whenOf(notice.from, wallNow))];
    case "not-brought-back": return [notice.known ? says.notBroughtBack : says.broughtBackUnknown];
    case "loaded-again": return [says.loadedAgain];
    case "words-changed": return [says.wordsChanged(notice.places)];
    case "not-set-aside": return [...(notice.full ? [says.tenKept] : []), notice.whose === "mine" ? says.mineNotKept : says.theirsNotKept];
    case "not-replaced": return [notice.why === "changed" ? says.changedMeanwhile : says.otherNotTaken];
    case "saved-version-unread": return [says.savedVersionUnread];
    case "not-withdrawn": return [notice.known ? says.notWithdrawn : says.withdrawnUnknown];
    case "in-account": return [says.inAccount];
    case "not-in-account": return [notice.isAtWork === true ? says.venueAtWork : notice.known ? says.notInAccount : says.inAccountUnknown];
    case "not-made": return [kept(!notice.known ? says.madeUnknown : notice.after === null ? says.notMade : says.tooManyMade(moment(notice.after, wallNow)))];
    case "not-restored": return [says.notRestored];
    case "not-brought": return [says.notBrought];
    case "words-not-removed": return [says.wordsNotRemoved];
  }
}

/** Nobody named this plan: it was found, or made. Which one it is, and that there is another. */
function begunLines({ begunHere, personGone }: BridgeState, wallNow: number): readonly string[] {
  if (begunHere === null || personGone) return [];
  const { at, other } = begunHere, says = NOTICE_WORDS;
  return [...(at === null ? [] : [says.begun(whenOf(at, wallNow))]), ...(other === null ? [] : [says.begunToo(whenOf(other.at, wallNow), other.isNobodys)])];
}

/** Until when a plan stays that is in no account, once its last change is on the platform; and while one is on its way, as it stood before. */
function nobodysLine(state: BridgeState, wallNow: number): readonly string[] {
  const { record, stopped, notice, person, called, readOnly } = state;
  // What stands in the record here may be over, and this page cannot read what is.
  if (readOnly === "newer-document") return [];
  if (stopped !== null && isOutOfReach(stopped.cause)) return notice?.kind === "not-in-account" ? [REASON_WORDS.noAccess] : [];
  const hours = record?.about.removedAfterHours ?? null, saved = record?.base?.savedAt;
  const lines: string[] = stopped?.cause === "signed-out" && notice?.kind === "not-in-account" ? [REASON_WORDS.signedOut] : [];
  if (hours === null || saved === undefined) {
    // Something keeps it, a link that shows it say. That it is in no account is for whoever could change that.
    if (record?.about.canClaim !== true) return [];
    lines.push(NOBODYS_WORDS.plainly);
  } else {
    const until = Date.parse(saved) + hours * 3_600_000;
    lines.push(until > wallNow ? NOBODYS_WORDS.keptUntil(moment(new Date(until).toISOString(), wallNow)) : NOBODYS_WORDS.over);
  }
  if (person !== NOBODY && called !== null && toAccount(state).includes("to-account")) lines.push(signedInAs(called));
  return lines;
}

/** The venue as the load names it. A record from before that has no name for it. */
export const venueOf = ({ about }: BridgeRecordV1): string => about.venue.name ?? "the venue";

/** When it went, by the platform's own clock, and whether the venue has changed it since (6.1). */
function sentLines(state: BridgeState, wallNow: number): readonly string[] {
  const { record, readOnly } = state;
  if (record === null || record.about.sentAt === null) return [];
  const when = whenOf(record.about.sentAt, wallNow);
  const isThere = readOnly === "sent" || readOnly === "in-review";
  // With whom it is stands beside this already.
  return [isAtTheVenue(state) ? FOR_THE_VENUE.went(when, !isThere) : isThere ? FOR_THE_VENUE.went(when, true) : `${SEND_WORDS.went(venueOf(record), when)}.`, ...(record.about.savedSinceSent === true && !isSaidWithTheAnswer(state) ? [SEND_WORDS.changedSince] : [])];
}
/** That they approved it stands beside the plan, and whether it was changed after that belongs to the same breath. */
export const isSaidWithTheAnswer = (state: BridgeState): boolean => state.record?.about.reviewStatus === "approved" && !isWithheld(state);

/** The review holds everybody else, and this person has to know that before they change what others take for settled. */
function overTheLock({ phase, record }: BridgeState, wallNow: number): readonly string[] {
  if (record?.about.changesUnderReview !== true || (phase !== "saved" && phase !== "saving")) return [];
  const { reviewStatus, sentAt } = record.about;
  if (reviewStatus === "approved" || reviewStatus === "archived") return [OVER_THE_LOCK[reviewStatus]];
  return reviewStatus === "submitted" || reviewStatus === "under_review" ? [OVER_THE_LOCK.sent(sentAt === null ? null : whenOf(sentAt, wallNow))] : [];
}

function detailOf(state: BridgeState, went: Went | null, wallNow: number, saysRest: boolean): string | null {
  const { phase, cause, record, reload, reason } = state;
  if (phase === "opening") return null;
  if (reload === "fault") return (phase === "not-saved" ? reasonWords(state) : null) ?? REASON_WORDS.fault;
  const kept = keptIn(state);
  const lines = [...noticeWords(state, wallNow)];
  if (phase === "changed-elsewhere") lines.push(...changedWords(state, wallNow).map(kept));
  else if (phase === "not-saved") lines.push(...[cause === "saving-not-open" && record?.personDecides === "opened" ? CHANGED_WORDS.madeByNobody : null, reasonWords(state)].filter((line) => line !== null).map(kept));
  else if (phase === "view-only" && state.readOnly === "newer-document") lines.push(REASON_WORDS.newerDocument);
  else if (phase === "saved" && state.personGone) lines.push(REASON_WORDS.signedOut);
  if (phase === "view-only" && isLocked(state) && !isOver(state)) lines.push(...sentLines(state, wallNow));
  lines.push(...overTheLock(state, wallNow));
  if (phase === "saved" || phase === "saving" || phase === "view-only") lines.push(...(record === null ? [] : enquiredLines(state, went, venueOf(record), wallNow)), ...nobodysLine(state, wallNow));
  lines.push(...begunLines(state, wallNow));
  // Asked here before a new plan can take them along, and not only before a save (4.6).
  if (cause !== "words-in-doubt" && offered(state).includes("words-stay")) lines.push(inDoubt(state));
  // What was set aside is named, and which one it is, while nothing of theirs waits to be saved or chosen.
  const last = lastAside(state);
  if (last !== undefined && !isOwed(state)) lines.push(ASIDE_WORDS[last.why](moment(last.at, wallNow), day(last.until)));
  if (reload !== null && reload !== "identity" && reason?.kind !== "words-removed" && reason?.kind !== "newer-document") lines.push(reload === "removed" && state.keptOn === "tab" && isOwed(state) ? REASON_WORDS.wordsRemovedInTab : RELOAD_WORDS[reload === "notes" && state.record?.base?.eventHeld === true ? "more" : reload === "newer" && saysRest && state.comes !== null && !hasUnsent(state) && opensByItself(state) ? "newerHere" : reload]);
  return lines.length === 0 ? null : lines.join(" ");
}

export function actionsFor(ids: readonly ActionId[], state: BridgeState | null): readonly Action[] {
  const last = state === null ? undefined : lastAside(state);
  const labelOf = (id: ActionId): string => {
    if (id === "restore" && last !== undefined) return RESTORE_WORDS[last.why];
    if (id === "to-account" && state?.person === NOBODY) return TO_AN_ACCOUNT;
    if (id === "theirs" && state !== null && !isWhoseItIs(state)) return showTheirs(theirsOf(state).replace(/^The/u, "the"));
    if (id === "open-begun" && state !== null) return BEGIN_WORDS.openOther;
    if (id === "see-what-went" && state?.record && isWhatWasApproved(state.record)) return SEE_WHAT_WAS_APPROVED;
    return id === "withdraw" && state !== null && isAtTheVenue(state) ? FOR_THE_VENUE.withdraw : ACTION_WORDS[id];
  };
  return ids.map((id) => ({ id, label: labelOf(id) }));
}

/** Each says where the records are, all that the device has in one sentence and all that only this tab has in another. A kind is the tab's as soon as one of its records is. */
function deviceOnlyLines(state: BridgeState): readonly string[] {
  if (hasNoRecords(state)) return [];
  const { onlyHere, record } = state;
  // Whoever sends the plan with an enquiry has their questions in its message.
  const names = record?.about.canSend === "enquiry" ? state.names.filter((name) => name !== "event/questions") : state.names;
  const here = standingLines(onlyHere), all = standingLines(names);
  const stay = (lines: readonly string[]): readonly string[] => (lines.length === 0 ? [] : [`${kindsIn(lines)} stay on this device`]);
  return [...stay(all.filter((line) => !here.includes(line))), ...stay(all.filter((line) => here.includes(line))).map(inThisTab), ...(hasOlderWork(state) ? [STANDING_WORDS.earlierPlanner] : []), ...(hasNobodysWork(state) ? [STANDING_WORDS.signedOut] : [])];
}

/** What is known of the version they choose about, and of no other: the choice may have moved on in another tab since. */
function toldOfIt({ told, record }: BridgeState): { readonly at: string | null; readonly by: string | null } {
  return told !== null && told.revision === record?.choice?.revision ? told : { at: null, by: null };
}
/** A long name is left out: this stands on a button. */
function theirsOf(state: BridgeState): string {
  const { by } = toldOfIt(state);
  return CHANGED_WORDS.theirs(by !== null && by.length > 24 ? null : by);
}

/** The choice between two versions, the first of the lines apart: what has happened. */
function asksOf(state: BridgeState, wallNow: number): Status["asks"] {
  // The plan has gone from under what is on the page: what can be done about it is what there is to read.
  if (state.phase === "not-saved" && state.cause === "gone" && state.record !== null) return { words: REASON_WORDS.gone, lines: [keptIn(state)(WHEN_GONE)] };
  if (state.phase !== "changed-elsewhere") return null;
  const [words = "", ...lines] = changedWords(state, wallNow).map(keptIn(state));
  return { words, lines };
}

/** Beside what the plan's own machine offers: the venue has another version than the page shows, and that one can be looked at. It changes nothing, so it waits for nothing but a press that is being carried out. */
export function seesWhatWent(state: BridgeState, went: Went | null): boolean {
  const { phase, pressing } = state;
  return (phase === "saved" || phase === "saving" || phase === "view-only") && pressing === null && isAnotherThanWent(state, went);
}

/** `went`: a version that this page has sent with an enquiry, which the plan's own record may not say yet. `saysRest`: Studio says when nothing is under way in it. */
export function statusOf(state: BridgeState, wallNow: number, went: Went | null = null, saysRest = false): Status {
  const readOnly = readOnlyWords(state);
  return {
    state: state.phase, cause: state.cause, words: hasNoRecords(state) ? wordsOf(state) : keptIn(state)(wordsOf(state)), detail: detailOf(state, went, wallNow, saysRest), keptOn: state.keptOn,
    deviceOnly: deviceOnlyLines(state),
    asks: asksOf(state, wallNow),
    actions: actionsFor([...offered(state), ...(seesWhatWent(state, went) && !isSaidWithTheAnswer(state) ? ["see-what-went" as const] : [])], state),
    readOnly: readOnly === null ? null : { reason: state.readOnly ?? "words-in-doubt", words: readOnly },
    reloadOffered: state.reload !== null, since: state.since,
  };
}

/** A plan is put away after the venue has approved it, and also after it has turned it down. */
const isWhatWasApproved = ({ about: { reviewStatus, sentVersion, approvedVersion } }: BridgeRecordV1): boolean =>
  reviewStatus === "approved" || (reviewStatus === "archived" && approvedVersion !== null && approvedVersion === sentVersion);

/** What a page offers that has no plan to open. */
export function actionsToBegin(code: OutcomeCode, isSomebody: boolean, hasLast: boolean): readonly Action[] {
  const first: readonly ActionId[] = code === "" || code === "not-found" ? ["open-begun", "new-plan"] : code === "sign-in" ? ["sign-in", "open-without-sign-in"] : code === "sign-in-unchecked" ? ["retry", "open-without-sign-in"]
    // In an account the plan is found again without this browser.
    : code === "device" && isSomebody ? ["new-plan"] : ["retry", ...(hasLast ? ["open-begun" as const] : [])];
  const says: Readonly<Partial<Record<ActionId, string>>> = { "open-without-sign-in": BEGIN_WORDS.withoutSignIn, ...(hasLast ? { "open-begun": BEGIN_WORDS.openLast } : {}) };
  return actionsFor([...first, ...(isSomebody && (code === "closed" || code === "device") ? ["go-home" as const] : [])], null).map(({ id, label }) => ({ id, label: says[id] ?? label }));
}

/** The platform has said that there is no such plan, or none for whoever asks. */
export const isDenied = (kind: OutcomeKind, code: OutcomeCode): boolean => kind === "not-found" || (kind === "no-access" && code !== "sign-in");

/**
 * What a page that could not open the plan offers. `begun`: it was begun in this browser, so another is as good, and
 * before that whatever there is of theirs: "that" one all the same, as this device has it, or the "last" they worked on.
 */
export function actionsWithoutPlan(kind: OutcomeKind, code: OutcomeCode, begun: "that" | "last" | "none" | null = null): readonly ActionId[] {
  if (begun !== null && isDenied(kind, code)) return [...(begun === "none" ? [] : ["open-begun" as const]), "new-plan", ...(code === "sign-in-or-not-found" ? ["sign-in" as const] : [])];
  switch (kind) {
    case "unreachable": return code === "sign-in-unchecked" ? ["retry", "open-without-sign-in"] : ["retry"];
    case "no-access": return code === "sign-in" ? ["sign-in", "open-without-sign-in"] : ["go-home"];
    case "not-found": return code === "sign-in-or-not-found" ? ["sign-in"] : ["go-home"];
    case "newer": return ["reload"];
    case "other-planner": return ["open-earlier-planner"];
    default: return [];
  }
}
