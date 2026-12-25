import type { ChangedPiece, LayoutChangeSummary } from "./layout-change-summary.js";

export type EditorSaveStatus = "idle" | "unsaved" | "saving" | "saved" | "failed" | "offline";

export interface EditorSaveStatusInput {
  readonly isDirty: boolean;
  readonly isSaving: boolean;
  readonly saveError: string | null;
  readonly lastSavedAt: Date | null;
  /** Present only after a configuration has been loaded or created on the server. */
  readonly configId?: string | null;
  readonly isOnline?: boolean;
  /**
   * The save was refused because it would change a note this browser is not
   * shown (the API's 409 NOTE_HELD; lib/guest-plan-notes NOTE_HELD_CODE), and
   * `saveError` is the API's own sentence. The same save meets the same
   * refusal, so this is not "failed", whose words say retry: the layout has
   * unsaved changes, and a surface with room says the sentence
   * (copyForRefusedSave).
   */
  readonly refusedForHeldNote?: boolean;
}

export interface EditorSaveStatusCopy {
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
}

export function deriveEditorSaveStatus(input: EditorSaveStatusInput): EditorSaveStatus {
  if (input.isSaving) return "saving";
  if (input.saveError !== null && input.refusedForHeldNote !== true) return "failed";
  if (input.isOnline === false) return "offline";
  // A refusal still standing is a change not saved, whatever has landed since
  // (a refused clear's notice stands until it is dismissed: ruling R1(b) on #388).
  if (input.isDirty || input.saveError !== null) return "unsaved";
  if (input.lastSavedAt !== null) return "saved";
  if (input.configId !== undefined && input.configId !== null) return "saved";
  return "idle";
}

export function copyForEditorSaveStatus(status: EditorSaveStatus): EditorSaveStatusCopy {
  switch (status) {
    case "saving":
      return {
        label: "Saving…",
        shortLabel: "Saving",
        description: "Saving your latest layout changes.",
      };
    case "failed":
      return {
        label: "Save failed - retry",
        shortLabel: "Retry",
        description: "The last save did not reach the server. Retry before sending the layout.",
      };
    case "offline":
      return {
        label: "Offline - changes local",
        shortLabel: "Offline",
        description: "Network is unavailable. Changes are currently only in this browser session.",
      };
    case "unsaved":
      return {
        label: "Unsaved changes",
        shortLabel: "Unsaved",
        description: "This layout has local changes that have not been saved yet.",
      };
    case "saved":
      return {
        label: "Layout saved",
        shortLabel: "Saved",
        description: "The current layout has been saved.",
      };
    case "idle":
      return {
        label: "Save Layout",
        shortLabel: "Save",
        description: "Save the current layout before sharing it with the events team.",
      };
  }
}

/**
 * The words for a save the API refused and explained itself (409 NOTE_HELD: it
 * would have changed a note this browser is not shown): the API's own
 * sentence as the description, and nothing that says retry. The control is
 * still named for the unsaved layout it saves: named by the refusal, which can
 * say "Reload the page", it was announced as something it does not do, and
 * lost its visible caption from its name (delta review of #388 at 713dc3f1, C4).
 */
export function copyForRefusedSave(refusal: string): EditorSaveStatusCopy {
  const unsaved = copyForEditorSaveStatus("unsaved");
  return { label: unsaved.label, shortLabel: unsaved.shortLabel, description: refusal };
}

// ---------------------------------------------------------------------------
// The slate's honest save machine (T-671 slice 7; spec 6.1, sheet 17): what
// happened and what is safe, in plain words. Saving is automatic, so "Save
// layout" never appears (F-43), and a change made elsewhere is told by who,
// what and when, never by revision number (F-44). Each state says only what
// is true: work is "kept on this device" only when the device holds it.
// ---------------------------------------------------------------------------

/** The venue's own zone when the slate is not told another (the schema's default). */
const DEFAULT_VENUE_TIME_ZONE = "Europe/London";

export interface SlateConflict {
  /** The person who made the newer version, as the venue knows them; null when unknown. */
  readonly changedByName: string | null;
  /** The newer version is this person's own, from another tab. */
  readonly byYou: boolean;
  readonly changedAt: Date | null;
  /** What their version changed against the one this tab started from. */
  readonly theirChange: LayoutChangeSummary | null;
  /** Where the person asked to go ("the Saloon"), which this choice has to come before; null when nothing waits on it. */
  readonly switchWaits?: string | null;
  /** The newer version was saved in Trades Hall Studio, which alone can change the plan now. */
  readonly savedInStudio?: boolean | undefined;
  /** This device holds the person's own version. */
  readonly keptOnDevice?: boolean;
}

export interface SlateSaveInput {
  /** A layout exists on the server (or is being made into one). */
  readonly hasLayout: boolean;
  readonly guest: boolean;
  readonly isSaving: boolean;
  readonly isDirty: boolean;
  /** Pieces that differ from the last saved version right now. */
  readonly pendingChanges: number;
  /** Pieces on their way in the save in flight; null when none is. */
  readonly savingChanges: number | null;
  readonly isOnline: boolean;
  /** The unsaved work is stored on this device, not only in this tab. */
  readonly keptOnDevice: boolean;
  readonly saveError: string | null;
  /**
   * The save was refused because it would change a note this browser is not
   * shown (409 NOTE_HELD), and `saveError` is the API's own sentence. It did
   * reach Venviewer, and trying again meets the same refusal.
   */
  readonly refusedForHeldNote?: boolean;
  /** That refusal is because the plan was last saved in Trades Hall Studio, where it can still be changed. */
  readonly opensInStudio?: boolean;
  /**
   * That refusal is of a note the person cleared after someone else had
   * rewritten it (editor-store noteClearsRefused). Nothing they can do makes
   * it, and its notice stands until they dismiss it (ruling R1(b) on #388).
   */
  readonly refusedClear?: boolean;
  readonly conflict: SlateConflict | null;
  readonly lockReason: "phase-preview" | "in-review" | null;
  readonly lastSavedAt: Date | null;
  /** The venue's IANA zone for the times the slate names. */
  readonly timeZone?: string;
}

export type SlateSaveKind = "saved" | "saving" | "offline" | "not-saved" | "changed-elsewhere" | "draft" | "view-only" | "new";

/** The dot (or indicator) before the words: what kind of news it is. */
export type SlateSaveMark = "saved" | "working" | "offline" | "problem" | "draft" | "none";

export interface SlateAction<Id extends string> {
  readonly id: Id;
  readonly label: string;
}

export interface SlateNotice {
  readonly heading: string;
  readonly body: string;
  readonly actions: readonly SlateAction<"try-again" | "show-theirs" | "keep-mine" | "open-there" | "dismiss">[];
}

export interface SlateSaveState {
  readonly kind: SlateSaveKind;
  /** The first words on the line: "Saved", "Offline", "Not saved". */
  readonly status: string;
  /** What follows the dot: "2 changes", "kept on this device"; null for nothing. */
  readonly detail: string | null;
  readonly mark: SlateSaveMark;
  /** The fuller words on hover ("Saved 21:41"); null when the line says it all. */
  readonly title: string | null;
  /** What the notice under the plane says, and the ways forward; null for none. */
  readonly notice: SlateNotice | null;
  /** Sending waits until the layout on the server is this one. */
  readonly sendWaits: boolean;
  /** One way forward on the line itself. */
  readonly lineAction: SlateAction<"sign-in"> | null;
}

const LOCK_REASONS: Readonly<Record<NonNullable<SlateSaveInput["lockReason"]>, string>> = {
  "phase-preview": "previewing an act's layout",
  "in-review": "sent for approval",
};

function clockTime(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}

function changesWord(count: number): string {
  return count === 1 ? "1 change" : `${String(count)} changes`;
}

/** Where the work waits: on the device only when the device truly holds it. */
function keptWhere(keptOnDevice: boolean): string {
  return keptOnDevice ? "kept on this device" : "kept in this tab";
}

/** Where unsaved work is, as a sentence of a notice. */
function keptSentence(keptOnDevice: boolean): string {
  return keptOnDevice ? "Your changes are kept on this device." : "Your changes are kept in this tab until it closes.";
}

/** What the button beside "Open it there to change it." says. */
export const OPEN_THERE = "Open it there";

/** A save refused because the plan was last saved in Trades Hall Studio: the API's sentence, and where this work is. */
export function savedInStudioLine(refusal: string, keptOnDevice: boolean): string {
  return `${refusal} ${keptSentence(keptOnDevice)}`;
}

/** The API's code for a save the review lock refused. */
export const CONFIG_LOCKED_CODE = "CONFIG_LOCKED";

/**
 * A save the review lock refused, in the planner's own words: the API's name
 * its states. A layout is locked only by having been sent, and what is said
 * here is as true of one approved or archived since as of one still waiting.
 */
export function lockedLayoutLine(keptOnDevice: boolean): string {
  return `This layout has gone to the venue and is locked, so the changes on this screen are not saved. ${keptSentence(keptOnDevice)} To change the layout, ask the venue.`;
}

function state(partial: Partial<SlateSaveState> & Pick<SlateSaveState, "kind" | "status" | "mark">): SlateSaveState {
  return { detail: null, title: null, notice: null, sendWaits: false, lineAction: null, ...partial };
}

/**
 * What each choice does, whoever made the newer version. No screen opens an
 * earlier version, so neither is said to be kept; and the way back from
 * looking lasts as long as the layout is open on this page (editor-store
 * SetAsideVersion), which is said before the press.
 */
const LOOK_AT_THEIRS = "Look at that version here if you like: until you leave this layout, Undo brings yours back.";
const LOOK_FIRST = "Look at that version first if you like: until you leave this layout, Undo brings yours back. Keeping yours replaces that version.";
const LOOK_FIRST_BOTH_YOURS = "Look at that version first if you like: until you leave this layout, Undo brings this one back. Keeping this one replaces that version.";

/** The choice a save clash leaves to the person, in the words every chrome uses. */
export function conflictNotice(conflict: SlateConflict, timeZone: string = DEFAULT_VENUE_TIME_ZONE): SlateNotice {
  const at = conflict.changedAt === null ? "" : ` at ${clockTime(conflict.changedAt, timeZone)}`;
  const change = conflict.theirChange === null ? null : describeLayoutChange(conflict.theirChange);
  if (conflict.savedInStudio === true) {
    // No "Keep mine": the API refuses every save of this planner's for such a plan (409 PLAN_FORMAT_NEWER).
    return {
      heading: "This plan was last saved in the new planner.",
      body: `${change === null ? "" : `The newer version ${change}. `}The plan can only be changed there now. ${keptSentence(conflict.keptOnDevice === true)} You can see them only here. ${LOOK_AT_THEIRS}`,
      actions: [{ id: "open-there", label: OPEN_THERE }, { id: "show-theirs", label: "Show the newer version" }],
    };
  }
  if (conflict.byYou) {
    return {
      heading: `You changed this layout in another tab or on another device${at}.`,
      body: change === null ? LOOK_FIRST_BOTH_YOURS : `There you ${change}. ${LOOK_FIRST_BOTH_YOURS}`,
      actions: [{ id: "show-theirs", label: "Show that version" }, { id: "keep-mine", label: "Keep this one" }],
    };
  }
  const name = conflict.changedByName?.trim() ?? "";
  if (name.length === 0) {
    return {
      heading: `This layout was changed elsewhere${at}.`,
      body: change === null ? LOOK_FIRST : `The newer version ${change}. ${LOOK_FIRST}`,
      actions: [{ id: "show-theirs", label: "Show the newer version" }, { id: "keep-mine", label: "Keep mine" }],
    };
  }
  return {
    heading: `${name} changed this layout${at}.`,
    body: change === null ? LOOK_FIRST : `${name} ${change}. ${LOOK_FIRST}`,
    actions: [{ id: "show-theirs", label: `Show ${name}'s version` }, { id: "keep-mine", label: "Keep mine" }],
  };
}

/**
 * The slate's save state, first match wins: view only (nothing can change,
 * whatever else is true), a guest's draft, a change made elsewhere, offline
 * (a failed save while offline is offline, not a failure), a save that did not
 * arrive, saving (queued or in flight), a layout not yet made, saved.
 */
export function slateSaveState(input: SlateSaveInput): SlateSaveState {
  const timeZone = input.timeZone ?? DEFAULT_VENUE_TIME_ZONE;
  if (input.lockReason !== null) {
    return state({ kind: "view-only", status: "View only", detail: LOCK_REASONS[input.lockReason], mark: "none" });
  }
  // A save refused over a note this browser is not shown: the API's sentence,
  // where the work is, and nothing to try again. A guest is told too (their
  // slate otherwise says only Draft), and so is someone whose "Keep mine" was
  // the save refused, above the two versions they still choose between. A
  // refused clear's notice is the person's to put away: Dismiss, as the save
  // notice of today's chrome has.
  const refusal: SlateNotice | null = input.saveError !== null && input.refusedForHeldNote === true
    ? {
        heading: input.saveError,
        body: keptSentence(input.keptOnDevice),
        actions: [
          ...(input.opensInStudio === true ? [{ id: "open-there" as const, label: OPEN_THERE }] : []),
          ...(input.refusedClear === true ? [{ id: "dismiss" as const, label: "Dismiss" }] : []),
        ],
      }
    : null;
  if (input.guest) {
    return state({
      kind: "draft",
      status: "Draft",
      detail: input.keptOnDevice ? keptWhere(true) : input.isDirty ? keptWhere(false) : null,
      mark: "draft",
      // A guest settles other clashes in the planner's own notice; that Studio has the plan now is said here too.
      notice: refusal ?? (input.conflict?.savedInStudio === true ? conflictNotice({ ...input.conflict, keptOnDevice: input.keptOnDevice }, timeZone) : null),
      lineAction: { id: "sign-in", label: "Sign in to keep it" },
    });
  }
  if (input.conflict !== null) {
    const waits = input.conflict.switchWaits ?? null;
    const asked = conflictNotice({ ...input.conflict, keptOnDevice: input.keptOnDevice }, timeZone);
    const choice = waits === null ? asked : { ...asked, body: `Choose a version first, then open ${waits}. ${asked.body}` };
    return state({
      kind: "changed-elsewhere",
      status: "Not saved",
      detail: "changed elsewhere",
      mark: "problem",
      notice: refusal === null ? choice : { ...choice, heading: refusal.heading },
      sendWaits: true,
    });
  }
  if (!input.isOnline) {
    const unsaved = input.isDirty || input.pendingChanges > 0;
    const what = input.pendingChanges > 0 ? changesWord(input.pendingChanges) : "your changes";
    const dropped: SlateNotice = {
      heading: "The connection to Venviewer has dropped.",
      body: "You can keep working. Your changes save as soon as it is back; sending waits until then.",
      actions: [],
    };
    return state({
      kind: "offline",
      status: "Offline",
      // A refusal still standing (a refused clear's notice stays until it is
      // dismissed, ruling R1(b) on #388) is not "everything is saved", and the
      // connection does not put it away (delta review at 33a8e0ad, T11).
      detail: unsaved ? `${what} ${keptWhere(input.keptOnDevice)}` : refusal === null ? "everything is saved" : null,
      mark: "offline",
      // The refusal takes the heading; the connection's sentence leads the body,
      // so "as soon as it is back" still says what "it" is (delta review X7).
      notice: refusal === null
        ? dropped
        : { heading: refusal.heading, body: `${dropped.heading} ${dropped.body}`, actions: refusal.actions },
      sendWaits: true,
    });
  }
  if (input.saveError !== null) {
    return state({
      kind: "not-saved",
      status: "Not saved",
      detail: keptWhere(input.keptOnDevice),
      mark: "problem",
      notice: refusal ?? {
        heading: "The last save did not reach Venviewer.",
        body: keptSentence(input.keptOnDevice),
        actions: [{ id: "try-again", label: "Try again" }],
      },
      sendWaits: true,
    });
  }
  if (input.isSaving || input.isDirty) {
    const count = input.isSaving ? input.savingChanges : input.pendingChanges;
    return state({
      kind: "saving",
      status: "Saving",
      detail: count === null || count <= 0 ? null : changesWord(count),
      mark: "working",
      sendWaits: true,
    });
  }
  if (!input.hasLayout) {
    return state({ kind: "new", status: "New layout", mark: "none" });
  }
  return state({
    kind: "saved",
    status: "Saved",
    mark: "saved",
    title: input.lastSavedAt === null ? null : `Saved ${clockTime(input.lastSavedAt, timeZone)}`,
  });
}

// ---------------------------------------------------------------------------
// Work that outlives the page or the layout it was made in (QoL D-01, D-X3):
// the receipt for work restored from this device, the note left when another
// layout opened before the last changes arrived, and what a switch says when
// it waits for changes that are neither saved nor kept.
// ---------------------------------------------------------------------------

export interface RestoreReceiptInput {
  readonly restored: { readonly changes: number; readonly editedAt: Date };
  readonly isSaving: boolean;
  readonly isDirty: boolean;
  readonly isOnline: boolean;
  readonly keptOnDevice: boolean;
  readonly lastSavedAt: Date | null;
  /** Today, for naming the day the changes were made; the clock's now by default. */
  readonly now?: Date;
  /** The venue's IANA zone for the times the receipt names. */
  readonly timeZone?: string;
}

export interface RestoreReceipt {
  /** "Restored 3 changes you made at 21:41 on this device". */
  readonly lead: string;
  /** "Saving", "Saved 21:42", "Offline · kept on this device". */
  readonly status: string;
  /** The restored work is on its way: the house indicator runs beside it. */
  readonly working: boolean;
}

function venueDayKey(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** "at 21:41", "yesterday at 21:41" or "on Sat 24 Oct at 21:41", in the venue's zone. */
function whenMade(at: Date, now: Date, timeZone: string): string {
  const clock = `at ${clockTime(at, timeZone)}`;
  if (venueDayKey(at, timeZone) === venueDayKey(now, timeZone)) return clock;
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  if (venueDayKey(at, timeZone) === venueDayKey(yesterday, timeZone)) return `yesterday ${clock}`;
  const day = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" }).format(at);
  return `on ${day.replace(",", "")} ${clock}`;
}

/** The receipt for work this device kept, restored as the layout opened. */
export function restoreReceipt(input: RestoreReceiptInput): RestoreReceipt {
  const timeZone = input.timeZone ?? DEFAULT_VENUE_TIME_ZONE;
  const lead = `Restored ${changesWord(input.restored.changes)} you made ${whenMade(input.restored.editedAt, input.now ?? new Date(), timeZone)} on this device`;
  if (input.isSaving || (input.isDirty && input.isOnline)) return { lead, status: "Saving", working: true };
  if (input.isDirty) return { lead, status: `Offline · ${keptWhere(input.keptOnDevice)}`, working: false };
  return {
    lead,
    status: input.lastSavedAt === null ? "Saved" : `Saved ${clockTime(input.lastSavedAt, timeZone)}`,
    working: false,
  };
}

export interface LeftBehindInput {
  readonly roomName: string | null;
  /** The changes are kept on this device; false: lost; null: every one reached the server. */
  readonly kept: boolean | null;
  readonly savesOnReturn: boolean;
  /** Not kept is only what was changed on a newer version; the person's own is on this device. */
  readonly ownVersionKept?: boolean;
  /** A refused clear's sentence, carried from that layout until the person dismisses it (store LeftBehindWork). */
  readonly notRemoved?: string;
}

/** The note left when another layout opened before this one's changes arrived, or over a clear of a note it refused. */
export function leftBehindWords(input: LeftBehindInput): string {
  const changes = leftBehindChanges(input);
  return [changes, input.notRemoved ?? null].filter((said): said is string => said !== null).join(" ");
}

/**
 * A layout left behind as these notes name it, from its room's name: "the
 * Grand Hall layout" (never "the the Saloon layout"). Null without a name.
 */
export function layoutNamed(roomName: string | null): string | null {
  const room = roomName?.trim().replace(/^the\s+/iu, "") ?? "";
  return room.length === 0 ? null : `the ${room} layout`;
}

function leftBehindChanges(input: LeftBehindInput): string | null {
  if (input.kept === null) return null;
  const layout = layoutNamed(input.roomName) ?? "that layout";
  if (input.ownVersionKept === true) {
    return `Your version of ${layout} is kept on this device. What you changed on the newer version did not reach Venviewer, and this browser could not keep it.`;
  }
  if (!input.kept) return `Your changes to ${layout} did not reach Venviewer, and this browser could not keep them.`;
  return input.savesOnReturn
    ? `Your changes to ${layout} are kept on this device and save when you open it again.`
    : `Your changes to ${layout} are kept on this device.`;
}

/** A room or layout switch waiting for changes this device cannot keep. */
export interface HeldLayoutChange {
  readonly heading: string;
  readonly body: string;
  readonly actions: readonly SlateAction<"try-again" | "bring-back" | "leave-anyway">[];
}

/** Why nothing can be saved as things stand: the layout is with the venue, an act's layout is previewed, or the sign-in has ended. */
export type CannotSave = "in-review" | "phase-preview" | "signed-out";

const CANNOT_SAVE: Readonly<Record<CannotSave, string>> = {
  // True of a layout approved since as of one still waiting, as lockedLayoutLine is.
  "in-review": "now that this layout has gone to the venue and is locked",
  "phase-preview": "until you leave the preview",
  "signed-out": "until you sign in",
};

/** What is unsaved as a room or layout switch waits for it. */
export interface UnsavedHere {
  /** The person's own version, set aside for a newer one: on this device all the same, on this page alone, or there is none. */
  readonly ownVersion: "kept" | "here" | null;
  /** How many newer versions, set aside over their own for a newer one still, hold changes of theirs too: on this page alone. */
  readonly onNewerOnes: number;
  /** Something is unsaved in the version that is open. If not, it is all in one set aside, which no save can send. */
  readonly inTheOpenOne: boolean;
  readonly cannotSave: CannotSave | null;
}

/**
 * `destination` as said in a sentence: "the Saloon", "Drinks reception". Everything that waits is named, since going on
 * without it leaves all of it behind; and where more than one version waits, which comes back first is said, since the
 * key brings back one.
 */
export function heldLayoutChange(destination: string, { ownVersion, onNewerOnes, inTheOpenOne, cannotSave }: UnsavedHere): HeldLayoutChange {
  const kept = ownVersion === "kept";
  const own = ownVersion === "here";
  const newer = onNewerOnes + (inTheOpenOne ? 1 : 0);
  const several = newer + (own ? 1 : 0) > 1;
  const them = inTheOpenOne || several;
  const which = onNewerOnes === 0 ? "the newer" : "a newer";
  const heading = ownVersion === null ? "Your changes to this layout have not reached Venviewer yet."
    : kept ? `What you changed on ${newer > 1 ? "newer versions" : `${which} version`} has not reached Venviewer yet.`
      : newer === 0 ? "Your version of this layout has not reached Venviewer yet."
        : `Your version of this layout, and what you changed on ${newer > 1 ? "newer ones" : `${which} one`}, have not reached Venviewer yet.`;
  const where = kept ? `Your version is kept on this device. This browser cannot keep ${several ? "the rest" : "both"}`
    : `This browser cannot keep ${them ? "them" : "it"} on this device`;
  const leave = { id: "leave-anyway" as const, label: `Open ${destination} without ${them ? "them" : "it"}` };
  if (cannotSave !== null) {
    const what = kept ? "what you changed" : them ? "they" : "it";
    return { heading, body: `${where}, and ${what} cannot be saved ${CANNOT_SAVE[cannotSave]}, so ${destination} waits.`, actions: [leave] };
  }
  if (inTheOpenOne) {
    // With a version beneath on this page alone as well, that is still to be chosen once what is open is saved.
    const until = own || onNewerOnes > 0 ? "" : kept ? " until the changes are saved" : " until they are saved";
    return { heading, body: `${where}, so ${destination} waits${until}.`, actions: [{ id: "try-again", label: "Try again" }, leave] };
  }
  const how = several ? `Bring back what you changed last and choose which version goes on. ${own ? "Your own" : "The rest"} can be brought back after that.`
    : `Bring ${kept ? "what you changed" : "it"} back to choose which version goes on.`;
  return { heading, body: `${where}, so ${destination} waits. ${how}`, actions: [{ id: "bring-back", label: "Bring it back" }, leave] };
}

/** A notice the slate gives beside its save state: a switch held for unsaved
 *  work, the note about a layout left behind, or the restore receipt. */
export interface SlateAside {
  readonly heading: string;
  readonly body: string | null;
  readonly actions: readonly SlateAction<"try-again" | "bring-back" | "leave-anyway" | "dismiss-note">[];
  /** Needs the person now (a held switch, lost work): an alert, ahead of the save state's notice. */
  readonly urgent: boolean;
  /**
   * Said as an alert when it shows: every urgent aside, and a refused clear's
   * sentence carried from a layout left behind. That note is created already
   * holding the sentence, and it is the refusal's one lasting voice, so a
   * polite region might never be heard; it still waits for the save state's
   * own notice (delta review of #388 at 7a51b6e4, X2, as U4 for a guest).
   */
  readonly alert: boolean;
}

/** Whether a note about a layout left behind is said as an alert: lost work, or a refused clear's sentence. */
export function leftBehindIsAlert(input: LeftBehindInput): boolean {
  return input.kept === false || input.notRemoved !== undefined;
}

export interface SlateAsideInput {
  /** Where a held switch was going ("the Saloon"), and what it waits for; or null. */
  readonly held: { readonly destination: string } & UnsavedHere | null;
  readonly leftBehind: LeftBehindInput | null;
  readonly restored: RestoreReceiptInput | null;
}

/** First match wins: the held switch, the note about a layout left behind, the receipt. */
export function slateAside(input: SlateAsideInput): SlateAside | null {
  if (input.held !== null) {
    const held = heldLayoutChange(input.held.destination, input.held);
    return { heading: held.heading, body: held.body, actions: held.actions, urgent: true, alert: true };
  }
  if (input.leftBehind !== null) {
    // A refused clear's sentence stands until the person puts it away (ruling R1(b) on #388).
    const actions = input.leftBehind.notRemoved === undefined ? [] : [{ id: "dismiss-note" as const, label: "Dismiss" }];
    return {
      heading: leftBehindWords(input.leftBehind), body: null, actions,
      urgent: input.leftBehind.kept === false, alert: leftBehindIsAlert(input.leftBehind),
    };
  }
  if (input.restored !== null) {
    const receipt = restoreReceipt(input.restored);
    return { heading: receipt.lead, body: receipt.status, actions: [], urgent: false, alert: false };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Someone else's change, as a clause: "moved Tables 3 and 4 and added a
// lectern". Labelled pieces are named by their labels, numbered labels of one
// kind gathered ("Tables 3 and 4"); the rest are counted by noun ("2 tables
// and a chair"). The verbs come in one order: moved, added, removed, changed.
// ---------------------------------------------------------------------------

function joinedWithAnd(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1] ?? ""}`;
}

function plural(noun: string): string {
  if (/(?:s|x|z|ch|sh)$/iu.test(noun)) return `${noun}es`;
  if (/[^aeiou]y$/iu.test(noun)) return `${noun.slice(0, -1)}ies`;
  return `${noun}s`;
}

function withArticle(noun: string): string {
  return /^[aeiou]/iu.test(noun) ? `an ${noun}` : `a ${noun}`;
}

/** "Table 3" → { word: "Table", number: "3" }; null for a label without a trailing number. */
function numberedLabel(label: string): { readonly word: string; readonly number: string } | null {
  const match = /^(.*\S)\s+(\d+[a-z]?)$/iu.exec(label);
  if (match === null) return null;
  const [, word, number] = match;
  return word === undefined || number === undefined ? null : { word, number };
}

/** One phrase of a list, in first-seen order; numbers and counts gather as pieces arrive. */
type PiecePhrase =
  | { readonly kind: "label"; readonly label: string }
  | { readonly kind: "numbered"; readonly word: string; readonly numbers: string[] }
  | { readonly kind: "counted"; readonly noun: string; count: number };

/** Pieces in a phrase: "Tables 3 and 4", "Table 3 and a lectern", "2 tables and a chair". */
export function describePieces(pieces: readonly ChangedPiece[]): string {
  const phrases: PiecePhrase[] = [];
  const numbered = new Map<string, { numbers: string[] }>();
  const counted = new Map<string, { count: number }>();
  for (const piece of pieces) {
    const parts = piece.label === null || piece.asWritten === true ? null : numberedLabel(piece.label);
    if (piece.label !== null && parts === null) {
      phrases.push({ kind: "label", label: piece.label });
    } else if (parts !== null) {
      const known = numbered.get(parts.word);
      if (known !== undefined) {
        known.numbers.push(parts.number);
      } else {
        const phrase: PiecePhrase & { kind: "numbered" } = { kind: "numbered", word: parts.word, numbers: [parts.number] };
        numbered.set(parts.word, phrase);
        phrases.push(phrase);
      }
    } else {
      const known = counted.get(piece.noun);
      if (known !== undefined) {
        known.count += 1;
      } else {
        const phrase: PiecePhrase & { kind: "counted" } = { kind: "counted", noun: piece.noun, count: 1 };
        counted.set(piece.noun, phrase);
        phrases.push(phrase);
      }
    }
  }
  return joinedWithAnd(phrases.map((phrase) => {
    switch (phrase.kind) {
      case "label":
        return phrase.label;
      case "numbered":
        return phrase.numbers.length === 1
          ? `${phrase.word} ${phrase.numbers[0] ?? ""}`
          : `${plural(phrase.word)} ${joinedWithAnd([...phrase.numbers].sort((x, y) => Number.parseInt(x, 10) - Number.parseInt(y, 10)))}`;
      case "counted":
        return phrase.count === 1 ? withArticle(phrase.noun) : `${String(phrase.count)} ${plural(phrase.noun)}`;
    }
  }));
}

/**
 * What the person is told when a removal of theirs gives way to a colleague's change (lib/unheard-save ownPiecesIn):
 * the table stands again, and says so by the name it has on their screen, so that they can remove it again
 * knowingly. One sentence, calm, in the planner's own way of naming pieces; null for none.
 */
export function removalGaveWayLine(pieces: readonly ChangedPiece[]): string | null {
  if (pieces.length === 0) return null;
  const names = describePieces(pieces);
  const led = `${names.charAt(0).toUpperCase()}${names.slice(1)}`;
  return pieces.length === 1
    ? `${led} was not removed: a colleague changed it meanwhile, so it stands again.`
    : `${led} were not removed: a colleague changed them meanwhile, so they stand again.`;
}

/** The change as a clause after a name, or null when nothing differs. */
export function describeLayoutChange(summary: LayoutChangeSummary): string | null {
  const clauses: string[] = [];
  const verbs: readonly (readonly [string, readonly ChangedPiece[]])[] = [
    ["moved", summary.moved],
    ["added", summary.added],
    ["removed", summary.removed],
    ["changed", summary.restyled],
  ];
  for (const [verb, pieces] of verbs) {
    if (pieces.length > 0) clauses.push(`${verb} ${describePieces(pieces)}`);
  }
  return clauses.length === 0 ? null : joinedWithAnd(clauses);
}
