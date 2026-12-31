import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type DragEvent, type ReactElement } from "react";
import type { Guest } from "../../lib/guest-list/model.js";
import { MAX_RAW_PHOTO_BYTES, matchPhotoFilenames, type BulkPhotoMatchResult, type PhotoRefusalReason } from "../../lib/guest-list/photo-normalize.js";
import { ActivityStatus } from "../shared/Activity.js";
import { counted } from "./words.js";

// ---------------------------------------------------------------------------
// BulkPhotoMatch — drop or pick multiple portrait images named after guests
// (e.g. "Sarah_Taylor.jpg", "Okafor-Chidi.png") and review exact filename
// matches before attaching. Ambiguous names are never guessed silently.
// Everything runs locally in this browser; nothing is uploaded anywhere.
// ---------------------------------------------------------------------------

/** What the page tells the panel as it works, and asks before each file. */
export interface BulkProgress {
  /** How many files have been prepared so far. */
  readonly done: (count: number) => void;
  /** True once the planner pressed Stop: no further file is started. */
  readonly stopped: () => boolean;
}

export interface BulkOutcome {
  /** Portraits that went onto a guest still on the list. */
  readonly attached: number;
  /** Files left out, by the reason each was refused. */
  readonly refused: Readonly<Record<PhotoRefusalReason, number>>;
  /** Portraits attached for this visit only: this browser's storage did not keep them. */
  readonly notKept: number;
  /** How many files were done when the run was stopped, or null when every file was tried. */
  readonly stoppedAt: number | null;
  /** Why the run stopped when nobody asked it to: the list was changed in another tab. */
  readonly stoppedFor?: "list-changed";
}

export interface BulkPhotoMatchProps {
  readonly guests: readonly Guest[];
  readonly onApply: (matches: readonly { readonly guestId: string; readonly file: File }[], progress: BulkProgress) => Promise<BulkOutcome>;
  readonly onClose: () => void;
}

const MAX_MB = String(MAX_RAW_PHOTO_BYTES / (1024 * 1024));

/** Each reason a file was left out, in its own words. */
function refusalWords(reason: PhotoRefusalReason, n: number): string {
  switch (reason) {
    case "too-large":
      return `${counted(n, "file is", "files are")} over ${MAX_MB} MB and ${n === 1 ? "was" : "were"} left out. A smaller copy will work.`;
    case "not-an-image":
      return `${counted(n, "file is", "files are")} not a picture this page can read (JPEG, PNG, WebP, AVIF or GIF) and ${n === 1 ? "was" : "were"} left out.`;
    case "decode-failed":
      return `${counted(n, "picture", "pictures")} could not be opened and ${n === 1 ? "was" : "were"} left out. A JPEG, PNG or WebP copy will work.`;
    case "encode-failed":
      return `${counted(n, "portrait", "portraits")} could not be prepared on this device and ${n === 1 ? "was" : "were"} left out.`;
  }
}

const REASONS: readonly PhotoRefusalReason[] = ["too-large", "not-an-image", "decode-failed", "encode-failed"];

export function BulkPhotoMatch({ guests, onApply, onClose }: BulkPhotoMatchProps): ReactElement {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stopButtonRef = useRef<HTMLButtonElement>(null);
  const doneButtonRef = useRef<HTMLButtonElement>(null);
  const [result, setResult] = useState<BulkPhotoMatchResult<File> | null>(null);
  const [working, setWorking] = useState(false);
  /** The run's own total, fixed when it starts: a file dropped meanwhile never changes it. */
  const [batchTotal, setBatchTotal] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [done, setDone] = useState(0);
  const [outcome, setOutcome] = useState<BulkOutcome | null>(null);
  /** Said when files arrive while a run is under way: they are not taken, and the planner is told so. */
  const [busyNote, setBusyNote] = useState(false);
  const stopRef = useRef(false);
  /** Read by the drop and pick handlers, which may run before a render shows the run has started. */
  const workingRef = useRef(false);

  const guestNameById = new Map(guests.map((g) => [g.id, g.name]));

  // The panel opens with the keyboard on its heading.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Stop takes Attach's place, and the keyboard with it; the outcome's Done takes it when the run ends, as it is
  // drawn: an answer brings it, not a press, and a key pressed in between would fall on the page.
  useEffect(() => {
    if (working) stopButtonRef.current?.focus();
  }, [working]);
  useLayoutEffect(() => {
    if (outcome !== null) doneButtonRef.current?.focus();
  }, [outcome]);

  const inspectFiles = (fileList: FileList | null): void => {
    if (fileList === null || fileList.length === 0) return;
    if (workingRef.current) {
      setBusyNote(true);
      return;
    }
    const files: File[] = [];
    for (let i = 0; i < fileList.length; i += 1) {
      const f = fileList.item(i);
      if (f !== null) files.push(f);
    }
    setBusyNote(false);
    setOutcome(null);
    setResult(matchPhotoFilenames(files, guests));
  };

  const onPick = (event: ChangeEvent<HTMLInputElement>): void => {
    inspectFiles(event.target.files);
    event.target.value = "";
  };

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragging(false);
    inspectFiles(event.dataTransfer.files);
  };

  const applyAll = async (): Promise<void> => {
    if (result === null || result.matched.length === 0 || workingRef.current) return;
    const batch = result.matched;
    stopRef.current = false;
    workingRef.current = true;
    setBatchTotal(batch.length);
    setDone(0);
    setOutcome(null);
    setBusyNote(false);
    setWorking(true);
    try {
      const finished = await onApply(batch, {
        done: (count) => { setDone(count); },
        stopped: () => stopRef.current,
      });
      const refusedAny = REASONS.some((reason) => finished.refused[reason] > 0);
      // Every portrait attached and kept: the page says so, and the panel goes.
      if (!refusedAny && finished.notKept === 0 && finished.stoppedAt === null) {
        onClose();
        return;
      }
      setOutcome(finished);
      setResult(null);
    } finally {
      workingRef.current = false;
      setWorking(false);
    }
  };

  return (
    <section className="gl-bulk-photos" aria-labelledby={`${id}-title`}>
      <div className="gl-paste__head">
        <h2 className="gl-section-title" id={`${id}-title`} ref={headingRef} tabIndex={-1}>Match guest photos</h2>
        <button type="button" className="gl-button gl-button--quiet" disabled={working} onClick={onClose}>Close</button>
      </div>
      <p className="gl-field__hint">
        Drop portrait files named after your guests (such as Sarah_Taylor.jpg). Photos are resized on this device, GPS and camera details are removed, and nothing is sent to Venviewer.
      </p>

      <div
        className="gl-dropzone"
        data-dragging={dragging ? "true" : undefined}
        onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
        onDragLeave={() => { setDragging(false); }}
        onDrop={onDrop}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
          className="gl-sr-only"
          tabIndex={-1}
          aria-label="Choose guest portrait files"
          onChange={onPick}
        />
        <p className="gl-dropzone__lead">Drop portraits here, or choose files from your computer.</p>
        <button
          type="button"
          className="gl-button gl-button--quiet"
          disabled={working}
          onClick={() => { inputRef.current?.click(); }}
        >
          Choose portrait files
        </button>
      </div>

      {busyNote && (
        <p className="gl-field__hint" role="status">Still preparing these portraits. Add more once they are done.</p>
      )}

      {result !== null && (
        <div className="gl-bulk-photos__summary">
          <p className="gl-paste__words">
            {result.matched.length > 0
              ? `${counted(result.matched.length, "portrait matched", "portraits matched")} by guest name.`
              : "No filenames matched a guest on this list."}
          </p>
          {(result.ambiguous.length > 0 || result.unmatched.length > 0) && (
            <p className="gl-field__hint">
              {`${counted(result.ambiguous.length, "file had more than one possible guest", "files had more than one possible guest")} and ${counted(result.unmatched.length, "file had no match", "files had no match")}; none of those will be guessed.`}
            </p>
          )}
          {result.matched.length > 0 && (
            <ul className="gl-bulk-photos__list" translate="no">
              {result.matched.slice(0, 12).map((entry) => (
                <li key={entry.guestId}>{guestNameById.get(entry.guestId) ?? ""}</li>
              ))}
              {result.matched.length > 12 && (
                <li>{`and ${String(result.matched.length - 12)} more`}</li>
              )}
            </ul>
          )}
          {working && (
            <ActivityStatus progress={batchTotal > 0 ? (done / batchTotal) * 100 : 0}>
              {`Preparing portraits: ${String(done)} of ${String(batchTotal)}`}
            </ActivityStatus>
          )}
          <div className="gl-actions">
            {working ? (
              <button ref={stopButtonRef} type="button" className="gl-button gl-button--quiet" onClick={() => { stopRef.current = true; }}>
                Stop
              </button>
            ) : (
              <>
                {result.matched.length > 0 && (
                  <button
                    type="button"
                    className="gl-button gl-button--primary"
                    onClick={() => { void applyAll(); }}
                  >
                    {`Attach ${counted(result.matched.length, "photo", "photos")}`}
                  </button>
                )}
                <button type="button" className="gl-button gl-button--quiet" onClick={onClose}>
                  Cancel
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {outcome !== null && (
        <div className="gl-bulk-photos__summary" role="status">
          <p className="gl-paste__words">{`${counted(outcome.attached, "portrait was", "portraits were")} attached.`}</p>
          {outcome.stoppedAt !== null && (
            <p className="gl-field__hint">
              {outcome.stoppedFor === "list-changed"
                ? `Stopped after ${counted(outcome.stoppedAt, "file", "files")}: the list was changed in another tab, so the rest were not attached.`
                : `Stopped after ${counted(outcome.stoppedAt, "file", "files")}; the rest were not attached.`}
            </p>
          )}
          {REASONS.filter((reason) => outcome.refused[reason] > 0).map((reason) => (
            <p key={reason} className="gl-field__hint">{refusalWords(reason, outcome.refused[reason])}</p>
          ))}
          {outcome.notKept > 0 && (
            <p className="gl-field__hint">{`${counted(outcome.notKept, "portrait", "portraits")} could not be kept on this device, so ${outcome.notKept === 1 ? "it lasts" : "they last"} only for this visit.`}</p>
          )}
          <div className="gl-actions">
            <button ref={doneButtonRef} type="button" className="gl-button gl-button--quiet" onClick={onClose}>Done</button>
          </div>
        </div>
      )}
    </section>
  );
}
