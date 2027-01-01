import { useId, type ReactElement } from "react";
import { CHANGED_FOR_EVENT_WORDS, type SheetLineChanges, type SheetPaperCheckResult } from "@omnitwin/types";
import { ActivityIndicator } from "../shared/Activity.js";
import "./sheet-standing.css";

// ---------------------------------------------------------------------------
// The mark an open sheet carries once it is no longer the version in force,
// or its hours are no longer the Diary's, or one of its lines was changed
// since it was opened (useSheetStanding.ts), above its work
// on screen and at the head of a print made from it. It says which version is
// in force, in words, and offers the one step that fixes it. Reading the sheet
// again is offered only where that brings the number that holds: a sheet that
// stands for no event never has it, and says where it is instead. The paper's own
// check page (SheetCheckPage) says the same states for a printed copy.
//
// While it says that the sheet is not the version in force, it is the only
// word on where the sheet stands. The review's band (ApprovalBand) and the
// print's box (HallkeeperStatusBanner) speak of the layout: they said the same
// a second time, or "Approved" about a version that this sheet is not. The
// sheet's own stamp ("Approved v3") goes as well: beside "Superseded" it read
// as leave to set up from it. A sheet whose hours, or one line, have changed is
// still the approved one, and keeps its stamp.
// ---------------------------------------------------------------------------

export interface SheetStanding {
  readonly label: string;
  readonly detail: string;
  /** The button that reads the sheet again, where that is the next step. */
  readonly open: string | null;
  /** This is the version in force all the same, and its approval stands. */
  readonly inForce: boolean;
}

/** Whether the sheet is being read again, or could not be: the one on screen stays until another has come. */
export type SheetReading = "no" | "reading" | "failed" | "signed out";

const NOT_READ: Readonly<Partial<Record<SheetReading, string>>> = {
  failed: " It could not be read again just now, so this one stays. Try again in a minute.",
  "signed out": " Your sign-in has expired, so it could not be read again and this one stays. Sign in again in another tab, then try again.",
};

/** What a sheet that stands for no event says once a line was changed for one, the same at each look. */
function changedForItsEvent(changes: SheetLineChanges | undefined): SheetStanding {
  // Served before the change, it does not name its reader's next step: only the venue's own people are told of a sheet's changes at all.
  const reader = changes?.changedForEvent ?? (changes === undefined ? "ask_the_venue" : "open_its_event");
  return { label: "A line has changed", detail: CHANGED_FOR_EVENT_WORDS[reader], open: null, inForce: true };
}

/** What the sheet says about itself, or null while it is the version in force
 *  (or while nobody can tell). `version` is the sheet's own; null for a draft.
 *  `changes` is what it was served with of its changed lines. */
export function describeSheetStanding(result: SheetPaperCheckResult | null, version: number | null, changes?: SheetLineChanges): SheetStanding | null {
  const ofItself = changes?.changedForEvent === undefined ? null : changedForItsEvent(changes);
  if (result === null) return ofItself;
  switch (result.state) {
    case "superseded": {
      // Its own version is in force, and one of its lines has been changed on it since.
      if (result.lines !== undefined) {
        if (ofItself !== null) return ofItself;
        if (result.lines === "changed_for_its_event" || result.lines === "changed_for_one_of_its_events") return changedForItsEvent(changes);
        // It can be the reader's own change, whose answer was lost.
        return {
          label: "A line has changed",
          detail: "A line of this sheet was changed after it was opened. Read it again before you go on.",
          open: "Read the sheet again",
          inForce: true,
        };
      }
      const inForce = `v${String(result.currentVersion)}`;
      return version === null
        ? { label: "Not the approved sheet", detail: `${inForce} has been approved since this draft was opened. Set up from ${inForce}.`, open: `Open ${inForce}`, inForce: false }
        : { label: "Superseded", detail: `${inForce} is now in force; this screen shows v${String(version)}. Set up from ${inForce}.`, open: `Open ${inForce}`, inForce: false };
    }
    case "not_approved":
      // A draft is expected to be unapproved; its review band says so already.
      return version === null ? null : {
        label: "Being revised",
        detail: `The venue reopened this layout after v${String(version)}. Ask the duty manager before setting up from it.`,
        open: null,
        inForce: false,
      };
    case "retired":
      return { label: "No longer in use", detail: "This room's layout has been closed. Ask the duty manager for the sheet you need.", open: null, inForce: false };
    case "current":
      // The version says nothing of the hours, which are read from the Diary each time a sheet is opened.
      return result.hours === "changed"
        ? { label: "The hours have changed", detail: "They were changed in the Diary after this sheet was opened. The hours on it are the old ones.", open: "Read the sheet again", inForce: true }
        : ofItself;
    case "unknown":
      return ofItself;
  }
}

/** The mark itself. Without `onOpen` (the print) it carries words only. */
export function SheetStandingMark({ standing, opening = "no", onOpen }: {
  readonly standing: SheetStanding;
  readonly opening?: SheetReading;
  readonly onOpen?: () => void;
}): ReactElement {
  const labelId = useId();
  return <div className="hkf-approval-band is-brick hk-standing" role="alert" aria-labelledby={labelId}>
    <strong id={labelId}>{standing.label}</strong>
    <span>{standing.detail}{NOT_READ[opening]}</span>
    {onOpen !== undefined && standing.open !== null && <button type="button" className="hk-standing__open" aria-disabled={opening === "reading"} aria-busy={opening === "reading"}
      onClick={() => { if (opening !== "reading") onOpen(); }}>
      {opening === "reading" && <ActivityIndicator size={16} />}
      {opening === "reading" ? "Reading the sheet…" : standing.open}
    </button>}
  </div>;
}
