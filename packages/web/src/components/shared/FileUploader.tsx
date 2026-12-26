import { useState, useRef } from "react";
import { ActivityStatus } from "./Activity.js";
import { uploadFile, type UploadProgress } from "../../api/uploads.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useToastStore } from "../../stores/toast-store.js";

// ---------------------------------------------------------------------------
// FileUploader — presigned URL upload with progress
// ---------------------------------------------------------------------------

const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** Maximum file size in bytes (10 MB). */
const MAX_FILE_SIZE = 10 * 1024 * 1024;

interface UploadRow {
  /** One file given once: two of the same name and size are two rows. */
  readonly key: number;
  readonly file: File;
  /** The person who gave it, taken then: a notice naming the file is shown to them alone, though they may have signed out by the time it is said. */
  readonly person: string | null;
  readonly progress: number;
  readonly status: "uploading" | "adding" | "done" | "not-uploaded" | "not-added";
  readonly fileId: string | null;
  readonly error: string | null;
}

interface FileUploaderProps {
  readonly context: string;
  readonly contextId: string;
  /**
   * Puts the uploaded file where it belongs, for the person who gave it. "Done" is said once this has ended. Where it
   * fails, the row says what it failed with and offers to try again with the same file, without a second upload.
   */
  readonly onUploaded: (fileId: string, filename: string, person: string | null) => Promise<void>;
}

const dropZoneStyle: React.CSSProperties = {
  border: "2px dashed rgba(201, 138, 91,0.28)", borderRadius: 12, padding: 24,
  textAlign: "center", cursor: "pointer", transition: "none",
  fontSize: 13, color: "rgba(246,241,232,0.68)", fontFamily: "'Inter', sans-serif",
  background: "rgba(255,247,232,0.04)",
};

let rowsGiven = 0;

/** "holiday.heic", "holiday.heic and plan.pdf", "holiday.heic, plan.pdf and 3 others". */
function named(files: readonly File[]): string {
  const names = files.slice(0, 2).map((file) => file.name);
  const others = files.length - names.length;
  if (others === 0) return names.join(" and ");
  return `${names.join(", ")} and ${others === 1 ? "1 other" : `${String(others)} others`}`;
}

export function FileUploader({ context, contextId, onUploaded }: FileUploaderProps): React.ReactElement {
  const [uploads, setUploads] = useState<readonly UploadRow[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const addToast = useToastStore((s) => s.addToast);
  const viewerId = useAuthStore((s) => s.user?.id ?? null);

  const change = (row: UploadRow, next: Partial<UploadRow>): void => {
    setUploads((prev) => prev.map((one) => (one.key === row.key ? { ...one, ...next } : one)));
  };

  /** Puts a file that is uploaded where it belongs. */
  const add = async (row: UploadRow, fileId: string): Promise<void> => {
    change(row, { status: "adding", fileId, progress: 100, error: null });
    try {
      await onUploaded(fileId, row.file.name, row.person);
      change(row, { status: "done" });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Uploaded, but not added";
      change(row, { status: "not-added", error: message });
      addToast(`${row.file.name}: ${message}`, "error", { person: row.person });
    }
  };

  const upload = async (row: UploadRow): Promise<void> => {
    change(row, { status: "uploading", progress: 0, error: null });
    let fileId: string;
    try {
      ({ fileId } = await uploadFile(row.file, context, contextId, (p: UploadProgress) => { change(row, { progress: p.percent }); }));
    } catch (error: unknown) {
      change(row, { status: "not-uploaded", error: error instanceof Error ? error.message : "Upload failed" });
      addToast(`Failed to upload ${row.file.name}`, "error", { person: row.person });
      return;
    }
    await add(row, fileId);
  };

  const handleFiles = (files: FileList | null): void => {
    if (files === null) return;
    const person = viewerId;
    const given = Array.from(files);
    // No row is ever made for what is turned away here, so its notice is all there is: it stays until it is dismissed.
    if (given.length === 0) {
      // Something was dropped that is no file, such as a picture out of a web page.
      addToast("Nothing was added: that was not a file. Use JPEG, PNG or WebP photographs of up to 10 MB each.", "error", { person, stay: true });
      return;
    }
    const otherKinds = given.filter((file) => !ACCEPTED_TYPES.includes(file.type));
    const photographs = given.filter((file) => ACCEPTED_TYPES.includes(file.type));
    const tooLarge = photographs.filter((file) => file.size > MAX_FILE_SIZE);
    if (otherKinds.length > 0) addToast(`Skipped ${named(otherKinds)}: use JPEG, PNG or WebP photographs.`, "error", { person, stay: true });
    if (tooLarge.length > 0) addToast(tooLarge.length === 1 ? `${named(tooLarge)} exceeds 10 MB limit` : `${named(tooLarge)} exceed the 10 MB limit`, "error", { person, stay: true });

    for (const file of photographs.filter((photograph) => photograph.size <= MAX_FILE_SIZE)) {
      rowsGiven += 1;
      const row: UploadRow = { key: rowsGiven, file, person, progress: 0, status: "uploading", fileId: null, error: null };
      setUploads((prev) => [...prev, row]);
      void upload(row);
    }
  };

  const tryAgain = (row: UploadRow): void => {
    if (row.status === "not-added" && row.fileId !== null) void add(row, row.fileId);
    else void upload(row);
  };

  return (
    <div>
      <div
        style={{ ...dropZoneStyle, borderColor: dragOver ? "#68d8d2" : "rgba(201, 138, 91,0.28)" }}
        onClick={() => { inputRef.current?.click(); }}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => { setDragOver(false); }}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFiles(e.dataTransfer.files); }}
        role="button"
        tabIndex={0}
        aria-label="Upload photos"
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
      >
        <div style={{ fontSize: 24, marginBottom: 8 }}>&#128247;</div>
        <div>Click or drag photos here</div>
        <div style={{ fontSize: 12, color: "rgba(246,241,232,0.48)", marginTop: 4 }}>JPEG, PNG, WebP</div>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_TYPES.join(",")}
        multiple
        style={{ display: "none" }}
        onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }}
      />

      {uploads.length > 0 && (
        <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
          {uploads.map((u) => (
            <div key={u.key} data-upload-row={u.status} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, fontSize: 12, color: "rgba(246,241,232,0.72)" }}>
              <span style={{ flex: "1 1 120px", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {u.file.name}
              </span>
              {u.status === "uploading" && (
                // A screen reader reads the whole status again whenever its text changes, so the figure is for the eye alone.
                <ActivityStatus progress={u.progress}>Uploading <span aria-hidden="true">{String(Math.round(u.progress))}%</span></ActivityStatus>
              )}
              {u.status === "adding" && <ActivityStatus>Uploaded. Adding it…</ActivityStatus>}
              {u.status === "done" && <span style={{ color: "#22c55e" }}>Done</span>}
              {(u.status === "not-uploaded" || u.status === "not-added") && (
                <>
                  <span role="alert" style={{ color: "#ffd89a" }}>{u.error}</span>
                  <button
                    type="button"
                    onClick={() => { tryAgain(u); }}
                    style={{ background: "none", border: "none", color: "#68d8d2", cursor: "pointer", fontSize: 12, textDecoration: "underline" }}
                  >
                    {u.status === "not-added" ? "Try again" : "Retry"}
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
