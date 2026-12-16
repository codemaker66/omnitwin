import { useId, type ReactElement } from "react";
import { BORDER, CARD_BG, GOLD, TEXT_SEC } from "../../constants/ui-palette.js";
import { useEscapeToClose, useFocusTrap } from "../../lib/use-focus-trap.js";

// ---------------------------------------------------------------------------
// EventDetailsCloseQuestion — asked when Event details is closed over changes
// that are not saved (T-881). The sheet used to throw them away.
//
// Saving comes first and has the keyboard: it is what a person closing a
// sheet they have just filled in most often means, so Enter saves and closes.
// Escape goes back to the words, as it does on the stock page's own question.
// ---------------------------------------------------------------------------

export interface EventDetailsCloseQuestionProps {
  /** What stands in the way of saving, in words; null when the changes can be saved. */
  readonly blockedBy: string | null;
  readonly onSave: () => void;
  readonly onDiscard: () => void;
  readonly onKeep: () => void;
}

const buttonStyle: React.CSSProperties = {
  flex: "1 1 auto", minHeight: 44, padding: "8px 16px", fontSize: 13, fontWeight: 600,
  borderRadius: 6, cursor: "pointer", fontFamily: "inherit",
};
const firstStyle: React.CSSProperties = { ...buttonStyle, background: GOLD, color: "#111", border: "none" };
const otherStyle: React.CSSProperties = { ...buttonStyle, background: "transparent", color: "#ddd", border: `1px solid ${BORDER}` };

export function EventDetailsCloseQuestion({ blockedBy, onSave, onDiscard, onKeep }: EventDetailsCloseQuestionProps): ReactElement {
  const titleId = useId();
  const wordsId = useId();
  const trap = useFocusTrap<HTMLDivElement>();
  useEscapeToClose(onKeep);

  return (
    <div
      style={{ position: "fixed", inset: 0, zIndex: 1, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
      onClick={(event) => { event.stopPropagation(); }}
    >
      <div
        ref={trap}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={wordsId}
        style={{ width: 460, maxWidth: "100%", boxSizing: "border-box", padding: 20, background: CARD_BG, border: `1px solid ${BORDER}`, borderRadius: 12, color: "#ddd" }}
      >
        <h3 id={titleId} style={{ margin: 0, fontSize: 16, color: "#fff" }}>Save your changes before closing?</h3>
        <p id={wordsId} style={{ margin: "8px 0 16px", fontSize: 13, lineHeight: 1.5, color: TEXT_SEC }}>
          {blockedBy ?? "This sheet has changes that are not saved yet. Discarding them cannot be undone."}
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {blockedBy === null && <button type="button" style={firstStyle} onClick={onSave}>Save and close</button>}
          <button type="button" style={blockedBy === null ? otherStyle : firstStyle} onClick={onKeep}>Keep editing</button>
          <button type="button" style={otherStyle} onClick={onDiscard}>Discard changes</button>
        </div>
      </div>
    </div>
  );
}
