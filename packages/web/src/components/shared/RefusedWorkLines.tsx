import { useState, type ReactElement } from "react";
import "./RefusedWorkLines.css";

// ---------------------------------------------------------------------------
// RefusedWorkLines — work the server refused for good, named with Copy and
// Discard
//
// Nothing a person did on the floor leaves the device without their press
// (the owner's rule of 5 December 2026). Queued work the server refuses for
// good is set aside on the device (lib/refused-work.ts), and the page that
// owns it shows one line for each item: what it was, that it was not
// accepted and is not saved, and that it stays on this device until it is
// discarded. Copy puts its words on the clipboard, or shows them where the
// device cannot copy; Discard removes it. Nothing else removes it.
// ---------------------------------------------------------------------------

export interface RefusedLine {
  /** The key the item is kept under. */
  readonly key: string;
  /** What it was, as a person would name it: "Issue “Lift unavailable”". */
  readonly item: string;
  /** What did not happen to it: "logged", "saved". */
  readonly notDone: string;
  /** Why, when it is known that no server would take it; otherwise the line
   *  says it was not accepted by the server. */
  readonly why?: string;
  /** Its words, as Copy gives them. */
  readonly words: string;
}

interface RefusedWorkLinesProps {
  readonly lines: readonly RefusedLine[];
  readonly onDiscard: (key: string) => void;
  /** The page's own notice and button looks. */
  readonly lineClassName: string;
  readonly buttonClassName: string;
}

type Copied = { readonly key: string; readonly ok: boolean };

export function RefusedWorkLines({ lines, onDiscard, lineClassName, buttonClassName }: RefusedWorkLinesProps): ReactElement | null {
  const [copied, setCopied] = useState<Copied | null>(null);
  if (lines.length === 0) return null;

  const copy = (line: RefusedLine): void => {
    const clipboard = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { readonly clipboard?: Clipboard }).clipboard;
    if (clipboard === undefined || typeof clipboard.writeText !== "function") {
      setCopied({ key: line.key, ok: false });
      return;
    }
    clipboard.writeText(line.words).then(
      () => { setCopied({ key: line.key, ok: true }); },
      () => { setCopied({ key: line.key, ok: false }); },
    );
  };

  return <>
    {lines.map((line) => {
      const answer = copied?.key === line.key ? copied : null;
      return <div key={line.key} role="group" aria-label={`${line.item} was not accepted`} className={`${lineClassName} vv-refused-work`}>
        <p className="vv-refused-work-words">{line.item} {line.why ?? "was not accepted by the server"}. It is not {line.notDone}, and stays on this device until it is discarded.</p>
        <div className="vv-refused-work-actions">
          <button type="button" className={buttonClassName} aria-label={`Copy: ${line.item}`} onClick={() => { copy(line); }}>Copy</button>
          <button type="button" className={buttonClassName} aria-label={`Discard: ${line.item}`} onClick={() => { onDiscard(line.key); }}>Discard</button>
        </div>
        <p role="status" className="vv-refused-work-copied">{answer === null ? "" : answer.ok ? "Copied." : `Could not copy. It reads: ${line.words}`}</p>
      </div>;
    })}
  </>;
}
