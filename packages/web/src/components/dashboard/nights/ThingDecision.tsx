import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { NIGHT_REVIEW_NOTE_MAX } from "@omnitwin/types";
import { useFigureFault } from "../../../hooks/use-figure-fault.js";
import { useKeptFocus } from "../../requests/use-kept-focus.js";
import { SavedOrYours } from "../SavedOrYours.js";
import {
  amountRefusal, chargeOf, chosen, isUntouched, NOTHING_TO_CHARGE, readAmount, stillStands, withAmount, withNote, withNothing,
  type DecisionField, type ThingDraft, type ThingRead,
} from "./night-review-draft.js";
import "../../shared/ForestTick.css";

// ---------------------------------------------------------------------------
// What is charged for one thing, under its sentence, where the floor has the
// camera: an amount in pounds, or a tick that says there is nothing to
// charge, and a note where one helps. Nothing is chosen for the person.
//
// Decided already, it stands as it was decided until somebody presses Change.
// ---------------------------------------------------------------------------

const FIELD_NAMES: Readonly<Record<DecisionField, string>> = { charge: "Charge", note: "Note" };
const NONE_WRITTEN: Readonly<Record<DecisionField, string>> = { charge: "Not chosen", note: "No note" };

export interface ThingDecisionProps {
  readonly read: ThingRead;
  /** The id of the thing's own sentence, which names what stands here. */
  readonly sentenceId: string;
  /** When the night was last looked through, and by whom; null while it never was. */
  readonly look: { readonly at: string; readonly byName: string } | null;
  /** It is on its way to the venue: it can be read, and not changed. */
  readonly locked: boolean;
  /** Counts the presses that were held back for what is not chosen: with each, this says what it lacks. */
  readonly refused: number;
  /** What is typed now, or null where that is what is saved. */
  readonly onDraft: (draft: ThingDraft | null) => void;
  /** Enter in the amount: on to what is still to choose. */
  readonly onNext: () => void;
}

export function ThingDecision({ read, sentenceId, look, locked, refused, onDraft, onNext }: ThingDecisionProps): ReactElement {
  const { item, draft, saved, lacks, mine } = read;
  const rootRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const amountId = useId();
  const noteId = useId();
  // Opened to be changed, until the night is next looked through.
  const [changingSince, setChangingSince] = useState<string | null>(null);
  const [noting, setNoting] = useState(false);
  /** Where the keyboard goes with the next painting: each press here takes its own button away. */
  const goesTo = useRef<"first" | "note" | null>(null);
  const amount = draft.nothing ? "" : draft.amount;
  const figure = useFigureFault(amount, readAmount, amountRefusal);
  const fault = draft.nothing ? null : figure.fault;

  const heldBack = useRef(refused);
  useEffect(() => {
    if (heldBack.current === refused) return;
    heldBack.current = refused;
    if (lacks === "choose" || lacks === "correct") figure.refuse();
  });

  const first = (): HTMLElement | null => rootRef.current?.querySelector<HTMLElement>("[data-first], .saved-or-yours") ?? null;
  useLayoutEffect(() => {
    const place = goesTo.current;
    if (place === null) return;
    goesTo.current = null;
    (place === "note" ? noteRef.current : first())?.focus();
  });
  // And where a colleague's change takes a field away from under it.
  const keptFocus = useKeptFocus(first);

  const change = (next: ThingDraft): void => {
    if (!locked) onDraft(isUntouched(read, next) ? null : next);
  };
  const onAmountKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    figure.leave();
    onNext();
  };

  const lookedAt = look?.at ?? "";
  const open = !item.decided || lacks !== null || mine || changingSince === lookedAt;
  const settle = lacks === "settle";
  return (
    <div ref={rootRef} className="nights-decision" role="group" aria-labelledby={sentenceId} data-thing={item.id} {...keptFocus}>
      {!open && (
        <>
          <p className="nights-decided">
            <span className="nights-decided-charge">{saved.charge}</span>
            {saved.note !== "" && <span className="nights-decided-note">{saved.note}</span>}
          </p>
          <button type="button" className="nights-text" data-first aria-disabled={locked} aria-describedby={sentenceId} onClick={() => {
            if (locked) return;
            goesTo.current = "first";
            setChangingSince(lookedAt);
          }}>
            Change
          </button>
        </>
      )}
      {settle && (
        <SavedOrYours
          yields
          words={`${look === null ? "A colleague" : look.byName} decided on this after you began. Choose which it is to be.`}
          disabled={locked}
          fields={read.ask.map((field) => ({
            field, label: FIELD_NAMES[field], saved: saved[field] || NONE_WRITTEN[field],
            yours: (field === "charge" ? chargeOf(draft) : draft.note.trim()) || NONE_WRITTEN[field],
          }))}
          onChoose={(field, choice) => {
            goesTo.current = "first";
            change(chosen(read, field, choice));
          }}
        />
      )}
      {open && !settle && (
        <>
          {lacks === "check" && (
            <div className="nights-check">
              <p>This was changed after you chose {chargeOf(draft) === NOTHING_TO_CHARGE ? "that there is nothing to charge" : chargeOf(draft)}. Read it again.</p>
              <button type="button" className="enq-quiet" data-first aria-disabled={locked} onClick={() => {
                if (locked) return;
                goesTo.current = "first";
                change(stillStands(read));
              }}>
                {chargeOf(draft)} still stands
              </button>
            </div>
          )}
          <div className="nights-fields">
            <div className="nights-amount">
              <label htmlFor={amountId}>Charge in pounds</label>
              <input
                id={amountId}
                data-first={lacks === "check" ? undefined : true}
                inputMode="decimal"
                enterKeyHint="next"
                autoComplete="off"
                value={amount}
                readOnly={locked}
                aria-invalid={fault !== null}
                aria-describedby={fault === null ? undefined : figure.faultId}
                onChange={(event) => { change(withAmount(read, event.target.value)); }}
                onBlur={figure.leave}
                onKeyDown={onAmountKey}
              />
            </div>
            <label className="nights-nothing">
              <input type="checkbox" className="forest-tick" checked={draft.nothing} aria-disabled={locked} onChange={(event) => { change(withNothing(read, event.target.checked)); }} />
              {NOTHING_TO_CHARGE}
            </label>
          </div>
          {fault !== null && <p id={figure.faultId} className="nights-fault">{fault}</p>}
          {draft.note !== "" || noting ? (
            <div className="nights-note">
              <label htmlFor={noteId}>Note</label>
              <textarea
                id={noteId}
                ref={noteRef}
                rows={2}
                maxLength={NIGHT_REVIEW_NOTE_MAX}
                value={draft.note}
                readOnly={locked}
                onChange={(event) => { setNoting(true); change(withNote(read, event.target.value)); }}
              />
            </div>
          ) : (
            <button type="button" className="nights-text" aria-disabled={locked} aria-describedby={sentenceId} onClick={() => {
              if (locked) return;
              goesTo.current = "note";
              setNoting(true);
            }}>
              Add a note
            </button>
          )}
          {item.decided && (
            <button type="button" className="nights-text" aria-disabled={locked} aria-describedby={sentenceId} onClick={() => {
              if (locked) return;
              goesTo.current = "first";
              setChangingSince(null);
              setNoting(false);
              onDraft(null);
            }}>
              Keep {saved.charge === NOTHING_TO_CHARGE ? "it at nothing to charge" : saved.charge}
            </button>
          )}
        </>
      )}
    </div>
  );
}
