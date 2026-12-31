import { useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import { ActivityIndicator } from "../shared/Activity.js";
import { cutWhereAlike, type SavedField } from "../../lib/event-details-saved-values.js";
import { INK, SIZE } from "./event-details-look.js";

// ---------------------------------------------------------------------------
// EventDetailsConflictNotice: said in the footer of Event details when a save
// met a change made after the sheet was opened (T-935). It shows, field by
// field, what is saved now and what the person has there, because nobody should
// replace words they have not seen, and asks one thing: theirs, or those.
// Neither answer is the bright one: only the person can say which words are
// right.
//
// The sheet moves the keyboard here when a save is refused, so it is read once,
// from its sentence and the values, and not as a live region too. The values
// are never cut short to make room: in a short window the footer scrolls as a
// whole, and the answers come after the values. Two long ones are cut to their
// first lines only where all that leaves out is the same in both, so what they
// differ in is always there to see before either answer is pressed.
// ---------------------------------------------------------------------------

export interface EventDetailsConflictNoticeProps {
  readonly noticeRef: RefObject<HTMLDivElement>;
  /** What happened, in a sentence. */
  readonly words: string;
  readonly fields: readonly SavedField[];
  /** Out of the way, with what was opened in it kept, while the sheet asks about closing. */
  readonly hidden: boolean;
  readonly saving: boolean;
  readonly canReplace: boolean;
  /** What has to be done before the person's own can be saved, in words; null when nothing has. */
  readonly replaceWaitsFor: string | null;
  readonly onReplace: () => void;
  /** Whether the saved values can go into their fields alone. If not, the only way to use them is to load the sheet again. */
  readonly fieldsOnly: boolean;
  readonly onUseSaved: () => void;
}

const answerStyle: React.CSSProperties = {
  flex: "1 1 136px", minHeight: 44, padding: "8px 12px",
  display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2,
  borderRadius: 6, cursor: "pointer", fontFamily: "inherit", textAlign: "center",
  background: INK.value, color: INK.title, border: `1px solid ${INK.accent}`,
};
const capitals: React.CSSProperties = { fontSize: SIZE.tag, letterSpacing: "0.04em", textTransform: "uppercase" };
const tag: React.CSSProperties = { fontSize: SIZE.tag, lineHeight: "19px", color: INK.accent, whiteSpace: "nowrap" };

// Not pressable while it cannot act, but still a place for the keyboard, so that what it waits for is heard.
function Answer({ name, effect, working = false, disabled, onClick }: {
  readonly name: string; readonly effect: string; readonly working?: boolean; readonly disabled: boolean; readonly onClick: () => void;
}): ReactElement {
  const id = useId();
  return (
    <button
      type="button" onClick={() => { if (!disabled) onClick(); }} aria-disabled={disabled} aria-busy={working}
      aria-labelledby={`${id}-name`} aria-describedby={`${id}-effect`}
      style={disabled ? { ...answerStyle, opacity: 0.6, cursor: "default" } : answerStyle}
    >
      <span id={`${id}-name`} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: SIZE.said, fontWeight: 600 }}>
        {working && <ActivityIndicator size={16} />}
        {name}
      </span>
      <span id={`${id}-effect`} style={{ fontSize: SIZE.line, lineHeight: 1.35, color: INK.words }}>{effect}</span>
    </button>
  );
}

function SavedValue({ field, whole, onWhole }: {
  readonly field: SavedField; readonly whole: boolean; readonly onWhole: (whole: boolean) => void;
}): ReactElement {
  const rowRef = useRef<HTMLDivElement>(null);
  const wasWhole = useRef(whole);
  // Shown whole, the value takes the keyboard and is read from its first line, its title brought into view. Left on
  // "Show less", at its foot, the keyboard would leave the beginning out of sight.
  useLayoutEffect(() => {
    const opened = whole && !wasWhole.current;
    wasWhole.current = whole;
    if (opened) rowRef.current?.focus();
  }, [whole]);
  const short = cutWhereAlike(field.words, field.mine);
  const { saved, mine } = whole || short === null ? { saved: field.words, mine: field.mine } : short;
  const name = field.label === null ? field.title : `${field.title}, ${field.label}`;
  const value = (says: string, label: string, words: ReactNode, colour: string): ReactElement => (
    <div data-says={says} style={{ display: "flex", columnGap: 8, alignItems: "baseline" }}>
      <span style={{ ...tag, flex: "0 0 64px" }}>{label}</span>
      <span style={{ minWidth: 0, fontSize: SIZE.said, lineHeight: 1.45, color: colour, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{words}</span>
    </div>
  );
  return (
    <div ref={rowRef} tabIndex={-1} style={{ display: "flex", flexDirection: "column", rowGap: 2, outlineOffset: 2 }}>
      <dt style={capitals}>
        <span style={{ fontWeight: 700, color: INK.title }}>{field.title}</span>
        {field.label !== null && <span style={{ color: INK.quiet }}>{" "}{field.label}</span>}
      </dt>
      <dd style={{ margin: 0, minWidth: 0, display: "flex", flexDirection: "column", rowGap: 2 }}>
        {value("saved", "Saved now", saved, INK.text)}
        {mine !== "" && value("yours", "Yours", mine, INK.quiet)}
        {short !== null && (
          <button
            type="button" aria-expanded={whole} onClick={() => { onWhole(!whole); }}
            style={{
              alignSelf: "flex-start", minHeight: 44, margin: "-10px 0 -12px 72px", padding: "0 12px 0 0", fontSize: SIZE.line, fontFamily: "inherit",
              cursor: "pointer", background: "transparent", border: "none", color: INK.accent, textDecoration: "underline", textUnderlineOffset: 3,
            }}
          >
            {whole ? "Show less" : "Show all"}<span className="vv-sr-only"> of {name}</span>
          </button>
        )}
        {field.note !== null && <div data-says="note" style={{ fontSize: SIZE.line, lineHeight: 1.45, color: INK.quiet, paddingLeft: 72 }}>{field.note}</div>}
      </dd>
    </div>
  );
}

export function EventDetailsConflictNotice({
  noticeRef, words, fields, hidden, saving, canReplace, replaceWaitsFor, onReplace, fieldsOnly, onUseSaved,
}: EventDetailsConflictNoticeProps): ReactElement {
  const wordsId = useId();
  const valuesId = useId();
  const [whole, setWhole] = useState<readonly string[]>([]);
  return (
    <div
      ref={noticeRef} tabIndex={-1} role="group" aria-labelledby={wordsId} aria-describedby={valuesId}
      style={{
        display: hidden ? "none" : "flex", flexDirection: "column", gap: 12, flexShrink: 0,
        padding: 12, borderRadius: 6, background: INK.note, border: `1px solid ${INK.noteEdge}`,
      }}
    >
      <p id={wordsId} style={{ margin: 0, fontSize: SIZE.said, lineHeight: 1.45, fontWeight: 600, color: INK.title }}>{words}</p>
      <dl id={valuesId} style={{ margin: 0, display: "flex", flexDirection: "column", gap: 12 }}>
        {fields.map((field) => (
          <SavedValue
            key={field.at} field={field} whole={whole.includes(field.at)}
            onWhole={(open) => { setWhole((held) => open ? [...held, field.at] : held.filter((at) => at !== field.at)); }}
          />
        ))}
      </dl>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <Answer
          name={saving ? "Saving…" : "Replace with mine"} effect={replaceWaitsFor ?? "Saves yours over what is shown."}
          working={saving} disabled={!canReplace} onClick={onReplace}
        />
        <Answer
          name={fieldsOnly ? "Use what is saved" : "Reload the sheet"}
          effect={fieldsOnly ? `Drops yours in ${fields.length === 1 ? "this field" : "these fields"} only.` : "Drops everything you typed."}
          disabled={saving} onClick={onUseSaved}
        />
      </div>
    </div>
  );
}
