import { useEffect, useId, useLayoutEffect, useRef, type FormEvent, type KeyboardEvent, type ReactElement } from "react";
import { SHEET_LINE_NOTE_MAX, SHEET_LINE_WHY_MAX, planShowsWords, type SheetLineChanges } from "@omnitwin/types";
import { ActivityIndicator } from "../shared/Activity.js";
import { BY_HAND } from "../../lib/stay-in-sight.js";
import { draftFault, pressWords, toldLine, type LineDraft, type LineWork, type SheetLine } from "./line-work.js";
import "./line-changes.css";

// ---------------------------------------------------------------------------
// "Change", open under one line of the approved sheet
//
// One field, the number, open with the number that stands selected: what is
// typed replaces it. The note, and why, can be written as well, behind a press
// of their own after the number; neither is asked for. What the change does to
// everybody else is said beside the button that does it.
//
// Everything that can appear later (a refusal, what a colleague did meanwhile)
// appears below the buttons, so that none of them moves from under a finger.
// ---------------------------------------------------------------------------

/** What a change does, said before it is made. */
export const CHANGE_CONSEQUENCE = "The hallkeepers are asked to look. A copy already printed says that it is out of date only when somebody scans it. Print the sheet again and swap the copies.";
/** Who reads what is written, said under each field. */
export const NOTE_READERS = "Read by the floor, and by whoever drew the plan if the event is open to them.";
export const WHY_READERS = "Printed on the venue's own copies.";

export interface ChangeLineProps {
  readonly line: SheetLine;
  readonly changes: SheetLineChanges;
  readonly work: LineWork;
  /** Said first where somebody has checked the line: when, as the page writes a time; null where nobody has. */
  readonly checked: string | null;
  readonly onDraft: (draft: LineDraft) => void;
  readonly onPress: () => void;
  /** Lets go of what was typed. */
  readonly onCancel: () => void;
  /** Closes the form and keeps what was typed: a key pressed in passing takes nothing. */
  readonly onLeave: () => void;
  readonly onReadAgain: () => void;
  /** The sheet is being read again now. */
  readonly reading: boolean;
}

/** Reads the sheet again in its place. */
export function ReadSheetAgain({ reading, onRead }: { readonly reading: boolean; readonly onRead: () => void }): ReactElement {
  return <button type="button" className="hkf-change__quiet" aria-disabled={reading} aria-busy={reading} onClick={() => { if (!reading) onRead(); }}>
    {reading && <ActivityIndicator size={16} />}
    {reading ? "Reading the sheet again…" : "Read the sheet again"}
  </button>;
}

export function ChangeLine({ line, changes, work, checked, onDraft, onPress, onCancel, onLeave, onReadAgain, reading }: ChangeLineProps): ReactElement {
  const { draft, state } = work;
  const id = useId();
  const number = useRef<HTMLInputElement>(null);
  const note = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const going = state.kind === "going";
  const told = toldLine(work, line);
  const fault = work.tried && !going ? draftFault(work, told) : null;
  const onPlan = changes.lines.find((changed) => changed.rowKey === line.key)?.onPlan ?? line.qty;

  // The number is there to be typed over, and the whole form is in sight above a phone's keyboard.
  useEffect(() => {
    number.current?.focus({ preventScroll: true });
    number.current?.select();
    form.current?.scrollIntoView({ block: "nearest" });
  }, []);
  const draftNote = draft.note;
  const noteOpen = draftNote !== null;
  const noteWasOpen = useRef(noteOpen);
  useEffect(() => {
    if (noteOpen && !noteWasOpen.current) note.current?.focus();
    noteWasOpen.current = noteOpen;
  }, [noteOpen]);
  // An answer stands below the buttons, on a phone below the edge of the screen: it comes into sight as it is said.
  // Only an answer does: nothing else moves the page under somebody who is typing.
  const said = useRef<HTMLDivElement>(null);
  const wasGoing = useRef(going);
  /** The answer has been brought into sight, and nobody has touched the page since. */
  const shown = useRef(false);
  useEffect(() => {
    if (wasGoing.current && !going) {
      said.current?.scrollIntoView({ block: "nearest" });
      shown.current = true;
    }
    wasGoing.current = going;
  }, [going]);
  // The sheet is read again behind some answers, and what it brings stands above them: the line grows by a colleague's
  // change and pushes the answer off the screen. It is held where it was, by every drawing, until somebody has the page.
  useLayoutEffect(() => {
    if (shown.current) said.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
  });
  useEffect(() => {
    const theirs = new AbortController();
    for (const kind of BY_HAND) window.addEventListener(kind, () => { shown.current = false; }, { capture: true, passive: true, signal: theirs.signal });
    return () => { theirs.abort(); };
  }, []);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (going) return;
    if (draftFault(work, told) !== null) number.current?.focus();
    onPress();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || going) return;
    event.preventDefault();
    event.stopPropagation();
    onLeave();
  };
  return <form ref={form} className="hkf-change" aria-label={`Change ${line.name}, ${line.zone}`} noValidate onSubmit={submit} onKeyDown={onKeyDown}>
    {checked !== null && <p className="hkf-change__checked">{`This line was checked${checked === "" ? "" : ` ${checked}`}. That check will not stand once the line is changed.`}</p>}
    <div className="hkf-change__number">
      <label htmlFor={`${id}-number`}>{`${line.name}: how many now?`}</label>
      <input ref={number} id={`${id}-number`} type="text" inputMode="numeric" autoComplete="off" enterKeyHint="done" maxLength={5}
        value={draft.quantity} readOnly={going} aria-invalid={fault !== null} aria-describedby={`${id}-plan${fault === null ? "" : ` ${id}-fault`}`}
        onChange={(event) => { onDraft({ ...draft, quantity: event.target.value }); }} />
      <span id={`${id}-plan`}>{planShowsWords(onPlan)}</span>
    </div>
    {fault !== null && <p id={`${id}-fault`} className="hkf-change__fault" role="alert">{fault}</p>}
    {draftNote === null
      ? <button type="button" className="hkf-change__more" aria-disabled={going} onClick={() => { if (!going) onDraft({ ...draft, note: { text: told.notes, from: told.notes } }); }}>Change the note, or say why</button>
      : <div className="hkf-change__words">
        <label htmlFor={`${id}-note`}>Note on this line</label>
        <textarea ref={note} id={`${id}-note`} rows={3} maxLength={SHEET_LINE_NOTE_MAX} value={draftNote.text} readOnly={going} aria-describedby={`${id}-note-read`}
          onChange={(event) => { onDraft({ ...draft, note: { ...draftNote, text: event.target.value } }); }} />
        <small id={`${id}-note-read`}>{NOTE_READERS}</small>
        <label htmlFor={`${id}-why`}>Why (optional)</label>
        <input id={`${id}-why`} type="text" autoComplete="off" maxLength={SHEET_LINE_WHY_MAX} value={draft.why} readOnly={going} aria-describedby={`${id}-why-read`}
          onChange={(event) => { onDraft({ ...draft, why: event.target.value }); }} />
        <small id={`${id}-why-read`}>{WHY_READERS}</small>
      </div>}
    <p id={`${id}-after`} className="hkf-change__after">{CHANGE_CONSEQUENCE}</p>
    <div className="hkf-change__actions">
      <button type="submit" className="hkf-change__press" aria-disabled={going} aria-busy={going} aria-describedby={`${id}-after`}>
        {going && <ActivityIndicator size={18} />}
        {going ? "Changing the line…" : pressWords(work, told)}
      </button>
      <button type="button" className="hkf-change__quiet" aria-disabled={going} onClick={() => { if (!going) onCancel(); }}>Cancel</button>
    </div>
    {(state.kind === "refused" || state.kind === "unheard") && <div ref={said} className="hkf-change__said" role="alert">
      <p>{state.words}</p>
      {state.kind === "refused" && state.readAgain && <ReadSheetAgain reading={reading} onRead={onReadAgain} />}
    </div>}
  </form>;
}
