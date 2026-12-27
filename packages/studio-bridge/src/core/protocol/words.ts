import type { ActionId, OutcomeCode, OutcomeKind, ReadOnlyReason } from "../../ports/studio-surface.js";
import type { SetAsideWhy } from "../records/types.js";

// ---------------------------------------------------------------------------
// Every sentence the bridge says, in one table (contract 4.5, 5.1 and 5.3).
//
// Studio prints them as they are and writes none of its own. A sentence says
// what is known, and what the person can do; none says that something is saved
// or kept before the server or the device has said so.
// ---------------------------------------------------------------------------

const pieces = (count: number): string => `${count.toLocaleString("en-GB")} ${count === 1 ? "piece" : "pieces"}`;
/** On one line, and of a long note as much as shows which it is. */
function quoted(text: string): string {
  const letters = Array.from(text.trim().replace(/\s+/gu, " "));
  return `“${letters.length > 100 ? `${letters.slice(0, 99).join("")}…` : letters.join("")}”`;
}
const kilobytes = (bytes: number): string => Math.ceil(bytes / 1024).toLocaleString("en-GB");

export const STATE_WORDS = {
  opening: "Opening",
  saved: "Saved",
  saving: "Saving",
  offline: "Offline: kept on this device",
  notSaved: "Not saved: kept on this device",
  /** For what the person can put right where they are looking. */
  notSavedYet: "Not saved",
  paused: "Saving is paused for a moment. Kept on this device.",
  changed: "Changed elsewhere",
} as const;

/** The same words for work that only this tab holds. Never "on this device" then (5.1), nor that nothing is lost: it goes with the tab. */
export function inThisTab(words: string): string {
  return words.replaceAll("on this device", "in this tab").replace(" Nothing is lost.", "").replace(/^Not saved$/u, "Not saved: kept in this tab");
}

export const REASON_WORDS = {
  signedOut: "Your sign-in has ended. Changes save when you sign in.",
  signedOutChoosing: "Your sign-in has ended. Sign in to choose.",
  noAccess: "You can no longer change this plan.",
  gone: "This plan is no longer on Venviewer.",
  signInOrNotFound: "This plan was not found. If it is saved to an account, sign in to save these changes.",
  /** The same with nothing unsent. */
  signInToOpen: "This plan was not found. If it is saved to an account, sign in to open it.",
  savingNotOpen: "Changes stay on this device",
  tooManyPieces: (count: number, limit: number) =>
    `This plan has ${pieces(count)}. Venviewer keeps up to ${limit.toLocaleString("en-GB")}. Remove ${(count - limit).toLocaleString("en-GB")} to save.`,
  tooLarge: (bytes: number, limit: number, byLink: boolean) =>
    `This plan is too large to save from here: ${kilobytes(bytes)} KB, and Venviewer takes up to ${kilobytes(limit)} KB${byLink ? " from a plan opened by its link" : ""}.`,
  outside: (count: number) => (count === 1
    ? "1 piece is outside the room as Venviewer has it. Move it in to save."
    : `${count === 0 ? "Some pieces" : pieces(count)} are outside the room as Venviewer has it. Move them in to save.`),
  held: "A piece with a note that cannot be shown here was removed. Put it back to save.",
  noteThere: "The other version has a note that cannot be shown here, and yours would take its place. Show the other version to go on.",
  document: "This plan could not be saved as it is. Nothing is lost.",
  fault: "This device's records of the plan are missing or cannot be read. Reload to open the plan again.",
  wordsRemoved: "Words were removed from this plan for privacy. Reload to remove them here. Your changes stay.",
  /** Work that only this tab holds goes with a reload, and the words cannot leave it while the page is open. */
  wordsRemovedInTab: "Words were removed from this plan for privacy, and this tab still has them. Nothing more is saved from here, and a reload loses your changes.",
  wordsInDoubt: (count: number, named: readonly string[], more: number) => `Words on ${pieces(count)} may have been removed from this plan for privacy: ${named.map(quoted).join(", ")}${more === 0 ? "" : ` and ${more.toLocaleString("en-GB")} more`}. Do they stay?`,
  answerFirst: "The plan can be changed again once you have answered.",
  earlierPlanner: "This device holds changes made in the earlier planner. Once this plan is saved here, they can no longer be saved there.",
  notFurnished: "This room opens in the earlier planner.",
  newerDocument: "Reload to continue",
} as const;

export const CHANGED_WORDS = {
  by: (who: string | null, when: string | null) => `${who === null ? "The plan was changed" : `${who} changed the plan`}${when === null ? " elsewhere" : ` at ${when}`}.`,
  /** Beside the line above it, which names the newest: two changes can fall within one minute, and this tells them apart. */
  further: (count: number) => `${count.toLocaleString("en-GB")} versions have been saved since the one you changed.`,
  asked: "Your changes are kept on this device. Nothing is saved until you choose.",
  /** Opened by "Open that work", over the version it was made from. */
  fromNobody: "This work was made here with nobody signed in. Nothing is saved until you choose.",
  /** The same while saving is closed, and there is nothing yet to keep it with. */
  madeByNobody: "This work was made here with nobody signed in.",
  sent: {
    sent: "This plan was sent to the venue, so it cannot be changed now.",
    "in-review": "The venue is reviewing this plan, so it cannot be changed now.",
    approved: "This plan is approved, so it cannot be changed now.",
    archived: "This plan is archived, so it cannot be changed now.",
    snapshot: "This is the version that was sent, so it cannot be changed.",
  },
  since: "Your changes since then are kept on this device.",
  wordsFirst: "Your changes are kept on this device. Words were removed from this plan for privacy. Reload to remove them here, and then choose.",
} as const;

export const NOTICE_WORDS = {
  restored: (when: string | null) => (when === null ? "Restored changes on this device." : `Restored changes from ${when} on this device.`),
  notChecked: (when: string) => `Not checked against Venviewer since ${when}.`,
  broughtIn: "The newer saved version is open.",
  loadedAgain: "This plan was loaded again.",
  wordsChanged: (count: number) => `Words were removed from ${pieces(count)} for privacy.`,
  wordsNotRemoved: "The words could not be taken out on this device. Nothing was changed.",
  mineNotKept: "Your version could not be kept on this device, so nothing was replaced.",
  theirsNotKept: "The other version could not be kept on this device. Press Keep mine again to go on without it.",
  changedMeanwhile: "Something was changed here meanwhile, so nothing was replaced.",
  otherNotTaken: "This device could not take the other version, so nothing was replaced.",
  tenKept: "Ten versions are kept on this device already.",
  savedVersionUnread: "The saved version could not be read. Nothing was changed.",
  notWithdrawn: "The plan was not withdrawn. Nothing was changed.",
  withdrawnUnknown: "No answer came, so it is not known whether the plan was withdrawn.",
  notMade: "The new plan was not made. Your work is kept on this device.",
  tooManyMade: (after: string) => `The new plan was not made, because too many were asked for from this network. Try again after ${after}. Your work is kept on this device.`,
  madeUnknown: "It is not known whether the new plan was made. Your work is kept on this device.",
  notRestored: "That version could not be brought back. Nothing was replaced.",
  notBrought: "That work could not be opened here. It is still on this device, and nothing was replaced.",
} as const;

export const ASIDE_WORDS: Readonly<Record<SetAsideWhy, (from: string, until: string) => string>> = {
  mine: (from, until) => `Your version from ${from} is kept on this device until ${until}.`,
  "open-saved-version": (from, until) => `Your version from ${from} is kept on this device until ${until}.`,
  nobodys: (from, until) => `Work made here with nobody signed in, set aside at ${from}, is kept on this device until ${until}.`,
  theirs: (from, until) => `The other version, set aside at ${from}, is kept on this device until ${until}.`,
  "own-last-save": (from, until) => `Your last saved version, set aside at ${from}, is kept on this device until ${until}.`,
  unreadable: (from, until) => `A copy that could not be read, set aside at ${from}, is kept on this device until ${until}.`,
};

export const RELOAD_WORDS = {
  newer: "A newer version is ready. Reload to open it.",
  opened: "This plan can be changed again. Reload to change it.",
  held: "Reload to continue.",
  notes: "This plan has notes that can be shown to you now. Reload to show them.",
  removed: "Words were removed from this plan for privacy. Reload to open it without them.",
} as const;

export const READ_ONLY_WORDS: Readonly<Record<ReadOnlyReason, string>> = {
  sent: "View only: sent to the venue",
  "in-review": "View only: in review",
  approved: "View only: approved",
  archived: "View only: archived",
  snapshot: "View only: the version that was sent",
  "saving-not-open": "View only: saving is not open yet",
  "refused-layout": "View only: this plan cannot be shown exactly",
  "newer-document": "View only",
  "too-many-pieces": "View only: this plan has too many pieces",
  "older-table-numbers": "View only: this plan's tables would be numbered differently",
  "words-in-doubt": "View only until you have answered",
};
export const tooManyToChange = (count: number, limit: number): string => `View only: this plan has ${pieces(count)}. Venviewer keeps up to ${limit.toLocaleString("en-GB")}.`;

export const ACTION_WORDS: Readonly<Record<ActionId, string>> = {
  mine: "Keep mine",
  theirs: "Show the other version",
  restore: "Restore",
  "open-saved-version": "Open the saved version",
  reload: "Reload",
  retry: "Try again",
  "sign-in": "Sign in",
  "open-without-sign-in": "Open without signing in",
  "keep-as-new-plan": "Keep it as a new plan",
  "withdraw-and-keep": "Withdraw and keep my changes",
  "show-sent-plan": "Show the sent plan",
  "words-stay": "They stay",
  "words-go": "Take them out",
  "open-device-draft": "Open the draft on this device",
  "open-earlier-planner": "Open the earlier planner",
  "continue-here": "Continue here",
  "bring-along": "Open that work",
};
/** Which version comes back is said on the control itself. */
export const RESTORE_WORDS: Readonly<Record<SetAsideWhy, string>> = {
  mine: "Restore your version", "open-saved-version": "Restore your version", theirs: "Restore the other version",
  nobodys: "Restore that work",
  "own-last-save": "Restore your last saved version", unreadable: "Restore",
};

/** What the page says when it opens, or cannot. `said` is the server's own sentence for a sign-in it refused. */
export function outcomeWords(kind: OutcomeKind, code: OutcomeCode, said: string | null, count: number): string {
  switch (kind) {
    case "plan":
    case "empty": return "";
    case "refused": return count === 0 ? "This plan cannot be shown exactly." : `This plan cannot be shown exactly: ${pieces(count)}.`;
    case "newer": return "Reload to continue";
    case "other-planner": return REASON_WORDS.notFurnished;
    case "no-access": return code === "sign-in" ? said ?? "Your sign-in has ended. Sign in again, or open this without signing in." : "This plan is not open to your account.";
    case "not-found": return code === "not-found" ? "This plan was not found." : "This plan was not found. If it is saved to an account, sign in to open it.";
    case "unreachable":
      if (code === "device") return "This device could not keep the plan, so it was not opened.";
      if (code === "sign-in-unchecked") return "Your sign-in could not be checked just now. Try again in a moment, or open this without signing in.";
      if (code === "too-many") return "The plan could not be opened just now, because too many were opened from this network. Try again in a minute.";
      return code === "offline" ? "The plan could not be opened, because there is no connection." : "The plan could not be opened, because Venviewer did not answer.";
  }
}

export const STANDING_WORDS = {
  earlierPlanner: "This device holds changes made in the earlier planner",
  /** It may be the reader's own, or, on a computer that others use too, somebody else's: only they can say. */
  signedOut: "This device holds work on this plan from when nobody was signed in",
} as const;

/** A moment as a person says it: a time today, a day and a time this week, and a date past that. */
export function moment(iso: string, wallNow: number): string {
  const then = new Date(iso);
  const time = then.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const days = Math.abs(wallNow - then.getTime()) / 86_400_000;
  if (days < 1 && then.getDate() === new Date(wallNow).getDate()) return time;
  return `${then.toLocaleDateString("en-GB", days < 6 ? { weekday: "long" } : { day: "numeric", month: "long" })} ${time}`;
}
export const day = (iso: string): string => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
