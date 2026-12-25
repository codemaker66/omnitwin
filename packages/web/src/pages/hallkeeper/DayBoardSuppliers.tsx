import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import type { CreateSupplierArrival, SupplierArrival, SupplierArrivalStep } from "@omnitwin/types";
import { ActivityIndicator, ActivityStatus } from "../../components/shared/Activity.js";
import { mintRequestKey } from "../../components/requests/requests-context.js";
import { formatInlineDay, formatWallTime, msToWallInput, wallInputToMs } from "../diary/lib/board-time.js";
import { boardDayRange, type DayBoundary } from "./lib/board-day.js";
import type { DayBoardSlot } from "./lib/day-board-state.js";
import { ARRIVAL_LATE_AFTER_MS, isLateAtDoor } from "./lib/supplier-notices.js";
import { boardDayOf, bookingOnBoardDay, supplierTimes, type SupplierTimes } from "./lib/supplier-times.js";
import { newArrivalKey, type SupplierArrivalsApi } from "./lib/use-supplier-arrivals.js";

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
// so a colleague's newer change is refused rather than overwritten; an add
// carries one key however often it is saved, so it is made once. An open form
// and what is typed in it, and who was tapped on the board's day, are kept
// above the panel, so a panel drawn afresh (the day read again once the
// venue's night hours arrive, or the slot closed and opened again) is as it
// was left. A change form stays open while its supplier is read; once a read
// no longer holds them, it closes and says why. Each refusal says so in
// words, beside the supplier it is about (or the booking, once the supplier
// has gone from the board), and the keyboard's place is kept: on the control
// that opened a form or a question, else "Add a supplier".
// ---------------------------------------------------------------------------

type ArrivalsActions = Pick<SupplierArrivalsApi,
  "status" | "reading" | "ofBooking" | "answered" | "busy" | "failures" | "step" | "undo" | "add" | "change" | "remove" | "refresh" | "noteUnsaved" | "failedAbout" | "sayAgainstBooking">;

interface Draft {
  readonly supplierName: string;
  readonly category: string;
  readonly arrives: string;
  readonly leaves: string;
  readonly entrance: string;
  readonly contact: string;
  readonly note: string;
}

const EMPTY_DRAFT: Draft = { supplierName: "", category: "", arrives: "", leaves: "", entrance: "", contact: "", note: "" };

/** Where the keyboard goes back to after the add form closes, or a supplier goes. */
const ADD_TARGET = "add";

/** Said while the venue's night hours are unread; no longer true once they are. */
const NIGHT_HOURS_UNREAD = "The venue’s night hours are not read yet, so these times cannot be placed. Save again in a moment.";

/** A form open in a booking's panel: the add form, with the key its add
 *  carries, or a change, from the revision it was opened on, of the supplier
 *  named (so the panel can say whose change was not saved once a read no
 *  longer holds them). */
type OpenForm =
  | { readonly kind: "add"; readonly key: string }
  | { readonly kind: "change"; readonly id: string; readonly revision: number; readonly name: string };

/** An open form as it is kept, with the board day and booking it is for. */
interface KeptForm {
  readonly form: OpenForm;
  readonly draft: Draft | null;
  readonly boardDate: string;
  readonly bookingId: string;
  /** The booking's title, to say what left the day if it does. */
  readonly bookingTitle: string;
}

/**
 * The office's open forms, kept above the booking's panel by board day and
 * booking (formKey), each with what is typed in it once anything is. A panel
 * drawn afresh, as when the board reads its day again once the venue's night
 * hours arrive, or a slot closed and opened again, opens the same form as it
 * was left, an add with the key it is saved with. A form is let go when it is
 * cancelled or its change is made, or once its booking has left the day
 * (formsOffTheDay).
 */
export type SupplierForms = Map<string, KeptForm>;

/** One store of open forms for as long as the board is open. */
export function useSupplierForms(): SupplierForms {
  const [forms] = useState<SupplierForms>(() => new Map());
  return forms;
}

/** Where a booking's open form is kept: one per board day and booking. */
function formKey(boardDate: string, bookingId: string): string {
  return `${boardDate}|${bookingId}`;
}

/** Whether anything but space was typed into a form. */
function anythingTyped(draft: Draft): boolean {
  return [draft.supplierName, draft.category, draft.arrives, draft.leaves, draft.entrance, draft.contact, draft.note]
    .some((value) => value.trim().length > 0);
}

/** What a form had not saved when its booking left the day, in the board's
 *  words; null for an add form in which nothing was typed. */
function unsavedWords(kept: KeptForm): string | null {
  const gone = `${kept.bookingTitle} is no longer on this day`;
  if (kept.form.kind === "change") return `${gone}, so the change to ${kept.form.name} was not saved.`;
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
 * its Save be refused as stale.
 */
export function formsOffTheDay(forms: SupplierForms, boardDate: string, onTheDay: ReadonlySet<string>): readonly FormOffTheDay[] {
  const left: FormOffTheDay[] = [];
  for (const [key, kept] of forms) {
    if (kept.boardDate !== boardDate || onTheDay.has(kept.bookingId)) continue;
    forms.delete(key);
    const words = unsavedWords(kept);
    if (words !== null) left.push({ boardDate, words });
  }
  return left;
}

/** Whether a booking has a form open, typed in or not: drawn afresh with its
 *  panel, it takes the keyboard that the panel let go. */
export function hasFormOpen(forms: SupplierForms, boardDate: string, bookingId: string): boolean {
  return forms.has(formKey(boardDate, bookingId));
}

/** Whether a booking that leaves the day has a form to be said in a notice,
 *  which takes the keyboard as it arrives (FormLeftTheDay). */
export function leavesAFormUnsaved(forms: SupplierForms, boardDate: string, bookingId: string): boolean {
  const kept = forms.get(formKey(boardDate, bookingId));
  return kept !== undefined && unsavedWords(kept) !== null;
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

function draftOf(arrival: SupplierArrival, timeZone: string): Draft {
  const clock = (iso: string | null): string => (iso === null ? "" : msToWallInput(Date.parse(iso), timeZone).slice(11, 16));
  return {
    supplierName: arrival.supplierName,
    category: arrival.category ?? "",
    arrives: clock(arrival.arrivesAt),
    leaves: clock(arrival.leavesBy),
    entrance: arrival.entrance ?? "",
    contact: arrival.contact ?? "",
    note: arrival.note ?? "",
  };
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

function SupplierForm({ title, initial, restored, onDraft, boardDay, dayBoundaryHour, boundary, timeZone, nowMs, busy, submitLabel, onSubmit, onCancel }: {
  readonly title: string;
  readonly initial: Draft;
  /** Drawn again as it was left, rather than opened just now. */
  readonly restored: boolean;
  /** Told what is typed as it is typed, to keep it above the panel. */
  readonly onDraft: (draft: Draft) => void;
  /** The board's day the times are typed for, YYYY-MM-DD on the venue's clock. */
  readonly boardDay: string;
  readonly dayBoundaryHour: number;
  /** Whether the venue's boundary hour is read: a time is placed on the board's night only once it is. */
  readonly boundary: DayBoundary["state"];
  readonly timeZone: string;
  readonly nowMs: number;
  readonly busy: boolean;
  readonly submitLabel: string;
  readonly onSubmit: (fields: Omit<CreateSupplierArrival, "bookingId">) => void;
  readonly onCancel: () => void;
}): ReactElement {
  const [draft, setDraft] = useState<Draft>(initial);
  const [problem, setProblem] = useState("");
  const id = useId();
  // Opening the form takes the keyboard to its first field. A form drawn
  // again as it was left takes it only if the keyboard lost its place to the
  // document; a place held elsewhere, such as the day's arrows, stays. Decided
  // once, as the form appears.
  const firstRef = useRef<HTMLInputElement>(null);
  const restoredOnOpen = useRef(restored);
  useEffect(() => {
    const active = document.activeElement;
    if (!restoredOnOpen.current || active === null || active === document.body) firstRef.current?.focus();
  }, []);
  // What is typed is kept above the panel as it stands.
  useEffect(() => { onDraft(draft); }, [draft, onDraft]);
  const field = (name: keyof Draft) => ({
    id: `${id}-${name}`,
    value: draft[name],
    onChange: (event: { readonly target: { readonly value: string } }) => { setDraft((current) => ({ ...current, [name]: event.target.value })); },
  });
  const times = supplierTimes(draft.arrives, draft.leaves, boardDay, dayBoundaryHour, timeZone);
  const when = times === null
    ? `For ${formatInlineDay(wallInputToMs(`${boardDay}T12:00`, timeZone) ?? nowMs, nowMs, timeZone)}.`
    : dueWords(times, timeZone, nowMs);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (busy) return;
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
      setDraft((current) => ({ ...current, [which]: stored }));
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
      {/* Mounted while empty, so a screen reader hears what is put in it.
          Once the night hours are read, saying they are not goes. */}
      <p className="dayboard-supplier-problem" role="status">{problem === NIGHT_HOURS_UNREAD && boundary === "known" ? "" : problem}</p>
      <div className="dayboard-supplier-form-actions">
        <button type="submit" className="dayboard-seen-button" aria-busy={busy} aria-disabled={busy}>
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
 * failed, it is what was last read, not a call to the door.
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
    return current ? { words: "Not marked in yet", late: true } : { words: "Not marked in when last read", late: false };
  }
  if (Date.parse(arrival.arrivesAt) <= nowMs - ARRIVAL_LATE_AFTER_MS) return { words: current ? "Not marked in" : "Not marked in when last read", late: false };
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
  /** The open forms, kept above the panel: one drawn afresh opens its form as it was left. */
  readonly forms: SupplierForms;
  /** Who was tapped on each board day, kept above the panel: one drawn afresh keeps their rows. */
  readonly taps: SupplierTaps;
  /** The day's bookings are being read again: a supplier no read holds may be leaving with their booking. */
  readonly dayReading?: boolean;
}): ReactElement | null {
  // The form open here is this board day's and booking's, kept above the
  // panel, so a panel drawn afresh opens it again with what was typed.
  const keptAt = formKey(boardDate, slot.bookingId);
  const kept = forms.get(keptAt);
  const [editing, setOpen] = useState<Editing>(() => kept?.form ?? null);
  const keeping = (form: OpenForm, draft: Draft | null): KeptForm => ({ form, draft, boardDate, bookingId: slot.bookingId, bookingTitle: slot.title });
  const setEditing = (next: Editing): void => {
    if (next === null) forms.delete(keptAt);
    else forms.set(keptAt, keeping(next, null));
    setOpen(next);
  };
  /** What is typed in the open form, kept with it while it is the one open. */
  const keepDraft = (form: OpenForm) => (draft: Draft): void => {
    if (forms.get(keptAt)?.form === form) forms.set(keptAt, keeping(form, draft));
  };
  /** What was typed in a form before the panel was drawn afresh, if anything. */
  const typed = (form: OpenForm): Draft | null => (kept?.form === form ? kept.draft : null);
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
  const [saving, setSaving] = useState<string | null>(null);
  const [retried, setRetried] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  // A tapped button leaves with its step; if that dropped the keyboard's place
  // to the document, it goes to the control named, else the supplier's next
  // control, else "Add a supplier", else the section. A place moved elsewhere stays.
  // Before the screen is painted, so that no key pressed in between falls on the page.
  const focusTarget = useRef<string | null>(null);
  const [focusAsked, setFocusAsked] = useState(0);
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
  const keepFocus = (target: string): void => { focusTarget.current = target; setFocusAsked((count) => count + 1); };
  const begin = (id: string, what: string): void => { setWorking((current) => new Map(current).set(id, what)); };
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
  // or the booking's first read is not in. Not while the day's bookings are
  // read again (`dayReading`) either: a booking leaving the day takes this
  // panel with its slot, and the page says so instead (formsOffTheDay). And
  // not while the two reads, landing apart, disagree: the booking's holding
  // the supplier due within the day's read, which does not hold them.
  const dayRead = boardDayRange(wallInputToMs(`${boardDate}T12:00`, timeZone) ?? nowMs, dayBoundaryHour, timeZone);
  const heldByDay = changing !== null && arrivals.some((arrival) => arrival.id === changing.id);
  const readsDisagree = changing !== null && !heldByDay && ofBooking !== null && ofBooking.arrivals.some((arrival) => arrival.id === changing.id
    && Date.parse(arrival.arrivesAt) >= dayRead.fromMs && Date.parse(arrival.arrivesAt) < dayRead.toMs);
  const bookingReadPending = actions.ofBooking !== null && (ofBooking === null || ofBooking.status === "loading");
  const lost = changing !== null && actions.status === "ready" && !dayReading && !bookingReadPending && !readsDisagree
    && saving !== changing.id && !heldByDay && !elsewhere.some((arrival) => arrival.id === changing.id) ? changing : null;
  // In the drawing that takes the form away, so that it never goes without a word.
  useLayoutEffect(() => {
    if (lost === null) return;
    setEditing(null);
    actions.noteUnsaved(slot.bookingId, lost.name);
    keepFocus(ADD_TARGET);
  }, [lost]);

  // A refusal kept against a supplier this panel no longer draws (a colleague
  // moved them to another of the booking's days meanwhile, or no rule keeps
  // their row) is said beside the booking instead, naming them, once the
  // reads stand, so no refusal goes unsaid.
  const drawn = new Set([...shown, ...elsewhere, ...movedAway].map((arrival) => arrival.id));
  const readsStand = actions.status === "ready" && !bookingReadPending && !dayReading;
  const undrawnRefusal = readsStand
    ? [...actions.failedAbout].find(([id, bookingId]) => bookingId === slot.bookingId && !drawn.has(id) && saving !== id && !actions.busy.has(id))?.[0] ?? null
    : null;
  useEffect(() => {
    if (undrawnRefusal !== null) actions.sayAgainstBooking(undrawnRefusal);
  }, [undrawnRefusal]);

  const bookingKey = newArrivalKey(slot.bookingId);
  // Nothing for the floor to see, unless the booking has a refusal to say.
  if (shown.length === 0 && elsewhere.length === 0 && movedAway.length === 0 && !canPlan && (actions.status === "ready" || actions.status === "idle")
    && actions.failures.get(bookingKey) === undefined) return null;
  const time = (iso: string): string => formatWallTime(Date.parse(iso), timeZone);
  const shows = (id: string, what: string): boolean => actions.busy.has(id) && working.get(id) === what;
  const current = actions.status === "ready";
  const boardDay = formatInlineDay(wallInputToMs(`${boardDate}T12:00`, timeZone) ?? nowMs, nowMs, timeZone);
  const adding = editing?.kind === "add" ? editing : null;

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
        {opened !== null ? (
          <SupplierForm
            title={`Change ${arrival.supplierName}`}
            initial={typed(opened) ?? draftOf(arrival, timeZone)}
            restored={typed(opened) !== null}
            onDraft={keepDraft(opened)}
            // Due on a day the booking does not cover: the times are typed for
            // the day shown, as the form says back before anything is saved.
            boardDay={elsewhereDue ? boardDate : dueDay(arrival)}
            dayBoundaryHour={dayBoundaryHour}
            boundary={boundary}
            timeZone={timeZone}
            nowMs={nowMs}
            busy={busy}
            submitLabel="Save"
            onSubmit={(fields) => {
              // From the copy the form opened on: a colleague's change since is refused.
              setSaving(arrival.id);
              void actions.change(arrival, opened.revision, fields).then((outcome) => {
                setSaving(null);
                if (outcome === "failed") return;
                // Refused as stale: the row stays, as it now stands, for its
                // refusal to be said beside it, though only the form kept it.
                if (outcome === "stale") keepRow(arrival.id);
                setEditing(null);
                if (outcome === "saved") setSaid(`${fields.supplierName} saved.`);
                // Gone from the board: why is said against the booking, beside "Add a supplier".
                keepFocus(outcome === "gone" ? ADD_TARGET : `change:${arrival.id}`);
              });
            }}
            onCancel={() => { setEditing(null); keepFocus(`change:${arrival.id}`); }}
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
                        onClick={() => { setEditing({ kind: "change", id: arrival.id, revision: arrival.revision, name: arrival.supplierName }); }}>Change</button>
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
                          if (outcome === "stale" || outcome === "failed") keepRow(arrival.id);
                          if (outcome === "failed") return;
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
        <p className="dayboard-supplier-problem" role="status">{actions.failures.get(arrival.id) ?? ""}</p>
      </li>
    );
  };

  return (
    <section ref={sectionRef} className="dayboard-suppliers dayboard-detail-section" aria-label="Suppliers" tabIndex={-1}>
      <h3 className="dayboard-detail-heading">Suppliers</h3>
      {actions.status === "loading" && shown.length === 0 && movedAway.length === 0 && <ActivityStatus>Reading the suppliers…</ActivityStatus>}
      {actions.status === "failed" && (
        <div className="dayboard-changeover-failed">
          <p className="dayboard-changeover-note">
            {shown.length === 0 ? "The suppliers could not be read just now." : "The suppliers could not be read just now; these are as last read."}
          </p>
          <button type="button" className="dayboard-seen-button" aria-busy={retried && actions.reading}
            onClick={() => { setRetried(true); actions.refresh(); }}>
            {retried && actions.reading && <ActivityIndicator size={14} />}Try again
          </button>
        </div>
      )}
      {actions.status === "ready" && shown.length === 0 && movedAway.length === 0 && adding === null && (
        <p className="dayboard-changeover-note">
          {today ? "No suppliers are due today for this booking." : `No suppliers are due for this booking on ${boardDay}.`}
        </p>
      )}
      {shown.length + movedAway.length > 0 && (
        <ul className="dayboard-supplier-list">
          {[...shown.map((arrival) => row(arrival, false)), ...movedAway.map((arrival) => row(arrival, false, true))]}
        </ul>
      )}
      {elsewhere.length > 0 && (
        <ul className="dayboard-supplier-list" aria-label="Due on days this booking does not cover">
          {elsewhere.map((arrival) => row(arrival, true))}
        </ul>
      )}
      {canPlan && adding !== null && (
        <SupplierForm
          title="Add a supplier"
          initial={typed(adding) ?? EMPTY_DRAFT}
          restored={typed(adding) !== null}
          onDraft={keepDraft(adding)}
          boardDay={boardDate}
          dayBoundaryHour={dayBoundaryHour}
          boundary={boundary}
          timeZone={timeZone}
          nowMs={nowMs}
          busy={actions.busy.has(bookingKey)}
          submitLabel="Add"
          onSubmit={(fields) => {
            // The same key however often this form is saved: a resend after a lost answer adds nothing twice.
            void actions.add({ bookingId: slot.bookingId, ...fields }, adding.key).then(({ outcome, arrival: made }) => {
              if (outcome !== "saved") return;
              setEditing(null);
              // Said as the server keeps them: a resend answers with the first add, whatever was typed since.
              setSaid(`${made?.supplierName ?? fields.supplierName} added.`);
              keepFocus(ADD_TARGET);
            });
          }}
          onCancel={() => { setEditing(null); keepFocus(ADD_TARGET); }}
        />
      )}
      {canPlan && adding === null && (
        <button type="button" className="dayboard-text-button dayboard-supplier-add" data-focus={ADD_TARGET}
          onClick={() => { setEditing({ kind: "add", key: mintRequestKey() }); }}>Add a supplier</button>
      )}
      <p className="dayboard-supplier-problem" role="status">{actions.failures.get(bookingKey) ?? ""}</p>
      <p className="dayboard-sr" role="status">{said}</p>
    </section>
  );
}
