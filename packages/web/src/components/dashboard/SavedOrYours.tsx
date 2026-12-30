import { useId, useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import "./SavedOrYours.css";

// ---------------------------------------------------------------------------
// Two people had one form open, and both changed the same field. What is
// saved now and what was typed here stand side by side, each in full, and the
// person says which it is to be. The form's own Save waits until every field
// is settled, so a second press can never go over words nobody has read.
// ---------------------------------------------------------------------------

export interface FieldToSettle<K extends string> {
  readonly field: K;
  readonly label: string;
  readonly saved: ReactNode;
  readonly yours: ReactNode;
}

export interface SavedOrYoursProps<K extends string> {
  /** What happened, in one or two sentences. */
  readonly words: string;
  readonly fields: readonly FieldToSettle<K>[];
  readonly disabled?: boolean;
  /** For a question that can come on its own while the person types elsewhere on the page: it takes the focus only where nothing has it. */
  readonly yields?: boolean;
  readonly onChoose: (field: K, choice: "saved" | "yours") => void;
}

export function SavedOrYours<K extends string>({ words, fields, disabled = false, yields = false, onChoose }: SavedOrYoursProps<K>): ReactElement {
  const wordsId = useId();
  const groupRef = useRef<HTMLDivElement>(null);
  const asked = fields.map((field) => field.field).join(" ");

  // The question takes the focus when it comes, and again when one of its
  // fields is settled and its buttons have gone; where the focus goes after
  // the last one is the form's to say.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (yields && active !== null && active !== document.body) return;
    groupRef.current?.focus();
  }, [asked, yields]);

  return (
    <div ref={groupRef} className="saved-or-yours" role="group" aria-labelledby={wordsId} tabIndex={-1} data-testid="saved-or-yours">
      <p id={wordsId} className="saved-or-yours__words">{words}</p>
      {fields.map(({ field, label, saved, yours }) => (
        <div key={field} className="saved-or-yours__field" data-field={field}>
          <p className="saved-or-yours__label">{label}</p>
          <dl className="saved-or-yours__both">
            <div>
              <dt>Saved now</dt>
              <dd>{saved}</dd>
            </div>
            <div>
              <dt>Yours</dt>
              <dd>{yours}</dd>
            </div>
          </dl>
          <div className="saved-or-yours__actions">
            <button type="button" disabled={disabled} aria-label={`Use what is saved: ${label}`} onClick={() => { onChoose(field, "saved"); }}>
              Use what is saved
            </button>
            <button type="button" disabled={disabled} aria-label={`Keep mine: ${label}`} onClick={() => { onChoose(field, "yours"); }}>
              Keep mine
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
