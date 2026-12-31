import { useId, type ReactElement, type RefObject } from "react";
import { INK, SIZE } from "./event-details-look.js";

// ---------------------------------------------------------------------------
// EventDetailsCloseQuestion: asked in the footer of Event details, in place of
// its buttons, when the sheet is closed over changes that are not saved
// (T-881). Closing it used to throw them away. The words stay in view, and
// going back to them answers the question too. Leaving the planner asks the
// same, in its own words (T-886).
//
// Saving comes first and has the keyboard, so Enter saves and closes. Escape
// goes back to the words.
// ---------------------------------------------------------------------------

export interface EventDetailsCloseQuestionProps {
  readonly firstAnswerRef: RefObject<HTMLButtonElement>;
  /** What stands in the way of saving, in words; null when the changes can be saved. */
  readonly blockedBy: string | null;
  /** The person is leaving the planner, not closing the sheet. */
  readonly leaving: boolean;
  /** What the question says where saving is open and there is more to say than that changes are not saved (T-935). */
  readonly words?: string | undefined;
  readonly onSave: () => void;
  readonly onDiscard: () => void;
  readonly onKeep: () => void;
}

const buttonStyle: React.CSSProperties = {
  flex: "1 1 auto", minHeight: 44, padding: "8px 16px", fontSize: SIZE.said, fontWeight: 600,
  borderRadius: 6, cursor: "pointer", fontFamily: "inherit",
};
const firstStyle: React.CSSProperties = { ...buttonStyle, background: INK.primary, color: INK.onPrimary, border: "none" };
const otherStyle: React.CSSProperties = { ...buttonStyle, background: "transparent", color: INK.words, border: `1px solid ${INK.edge}` };

export function EventDetailsCloseQuestion({ firstAnswerRef, blockedBy, leaving, words, onSave, onDiscard, onKeep }: EventDetailsCloseQuestionProps): ReactElement {
  const titleId = useId();
  const wordsId = useId();
  const canSave = blockedBy === null;
  return (
    <div role="alertdialog" aria-labelledby={titleId} aria-describedby={wordsId}>
      <h3 id={titleId} style={{ margin: 0, fontSize: 14, color: INK.title }}>{canSave ? (leaving ? "Save before leaving?" : "Save before closing?") : (leaving ? "Leave without saving?" : "Close without saving?")}</h3>
      <p id={wordsId} style={{ margin: "4px 0 12px", fontSize: SIZE.line, lineHeight: 1.5, color: INK.quiet }}>
        {blockedBy ?? words ?? "This sheet has changes that are not saved yet."}
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {canSave && <button ref={firstAnswerRef} type="button" style={firstStyle} onClick={onSave}>{leaving ? "Save and leave" : "Save and close"}</button>}
        <button ref={canSave ? undefined : firstAnswerRef} type="button" style={canSave ? otherStyle : firstStyle} onClick={onKeep}>Keep editing</button>
        <button type="button" style={otherStyle} onClick={onDiscard}>Discard changes</button>
      </div>
    </div>
  );
}
