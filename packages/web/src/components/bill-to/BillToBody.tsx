import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { useAnswerInSight } from "../../lib/answer-in-sight.js";
import { ActivityIndicator } from "../shared/Activity.js";
import {
  BILL_TO_FIELDS, addressInline, beginWords, givenWords, mistakesOf, typeIn,
  type BillToDraft, type BillToField, type BillToOnRecord, type BillToReader, type BillToWords,
} from "./bill-to-form.js";
import type { BillToState } from "./use-bill-to.js";
import "./BillTo.css";

// ---------------------------------------------------------------------------
// What is on record and its form (T-NNN), one for the client's page and the
// desk: each gives its own words and its own classes. The form opens with what
// is on record, which stays shown above it, so that somebody else's newer words
// and one's own stand together until one of them is saved.
// ---------------------------------------------------------------------------

/** The classes of the page it stands on. */
export interface BillToLook {
  readonly line: string;
  readonly hint: string;
  readonly error: string;
  readonly field: string;
  readonly actions: string;
  readonly primary: string;
  readonly quiet: string;
}

interface Copy {
  /** Before the name: "Made out to". */
  readonly madeOutTo: string;
  /** Before the reference: "Their own reference is". */
  readonly referenceIs: string;
  /** Written as on an envelope, line under line, and not as one sentence. */
  readonly inLines: boolean;
  /** What the form and "Change" are about, for whoever does not see where they stand. */
  readonly about: string;
  readonly reference: string;
  readonly referenceHint: string;
  /** Under the form, for whoever fills it in. */
  readonly readBy?: string;
  /** Where nobody has said yet and the form waits for a press; without it the form is there from the start. */
  readonly nobody?: { readonly words: string; readonly press: string };
}
export const COPY: Readonly<Record<BillToReader, Copy>> = {
  client: {
    madeOutTo: "The venue has this for your invoices:", referenceIs: "Your own reference:", inLines: true, about: "the name and address for your invoices", reference: "Your own reference",
    referenceHint: "Only if you need one on it, an order number for example.", readBy: "The venue team reads this.",
  },
  office: {
    madeOutTo: "Made out to", referenceIs: "Their own reference is", inLines: false, about: "whom the invoices are made out to", reference: "The client\u2019s own reference",
    referenceHint: "Only if they need one on it, an order number for example.",
    nobody: { words: "Nobody has said yet whom to make the invoices out to.", press: "Add it" },
  },
};

export function BillToBody<View extends BillToOnRecord>({ state, view, reader, look, mayChange = true, beside }: {
  readonly state: BillToState<View>;
  readonly view: View;
  readonly reader: BillToReader;
  readonly look: BillToLook;
  readonly mayChange?: boolean;
  /** What stands beside the fields, for the words as they are typed. */
  readonly beside?: (words: BillToWords<View>) => ReactNode;
}): ReactElement {
  const copy = COPY[reader];
  const onRecord = view.name !== null && view.address !== null;
  const words = state.words ?? (mayChange && !onRecord && view.asks && copy.nobody === undefined ? beginWords(view) : null);
  const rootRef = useRef<HTMLDivElement>(null);
  /** Where the keyboard goes once what it stood on has gone. */
  const goes = useRef<"open" | "name" | null>(null);
  const answer = useAnswerInSight<HTMLParagraphElement>(words?.sending === true);
  const done = words === null ? state.done : null;
  const doneBefore = useRef(done);
  useLayoutEffect(() => {
    // The form went by itself, and the keyboard with it unless somebody has it elsewhere.
    if (done !== null && done !== doneBefore.current && (document.activeElement === null || document.activeElement === document.body)) goes.current = "open";
    doneBefore.current = done;
    if (goes.current === null) return;
    const place = rootRef.current?.querySelector<HTMLElement>(`[data-goes="${goes.current}"]`) ?? null;
    goes.current = null;
    place?.focus({ preventScroll: true });
  });
  const open = (): void => {
    goes.current = "name";
    state.change(beginWords(view));
  };
  const cancel = (): void => {
    goes.current = "open";
    // A save that was never answered may stand by now: what is shown next is read first.
    const unsure = words !== null && words.unanswered.length > 0;
    state.change(null);
    if (unsure) void state.read();
  };
  const given = givenWords(view, reader);
  const said = words?.said ?? null;
  const settled = said === null ? answer : undefined;

  return (
    <div ref={rootRef} className="bill-to">
      {view.name !== null && view.address !== null && (
        <>
          {copy.inLines ? (
            <p ref={settled} className={`${look.line} bill-to__lines`} data-testid="bill-to-standing">
              {`${copy.madeOutTo}\n`}<strong>{view.name}</strong>{`\n${view.address}${view.reference === null ? "" : `\n${copy.referenceIs} ${view.reference}`}`}
            </p>
          ) : (
            <p ref={settled} className={look.line} data-testid="bill-to-standing">
              {copy.madeOutTo} <strong>{view.name}</strong>, {addressInline(view.address)}.{view.reference !== null && ` ${copy.referenceIs} ${view.reference}.`}
            </p>
          )}
          {given !== null && <p className={look.hint}>{given}</p>}
        </>
      )}
      {!onRecord && copy.nobody !== undefined && view.asks && <p className={look.line}>{copy.nobody.words}</p>}
      <p role="status" className={`${look.line} bill-to__saved`}>{done}</p>
      {words === null ? mayChange && (onRecord || copy.nobody !== undefined) && (
        <div className={look.actions}>
          <button type="button" className={look.quiet} data-goes="open" onClick={open}>
            {onRecord ? <>Change<span className="vv-sr-only"> {copy.about}</span></> : copy.nobody?.press}
          </button>
        </div>
      ) : (
        <BillToForm words={words} copy={copy} reader={reader} look={look} answer={answer} onType={(part) => { state.change(typeIn(words, part)); }} onSave={() => { void state.save(words); }}
          onCancel={copy.nobody === undefined && !onRecord ? null : cancel}>
          {beside?.(words)}
        </BillToForm>
      )}
    </div>
  );
}

function BillToForm({ words, copy, reader, look, answer, onType, onSave, onCancel, children }: {
  readonly words: BillToWords;
  readonly copy: Copy;
  readonly reader: BillToReader;
  readonly look: BillToLook;
  readonly answer: RefObject<HTMLParagraphElement>;
  readonly onType: (part: Partial<BillToDraft>) => void;
  readonly onSave: () => void;
  readonly onCancel: (() => void) | null;
  readonly children: ReactNode;
}): ReactElement {
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const { typed, sending, said } = words;
  /** Presses of Save with a mistake in the form: from the first one on, each is said at its field. */
  const [tries, setTries] = useState(0);
  const mistakes = tries > 0 ? mistakesOf(typed) : {};
  useLayoutEffect(() => {
    if (tries > 0) formRef.current?.querySelector<HTMLElement>("[aria-invalid=\"true\"]")?.focus();
  }, [tries]);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (sending) return;
    if (Object.keys(mistakesOf(typed)).length > 0) setTries((count) => count + 1);
    else onSave();
  };
  const labels: Readonly<Record<BillToField, string>> = { name: "Name", address: "Address", reference: copy.reference };
  // A client's browser can offer their own; it knows nothing of the client at the venue's desk.
  const offered: Readonly<Record<BillToField, string>> = reader === "client" ? { name: "name", address: "street-address", reference: "off" } : { name: "off", address: "off", reference: "off" };

  return (
    <form ref={formRef} className="bill-to__form" noValidate aria-label={`${copy.about.charAt(0).toUpperCase()}${copy.about.slice(1)}`} data-held={sending} onSubmit={submit}>
      {BILL_TO_FIELDS.map((field) => {
        const wrong = mistakes[field];
        const hint = field === "reference" ? copy.referenceHint : null;
        const described = [wrong === undefined ? null : `${id}-${field}-mistake`, hint === null ? null : `${id}-${field}-hint`].filter((one) => one !== null).join(" ");
        const box = {
          id: `${id}-${field}`, name: field, value: typed[field], readOnly: sending, autoComplete: offered[field], "aria-invalid": wrong !== undefined, "aria-describedby": described === "" ? undefined : described,
          ...(field === "name" ? { "data-goes": "name" } : {}),
        };
        return (
          <div key={field} className={look.field}>
            <label htmlFor={box.id}>{labels[field]}</label>
            {field === "address"
              ? <textarea {...box} rows={4} onChange={(event) => { onType({ address: event.target.value }); }} />
              : <input {...box} type="text" onChange={(event) => { onType({ [field]: event.target.value }); }} />}
            {hint !== null && <p id={`${id}-${field}-hint`} className={look.hint}>{hint}</p>}
            {wrong !== undefined && <p id={`${id}-${field}-mistake`} className={look.error}>{wrong}</p>}
          </div>
        );
      })}
      {children}
      {said !== null && <p ref={answer} role="alert" className={look.error}>{said}</p>}
      <div className={look.actions}>
        {/* Never switched off: the keyboard stays on it while the save is on its way. */}
        <button type="submit" className={look.primary} aria-disabled={sending} aria-busy={sending}>
          {sending && <ActivityIndicator size={18} />}
          {sending ? "Saving…" : "Save"}
        </button>
        {onCancel !== null && !sending && <button type="button" className={look.quiet} onClick={onCancel}>Cancel</button>}
      </div>
      {copy.readBy !== undefined && <p className={look.hint}>{copy.readBy}</p>}
    </form>
  );
}
