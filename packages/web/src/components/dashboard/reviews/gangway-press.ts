import { ConfigurationReviewStatusSchema, GANGWAY_REFUSALS, ReviewGangwaysSchema, type GangwayDecision, type GangwayPlace, type ReviewGangways } from "@omnitwin/types";
import { z } from "zod";
import { ApiError } from "../../../api/client.js";

// ---------------------------------------------------------------------------
// What a press on a tight gangway came to, and how that is said (T-1164).
// ---------------------------------------------------------------------------

/** What one press decides: a gangway with every place of it that it is about, or a single place. */
export interface GangwayTarget {
  /** The side of the room, or the place's own id. */
  readonly key: string;
  /** "the window wall", or "1b, 0.72 m on the window wall". */
  readonly name: string;
  readonly places: readonly GangwayPlace[];
}

/** A press as it was sent. */
export interface GangwayPress {
  readonly key: string;
  readonly places: readonly { readonly id: string; readonly seen: string | null }[];
}

/** What a reading says of a press that had no answer. */
export type GangwayPressFound = "there" | "not there" | "untold";

/**
 * On record, the places have the key of the press. Where every one of them
 * still has the decision that the press was made over, it is not on record.
 * With a newer decision there, or a place gone, a reading cannot say.
 */
export function foundOf(press: GangwayPress, now: ReviewGangways): GangwayPressFound {
  const standing = press.places.map(({ id, seen }) => ({ seen, place: now.places.find((place) => place.id === id) }));
  if (standing.every(({ place }) => place?.decision?.press === press.key)) return "there";
  return standing.every(({ place, seen }) => place !== undefined && (place.decision?.id ?? null) === seen) ? "not there" : "untold";
}

/** The press may still be on its way to the server, so this is said of now alone. */
export const NOT_ON_RECORD = "No answer came, and nothing is saved so far. Press again: it is saved once.";
export const NOBODY_CAN_TELL = "No answer came, so nobody can tell yet whether this was saved. Once the connection is back, this gangway says how it stands. Pressed again unchanged, it is saved once.";
export const UNTOLD = "No answer came, and this gangway was decided on again since, so nobody can tell from here whether your press was saved. What it says now is what holds.";
export const FIRST_IN_DOUBT = "Nobody can tell yet whether your press before it was saved.";

/** Said beside a note that is being written when an earlier press there turns out to be saved. */
export function arrivedAfterAll(decision: GangwayDecision): string {
  return `Your earlier “${GANGWAY_PRESSES[decision].press.replace("…", "")}” has arrived after all and is saved. What you are writing here is not saved yet.`;
}

/** Said when the list becomes another version's while somebody reads it. */
export function versionSentSince(was: number, is: number): string {
  return `Version ${String(is)} was sent while you had version ${String(was)} open. These are the gangways of version ${String(is)}.`;
}

const REVIEW_MOVED: ReadonlySet<string> = new Set(["INVALID_TRANSITION", "SNAPSHOT_CONFLICT"]);
/** Where the review stands now, as such a refusal says it. */
const MovedToSchema = z.object({ currentStatus: ConfigurationReviewStatusSchema });

/** Whether the layout itself is not what the page showed: sent again, decided, taken back or gone. */
export function layoutMovedOn(failure: unknown): boolean {
  return failure instanceof ApiError && ((failure.status === 409 && REVIEW_MOVED.has(failure.code)) || failure.status === 404);
}

/**
 * Said of a press on a layout that moved on meanwhile. It is read again where its review is open, `readAgain`, and there is
 * something to look over where the review is still to be decided: after a newer version, and not after a colleague's answer.
 */
export function movedOnWords(failure: unknown, readAgain: boolean): string {
  const now = failure instanceof ApiError ? MovedToSchema.safeParse(failure.body) : null;
  const toDecide = failure instanceof ApiError && (now?.success === true ? now.data.currentStatus === "submitted" || now.data.currentStatus === "under_review" : failure.code === "SNAPSHOT_CONFLICT");
  const then = readAgain ? ` It is being read again${toDecide ? ": look it over before you decide" : ""}.` : toDecide ? " Look it over before you decide." : "";
  return `This layout changed while it was open here, so nothing was saved.${then}`;
}

/** The gangways as they stand, where a refusal hands them on. */
export function gangwaysIn(failure: unknown): ReviewGangways | null {
  if (!(failure instanceof ApiError)) return null;
  const read = ReviewGangwaysSchema.safeParse(failure.details);
  return read.success ? read.data : null;
}

/** Why a press was refused, and that nothing came of it. */
export function gangwayPressRefused(failure: unknown): string {
  if (!(failure instanceof ApiError)) return "Venviewer could not do that, so nothing was saved. Try again in a moment.";
  // The server's own sentence names who decided, or what is wrong.
  if (failure.code === GANGWAY_REFUSALS.decidedSince || failure.code === GANGWAY_REFUSALS.noSuchPlace || failure.code === GANGWAY_REFUSALS.keyReused) return failure.message;
  if (failure.code === "RETRY") return "Another change was being recorded at the same moment, so nothing was saved. Press it again.";
  if (failure.status === 401) return "Your sign-in has expired, so nothing was saved. Sign in again in another tab, then press again.";
  if (failure.status === 403) return "Your account may not decide on gangways, so nothing was saved.";
  if (failure.status === 429) return "Too much was asked of Venviewer in a short time, so nothing was saved. Wait a minute, then press again.";
  if (failure.status === 503) return "Venviewer could not check your sign-in just now, so nothing was saved. Wait a minute, then press again.";
  return "Venviewer could not take that as it is, so nothing was saved.";
}

/** The words of a press where `rest` other places of its gangway wait and the rest are decided: "Accept the other 2". */
export function aboutTheOthers(words: string, rest: number): string {
  if (rest === 0) return words;
  const others = rest === 1 ? "the other one" : `the other ${String(rest)}`;
  return / it\b/u.test(words) ? words.replace(/\bit\b/u, others) : words.replace("change", `change to ${others}`);
}

/** The three presses, for a whole gangway or one place. */
export const GANGWAY_PRESSES: Readonly<Record<GangwayDecision, { readonly press: string; readonly saving: string; readonly noteLabel: string; readonly save: string }>> = {
  approved: { press: "Accept it", saving: "Accepting…", noteLabel: "A note for the setup sheet", save: "Save the note" },
  "adjustment-requested": { press: "Ask for a change…", saving: "Saving…", noteLabel: "What needs to change", save: "Ask for this change" },
  denied: { press: "Refuse it…", saving: "Saving…", noteLabel: "Why it is refused", save: "Refuse it" },
};
