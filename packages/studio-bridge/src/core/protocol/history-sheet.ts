import type { PlanHistoryEntry } from "@omnitwin/types/plan-earlier";
import type { History, HistoryLine, HistorySheet, HistoryVersion } from "../../ports/studio-surface.js";
import type { BridgeRecordV1 } from "../records/types.js";
import type { HistoryState, HistoryTrouble, LookedAt } from "./history.js";
import { offered } from "./offered.js";
import { hasUnsent, isUnderWay, mayLookBack } from "./phase.js";
import type { BridgeState } from "./state.js";
import { actionsFor, venueOf } from "./status.js";
import { HISTORY_WORDS, dayAndTime, listed, whenOf } from "./words.js";

// ---------------------------------------------------------------------------
// The button and the sheet of "Earlier versions", from what is known. Like the
// status it decides nothing.
// ---------------------------------------------------------------------------

/** The version on screen, whose place an earlier one can take now; null when none can, for what is on screen is not simply the plan as it is saved. */
export function canTakeThePlaceOf(state: BridgeState): number | null {
  const { phase, readOnly, stopped, pressing, reload, record, send } = state;
  const isAtRest = phase === "saved" && readOnly === null && stopped === null && pressing === null && reload === null && !isUnderWay(send);
  return isAtRest && record !== null && record.sending === null ? record.base?.revision ?? null : null;
}

/** Whether the plan has another version by now than the newest in the list, as far as this page knows. */
export function isListOld({ record, reload }: BridgeState, { list }: HistoryState): boolean {
  const here = record?.base?.revision ?? 0;
  return list !== null && (list.current < here || (reload === "newer" && list.current === here));
}

/** What the sheet says once this page shows the plan as it was: a newer version is saved, or words were taken out of it. */
function movedOf({ reload, phase, cause }: BridgeState): string | null {
  if (phase === "changed-elsewhere" && cause === "newer") return HISTORY_WORDS.choose;
  return reload === "newer" || reload === "removed" ? HISTORY_WORDS.moved : null;
}

/** Whether this page would hear of a newer version by itself. One that waits for the person, has no connection or is to be loaded again may not, and calls no version the plan as it is now. */
const hearsOfNewer = ({ phase, reload, online }: BridgeState): boolean => online && (phase === "saved" || phase === "saving" || phase === "view-only") && reload === null;

export function historyOf(state: BridgeState, look: HistoryState, wallNow: number): History {
  const { record } = state;
  if (record === null || !state.started) return { button: null, sheet: null };
  const may = mayLookBack(state) && look.trouble?.why !== "not-theirs";
  return { button: may ? HISTORY_WORDS.button : null, sheet: !look.isOpen ? null : may ? sheetOf(state, record, look, wallNow) : overOf(state) };
}

/** They may not see it any more, or nobody can say who they are. */
function overOf(state: BridgeState): HistorySheet {
  const isSignedOut = state.personGone || state.stopped?.cause === "signed-out";
  return {
    title: HISTORY_WORDS.title, lines: [], entries: null, ends: null, moreWords: null, version: null, working: null,
    problem: isSignedOut ? HISTORY_WORDS.signedOut : HISTORY_WORDS.notTheirs, againWords: null, closeWords: HISTORY_WORDS.close,
    actions: actionsFor(offered(state).filter((id) => id === "sign-in"), state),
  };
}

function sheetOf(state: BridgeState, record: BridgeRecordV1, look: HistoryState, wallNow: number): HistorySheet {
  const { list, sitting, version, ask, trouble, isBack } = look;
  const current = list === null || look.hasSlept || !hearsOfNewer(state) || isListOld(state, look) ? null : list.current;
  // Said once: beside the version that is looked at, or by what was wrong.
  const moved = version !== null || trouble?.why === "changed" ? null : movedOf(state);
  // A list that is read once more behind what stands there is nothing to wait for.
  const isAtWork = isBack || (ask !== null && (ask.what !== "list" || list === null));
  const events = new Set([...(list?.entries ?? []), ...(sitting?.entries ?? [])].flatMap(({ acts }) => acts.map(({ eventId }) => eventId)));
  const lineOf = (entry: PlanHistoryEntry): HistoryLine => shownLine(entry, record, current, wallNow, events.size > 1);
  const entries = list?.entries.map((entry) => {
    const line = lineOf(entry);
    if (entry.saves < 2) return line;
    const isShown = sitting?.of === entry.revision;
    return { ...line, savesWords: isShown ? HISTORY_WORDS.savesAway : HISTORY_WORDS.saves(entry.saves), saves: isShown ? sitting.entries.map(lineOf) : null };
  }) ?? null;
  const moreOf = sitting === null ? list?.before ?? null : sitting.before;
  const looked = version === null ? undefined : [...(list?.entries ?? []), ...(sitting?.entries ?? [])].find(({ revision }) => revision === version.revision);
  return {
    title: HISTORY_WORDS.title, lines: [HISTORY_WORDS.about, ...(moved === null ? [] : [moved])], entries,
    ends: list === null || list.before !== null ? null : list.entries.length > 0 ? HISTORY_WORDS.begins[list.begins] : list.begins === "when-first-sent" ? HISTORY_WORDS.notSentYet : HISTORY_WORDS.none,
    moreWords: moreOf === null || isAtWork ? null : sitting === null ? HISTORY_WORDS.more : HISTORY_WORDS.moreSaves,
    version: version === null ? null : shownVersion(version, looked === undefined ? null : lineOf(looked), state, record, look, current, wallNow),
    working: !isAtWork ? null : ask !== null && ask.tries > 1 ? HISTORY_WORDS.tryingAgain : HISTORY_WORDS.working[ask?.what ?? "bring-back"],
    problem: trouble === null ? null : problemOf(trouble, state.online, claimsNothingStands(look)),
    againWords: ask === null && !isBack && (list === null || (trouble !== null && "what" in trouble && trouble.what !== "bring-back")) ? HISTORY_WORDS.again : null,
    closeWords: HISTORY_WORDS.close, actions: trouble?.why === "signed-out" ? actionsFor(["sign-in"], state) : [],
  };
}

function shownLine(entry: PlanHistoryEntry, record: BridgeRecordV1, current: number | null, wallNow: number, isOfSeveral: boolean): HistoryLine {
  const { revision, startedAt, savedAt, sentAt, sentVersion, approvedAt, broughtBack, missingBefore, acts } = entry;
  const [[, from], [day, to]] = [dayAndTime(startedAt, wallNow), dayAndTime(savedAt, wallNow)];
  return {
    revision, when: HISTORY_WORDS.sitting(day, from, to), who: whoSaved(entry, record), holds: whatStood(entry),
    marks: [
      ...(revision === current ? [HISTORY_WORDS.now] : []),
      ...(broughtBack === null ? [] : [HISTORY_WORDS.broughtBack(broughtBack.savedAt === null ? null : whenOf(broughtBack.savedAt, wallNow))]),
      ...(sentAt === null ? [] : [HISTORY_WORDS.sent(venueOf(record), whenOf(sentAt, wallNow), sentVersion)]),
      ...(approvedAt === null ? [] : [HISTORY_WORDS.approved(whenOf(approvedAt, wallNow))]),
      ...(acts.length === 0 ? [] : [HISTORY_WORDS.acts(acts, isOfSeveral)]),
    ],
    gap: missingBefore ? HISTORY_WORDS.gap : null, savesWords: null, saves: null,
  };
}

/** A client reads the venue's name in place of whoever it was there, as at every other place. */
function whoSaved({ by }: PlanHistoryEntry, record: BridgeRecordV1): string {
  const { reader } = record.about;
  if (by.name !== null) return by.name;
  if (by.who === "venue") return reader === "venue" || reader === "platform" ? HISTORY_WORDS.who.colleague : record.about.venue.name ?? HISTORY_WORDS.who.venue;
  return HISTORY_WORDS.who[by.who];
}

function whatStood({ pieces, tables, chairs, plannedGuests }: Pick<PlanHistoryEntry, "pieces" | "tables" | "chairs" | "plannedGuests">): string {
  const others = pieces - tables - chairs;
  const parts = [
    ...(tables > 0 ? [HISTORY_WORDS.tables(tables)] : []), ...(chairs > 0 ? [HISTORY_WORDS.chairs(chairs)] : []),
    ...(others <= 0 ? [] : [tables + chairs > 0 ? HISTORY_WORDS.others(others) : HISTORY_WORDS.pieces(others)]),
  ];
  return [parts.length === 0 ? HISTORY_WORDS.empty : listed(parts), ...(plannedGuests === null ? [] : [HISTORY_WORDS.guests(plannedGuests)])].join(", ");
}

function shownVersion(version: LookedAt, line: HistoryLine | null, state: BridgeState, record: BridgeRecordV1, look: HistoryState, current: number | null, wallNow: number): HistoryVersion {
  const { revision, room, savedAt, notesThatGo } = version;
  const [day, time] = dayAndTime(savedAt, wallNow);
  const isNow = revision === current;
  const over = canTakeThePlaceOf(state);
  // Its notes were counted for the version that stands there: for an older one they are counted again first (bridge.ts).
  const mayTakeIt = over !== null && over === version.over && revision !== over;
  // Why it cannot be brought back, or what goes and what stays if it is.
  const isBringing = look.isBack || look.ask?.what === "bring-back";
  const stands = isNow ? [HISTORY_WORDS.isNow] : look.trouble?.why === "changed" ? []
    : mayTakeIt || isBringing ? [...(notesThatGo > 0 ? [HISTORY_WORDS.notesGo(notesThatGo)] : []), HISTORY_WORDS.stays(notesThatGo > 0)]
      : over === null ? [whyNot(state, record)] : revision === over ? [HISTORY_WORDS.isHere] : version.over > over ? [HISTORY_WORDS.moved] : [];
  return {
    revision, title: HISTORY_WORDS.sitting(day, time, time), room,
    lines: [...(line === null ? [] : [`${line.who}: ${line.holds}`, ...line.marks.filter((mark) => mark !== HISTORY_WORDS.now)]), ...stands],
    backWords: HISTORY_WORDS.back, bringWords: isNow || !mayTakeIt || look.ask !== null || look.isBack ? null : HISTORY_WORDS.bring, bringAsks: HISTORY_WORDS.bringAsks(notesThatGo),
  };
}

/** Why no version can take the place of what is on screen. */
function whyNot(state: BridgeState, record: BridgeRecordV1): string {
  // To the venue it is not said that the plan is with the venue, nor to take a client's back.
  if (offered(state).includes("withdraw") && record.about.reader !== "venue") return HISTORY_WORDS.withdrawFirst(venueOf(record));
  if (state.readOnly !== null) return state.readOnly === "approved" ? HISTORY_WORDS.whenApproved : HISTORY_WORDS.onlyLooked;
  const moved = movedOf(state);
  if (moved !== null) return moved;
  if (state.reload !== null) return HISTORY_WORDS.loadFirst;
  if (isUnderWay(state.send)) return HISTORY_WORDS.onItsWay;
  return hasUnsent(state) ? HISTORY_WORDS.unsent : HISTORY_WORDS.notNow;
}

/** Whether the words for it say that nothing was brought back: never while an asking before it may have been carried out. */
export const claimsNothingStands = ({ trouble, unsure }: HistoryState): boolean => unsure === null && trouble !== null && ["offline", "changed", "locked", "not-open", "held-note", "unfit", "refused"].includes(trouble.why);

function problemOf(trouble: HistoryTrouble, online: boolean, isSure: boolean): string {
  switch (trouble.why) {
    case "offline": return isSure ? HISTORY_WORDS.offline : HISTORY_WORDS.offlineStill;
    case "no-answer":
      if (trouble.what === "bring-back") return HISTORY_WORDS.noAnswer;
      if (trouble.what === "version") return online ? HISTORY_WORDS.versionNotRead : HISTORY_WORDS.versionOffline;
      return online ? HISTORY_WORDS.notRead : HISTORY_WORDS.noConnection;
    case "busy": return HISTORY_WORDS.busy(trouble.seconds);
    case "changed": return isSure ? HISTORY_WORDS.changed : HISTORY_WORDS.moved;
    case "locked": return isSure ? HISTORY_WORDS.locked : HISTORY_WORDS.lockedNow;
    case "not-open": return isSure ? HISTORY_WORDS.notOpen : HISTORY_WORDS.notOpenNow;
    case "held-note": return isSure ? HISTORY_WORDS.heldNote : HISTORY_WORDS.heldNoteNow;
    case "unfit": return isSure ? HISTORY_WORDS.unfit : HISTORY_WORDS.unfitNow;
    case "refused": return isSure ? HISTORY_WORDS.refused : HISTORY_WORDS.refusedNow;
    case "unreadable": return HISTORY_WORDS.unreadable;
    case "not-there": return HISTORY_WORDS.notThere;
    case "goes-by-another": return HISTORY_WORDS.goesByAnother;
    case "signed-out": return HISTORY_WORDS.signedOut;
    case "not-theirs": return HISTORY_WORDS.notTheirs;
  }
}
