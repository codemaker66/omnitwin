import { PLAN_VIEW_LINK_LIMIT, type PlanViewLink } from "@omnitwin/types";
import type { SharedLink, Sharing, SharingAddress, SharingPaper, SharingSheet } from "../../ports/studio-surface.js";
import type { BridgeRecordV1 } from "../records/types.js";
import { offered } from "./offered.js";
import type { MadePaper, PaperState, PaperTrouble } from "./paper.js";
import { hasUnsent, isClosed, isOwed, isWithheld } from "./phase.js";
import { isRefused, type ShareState, type ShareTrouble } from "./sharing.js";
import type { BridgeState } from "./state.js";
import { actionsFor } from "./status.js";
import { ADDRESS_WORDS, PAPER_WORDS, SHARE_WORDS, whenOf, whenThere } from "./words.js";

// ---------------------------------------------------------------------------
// The button and the sheet of "Share this plan", from what is known (contract
// 6.5). Like the status it decides nothing.
// ---------------------------------------------------------------------------

/** What the platform calls a plan that nobody has given a name. */
const UNNAMED = "Untitled Layout";

/** As the plan was last read, and only for somebody who is still given it. */
export const mayShare = (state: BridgeState): boolean => state.started && !state.ended && state.record !== null && state.record.about.canShare && !isWithheld(state);

/** What the page itself is asked for: a link's whole address, of its secret part; the plan's own; and whether this device can send the file on. */
export interface SheetPage { addressOf(token: string): string; readonly planAt: (ref: string) => string; canSend(file: MadePaper): boolean }

export function sharingOf(state: BridgeState, share: ShareState, paper: PaperState, page: SheetPage, wallNow: number): Sharing {
  const { record } = state;
  const may = mayShare(state);
  if (record === null || !state.started) return { button: null, sheet: null };
  const isOffered = may && !isRefused(share);
  return { button: isOffered ? SHARE_WORDS.button : null, sheet: !share.isOpen ? null : isOffered ? sheetOf(state, record, share, paper, page, wallNow) : overOf(state) };
}

/** They may not share it any more, or nobody can say who they are. What they were shown of its links goes with that. */
function overOf(state: BridgeState): SharingSheet {
  const isSignedOut = state.personGone || state.stopped?.cause === "signed-out";
  return {
    title: SHARE_WORDS.title, lines: [], links: null, working: null, news: null, problem: isSignedOut ? SHARE_WORDS.signedOut : SHARE_WORDS.notTheirs,
    makeWords: null, againWords: null, paper: null, address: null, closeWords: SHARE_WORDS.close, actions: actionsFor(offered(state).filter((id) => id === "sign-in"), state),
  };
}

function sheetOf(state: BridgeState, record: BridgeRecordV1, share: ShareState, paper: PaperState, page: SheetPage, wallNow: number): SharingSheet {
  const { links, tokens, ask, trouble, done, roomInUse } = share;
  const { name, reader } = record.about;
  // A list that is read once more behind what stands there is nothing to wait for.
  const isAtWork = ask !== null && (ask.what !== "read" || links === null);
  const isPressed = ask !== null && ask.what !== "read";
  const isFull = links !== null && links.length >= PLAN_VIEW_LINK_LIMIT;
  // Why no link can be made now, whoever presses.
  const stands = !roomInUse ? (links === null || links.length === 0 ? SHARE_WORDS.roomGone : SHARE_WORDS.roomAway) : isFull ? SHARE_WORDS.full(PLAN_VIEW_LINK_LIMIT) : null;
  // "Press again" is no word for a sheet with nothing to press.
  const isOvertaken = trouble === null || (stands !== null && isOfMaking(trouble));
  const problem = !isOvertaken ? problemOf(trouble, state.online) : isPressed ? null : stands;
  // They have read what a link shows, and it is this one that they are to copy now.
  const hasItHere = links?.some(({ id }) => tokens[id] !== undefined) ?? false;
  return {
    title: SHARE_WORDS.title,
    lines: [
      ...(hasItHere ? [] : [SHARE_WORDS.shows(name === UNNAMED ? null : name), reader === "maker" ? SHARE_WORDS.lastsPastTheClaim : SHARE_WORDS.lasts]),
      ...(hasUnsent(state) ? [SHARE_WORDS.unsent] : []),
    ],
    links: links?.map((link) => shownLink(link, tokens[link.id], reader === "maker" && link.outlivesClaim === false, isPressed, page, wallNow)) ?? null,
    working: !isAtWork ? null : ask.tries > 1 ? SHARE_WORDS.tryingAgain : SHARE_WORDS.working[ask.what],
    // One thing at a time: what stands in the way is more than what went well.
    news: done === null || problem !== null ? null : done.what === "stopped" && done.made !== null ? SHARE_WORDS.done.stoppedOne(whenOf(done.made, wallNow)) : SHARE_WORDS.done[done.what],
    problem,
    makeWords: isPressed || stands !== null ? null : links === null || links.length === 0 ? SHARE_WORDS.make : SHARE_WORDS.makeAnother,
    againWords: (share.isUnread || links === null) && ask === null ? SHARE_WORDS.again : null,
    paper: paperOf(state, record, paper, page, wallNow),
    address: addressOf(record.about, page.planAt),
    closeWords: SHARE_WORDS.close,
    actions: trouble?.why === "signed-out" || paper.trouble?.why === "signed-out" ? actionsFor(["sign-in"], state) : [],
  };
}

/** What the page knows of the plan that a paper says too, beside where each piece stands: its name, and whether the venue has approved it. */
export const knownOf = ({ record, reload }: BridgeState): string => JSON.stringify([record?.about.name, record?.about.reviewStatus, record?.base?.removals, reload === "removed"]);

function paperOf(state: BridgeState, record: BridgeRecordV1, { ask, waitsFor, file, trouble }: PaperState, page: SheetPage, wallNow: number): SharingPaper {
  const isMaking = ask !== null || waitsFor !== null;
  const revision = record.base?.revision ?? 0;
  // One that shows less than they see, or an earlier version than the page knows of, is not handed out as the plan.
  const isOld = file !== null && (file.revision < Math.max(revision, record.about.revision) || file.knows !== knownOf(state) || isOwed(state));
  const shown = file === null || isOld ? null : file;
  return {
    title: PAPER_WORDS.title, line: PAPER_WORDS.holds,
    working: !isMaking ? null : waitsFor === "the-save" ? PAPER_WORDS.waiting : (ask?.tries ?? 1) > 1 ? SHARE_WORDS.tryingAgain : PAPER_WORDS.working,
    problem: isOld ? PAPER_WORDS.changed : trouble === null ? null : paperProblem(trouble, state),
    file: shown === null ? null : {
      name: shown.name, words: (shown.revision > revision ? PAPER_WORDS.isNewer : PAPER_WORDS.shows)(whenThere(shown.savedAt, wallNow, shown.timezone)),
      saveWords: PAPER_WORDS.save, sendWords: page.canSend(shown) ? PAPER_WORDS.send : null,
    },
    makeWords: isMaking || shown !== null ? null : isOld || trouble?.why === "changed" ? PAPER_WORDS.again : PAPER_WORDS.make,
  };
}

/** Null where what it says is over. */
function paperProblem(trouble: PaperTrouble, state: BridgeState): string | null {
  switch (trouble.why) {
    case "offline": return state.online ? null : PAPER_WORDS.offline;
    case "no-answer": return PAPER_WORDS.noAnswer;
    case "unsaved": return !isOwed(state) ? null : isClosed(state) || state.stopped !== null ? PAPER_WORDS.held : PAPER_WORDS.unsaved;
    case "changed": return PAPER_WORDS.changed;
    case "room-gone": return PAPER_WORDS.roomGone;
    case "signed-out": return PAPER_WORDS.signedOut;
    case "not-theirs": return PAPER_WORDS.notTheirs;
    case "not-sent": return PAPER_WORDS.notSent;
    case "busy": return SHARE_WORDS.busy(trouble.seconds);
  }
}

const WHOSE = { preview: ADDRESS_WORDS.nobodys, owned: ADDRESS_WORDS.owned, venue: ADDRESS_WORDS.venues } as const;

/** The plan itself. One that was begun in an account has no short code, and its address is to be copied and not typed. */
export function addressOf(about: Pick<BridgeRecordV1["about"], "id" | "code" | "class">, planAt: (ref: string) => string): SharingAddress {
  const whole = planAt(about.code ?? about.id);
  return {
    title: ADDRESS_WORDS.title, first: about.class === "preview" ? ADDRESS_WORDS.nobodysFirst : null, line: WHOSE[about.class],
    words: whole.replace(/^https?:\/\//u, ""), whole, copyWords: ADDRESS_WORDS.copy,
  };
}

function shownLink({ id, createdAt, expiresAt, timezone }: PlanViewLink, token: string | undefined, endsAtTheClaim: boolean, isPressed: boolean, page: SheetPage, wallNow: number): SharedLink {
  const until = lastDay(expiresAt, timezone);
  return {
    id, address: token === undefined ? null : page.addressOf(token),
    words: token === undefined ? SHARE_WORDS.elsewhere(whenOf(createdAt, wallNow), until, endsAtTheClaim) : SHARE_WORDS.made(whenOf(createdAt, wallNow), until),
    copyWords: token === undefined ? null : SHARE_WORDS.copyNow,
    stopWords: isPressed ? null : SHARE_WORDS.stop, stopAsks: SHARE_WORDS.stopAsks,
  };
}

/** By the venue's own clock, so that whoever makes a link reads the same day as the person they send it to. */
function lastDay(iso: string, timeZone: string | undefined): string {
  const said = (zone: string | undefined): string => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(zone === undefined ? {} : { timeZone: zone }) });
  try {
    return said(timeZone);
  } catch {
    return said(undefined);
  }
}

/** It is about a link that was to be made. */
const isOfMaking = (trouble: ShareTrouble): boolean => trouble.why === "not-made" || trouble.why === "taken" || trouble.why === "limit" || ("what" in trouble && trouble.what === "make");

function problemOf(trouble: ShareTrouble, online: boolean): string {
  switch (trouble.why) {
    case "offline": return SHARE_WORDS.offline[trouble.what];
    case "no-answer": return trouble.what === "read" && !online ? SHARE_WORDS.offline.read : SHARE_WORDS.noAnswer[trouble.what];
    case "busy": return SHARE_WORDS.busy(trouble.seconds);
    case "limit": return SHARE_WORDS.full(PLAN_VIEW_LINK_LIMIT);
    case "room-gone": return SHARE_WORDS.roomGone;
    case "not-made": return SHARE_WORDS.notMade;
    case "not-stopped": return SHARE_WORDS.notStopped;
    case "taken": return SHARE_WORDS.taken;
    case "signed-out": return SHARE_WORDS.signedOut;
    case "not-theirs": return SHARE_WORDS.notTheirs;
  }
}
