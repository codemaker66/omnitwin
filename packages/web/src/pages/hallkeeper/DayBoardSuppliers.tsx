import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from "react";
import type { CreateSupplierArrival, SupplierArrival, SupplierArrivalStep } from "@omnitwin/types";
import { SavedOrYours } from "../../components/dashboard/SavedOrYours.js";
import { ActivityIndicator, ActivityStatus } from "../../components/shared/Activity.js";
import { mintRequestKey } from "../../components/requests/requests-context.js";
import { unsentWords, useUnsentWords } from "../../lib/unsent-words.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { formatInlineDay, formatWallTime, msToWallInput, wallInputToMs } from "../diary/lib/board-time.js";
import { AsReadHeading } from "./DayBoardAsRead.js";
import { boardDayRange, type DayBoundary } from "./lib/board-day.js";
import type { DayBoardSlot } from "./lib/day-board-state.js";
import {
  DRAFT_LABELS, EMPTY_DRAFT, anythingTyped, boxesToSettle, changedBoxes, draftOf, meetSaved, settleBox, type Draft, type DraftField, type SupplierWords,
} from "./lib/supplier-draft.js";
import { ARRIVAL_LATE_AFTER_MS, isLateAtDoor } from "./lib/supplier-notices.js";
import { boardDayOf, bookingOnBoardDay, supplierTimes, type SupplierTimes } from "./lib/supplier-times.js";
import { newArrivalKey, type ArrivalOutcome, type ChangedArrival, type SupplierArrivalsApi, type TypedIn } from "./lib/use-supplier-arrivals.js";

// ---------------------------------------------------------------------------
// Who comes to the building for this booking (T-692): each supplier due on
// the board's day, with when they are due, the door they come in by, who to
// ring and the office's note. The board's read holds two nights' small hours
// (the night before its day, and its own), so a supplier due on another day
// is listed only while they still need the door, marked in and not out, or
// late on today's board, or once they left on the board's day or were tapped
// on it, and their due line names that day. The floor marks each one arrived
// and gone on today's board, and can undo a mistaken tap; the office adds,
// changes and removes them. A supplier of the booking due on a day it does not
// cover (a change of its length leaves them at the time agreed) is named too,
// from the booking's own read, for the office to change onto the day shown or
// remove. Times are typed for the board's day: one before
// the boundary hour is that night, so nothing is saved until the venue's
// boundary hour is read. A change goes from the copy the form was opened on,
// so a colleague's newer change is refused rather than overwritten: the form
// then takes what changed, keeps what was typed and asks about a box that both
// changed, and the next Save goes from the newer copy. An add
// carries one key however often it is saved, so it is made once. What is typed
// after a Save set out, or put right before an add is saved again, is not in
// what the server then has: the form stays open on it, an add's as a change of
// the supplier just made, and says so. One form at a time: another is not
// opened over one that holds something typed; the form says so, or the line
// beside "Add a supplier" while its supplier is not listed yet. An open form
// and what is typed in it are kept for whoever typed it, at their venue, for as
// long as the page lives, so a panel drawn afresh (the day read again once the
// venue's night hours arrive, the slot closed and opened again, another page
// looked at and the board come back to) is as it was left, still being saved
// if it was; who was tapped on the board's day is kept as long as the board is
// open. A change form stays open while its supplier is read; once a read
// no longer holds them, it closes and says why. Each refusal says so in
// words, beside the supplier it is about (or the booking, once the supplier
// has gone from the board), and the keyboard's place is kept: on the control
// that opened a form or a question, else "Add a supplier".
// ---------------------------------------------------------------------------

type ArrivalsActions = Pick<SupplierArrivalsApi,
  "status" | "readAtMs" | "reading" | "ofBooking" | "answered" | "busy" | "failures" | "step" | "undo" | "add" | "change" | "remove" | "refresh" | "noteUnsaved" | "failedAbout" | "sayAgainstBooking" | "forgetRefusal">;

/** Where the keyboard goes back to after the add form closes, or a supplier goes. */
const ADD_TARGET = "add";

/** Said while the venue's night hours are unread; no longer true once they are. */
const NIGHT_HOURS_UNREAD = "The venue’s night hours are not read yet, so these times cannot be placed. Save again in a moment.";

/** Said while a box typed in here has also been changed there. */
const CHOOSE_EACH = "Not saved yet: this supplier was changed since you opened it. Choose what each of these is to say, then save again.";
/** Said once nothing is left to choose. */
const CHECK_AND_SAVE = "Not saved yet: this supplier was changed since you opened it. The form has those changes now, with what you typed: check it, then save again.";
/** Said to a Save pressed before the choice is made. */
const CHOOSE_FIRST = "Choose what each of these is to say first.";
/** Said to whoever would open another form over this one. Never that it is not
 *  saved: a Save from it may have gone in without an answer. */
const finishFirstWords = (submitLabel: string): string => `${submitLabel} or cancel this first, then open another.`;
const STILL_SAVING = "This is still being saved. Wait for its answer first.";

/** Why a form still open is not saved as it stands: the supplier was changed
 *  since it was opened; or it was saved, but not with what it says now. */
type Unsaved = "changed" | "added" | "saved";
const UNSAVED_WORDS: Readonly<Record<Unsaved, string>> = {
  changed: CHECK_AND_SAVE,
  added: "Added, but without your latest changes: check the form, then save again.",
  saved: "Saved, but without your latest changes: check the form, then save again.",
};

/** A form open in a booking's panel: the add form, with the key its add
 *  carries, or a change, from the revision it was opened on, of the supplier
 *  named (so the panel can say whose change was not saved once a read no
 *  longer holds them). One that began as the add of that supplier goes on
 *  where it was, at the panel's foot, so the keyboard stays in it. */
interface ChangeForm { readonly kind: "change"; readonly id: string; readonly revision: number; readonly name: string; readonly begunAsAdd?: boolean }
interface AddForm { readonly kind: "add"; readonly key: string }
type OpenForm = AddForm | ChangeForm;

/** An open form as it is kept, with the board day and booking it is for. */
interface KeptForm {
  readonly form: OpenForm;
  /** What the form opened with: the supplier as they stood, or nothing. */
  readonly was: Draft;
  /** What it holds now; null until it is first drawn. */
  readonly draft: Draft | null;
  /** Each Save whose answer never came, and one on its way: any may have gone in. */
  readonly sent: readonly Draft[];
  /** A Save was refused as made from an older copy, and the newer one is not taken in yet. */
  readonly stale: boolean;
  /** Boxes typed in here and changed there, waiting for the person's choice; none once Save is pressed. */
  readonly asked: readonly DraftField[];
  /** Why it is not saved as it stands; null when nothing says so, and once Save is pressed. */
  readonly unsaved: Unsaved | null;
  /** The supplier was only just added from it, and no read has held them yet. */
  readonly awaited: boolean;
  /** Its Save is on its way: said by the form, wherever it is drawn again. */
  readonly saving: boolean;
  readonly boardDate: string;
  readonly bookingId: string;
  /** The booking's title, to say what left the day if it does. */
  readonly bookingTitle: string;
}

/** Whose open forms, and at which venue. */
export interface SupplierForms {
  readonly person: string;
  readonly venueId: string;
}

type KeptForms = ReadonlyMap<string, KeptForm>;
const NO_FORMS: KeptForms = new Map();

/** Whether it holds what a reload would lose: something typed, or a Save on its way. */
function isWritten(kept: KeptForm): boolean {
  return kept.saving || changedBoxes(wordsOf(kept)).length > 0;
}

function wordsOf({ was, draft, asked }: KeptForm): SupplierWords {
  return { was, draft: draft ?? was, asked };
}

/** Whether something was typed in it after the Save now answered set out. */
function typedSinceSent(kept: KeptForm): boolean {
  const sent = kept.sent.at(-1);
  return sent !== undefined && changedBoxes({ was: sent, draft: kept.draft ?? kept.was, asked: [] }).length > 0;
}

/**
 * The office's open forms, kept under the person who opened them and their
 * venue, by board day and booking (formKey), each with what is typed in it. A
 * panel drawn afresh, as when the board reads its day again once the venue's
 * night hours arrive, a slot closed and opened again, or the board left for
 * another page and come back to, opens the same form as it was left, an add
 * with the key it is saved with. A form is let go when it is cancelled or its
 * change is made, once its booking has left the day (formsOffTheDay), or with
 * the board when nothing was typed in it.
 */
export const supplierFormsKept = unsentWords<KeptForms>(
  (forms) => [...forms.values()].filter(isWritten).length,
  (count) => count === 1 ? "a supplier's details" : `the details of ${String(count)} suppliers`,
);

/** Changes one kept form, or lets it go when given null. */
function keepForm({ person, venueId }: SupplierForms, key: string, next: (kept: KeptForm | null) => KeptForm | null): void {
  supplierFormsKept.change(person, venueId, (held) => {
    const before = held?.get(key) ?? null;
    const after = next(before);
    if (after === before) return held;
    const forms = new Map(held ?? NO_FORMS);
    if (after === null) forms.delete(key);
    else forms.set(key, after);
    return forms.size === 0 ? null : forms;
  });
}

/** The open forms of the person signed in, at this venue. */
export function useSupplierForms(venueId: string | null): SupplierForms {
  const person = useAuthStore((state) => state.user?.id ?? "");
  const forms = useMemo(() => ({ person, venueId: venueId ?? "" }), [person, venueId]);
  // The board gone, a form in which nothing was typed goes with it: opened
  // again it starts from the supplier as they then stand.
  useEffect(() => () => {
    for (const [key, kept] of supplierFormsKept.recall(forms.person, forms.venueId) ?? NO_FORMS) {
      if (!isWritten(kept)) keepForm(forms, key, () => null);
    }
  }, [forms]);
  return forms;
}

/** Where a booking's open form is kept: one per board day and booking. */
function formKey(boardDate: string, bookingId: string): string {
  return `${boardDate}|${bookingId}`;
}

/** The form open there as it stands this moment, drawn or not. */
function formAt(forms: SupplierForms, key: string): KeptForm | null {
  return supplierFormsKept.recall(forms.person, forms.venueId)?.get(key) ?? null;
}

/** What a form had not saved when its booking left the day, in the board's
 *  words; null for an add form in which nothing was typed. After a Save that
 *  was answered, that only what was typed since is not in; after one not
 *  known to have gone in, that nobody can tell: a booking moved takes its
 *  suppliers with it, so what was sent may stand on its new day. */
function unsavedWords(kept: KeptForm): string | null {
  const gone = `${kept.bookingTitle} is no longer on this day`;
  const sent = kept.sent.at(-1);
  if (kept.form.kind === "change") {
    if (kept.unsaved === "saved") return `${gone}. The change to ${kept.form.name} was saved, but not what was typed after it.`;
    return sent === undefined
      ? `${gone}, so the change to ${kept.form.name} was not saved.`
      : `${gone}. No answer came to say that the change to ${kept.form.name} was saved, so nobody can tell from here whether it was. Look at the booking on its own day before you make it again.`;
  }
  if (sent !== undefined) {
    return `${gone}. No answer came to say that ${sent.supplierName.trim()} was added, so nobody can tell from here whether they were. Look at the booking on its own day before you add them again.`;
  }
  if (kept.draft === null || !anythingTyped(kept.draft)) return null;
  const named = kept.draft.supplierName.trim();
  return `${gone}, so ${named.length > 0 ? named : "the supplier being added"} was not added.`;
}

/** What a form let go with its booking leaving the day had not saved, in the board's words. */
export interface FormOffTheDay {
  readonly boardDate: string;
  readonly words: string;
}

/**
 * Lets go of the forms kept for a board day whose booking is no longer on it
 * (moved to another day in the Diary, cancelled, released): the panel that
 * would have said the change was not saved closed with the booking's slot.
 * Says what each held, for the page's left-the-day notices: a change form
 * always, an add form when anything was typed into it. Kept, a change form
 * would come back from its old copy if the booking came back to the day, and
 * its Save be refused as stale. One whose Save is on its way is left to that
 * answer: when the day is next read, it has gone in or is let go here.
 */
export function formsOffTheDay(forms: SupplierForms, boardDate: string, onTheDay: ReadonlySet<string>): readonly FormOffTheDay[] {
  const left: FormOffTheDay[] = [];
  for (const [key, kept] of supplierFormsKept.recall(forms.person, forms.venueId) ?? NO_FORMS) {
    if (kept.boardDate !== boardDate || onTheDay.has(kept.bookingId) || kept.saving) continue;
    keepForm(forms, key, () => null);
    const words = unsavedWords(kept);
    if (words !== null) left.push({ boardDate, words });
  }
  return left;
}

/** Whether a booking has a form open, typed in or not: drawn afresh with its
 *  panel, it takes the keyboard that the panel let go. */
export function hasFormOpen(forms: SupplierForms, boardDate: string, bookingId: string): boolean {
  return formAt(forms, formKey(boardDate, bookingId)) !== null;
}

/** Whether a booking that leaves the day has a form to be said in a notice,
 *  which takes the keyboard as it arrives (FormLeftTheDay). */
export function leavesAFormUnsaved(forms: SupplierForms, boardDate: string, bookingId: string): boolean {
  const kept = formAt(forms, formKey(boardDate, bookingId));
  return kept !== null && !kept.saving && unsavedWords(kept) !== null;
}

/**
 * A form let go when its booking left the day, said among the page's
 * left-the-day notices until put away. Its words are its OK's description,
 * and the list's live region says them as the notice arrives. The closing
 * panel took the keyboard's place with it: it comes here, unless it had gone
 * elsewhere.
 */
export function FormLeftTheDay({ words, onDismiss }: { readonly words: string; readonly onDismiss: () => void }): ReactElement {
  const id = useId();
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) okRef.current?.focus();
  }, []);
  return (
    <div className="dayboard-notice dayboard-moved-off">
      <p className="dayboard-moved-off-head" id={id}>{words}</p>
      <button ref={okRef} type="button" className="dayboard-button dayboard-moved-off-ack" aria-describedby={id} onClick={onDismiss}>OK</button>
    </div>
  );
}

/**
 * Who the floor has tapped on each board day (marked in or gone, or a mark
 * taken back), by arrival id, kept above the booking's panel as the open forms
 * are: a supplier from another day keeps their row, and its Undo, for the rest
 * of the board's day, however often the panel is closed and drawn again, so a
 * mistaken tap can still be put right. So does one whose change the office
 * was refused there as made from an older copy, so the refusal has its row to
 * be said beside. The next board day starts with none, and a page loaded
 * afresh with none: they last as long as the page.
 */
export type SupplierTaps = Map<string, ReadonlySet<string>>;

/** One store of taps for as long as the board is open. */
export function useSupplierTaps(): SupplierTaps {
  const [taps] = useState<SupplierTaps>(() => new Map());
  return taps;
}

function blank(value: string): string | null {
  return value.trim().length === 0 ? null : value.trim();
}

/** "Due Sun 15 Nov at 00:30, leaving by 02:00.": the form says back what it will save. */
function dueWords(times: SupplierTimes, timeZone: string, nowMs: number): string {
  const day = (ms: number): string => formatInlineDay(ms, nowMs, timeZone);
  const clock = (ms: number): string => formatWallTime(ms, timeZone);
  const arrives = `Due ${day(times.arrivesMs)} at ${clock(times.arrivesMs)}`;
  // The night the clocks go back reads one hour twice: say which is kept.
  const twice = times.repeated === null ? "" : ` ${times.repeated.typed} comes twice that night, as the clocks go back; this is the second.`;
  if (times.leavesMs === null) return `${arrives}.${twice}`;
  const sameDate = msToWallInput(times.leavesMs, timeZone).slice(0, 10) === msToWallInput(times.arrivesMs, timeZone).slice(0, 10);
  return `${arrives}, leaving by ${sameDate ? "" : `${day(times.leavesMs)} at `}${clock(times.leavesMs)}.${twice}`;
}

function SupplierForm({ title, kept, onType, onSettle, boardDay, dayBoundaryHour, boundary, timeZone, nowMs, busy, finishFirst, submitLabel, onSubmit, onCancel }: {
  readonly title: string;
  /** The form as it is kept above the panel, with what is typed in it. */
  readonly kept: KeptForm;
  readonly onType: (typed: (draft: Draft) => Draft) => void;
  /** A box changed there and typed in here is to say this. */
  readonly onSettle: (field: DraftField, choice: "saved" | "yours") => void;
  /** The board's day the times are typed for, YYYY-MM-DD on the venue's clock. */
  readonly boardDay: string;
  readonly dayBoundaryHour: number;
  /** Whether the venue's boundary hour is read: a time is placed on the board's night only once it is. */
  readonly boundary: DayBoundary["state"];
  readonly timeZone: string;
  readonly nowMs: number;
  readonly busy: boolean;
  /** Counts the times another form was to be opened over this one. */
  readonly finishFirst: number;
  readonly submitLabel: string;
  readonly onSubmit: (fields: Omit<CreateSupplierArrival, "bookingId">) => void;
  readonly onCancel: () => void;
}): ReactElement {
  const words = wordsOf(kept);
  const { was, draft } = words;
  // A box asked about stays in the question until it is chosen, also while it
  // is typed in: the question takes the keyboard whenever its boxes change.
  const { asked } = words;
  const unsettled = boxesToSettle(words).length > 0;
  const [problem, setProblem] = useState("");
  const differs = changedBoxes(words).length > 0;
  const finishWords = finishFirstWords(submitLabel);
  // What a problem asks for, once done, takes it away.
  const stands = problem !== "" && !(problem === NIGHT_HOURS_UNREAD && boundary === "known") && !(problem === CHOOSE_FIRST && !unsettled)
    && !(problem === finishWords && !differs) && !(problem === STILL_SAVING && !busy);
  const unsaved = kept.unsaved === null || asked.length > 0 || (kept.unsaved !== "changed" && !differs) ? "" : UNSAVED_WORDS[kept.unsaved];
  // Asked to finish it first, the form still says why it is not saved.
  const said = !stands ? unsaved : problem === finishWords && unsaved !== "" ? `${unsaved} ${problem}` : problem;
  const id = useId();
  // Opening the form takes the keyboard to its first field. A form drawn
  // again as it was left takes it only if the keyboard lost its place to the
  // document; a place held elsewhere, such as the day's arrows, stays. Decided
  // once, as the form appears.
  const firstRef = useRef<HTMLInputElement>(null);
  const restoredOnOpen = useRef(kept.draft !== null);
  useEffect(() => {
    const active = document.activeElement;
    if (!restoredOnOpen.current || active === null || active === document.body) firstRef.current?.focus();
    // Kept as drawn from here on, typed in or not.
    onType((current) => current);
  }, []);
  // The last box settled takes its buttons with it: the keyboard goes to Save.
  const saveRef = useRef<HTMLButtonElement>(null);
  const settledHere = useRef(false);
  useLayoutEffect(() => {
    if (!settledHere.current || asked.length > 0) return;
    settledHere.current = false;
    saveRef.current?.focus();
  });
  // Another form was to be opened over this one: the keyboard comes to the
  // sentence that says so, once it stands there. Never to Save, nor to a box
  // of the form: the same Enter pressed again, or held down, would save what
  // is half written from either.
  const saidRef = useRef<HTMLParagraphElement>(null);
  const finishAsked = useRef(finishFirst);
  const finishToSay = useRef(false);
  useLayoutEffect(() => {
    if (finishFirst !== finishAsked.current) {
      finishAsked.current = finishFirst;
      finishToSay.current = true;
      setProblem(busy ? STILL_SAVING : finishWords);
    }
    if (!finishToSay.current || said === "") return;
    finishToSay.current = false;
    saidRef.current?.focus();
  });
  const field = (name: DraftField) => ({
    id: `${id}-${name}`,
    value: draft[name],
    onChange: (event: { readonly target: { readonly value: string } }) => {
      const { value } = event.target;
      onType((current) => ({ ...current, [name]: value }));
    },
  });
  const times = supplierTimes(draft.arrives, draft.leaves, boardDay, dayBoundaryHour, timeZone);
  const when = times === null
    ? `For ${formatInlineDay(wallInputToMs(`${boardDay}T12:00`, timeZone) ?? nowMs, nowMs, timeZone)}.`
    : dueWords(times, timeZone, nowMs);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (busy) return;
    if (unsettled) {
      setProblem(CHOOSE_FIRST);
      return;
    }
    if (blank(draft.supplierName) === null || times === null) {
      setProblem("Name the supplier and when they arrive.");
      return;
    }
    if (boundary !== "known") {
      // Which night a time after midnight falls on is the venue's boundary hour's to say.
      setProblem(NIGHT_HOURS_UNREAD);
      return;
    }
    if (times.skipped !== null) {
      // The night the clocks go forward has no 01:30: say what would be kept.
      const { field: which, typed, stored } = times.skipped;
      onType((current) => ({ ...current, [which]: stored }));
      setProblem(`The clocks go forward that night, so there is no ${typed}. It reads ${stored} now; save again to keep it.`);
      return;
    }
    setProblem("");
    onSubmit({
      supplierName: draft.supplierName.trim(),
      category: blank(draft.category),
      arrivesAt: new Date(times.arrivesMs).toISOString(),
      leavesBy: times.leavesMs === null ? null : new Date(times.leavesMs).toISOString(),
      entrance: blank(draft.entrance),
      contact: blank(draft.contact),
      note: blank(draft.note),
    });
  };
  return (
    <form className="dayboard-supplier-form" aria-label={title} onSubmit={submit}>
      <div className="dayboard-supplier-fields">
        <label htmlFor={`${id}-supplierName`}>Supplier<input {...field("supplierName")} ref={firstRef} required maxLength={160} autoComplete="off" /></label>
        <label htmlFor={`${id}-category`}>What they do<input {...field("category")} maxLength={40} placeholder="florist, band" autoComplete="off" /></label>
        <label htmlFor={`${id}-arrives`}>Arrives<input {...field("arrives")} type="time" required aria-describedby={`${id}-when`} /></label>
        <label htmlFor={`${id}-leaves`}>Leaves by<input {...field("leaves")} type="time" aria-describedby={`${id}-when`} /></label>
        <p id={`${id}-when`} className="dayboard-supplier-form-when">
          {boundary === "reading" && <ActivityStatus>Reading the venue’s night hours…</ActivityStatus>}
          {boundary === "retrying" && "The venue’s night hours could not be read yet; trying again."}
          {boundary === "known" && when}
        </p>
        <label htmlFor={`${id}-entrance`} className="is-wide">Door<input {...field("entrance")} maxLength={100} placeholder="the Saloon’s side door" autoComplete="off" /></label>
        <label htmlFor={`${id}-contact`} className="is-wide">Contact on the day<input {...field("contact")} maxLength={160} autoComplete="off" /></label>
        <label htmlFor={`${id}-note`} className="is-wide">Note<textarea {...field("note")} maxLength={500} rows={2} /></label>
      </div>
      {asked.length > 0 && (
        <SavedOrYours
          words={CHOOSE_EACH}
          fields={asked.map((name) => ({ field: name, label: DRAFT_LABELS[name], saved: blank(was[name]) ?? "Nothing", yours: blank(draft[name]) ?? "Nothing" }))}
          disabled={busy}
          onChoose={(name, choice) => { settledHere.current = true; onSettle(name, choice); }}
        />
      )}
      {/* Mounted while empty, so a screen reader hears what is put in it. */}
      <p ref={saidRef} tabIndex={-1} className="dayboard-supplier-problem" role="status">{said}</p>
      <div className="dayboard-supplier-form-actions">
        <button ref={saveRef} type="submit" className="dayboard-seen-button" aria-busy={busy} aria-disabled={busy}>
          {busy && <ActivityIndicator size={14} />}
          {submitLabel}
        </button>
        <button type="button" className="dayboard-text-button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/**
 * Where a supplier stands at the door, in the floor's words; late only on
 * today's board, and only from a read that stands: from one that has since
 * failed, it is what was last read (the heading says when), not a call to the
 * door.
 */
function doorWords(
  arrival: SupplierArrival,
  { nowMs, today, current, dayBoundaryHour, timeZone }: {
    readonly nowMs: number;
    readonly today: boolean;
    readonly current: boolean;
    readonly dayBoundaryHour: number;
    readonly timeZone: string;
  },
): { readonly words: string; readonly late: boolean } | null {
  const dueDay = boardDayOf(Date.parse(arrival.arrivesAt), dayBoundaryHour, timeZone);
  // A tap on another board's day than the one they were due says which.
  const at = (iso: string): string => {
    const ms = Date.parse(iso);
    const elsewhere = boardDayOf(ms, dayBoundaryHour, timeZone) !== dueDay;
    return `${formatWallTime(ms, timeZone)}${elsewhere ? ` on ${formatInlineDay(ms, nowMs, timeZone)}` : ""}`;
  };
  const by = (name: string | null): string => (name === null ? "" : ` · ${name}`);
  if (arrival.leftAt !== null) {
    // Both names when two people marked the door, so neither is lost.
    const inBy = arrival.arrivedByName !== arrival.leftByName ? by(arrival.arrivedByName) : "";
    return { words: `In at ${at(arrival.arrivedAt ?? arrival.leftAt)}${inBy}, gone at ${at(arrival.leftAt)}${by(arrival.leftByName)}`, late: false };
  }
  if (arrival.arrivedAt !== null) return { words: `In at ${at(arrival.arrivedAt)}${by(arrival.arrivedByName)}`, late: false };
  if (today && isLateAtDoor(arrival, nowMs)) {
    return current ? { words: "Not marked in yet", late: true } : { words: "Not marked in", late: false };
  }
  if (Date.parse(arrival.arrivesAt) <= nowMs - ARRIVAL_LATE_AFTER_MS) return { words: "Not marked in", late: false };
  return null;
}

/** "Friday": the weekday of a board day, YYYY-MM-DD. */
function weekdayOf(day: string): string {
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(`${day}T12:00:00.000Z`));
}

/** What a screen reader hears once a tap is made. */
function tapSaid(name: string, act: "step" | "undo", which: SupplierArrivalStep): string {
  const mark = which === "arrived" ? "in" : "gone";
  return act === "step" ? `${name} marked ${mark}.` : `${name} no longer marked ${mark}.`;
}

/** What the panel has open: the add form, a change form, or neither. */
type Editing = OpenForm | null;

export function SuppliersSection({ slot, arrivals, boardDate, dayBoundaryHour, boundary, timeZone, nowMs, today, canPlan, canMark, actions, forms, taps, dayReading = false }: {
  readonly slot: DayBoardSlot;
  readonly arrivals: readonly SupplierArrival[];
  /** The board's day, YYYY-MM-DD on the venue's clock: new times are typed for it. */
  readonly boardDate: string;
  /** The hour the board's day runs to on the next date (04:00 at Trades Hall; 0 is midnight). */
  readonly dayBoundaryHour: number;
  /** Whether that hour is read yet: nothing is saved until it is. */
  readonly boundary: DayBoundary["state"];
  readonly timeZone: string;
  readonly nowMs: number;
  /** The board shows today: a supplier nobody has marked in is late in copper only then. */
  readonly today: boolean;
  /** The office: adds, changes and removes. */
  readonly canPlan: boolean;
  /** The floor, on today's board: marks the door and undoes a mistaken tap. Never the wall. */
  readonly canMark: boolean;
  readonly actions: ArrivalsActions;
  /** Whose open forms these are, kept above the panel: one drawn afresh opens its form as it was left. */
  readonly forms: SupplierForms;
  /** Who was tapped on each board day, kept above the panel: one drawn afresh keeps their rows. */
  readonly taps: SupplierTaps;
  /** The day's bookings are being read again: a supplier no read holds may be leaving with their booking. */
  readonly dayReading?: boolean;
}): ReactElement | null {
  // The form open here is this board day's and booking's, kept above the
  // panel, so a panel drawn afresh opens it again with what was typed.
  const keptAt = formKey(boardDate, slot.bookingId);
  const kept = useUnsentWords(supplierFormsKept, forms.person, forms.venueId)?.get(keptAt) ?? null;
  const editing: Editing = kept?.form ?? null;
  const [finishFirst, setFinishFirst] = useState(0);
  // What closed a form with nothing left to save, said where the form stood
  // for as long as the supplier stands as it says.
  const [settled, setSettled] = useState<{ readonly at: string; readonly id: string; readonly revision: number; readonly words: string } | null>(null);
  /** Opens a form, unless the one open here holds something typed or is being saved: that one first. */
  const open = (form: OpenForm, was: Draft): void => {
    const now = formAt(forms, keptAt);
    if (now !== null && isWritten(now)) { setFinishFirst((count) => count + 1); return; }
    setSettled(null);
    keepForm(forms, keptAt, () => ({
      form, was, draft: null, sent: [], stale: false, asked: [], unsaved: null, awaited: false, saving: false,
      boardDate, bookingId: slot.bookingId, bookingTitle: slot.title,
    }));
  };
  /** Changes a form while it is still the one open there: an answer may come
   *  after it was cancelled and another opened, or after this panel has gone. */
  const amend = (form: OpenForm, changes: (now: KeptForm) => Partial<Omit<KeptForm, "boardDate" | "bookingId" | "bookingTitle">>): void => {
    keepForm(forms, keptAt, (now) => (now?.form === form ? { ...now, ...changes(now) } : now));
  };
  const letGo = (form: OpenForm): void => { keepForm(forms, keptAt, (now) => (now?.form === form ? null : now)); };
  /** What is typed in the open form, kept with it. */
  const typeIn = (form: OpenForm) => (typed: (draft: Draft) => Draft): void => {
    amend(form, (now) => ({ draft: typed(now.draft ?? now.was) }));
  };
  const settle = (form: OpenForm) => (field: DraftField, choice: "saved" | "yours"): void => {
    amend(form, (now) => settleBox(wordsOf(now), field, choice));
  };
  /** Its Save has set out: nothing is left to choose, and whether it is saved
   *  is that answer's to say. False when one is already on its way, so a
   *  second press sends nothing. */
  const setsOut = (form: OpenForm): boolean => {
    if (formAt(forms, keptAt)?.saving === true) return false;
    amend(form, (now) => ({ saving: true, unsaved: null, sent: [...now.sent, now.draft ?? now.was], asked: [] }));
    return true;
  };
  /** What a Save that has set out from a form can say of it, once it is answered. */
  const typedIn = (form: OpenForm): TypedIn => ({
    kept: () => formAt(forms, keptAt)?.form === form,
    earlierUnanswered: (formAt(forms, keptAt)?.sent.length ?? 0) > 1,
  });
  /** Its Save ended without going in, as far as is known: only one that had no answer may have. */
  const notSaved = (form: OpenForm, outcome: ArrivalOutcome): void => {
    amend(form, (now) => ({ saving: false, stale: now.stale || outcome === "stale", sent: outcome === "unsure" ? now.sent : now.sent.slice(0, -1) }));
  };
  const [removing, setRemoving] = useState<string | null>(null);
  // The supplier whose arrival the floor is asked about taking back, when the
  // Undo would move them with their booking (the move they held).
  const [undoing, setUndoing] = useState<string | null>(null);
  // The control each arrival's tap went from, so its own button shows the work.
  const [working, setWorking] = useState<ReadonlyMap<string, string>>(new Map());
  const [said, setSaid] = useState("");
  // Anyone tapped on this board's day, or whose change was refused as stale,
  // from this panel or one drawn before it that day (kept above the panel),
  // so a supplier from another day keeps their row, and its Undo or refusal.
  const [keptToday, setKeptToday] = useState<ReadonlySet<string>>(() => taps.get(boardDate) ?? new Set());
  /** Keeps a supplier's row for the rest of this board's day, above the panel. */
  const keepRow = (id: string): void => {
    const kept = new Set(taps.get(boardDate) ?? []).add(id);
    taps.set(boardDate, kept);
    setKeptToday(kept);
  };
  // The arrival whose change is on its way: its own answer closes the form.
  const saving = kept !== null && kept.saving && kept.form.kind === "change" ? kept.form.id : null;
  const [retried, setRetried] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  // A tapped button leaves with its step; if that dropped the keyboard's place
  // to the document, it goes to the control named, else the supplier's next
  // control, else "Add a supplier", else the section. A place moved elsewhere stays.
  // Before the screen is painted, so that no key pressed in between falls on the page.
  const focusTarget = useRef<string | null>(null);
  const [focusAsked, setFocusAsked] = useState(0);
  const keepFocus = (target: string): void => { focusTarget.current = target; setFocusAsked((count) => count + 1); };
  // A form closes in a drawing of its own, before the one that keepFocus asks
  // for; and one whose Save was sent before this panel was drawn closes with
  // that answer, not with anything pressed here. The place is kept at once.
  const openBefore = useRef(editing);
  useLayoutEffect(() => {
    const before = openBefore.current;
    openBefore.current = editing;
    if (before !== null && editing === null) keepFocus(focusTarget.current ?? (before.kind === "add" ? ADD_TARGET : `change:${before.id}`));
  }, [editing]);
  useLayoutEffect(() => {
    const target = focusTarget.current;
    const section = sectionRef.current;
    if (target === null || section === null) return;
    focusTarget.current = null;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const marked = (attribute: string): HTMLElement | undefined =>
      [...section.querySelectorAll<HTMLElement>(`[${attribute}]`)].find((element) => element.getAttribute(attribute) === target);
    const item = marked("data-arrival");
    const next = marked("data-focus") ?? item?.querySelector<HTMLButtonElement>(".dayboard-supplier-actions button") ?? item;
    (next ?? section.querySelector<HTMLElement>(`[data-focus="${ADD_TARGET}"]`) ?? section).focus();
  }, [focusAsked]);
  const begin = (id: string, what: string): void => { setSettled(null); setWorking((current) => new Map(current).set(id, what)); };
  const end = (id: string): void => { setWorking((current) => { const next = new Map(current); next.delete(id); return next; }); };

  // The board's own day, and anyone from another day who still needs the door,
  // left on this day, or was tapped on it: a Gone or an Undo made on this
  // board keeps its row, so a mistaken tap can be taken back. And the
  // supplier whose change form is open, while they are read: a row does not
  // leave from beneath what is being typed into it; nor, refused as stale,
  // from beneath its refusal.
  const boardDayOfIso = (iso: string): string => boardDayOf(Date.parse(iso), dayBoundaryHour, timeZone);
  const dueDay = (arrival: SupplierArrival): string => boardDayOfIso(arrival.arrivesAt);
  const changing = editing?.kind === "change" ? editing : null;
  // Begun as the add of a supplier now made: it goes on at the panel's foot,
  // in place of their row.
  const atFoot = canPlan && changing?.begunAsAdd === true ? changing : null;
  const shown = arrivals.filter((arrival) => boardDayOfIso(arrival.arrivesAt) === boardDate
    || (arrival.arrivedAt !== null && arrival.leftAt === null)
    || (today && isLateAtDoor(arrival, nowMs))
    || (arrival.leftAt !== null && boardDayOfIso(arrival.leftAt) === boardDate)
    || keptToday.has(arrival.id)
    || changing?.id === arrival.id);

  // This booking's suppliers due on a day it does not cover: a change of its
  // length leaves a supplier at the time agreed with them (Blake, 7 December
  // 2026), where no day's panel finds them. Named on each of the booking's
  // days, from the booking's own read, for the office to put on the day shown
  // or remove; once the venue's night hours are read, as they say which board
  // day a time falls on. Anyone marked in is a fact of the day they came, and
  // is not named here.
  const ofBooking = actions.ofBooking?.bookingId === slot.bookingId ? actions.ofBooking : null;
  // The booking's hours as its own read found them, with its suppliers, rather
  // than as the calendar last had them, which may be older (its socket down,
  // or its read again not in yet); the calendar's until that read is in.
  const bookingSpan = ofBooking?.booking ?? { startsAtMs: slot.startsAtMs, endsAtMs: slot.endsAtMs };
  // Whether the booking, as read, covers the day shown: if not, the board is
  // behind, and a Change typed for this day would put a supplier on a day the
  // booking has left.
  const coversShownDay = bookingOnBoardDay(bookingSpan, boardDate, dayBoundaryHour, timeZone);
  const elsewhere = ofBooking === null || boundary !== "known" ? [] : ofBooking.arrivals.filter((arrival) => arrival.arrivedAt === null
    && !shown.some((item) => item.id === arrival.id)
    && !bookingOnBoardDay(bookingSpan, dueDay(arrival), dayBoundaryHour, timeZone));
  // A supplier this board tapped whose answer took them off the day (an
  // Arrived taken back that applied the move they held): kept, as answered,
  // for the rest of the board's day, saying where they went, so the tap is
  // not lost from the floor's sight with them.
  const movedAway = [...keptToday].flatMap((id) => {
    if (arrivals.some((item) => item.id === id) || elsewhere.some((item) => item.id === id)) return [];
    const answer = actions.answered.get(id);
    return answer === undefined || answer.bookingId !== slot.bookingId ? [] : [answer];
  });

  // A change form open on a supplier that reads which stand no longer hold
  // (a colleague removed them, a move took them off the day while the booking
  // stays on it) closes; the booking's line says the change was not saved,
  // and the keyboard goes to "Add a supplier". Not while its own Save is out,
  // whose answer closes it; nor while the day's read has failed or is not in,
  // or the booking has not been read once. Nor before the venue's night hours
  // are read: until then the day's own hours are not known, and nobody due on
  // another day is named (`elsewhere`). Not while the day's bookings are
  // read again (`dayReading`) either: a booking leaving the day takes this
  // panel with its slot, and the page says so instead (formsOffTheDay). And
  // not while the two reads, landing apart, disagree: the booking's holding
  // the supplier due within the day's read, which does not hold them.
  const dayRead = boardDayRange(wallInputToMs(`${boardDate}T12:00`, timeZone) ?? nowMs, dayBoundaryHour, timeZone);
  const heldByDay = changing !== null && arrivals.some((arrival) => arrival.id === changing.id);
  const readsDisagree = changing !== null && !heldByDay && ofBooking !== null && ofBooking.arrivals.some((arrival) => arrival.id === changing.id
    && Date.parse(arrival.arrivesAt) >= dayRead.fromMs && Date.parse(arrival.arrivesAt) < dayRead.toMs);
  const bookingReadPending = actions.ofBooking !== null && (ofBooking === null || ofBooking.status === "loading"
    || (ofBooking.status === "failed" && ofBooking.booking === null));
  const held = changing !== null && (heldByDay || elsewhere.some((arrival) => arrival.id === changing.id));
  // Just added from this form, the supplier is not lost before a read has held them.
  const awaited = kept?.awaited === true;
  useLayoutEffect(() => {
    if (awaited && held) amend(changing, () => ({ awaited: false }));
  }, [awaited, held]);
  const lost = changing !== null && boundary === "known" && actions.status === "ready" && !dayReading && !bookingReadPending && !readsDisagree
    && saving !== changing.id && !held && !awaited ? changing : null;
  // In the drawing that takes the form away, so that it never goes without a word.
  useLayoutEffect(() => {
    if (lost === null || kept === null) return;
    letGo(lost);
    actions.noteUnsaved(slot.bookingId, lost.name, kept.unsaved === "saved" ? "saved" : kept.sent.length > 0 ? "unanswered" : "none");
    keepFocus(ADD_TARGET);
  }, [lost]);

  // A change refused as made from an older copy, whose answer never came, or
  // that went in without what was typed since; and the supplier read since
  // from a newer copy than the form saves from: the form takes in what
  // changed, so what was typed is not lost, and saves from that copy next.
  // When that leaves nothing to save (the Save had gone in after all, or the
  // colleague put the same), the form closes on the supplier as they stand,
  // in one drawing with the sentence that says so.
  const newer = changing !== null && kept !== null && !kept.saving && (kept.sent.length > 0 || kept.stale)
    ? [...arrivals, ...elsewhere].find((arrival) => arrival.id === changing.id && arrival.revision > changing.revision) ?? null
    : null;
  useLayoutEffect(() => {
    if (newer === null || changing === null || kept === null) return;
    const met = meetSaved(wordsOf(kept), draftOf(newer, timeZone), kept.sent);
    actions.forgetRefusal(newer.id);
    // Due on a day the booking does not cover, the form is still to put them on the day shown.
    if (changedBoxes(met).length === 0 && !elsewhere.includes(newer)) {
      letGo(changing);
      setSettled({
        at: atFoot === null ? newer.id : ADD_TARGET, id: newer.id, revision: newer.revision,
        words: `Nothing left to save: ${newer.supplierName} ${isWritten(kept) ? "stands as you typed it" : "now shows as it stands"}.`,
      });
      keepFocus(`change:${newer.id}`);
      return;
    }
    amend(changing, (now) => ({
      ...met, form: { ...changing, revision: newer.revision, name: newer.supplierName }, sent: [], stale: false, unsaved: now.unsaved ?? "changed",
    }));
  }, [newer]);

  // A refusal kept against a supplier this panel no longer draws (a colleague
  // moved them to another of the booking's days meanwhile, or no rule keeps
  // their row) is said beside the booking instead, naming them, once the
  // reads stand, so no refusal goes unsaid.
  const drawn = new Set([...shown, ...elsewhere, ...movedAway].map((arrival) => arrival.id).concat(atFoot?.id ?? []));
  const readsStand = actions.status === "ready" && !bookingReadPending && !dayReading;
  const undrawnRefusal = readsStand
    ? [...actions.failedAbout].find(([id, bookingId]) => bookingId === slot.bookingId && !drawn.has(id) && saving !== id && !actions.busy.has(id))?.[0] ?? null
    : null;
  useEffect(() => {
    if (undrawnRefusal !== null) actions.sayAgainstBooking(undrawnRefusal);
  }, [undrawnRefusal]);

  // The form kept here has no row while its supplier is still to be read:
  // asked for another form, the line beside "Add a supplier" speaks for it.
  const undrawn = changing !== null && kept !== null && isWritten(kept) && !drawn.has(changing.id) ? changing : null;
  const finishUndrawn = finishFirst === 0 || undrawn === null ? undefined
    : kept?.saving === true ? `Your change to ${undrawn.name} is still being saved. Wait for its answer first.`
      : `Your change to ${undrawn.name} is kept, and opens here once all the suppliers are read. Save or cancel it then, before you open another.`;

  const bookingKey = newArrivalKey(slot.bookingId);
  // Nothing for the floor to see, unless the booking has a refusal to say. Nor once a later read has
  // failed: the section would come by itself, only to say so, and push what stands under it down.
  const nothingRead = actions.status === "loading" || (actions.status === "failed" && actions.readAtMs === null);
  if (shown.length === 0 && elsewhere.length === 0 && movedAway.length === 0 && !canPlan && !nothingRead
    && actions.failures.get(bookingKey) === undefined) return null;
  const time = (iso: string): string => formatWallTime(Date.parse(iso), timeZone);
  const shows = (id: string, what: string): boolean => actions.busy.has(id) && working.get(id) === what;
  const current = actions.status === "ready";
  const boardDay = formatInlineDay(wallInputToMs(`${boardDate}T12:00`, timeZone) ?? nowMs, nowMs, timeZone);
  const adding = editing?.kind === "add" ? editing : null;
  const inRows = (arrival: SupplierArrival): boolean => arrival.id !== atFoot?.id;
  /** What a line under a form or a row says: why it failed, or what is to be finished first; else that nothing was left to save. */
  const lineUnder = (at: string, failure: string | undefined): ReactElement => {
    const stands = settled?.at === at && [...shown, ...elsewhere].some((arrival) => arrival.id === settled.id && arrival.revision === settled.revision);
    const words = failure ?? (stands ? settled.words : "");
    return <p className={`dayboard-supplier-problem${failure === undefined && stands ? " is-settled" : ""}`} role="status">{words}</p>;
  };

  /** Saves a change, wherever its form is drawn. */
  const saveChange = (opened: ChangeForm, arrival: ChangedArrival, fields: Omit<CreateSupplierArrival, "bookingId">): void => {
    // From the copy the form opened on: a colleague's change since is refused.
    if (!setsOut(opened)) return;
    void actions.change(arrival, opened.revision, fields, typedIn(opened)).then((outcome) => {
      if (outcome === "failed" || outcome === "unsure" || outcome === "stale") {
        // Refused as stale: the row stays for the rest of the day,
        // though only the form kept it, and the form until it has
        // taken in what changed (`newer`).
        if (outcome === "stale") keepRow(arrival.id);
        notSaved(opened, outcome);
        return;
      }
      const now = formAt(forms, keptAt);
      if (outcome === "saved" && now?.form === opened && typedSinceSent(now)) {
        // Typed in since: that is not saved, and goes from the copy just made (`newer`).
        amend(opened, () => ({ saving: false, unsaved: "saved" }));
        return;
      }
      letGo(opened);
      if (outcome === "saved") setSaid(`${fields.supplierName} saved.`);
      // Gone from the board: why is said against the booking, beside "Add a supplier".
      keepFocus(outcome === "gone" ? ADD_TARGET : `change:${arrival.id}`);
    });
  };

  const saveAdd = (opened: AddForm, fields: Omit<CreateSupplierArrival, "bookingId">): void => {
    if (!setsOut(opened)) return;
    // The same key however often this form is saved: a resend after a lost answer adds nothing twice.
    void actions.add({ bookingId: slot.bookingId, ...fields }, opened.key, typedIn(opened)).then(({ outcome, arrival: made }) => {
      if (outcome !== "saved") { notSaved(opened, outcome); return; }
      const now = formAt(forms, keptAt);
      if (made !== null && now?.form === opened) {
        // Typed in since, or put right after an add that had gone in unheard
        // (a resend answers with that one): the rest is a change of them.
        const met = meetSaved(wordsOf(now), draftOf(made, timeZone), now.sent);
        if (changedBoxes(met).length > 0) {
          amend(opened, () => ({
            ...met, form: { kind: "change", id: made.id, revision: made.revision, name: made.supplierName, begunAsAdd: true },
            sent: [], stale: false, unsaved: "added", awaited: true, saving: false,
          }));
          return;
        }
      }
      letGo(opened);
      // Said as the server keeps them.
      setSaid(`${made?.supplierName ?? fields.supplierName} added.`);
      keepFocus(ADD_TARGET);
    });
  };

  // One tap at a time per supplier, from this panel's own record as well as
  // the hook's, so a double tap sends once.
  const inFlight = (id: string): boolean => actions.busy.has(id) || working.has(id);
  const tap = (arrival: SupplierArrival, act: "step" | "undo", which: SupplierArrivalStep): void => {
    if (inFlight(arrival.id)) return;
    begin(arrival.id, act === "step" ? which : `undo-${which}`);
    keepRow(arrival.id);
    void (act === "step" ? actions.step : actions.undo)(arrival, which).then((outcome) => {
      end(arrival.id);
      if (outcome === "saved") setSaid(tapSaid(arrival.supplierName, act, which));
      keepFocus(outcome === "gone" ? ADD_TARGET : arrival.id);
    });
  };

  /** One supplier's row: due on the board's day, or kept on it; or, `elsewhereDue`, due on a day the booking does not cover. */
  const row = (arrival: SupplierArrival, elsewhereDue: boolean, moved = false): ReactElement => {
    const busy = inFlight(arrival.id);
    // Where the supplier is due, at a time on its day or another.
    const dueAt = (ms: number): string => `${formatInlineDay(ms, nowMs, timeZone)} at ${formatWallTime(ms, timeZone)}`;
    const door = moved && arrival.arrivedAt === null
      ? { words: `Not marked in · now due ${dueAt(Date.parse(arrival.arrivesAt))}, with the booking`, late: false }
      : doorWords(arrival, { nowMs, today, current, dayBoundaryHour, timeZone });
    // Taking back their arrival would move them by the move they held.
    const heldMs = arrival.heldMoveMs ?? 0;
    const opened = editing?.kind === "change" && editing.id === arrival.id ? editing : null;
    // Due on another day than the board's: the line says which, after the
    // time it is about. A stay that runs into a later night names that too.
    const otherDay = dueDay(arrival) === boardDate ? "" : ` on ${formatInlineDay(Date.parse(arrival.arrivesAt), nowMs, timeZone)}`;
    const leaveDay = arrival.leavesBy === null || boardDayOfIso(arrival.leavesBy) === dueDay(arrival)
      ? "" : ` on ${formatInlineDay(Date.parse(arrival.leavesBy), nowMs, timeZone)}`;
    // Due on a day the booking does not cover: said by that day, the night
    // before's board named for a time in the small hours, which the calendar
    // dates a day later, and by the side of the booking it falls on.
    const uncoveredDue = (): string => {
      const dueMs = Date.parse(arrival.arrivesAt);
      const date = (ms: number): string => msToWallInput(ms, timeZone).slice(0, 10);
      const leaves = arrival.leavesBy === null ? ""
        : `–${time(arrival.leavesBy)}${date(Date.parse(arrival.leavesBy)) === date(dueMs) ? "" : ` on ${formatInlineDay(Date.parse(arrival.leavesBy), nowMs, timeZone)}`}`;
      const when = date(dueMs) === dueDay(arrival)
        ? `Due ${formatInlineDay(dueMs, nowMs, timeZone)} at ${time(arrival.arrivesAt)}${leaves}`
        : `Due ${time(arrival.arrivesAt)}${leaves} on ${formatInlineDay(dueMs, nowMs, timeZone)} (${weekdayOf(dueDay(arrival))} night’s board)`;
      return `${when}, ${dueMs < bookingSpan.startsAtMs ? "before this booking’s first day" : "after this booking’s last day"}`;
    };
    // The door is marked on the board's own day: a supplier due on a day the
    // booking does not cover is the office's to put right, and offers none.
    const marks = canMark && !elsewhereDue;
    return (
      <li key={arrival.id} className={opened === null ? "dayboard-supplier" : undefined} data-arrival={arrival.id} tabIndex={-1}>
        {opened !== null && kept !== null ? (
          <SupplierForm
            title={`Change ${arrival.supplierName}`}
            kept={kept}
            onType={typeIn(opened)}
            onSettle={settle(opened)}
            // Due on a day the booking does not cover: the times are typed for
            // the day shown, as the form says back before anything is saved.
            boardDay={elsewhereDue ? boardDate : dueDay(arrival)}
            dayBoundaryHour={dayBoundaryHour}
            boundary={boundary}
            timeZone={timeZone}
            nowMs={nowMs}
            busy={busy || saving === arrival.id}
            finishFirst={finishFirst}
            submitLabel="Save"
            onSubmit={(fields) => { saveChange(opened, arrival, fields); }}
            onCancel={() => { letGo(opened); keepFocus(`change:${arrival.id}`); }}
          />
        ) : (
          <>
            <p className="dayboard-supplier-name">
              <strong>{arrival.supplierName}</strong>
              {arrival.category !== null && <span className="dayboard-supplier-kind"> · {arrival.category}</span>}
            </p>
            <p className="dayboard-supplier-when">
              {elsewhereDue
                ? uncoveredDue()
                : arrival.leavesBy === null
                  ? `From ${time(arrival.arrivesAt)}${otherDay}`
                  : `${time(arrival.arrivesAt)}${otherDay}–${time(arrival.leavesBy)}${leaveDay}`}
              {arrival.entrance !== null && ` · ${arrival.entrance}`}
            </p>
            {(arrival.contact !== null || arrival.note !== null) && (
              <p className="dayboard-supplier-note">{[arrival.contact, arrival.note].filter((part) => part !== null).join(" · ")}</p>
            )}
            {door !== null && <p className={`dayboard-supplier-door${door.late ? " is-late" : ""}`}>{door.words}</p>}
            {(marks || canPlan) && (
              <div className="dayboard-supplier-actions">
                {marks && arrival.arrivedAt === null && (
                  <button type="button" className="dayboard-seen-button" aria-busy={shows(arrival.id, "arrived")} aria-disabled={busy}
                    aria-label={`Mark ${arrival.supplierName} arrived`}
                    onClick={() => { tap(arrival, "step", "arrived"); }}>
                    {shows(arrival.id, "arrived") && <ActivityIndicator size={14} />}Arrived
                  </button>
                )}
                {marks && arrival.arrivedAt !== null && arrival.leftAt === null && (
                  <>
                    <button type="button" className="dayboard-seen-button" aria-busy={shows(arrival.id, "left")} aria-disabled={busy}
                      aria-label={`Mark ${arrival.supplierName} gone`}
                      onClick={() => { tap(arrival, "step", "left"); }}>
                      {shows(arrival.id, "left") && <ActivityIndicator size={14} />}Gone
                    </button>
                    {undoing !== arrival.id && (
                      <button type="button" className="dayboard-text-button" aria-busy={shows(arrival.id, "undo-arrived")} aria-disabled={busy}
                        aria-label={`Undo: ${arrival.supplierName} marked in`} data-focus={`undo-in:${arrival.id}`}
                        onClick={() => {
                          // An Undo that would move them with the booking is asked about first.
                          if (heldMs === 0) { tap(arrival, "undo", "arrived"); return; }
                          setUndoing(arrival.id);
                          keepFocus(`keep-in:${arrival.id}`);
                        }}>
                        {shows(arrival.id, "undo-arrived") && <ActivityIndicator size={14} />}Undo
                      </button>
                    )}
                    {undoing === arrival.id && (
                      <span className="dayboard-supplier-confirm" role="group" aria-label={`Take back ${arrival.supplierName}’s arrival?`}>
                        Take back {arrival.supplierName}’s arrival? They would then be due {dueAt(Date.parse(arrival.arrivesAt) + heldMs)}, with the booking.
                        <button type="button" className="dayboard-text-button" aria-busy={shows(arrival.id, "undo-arrived")} aria-disabled={busy}
                          onClick={() => { setUndoing(null); tap(arrival, "undo", "arrived"); }}>
                          {shows(arrival.id, "undo-arrived") && <ActivityIndicator size={14} />}Take back
                        </button>
                        <button type="button" className="dayboard-text-button" data-focus={`keep-in:${arrival.id}`}
                          onClick={() => { setUndoing(null); keepFocus(`undo-in:${arrival.id}`); }}>Keep</button>
                      </span>
                    )}
                  </>
                )}
                {marks && arrival.leftAt !== null && (
                  <button type="button" className="dayboard-text-button" aria-busy={shows(arrival.id, "undo-left")} aria-disabled={busy}
                    aria-label={`Undo: ${arrival.supplierName} marked gone`}
                    onClick={() => { tap(arrival, "undo", "left"); }}>
                    {shows(arrival.id, "undo-left") && <ActivityIndicator size={14} />}Undo
                  </button>
                )}
                {canPlan && removing !== arrival.id && (
                  <>
                    {/* Onto the day shown only while the booking, as read, is on it. */}
                    {(!elsewhereDue || coversShownDay) && (
                      <button type="button" className="dayboard-text-button" aria-label={`Change ${arrival.supplierName}`} data-focus={`change:${arrival.id}`}
                        onClick={() => { open({ kind: "change", id: arrival.id, revision: arrival.revision, name: arrival.supplierName }, draftOf(arrival, timeZone)); }}>Change</button>
                    )}
                    <button type="button" className="dayboard-text-button" aria-label={`Remove ${arrival.supplierName}`} data-focus={`remove:${arrival.id}`}
                      onClick={() => { setRemoving(arrival.id); keepFocus(`keep:${arrival.id}`); }}>Remove</button>
                  </>
                )}
                {canPlan && removing === arrival.id && (
                  <span className="dayboard-supplier-confirm" role="group" aria-label={`Remove ${arrival.supplierName}?`}>
                    Remove {arrival.supplierName}?
                    <button type="button" className="dayboard-text-button" aria-busy={shows(arrival.id, "remove")} aria-disabled={busy}
                      onClick={() => {
                        if (inFlight(arrival.id)) return;
                        begin(arrival.id, "remove");
                        void actions.remove(arrival).then((outcome) => {
                          end(arrival.id);
                          // Refused, the row stays for its refusal to be said beside it.
                          if (outcome === "stale" || outcome === "failed" || outcome === "unsure") keepRow(arrival.id);
                          if (outcome === "failed" || outcome === "unsure") return;
                          setRemoving(null);
                          if (outcome === "saved") setSaid(`${arrival.supplierName} removed.`);
                          keepFocus(outcome === "saved" || outcome === "gone" ? ADD_TARGET : `remove:${arrival.id}`);
                        });
                      }}>
                      {shows(arrival.id, "remove") && <ActivityIndicator size={14} />}Remove
                    </button>
                    <button type="button" className="dayboard-text-button" data-focus={`keep:${arrival.id}`}
                      onClick={() => { setRemoving(null); keepFocus(`remove:${arrival.id}`); }}>Keep</button>
                  </span>
                )}
              </div>
            )}
          </>
        )}
        {lineUnder(arrival.id, actions.failures.get(arrival.id))}
      </li>
    );
  };

  // The form at the panel's foot: an add, or the change it went on as.
  const footForm = adding ?? atFoot;
  const madeHere = atFoot === null ? undefined : shown.find((arrival) => arrival.id === atFoot.id);
  const rows = [
    ...shown.filter(inRows).map((arrival) => row(arrival, false)),
    ...movedAway.filter(inRows).map((arrival) => row(arrival, false, true)),
  ];
  const rowsElsewhere = elsewhere.filter(inRows).map((arrival) => row(arrival, true));
  return (
    <section ref={sectionRef} className="dayboard-suppliers dayboard-detail-section" aria-label="Suppliers" tabIndex={-1}>
      <AsReadHeading readAtMs={actions.status === "failed" ? actions.readAtMs : null} timeZone={timeZone}>
        <h3 className="dayboard-detail-heading">Suppliers</h3>
      </AsReadHeading>
      {actions.status === "loading" && shown.length === 0 && movedAway.length === 0 && <ActivityStatus>Reading the suppliers…</ActivityStatus>}
      {actions.status === "failed" && actions.readAtMs === null && (
        <div className="dayboard-changeover-failed">
          <p className="dayboard-changeover-note">The suppliers could not be read just now.</p>
          <button type="button" className="dayboard-seen-button" aria-busy={retried && actions.reading}
            onClick={() => { setRetried(true); actions.refresh(); }}>
            {retried && actions.reading && <ActivityIndicator size={14} />}Try again
          </button>
        </div>
      )}
      {actions.status !== "loading" && actions.readAtMs !== null && shown.length === 0 && movedAway.length === 0 && footForm === null && (
        <p className="dayboard-changeover-note">
          {today ? "No suppliers are due today for this booking." : `No suppliers are due for this booking on ${boardDay}.`}
        </p>
      )}
      {rows.length > 0 && <ul className="dayboard-supplier-list">{rows}</ul>}
      {rowsElsewhere.length > 0 && (
        <ul className="dayboard-supplier-list" aria-label="Due on days this booking does not cover">{rowsElsewhere}</ul>
      )}
      {canPlan && footForm !== null && kept !== null && (
        <SupplierForm
          title={footForm.kind === "add" ? "Add a supplier" : `Change ${footForm.name}`}
          kept={kept}
          onType={typeIn(footForm)}
          onSettle={settle(footForm)}
          boardDay={madeHere === undefined ? boardDate : dueDay(madeHere)}
          dayBoundaryHour={dayBoundaryHour}
          boundary={boundary}
          timeZone={timeZone}
          nowMs={nowMs}
          busy={kept.saving || actions.busy.has(footForm.kind === "add" ? bookingKey : footForm.id)}
          finishFirst={finishFirst}
          submitLabel={footForm.kind === "add" ? "Add" : "Save"}
          onSubmit={(fields) => {
            if (footForm.kind === "add") saveAdd(footForm, fields);
            else saveChange(footForm, { id: footForm.id, bookingId: slot.bookingId, supplierName: footForm.name }, fields);
          }}
          onCancel={() => { letGo(footForm); keepFocus(footForm.kind === "add" ? ADD_TARGET : `change:${footForm.id}`); }}
        />
      )}
      {canPlan && lineUnder(ADD_TARGET, atFoot === null ? finishUndrawn : actions.failures.get(atFoot.id))}
      {canPlan && footForm === null && (
        <button type="button" className="dayboard-text-button dayboard-supplier-add" data-focus={ADD_TARGET}
          onClick={() => { open({ kind: "add", key: mintRequestKey() }, EMPTY_DRAFT); }}>Add a supplier</button>
      )}
      <p className="dayboard-supplier-problem" role="status">{actions.failures.get(bookingKey) ?? ""}</p>
      <p className="dayboard-sr" role="status">{said}</p>
    </section>
  );
}
