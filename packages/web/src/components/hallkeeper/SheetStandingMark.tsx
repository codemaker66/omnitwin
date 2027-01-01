import { useId, type ReactElement } from "react";
import type { SheetPaperCheckResult } from "@omnitwin/types";
import { ActivityIndicator } from "../shared/Activity.js";
import "./sheet-standing.css";

// ---------------------------------------------------------------------------
// The mark an open sheet carries once it is no longer the version in force,
// or its hours are no longer the Diary's (useSheetStanding.ts), above its work
// on screen and at the head of a print made from it. It says which version is
// in force, in words, and offers the one step that fixes it. The paper's own
// check page (SheetCheckPage) says the same states for a printed copy.
//
// While it says that the sheet is not the version in force, it is the only
// word on where the sheet stands. The review's band (ApprovalBand) and the
// print's box (HallkeeperStatusBanner) speak of the layout: they said the same
// a second time, or "Approved" about a version that this sheet is not. The
// sheet's own stamp ("Approved v3") goes as well: beside "Superseded" it read
// as leave to set up from it. A sheet whose hours alone have changed is still
// the approved one, and keeps its stamp.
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

/** What the sheet says about itself, or null while it is the version in force
 *  (or while nobody can tell). `version` is the sheet's own; null for a draft. */
export function describeSheetStanding(result: SheetPaperCheckResult | null, version: number | null): SheetStanding | null {
  if (result === null) return null;
  switch (result.state) {
    case "superseded": {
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
        : null;
    case "unknown":
      return null;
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
