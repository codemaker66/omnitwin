import { useId, useRef, useState, type ChangeEvent, type DragEvent, type ReactElement } from "react";
import type { Guest } from "../../lib/guest-list/model.js";
import { matchPhotoFilenames, type BulkPhotoMatchResult } from "../../lib/guest-list/photo-normalize.js";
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
  readonly attached: number;
  /** Files that could not be read as a picture. */
  readonly failed: number;
  /** Portraits attached for this visit only: this browser keeps no files. */
  readonly notKept: number;
  /** How many files were done when the planner pressed Stop, or null when every file was tried. */
  readonly stoppedAt: number | null;
}

export interface BulkPhotoMatchProps {
  readonly guests: readonly Guest[];
  readonly onApply: (matches: readonly { readonly guestId: string; readonly file: File }[], progress: BulkProgress) => Promise<BulkOutcome>;
  readonly onClose: () => void;
}

export function BulkPhotoMatch({ guests, onApply, onClose }: BulkPhotoMatchProps): ReactElement {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<BulkPhotoMatchResult<File> | null>(null);
  const [working, setWorking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [done, setDone] = useState(0);
  const [outcome, setOutcome] = useState<BulkOutcome | null>(null);
  const stopRef = useRef(false);

  const guestNameById = new Map(guests.map((g) => [g.id, g.name]));

  const inspectFiles = (fileList: FileList | null): void => {
    if (fileList === null || fileList.length === 0) return;
    const files: File[] = [];
    for (let i = 0; i < fileList.length; i += 1) {
      const f = fileList.item(i);
      if (f !== null) files.push(f);
    }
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
    if (result === null || result.matched.length === 0 || working) return;
    stopRef.current = false;
    setDone(0);
    setOutcome(null);
    setWorking(true);
    try {
      const finished = await onApply(result.matched, {
        done: (count) => { setDone(count); },
        stopped: () => stopRef.current,
      });
      // Every portrait attached and kept: the page says so, and the panel goes.
      if (finished.failed === 0 && finished.notKept === 0 && finished.stoppedAt === null) {
        onClose();
        return;
      }
      setOutcome(finished);
      setResult(null);
    } finally {
      setWorking(false);
    }
  };

  return (
    <section className="gl-bulk-photos" aria-labelledby={`${id}-title`}>
      <div className="gl-paste__head">
        <h2 className="gl-section-title" id={`${id}-title`}>Match guest photos</h2>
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
            <ActivityStatus progress={(done / result.matched.length) * 100}>
              {`Preparing portraits: ${String(done)} of ${String(result.matched.length)}`}
            </ActivityStatus>
          )}
          <div className="gl-actions">
            {result.matched.length > 0 && !working && (
              <button
                type="button"
                className="gl-button gl-button--primary"
                onClick={() => { void applyAll(); }}
              >
                {`Attach ${counted(result.matched.length, "photo", "photos")}`}
              </button>
            )}
            {working ? (
              <button type="button" className="gl-button gl-button--quiet" onClick={() => { stopRef.current = true; }}>
                Stop
              </button>
            ) : (
              <button type="button" className="gl-button gl-button--quiet" onClick={onClose}>
                Cancel
              </button>
            )}
          </div>
        </div>
      )}

      {outcome !== null && (
        <div className="gl-bulk-photos__summary" role="status">
          <p className="gl-paste__words">{`${counted(outcome.attached, "portrait was", "portraits were")} attached.`}</p>
          {outcome.stoppedAt !== null && (
            <p className="gl-field__hint">{`Stopped after ${counted(outcome.stoppedAt, "file", "files")}; the rest were not attached.`}</p>
          )}
          {outcome.failed > 0 && (
            <p className="gl-field__hint">{`${counted(outcome.failed, "file", "files")} could not be read as a picture and ${outcome.failed === 1 ? "was" : "were"} left out. A JPEG, PNG or WebP copy will work.`}</p>
          )}
          {outcome.notKept > 0 && (
            <p className="gl-field__hint">This browser is not keeping files after you leave, so these portraits last only for this visit.</p>
          )}
          <div className="gl-actions">
            <button type="button" className="gl-button gl-button--quiet" onClick={onClose}>Done</button>
          </div>
        </div>
      )}
    </section>
  );
}
