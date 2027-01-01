import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement, type RefObject } from "react";
import { ChevronLeft, X } from "lucide-react";
import {
  ROTA_SKILLS,
  ROTA_SKILL_LABELS,
  STAFF_EMPLOYMENT_LABELS,
  STAFF_EMPLOYMENT_TYPES,
  STAFF_UNAVAILABILITY_LABELS,
  addRotaDays,
  rotaInstant,
  type RotaSkill,
  type RotaWeek,
  type StaffRecord,
} from "@omnitwin/types";
import {
  addUnavailability, createStaffMember, recordFromRefusal, removeUnavailability, rotaRefusalWords, updateStaffMember,
} from "../../../api/rota.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { answerUnknown } from "../answer-unknown.js";
import { amendWords, keepWords, useDeskWords } from "../desk-words.js";
import { keyboardInUse } from "../enquiries/keyboard-in-use.js";
import { tellDeskOnScreen, useLeftSave } from "../left-save.js";
import { changeRecord, changedByBoth, unsavedChanges, withChanges } from "../record-changes.js";
import { AlsoChanged } from "./AlsoChanged.js";
import { leaveSpan, personFacts, personMeta } from "./rota-format.js";
import { draftOfRecord, personBothChanged, type LeaveDraft, type PersonDraft, type StaffEnd, type StaffWords } from "./rota-unsaved.js";
import type { PanelMessage } from "./ShiftEditor.js";

// ---------------------------------------------------------------------------
// Staff records, in a drawer beside the week. A person needs no login to be
// rostered; linking an account of the venue's team means publishing tells
// them in the app. The facts the law needs sit here: the right-to-work check,
// bar training, an under-18's eighteenth birthday and the 48-hour opt-out.
//
// What is typed is kept until it is saved or undone by a press, as on a shift
// (ShiftEditor.tsx): the drawer closed, another person opened or a colleague's
// newer record takes none of it.
// ---------------------------------------------------------------------------

type DrawerView = { readonly kind: "list" } | { readonly kind: "person"; readonly id: string } | { readonly kind: "new" };

const EMPTY: PersonDraft = {
  displayName: "", email: "", phone: "", employmentType: "casual", skills: [], barTrainedOn: "", turns18On: "",
  rightToWorkCheckedOn: "", rightToWorkExpiresOn: "", workingTimeOptOut: false, userId: "",
};

const orNull = (value: string): string | null => value.trim() === "" ? null : value.trim();

/** What the form would save, or why it cannot yet. */
function problemWith(draft: PersonDraft): string | null {
  if (draft.displayName.trim() === "") return "Give their name.";
  if (draft.email.trim() !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(draft.email.trim())) return "Check the email address.";
  if (draft.rightToWorkExpiresOn !== "" && draft.rightToWorkCheckedOn === "") return "Record the right-to-work check before its expiry.";
  if (draft.rightToWorkExpiresOn !== "" && draft.rightToWorkExpiresOn < draft.rightToWorkCheckedOn) return "The expiry comes after the check.";
  return null;
}

function Notice({ message, noticeRef }: {
  readonly message: PanelMessage | null;
  readonly noticeRef?: RefObject<HTMLParagraphElement>;
}): ReactElement | null {
  if (message === null) return null;
  return (
    <p className="rota-notice" data-tone={message.tone} role={message.tone === "alert" ? "alert" : "status"} ref={noticeRef} tabIndex={-1}>
      {message.text}
    </p>
  );
}

/** What an action said takes the focus, to be read next. An answer can come
 *  late, though: somebody typing by then, in the other form of the record or
 *  anywhere else, keeps the keyboard, and hears it as a status. */
function focusNotice(notice: HTMLElement | null): void {
  if (notice !== null && !keyboardInUse(notice.closest<HTMLElement>(".rota-panel"))) notice.focus();
}

function PersonForm({ venueId, week, record, message, onSaved, onFailed, onBack }: {
  readonly venueId: string;
  readonly week: RotaWeek;
  readonly record: StaffRecord | null;
  /** What the last action said; shown beside the buttons that made it. */
  readonly message: PanelMessage | null;
  /** Each says what became of this record, though its form may have been left since. */
  readonly onSaved: (record: StaffRecord, message: PanelMessage) => void;
  readonly onFailed: (message: PanelMessage) => void;
  readonly onBack: () => void;
}): ReactElement {
  const formId = useId();
  const kept = record?.id ?? "new";
  const person = useAuthStore((store) => store.user?.id ?? "");
  const [words, keep] = useDeskWords("staff", kept);
  const base = record === null ? EMPTY : draftOfRecord(record);
  const changes = unsavedChanges(base, words?.changes ?? []);
  const draft = withChanges(base, changes);
  const both = record === null ? [] : changedByBoth(base, changes);
  const [acting, setActing] = useState(false);
  const busy = words?.sending === true ? "save" : acting ? "active" : null;
  const [notice, setNotice] = useState<PanelMessage | null>(null);
  const [changedSince, setChangedSince] = useState(false);
  const [undone, setUndone] = useState<StaffWords | null>(null);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const problem = problemWith(draft);

  // Each thing an action says mounts the form afresh, so focus starts at the
  // words, or at the person's name when the form is first opened. "Take
  // off the rota" asks in the button's place, and focus goes back to the
  // button when the question is put away.
  const titleRef = useRef<HTMLHeadingElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const questionRef = useRef<HTMLParagraphElement>(null);
  const takeOffRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  // In the commit, before paint: a passive effect let the new form paint, and
  // be read, with focus still on the page behind it (CI caught the gap).
  useLayoutEffect(() => {
    if (message === null) titleRef.current?.focus();
    else focusNotice(noticeRef.current);
  }, []);
  useEffect(() => {
    if (confirmingRemoval) questionRef.current?.focus();
    else if (wasConfirming.current) takeOffRef.current?.focus();
    wasConfirming.current = confirmingRemoval;
  }, [confirmingRemoval]);
  const undoRef = useRef<HTMLButtonElement>(null);
  const bringBackRef = useRef<HTMLButtonElement>(null);
  const broughtBack = useRef(false);
  useLayoutEffect(() => {
    if (undone !== null) bringBackRef.current?.focus();
    else if (broughtBack.current) undoRef.current?.focus();
    broughtBack.current = false;
  }, [undone]);
  const unsaved = changes.length > 0;
  const takenAccounts = new Set(week.records.filter((other) => other.id !== record?.id && other.userId !== null).map((other) => other.userId));
  const accounts = week.accounts.filter((account) => !takenAccounts.has(account.id));

  const hold = (next: Partial<StaffWords>): void => {
    const made: StaffWords = {
      title: record === null ? "A new person" : `${record.displayName}'s record`, changes, sending: false, toldOf: words?.toldOf ?? null, ...next,
    };
    keep(made.changes.length === 0 && !made.sending ? null : made);
  };

  const update = (change: Partial<PersonDraft>): void => {
    setNotice(null);
    setUndone(null);
    setChangedSince(true);
    hold({ changes: changeRecord(base, changes, change) });
  };

  const undo = (): void => {
    if (words === null) return;
    setUndone(words);
    setNotice(null);
    setChangedSince(true);
    hold({ changes: [] });
  };

  const fields = () => ({
    displayName: draft.displayName.trim(),
    email: orNull(draft.email),
    phone: orNull(draft.phone),
    employmentType: draft.employmentType,
    skills: [...draft.skills],
    barTrainedOn: orNull(draft.barTrainedOn),
    turns18On: orNull(draft.turns18On),
    rightToWorkCheckedOn: orNull(draft.rightToWorkCheckedOn),
    rightToWorkExpiresOn: orNull(draft.rightToWorkExpiresOn),
    workingTimeOptOut: draft.workingTimeOptOut,
    userId: orNull(draft.userId),
  });

  const save = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (problem !== null || !unsaved || busy !== null) return;
    if (record !== null && both.length > 0 && words?.toldOf !== record.revision) {
      hold({ toldOf: record.revision });
      setNotice({ tone: "alert", text: "Not saved yet: someone else has changed the same thing. Look at both, then save again to put yours in its place." });
      return;
    }
    setNotice(null);
    hold({ sending: true });
    try {
      const saved = record === null
        ? await createStaffMember(venueId, fields())
        : await updateStaffMember(venueId, record.id, { ...fields(), expectedRevision: record.revision });
      // The sender's words, though the drawer may have closed and another person signed in since.
      keepWords(person, "staff", kept, null);
      onSaved(saved, { tone: "settled", text: record === null ? `Added ${saved.displayName} to the rota.` : "Saved." });
    } catch (caught) {
      const current = recordFromRefusal(caught);
      if (current !== null && unsavedChanges(draftOfRecord(current), changes).length === 0) {
        keepWords(person, "staff", kept, null);
        onSaved(current, { tone: "settled", text: "The record already stands as you wrote it." });
        return;
      }
      amendWords(person, "staff", kept, (held) => ({ ...held, sending: false, toldOf: current?.revision ?? held.toldOf }));
      if (current !== null) {
        onSaved(current, { tone: "alert", text: "Someone changed this record a moment ago, so yours was not saved. Your changes are still here: look at how it stands now, then save again." });
      } else if (answerUnknown(caught)) {
        onFailed({ tone: "alert", text: record === null
          ? "No answer came, so nobody can tell whether they were added. Look for them in the staff list before you add them again."
          : "No answer came, so nobody can tell whether this was saved. Your changes are still here, and saving them again is safe." });
      } else onFailed({ tone: "alert", text: rotaRefusalWords(caught, "The record could not be saved. Nothing has changed, and your changes are still here.") });
    }
  };

  const setActive = async (isActive: boolean): Promise<void> => {
    if (record === null) return;
    const stillHere = unsaved ? " Your other changes are still here, and not saved yet." : "";
    setActing(true);
    setNotice(null);
    try {
      const saved = await updateStaffMember(venueId, record.id, { isActive, expectedRevision: record.revision });
      setConfirmingRemoval(false);
      onSaved(saved, { tone: "settled", text: `${isActive ? `${saved.displayName} is back on the rota.` : `${saved.displayName} is off the rota. Their shifts stay as they were.`}${stillHere}` });
    } catch (caught) {
      const current = recordFromRefusal(caught);
      if (current !== null) onSaved(current, { tone: "alert", text: `Someone changed this record a moment ago, so that was not done. Here is how it stands now.${stillHere}` });
      else if (answerUnknown(caught)) onFailed({ tone: "alert", text: `No answer came, so nobody can tell whether that was done. Look at the record once the rota has been read again.${stillHere}` });
      else onFailed({ tone: "alert", text: rotaRefusalWords(caught, "That could not be saved. Try again.") });
    } finally {
      setActing(false);
    }
  };

  const toggleSkill = (skill: RotaSkill, on: boolean): void => {
    update({ skills: ROTA_SKILLS.filter((candidate) => candidate === skill ? on : draft.skills.includes(candidate)) });
  };

  return (
    <form className="rota-form" noValidate aria-labelledby={`${formId}-title`} onSubmit={(event) => { void save(event); }}>
      <button type="button" className="rota-link rota-back" onClick={onBack}>
        <ChevronLeft aria-hidden="true" size={16} /> All staff
      </button>
      <h3 id={`${formId}-title`} className="rota-form__title" ref={titleRef} tabIndex={-1}>{record === null ? "Add a person" : record.displayName}</h3>
      <AlsoChanged by={null} changes={both.map(({ field }) => personBothChanged(field, base, draft, week))} />
      <div className="rota-form__grid">
        <label className="rota-field rota-field--wide">
          <span>Name</span>
          <input type="text" maxLength={120} value={draft.displayName} disabled={busy !== null} required autoComplete="off"
            onChange={(event) => { update({ displayName: event.target.value }); }} />
        </label>
        <fieldset className="rota-choice rota-field--wide">
          <legend>Employed as</legend>
          <div className="rota-choice__options">
            {STAFF_EMPLOYMENT_TYPES.map((type) => (
              <label key={type} className="rota-choice__option">
                <input type="radio" name={`${formId}-employment`} value={type} checked={draft.employmentType === type} disabled={busy !== null}
                  onChange={() => { update({ employmentType: type }); }} />
                <span>{STAFF_EMPLOYMENT_LABELS[type]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="rota-choice rota-field--wide">
          <legend>Skills</legend>
          <div className="rota-choice__options">
            {ROTA_SKILLS.map((skill) => (
              <label key={skill} className="rota-choice__option">
                <input type="checkbox" checked={draft.skills.includes(skill)} disabled={busy !== null}
                  onChange={(event) => { toggleSkill(skill, event.target.checked); }} />
                <span>{ROTA_SKILL_LABELS[skill]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="rota-field">
          <span>Email</span>
          <input type="email" maxLength={255} value={draft.email} disabled={busy !== null} autoComplete="off"
            onChange={(event) => { update({ email: event.target.value }); }} />
        </label>
        <label className="rota-field">
          <span>Phone</span>
          <input type="tel" maxLength={40} value={draft.phone} disabled={busy !== null} autoComplete="off"
            onChange={(event) => { update({ phone: event.target.value }); }} />
        </label>
        <label className="rota-field rota-field--wide">
          <span>Their account</span>
          <select value={draft.userId} disabled={busy !== null} aria-describedby={`${formId}-account`}
            onChange={(event) => { update({ userId: event.target.value }); }}>
            <option value="">No account</option>
            {accounts.map((account) => <option key={account.id} value={account.id}>{account.name} ({account.email})</option>)}
          </select>
        </label>
        <p className="rota-field__hint rota-field--wide" id={`${formId}-account`}>
          {draft.userId === "" ? "Without an account they are told of their shifts in person." : "Publishing tells them in the app, and they always see their own shifts."}
        </p>
        <label className="rota-field">
          <span>Right to work checked on</span>
          <input type="date" max="9999-12-31" value={draft.rightToWorkCheckedOn} disabled={busy !== null}
            onChange={(event) => { update({ rightToWorkCheckedOn: event.target.value }); }} />
        </label>
        <label className="rota-field">
          <span>Check runs out on</span>
          <input type="date" max="9999-12-31" value={draft.rightToWorkExpiresOn} disabled={busy !== null} aria-describedby={`${formId}-expiry`}
            onChange={(event) => { update({ rightToWorkExpiresOn: event.target.value }); }} />
        </label>
        <p className="rota-field__hint rota-field--wide" id={`${formId}-expiry`}>
          A first shift cannot be published until the check is recorded. Leave the end blank for a permanent right to work.
        </p>
        <label className="rota-field">
          <span>Bar training done on</span>
          <input type="date" max="9999-12-31" value={draft.barTrainedOn} disabled={busy !== null}
            onChange={(event) => { update({ barTrainedOn: event.target.value }); }} />
        </label>
        <label className="rota-field">
          <span>Turns 18 on</span>
          <input type="date" max="9999-12-31" value={draft.turns18On} disabled={busy !== null} aria-describedby={`${formId}-young`}
            onChange={(event) => { update({ turns18On: event.target.value }); }} />
        </label>
        <p className="rota-field__hint rota-field--wide" id={`${formId}-young`}>Only for someone under 18: the rota then keeps to the rules for young workers.</p>
        <label className="rota-check rota-field--wide">
          <input type="checkbox" checked={draft.workingTimeOptOut} disabled={busy !== null}
            onChange={(event) => { update({ workingTimeOptOut: event.target.checked }); }} />
          <span>Has opted out of the 48-hour week, in writing</span>
        </label>
      </div>
      <div className="rota-actions">
        <button type="submit" className="rota-button rota-button--primary" disabled={problem !== null || !unsaved || busy !== null} aria-busy={busy === "save"}>
          {busy === "save" && <ActivityIndicator size={16} />}
          {busy === "save" ? "Saving…" : record === null ? "Add to the rota" : "Save"}
        </button>
        {unsaved && !confirmingRemoval && (
          <button type="button" className="rota-button" ref={undoRef} disabled={busy !== null} onClick={undo}>Undo my changes</button>
        )}
        {record !== null && record.isActive && !confirmingRemoval && (
          <button type="button" className="rota-button" ref={takeOffRef} disabled={busy !== null} onClick={() => { setConfirmingRemoval(true); }}>Take off the rota…</button>
        )}
        {record !== null && !record.isActive && (
          <button type="button" className="rota-button" disabled={busy !== null} aria-busy={busy === "active"} onClick={() => { void setActive(true); }}>
            {busy === "active" && <ActivityIndicator size={16} />}
            {busy === "active" ? "Saving…" : "Put back on the rota"}
          </button>
        )}
      </div>
      {/* "Saved." stops being true once the form is changed again. */}
      <Notice message={notice ?? (changedSince ? null : message)} noticeRef={noticeRef} />
      {undone !== null && !unsaved && (
        <p className="rota-notice" role="status">
          <span>Your changes are undone.</span>
          <button type="button" className="rota-link" ref={bringBackRef} onClick={() => { broughtBack.current = true; keep(undone); setUndone(null); }}>Bring them back</button>
        </p>
      )}
      {problem !== null && unsaved && <p className="rota-field__hint">{problem}</p>}
      {confirmingRemoval && record !== null && (
        <div className="rota-confirm" role="group" aria-labelledby={`${formId}-off`}>
          <p className="rota-confirm__question" id={`${formId}-off`} ref={questionRef} tabIndex={-1}>Take {record.displayName} off the rota?</p>
          <p className="rota-confirm__consequence">Their shifts stay as they were. Their record is kept, and they can be put back.</p>
          <div className="rota-actions">
            <button type="button" className="rota-button rota-button--primary" disabled={busy !== null} aria-busy={busy === "active"}
              onClick={() => { void setActive(false); }}>
              {busy === "active" && <ActivityIndicator size={16} />}
              {busy === "active" ? "Saving…" : "Take off the rota"}
            </button>
            <button type="button" className="rota-button" disabled={busy !== null} onClick={() => { setConfirmingRemoval(false); }}>Keep them on</button>
          </div>
        </div>
      )}
    </form>
  );
}

function LeaveSection({ venueId, week, record, message, recorded, onChanged, onFailed }: {
  readonly venueId: string;
  readonly week: RotaWeek;
  readonly record: StaffRecord;
  readonly message: PanelMessage | null;
  /** The message says that leave was recorded. */
  readonly recorded: boolean;
  readonly onChanged: (message: PanelMessage, recorded?: true) => void;
  readonly onFailed: (message: PanelMessage) => void;
}): ReactElement {
  const formId = useId();
  const person = useAuthStore((store) => store.user?.id ?? "");
  const [words, keep] = useDeskWords("leave", record.id);
  const blank: LeaveDraft = { from: week.weekStart, to: week.weekStart, reason: "leave", note: "" };
  const { from, to, reason, note } = words?.draft ?? blank;
  const [removing, setRemoving] = useState<string | null>(null);
  const busy = words?.sending === true ? "add" : removing;
  // The section stays as it is when an action has spoken; focus goes to what
  // it said, which stops being true once the form is changed again.
  const [past, setPast] = useState<PanelMessage | null>(null);
  // While it says that leave was recorded, the form is blank again: one more
  // press would record leave that nobody asked for.
  const justRecorded = recorded && message !== past;
  const noticeRef = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => { if (message !== null) focusNotice(noticeRef.current); }, [message]);
  const fromRef = useRef<HTMLInputElement>(null);
  const title = `Leave for ${record.displayName}`;
  const update = (change: Partial<LeaveDraft>): void => {
    setPast(message);
    const next = { ...(words?.draft ?? blank), ...change };
    keep(JSON.stringify(next) === JSON.stringify(blank) ? null : { title, draft: next, sending: false });
  };
  const entries = week.unavailability.filter((entry) => entry.staffMemberId === record.id);
  const valid = /^\d{4}-\d{2}-\d{2}$/u.test(from) && /^\d{4}-\d{2}-\d{2}$/u.test(to) && to >= from;

  const add = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!valid || busy !== null || justRecorded) return;
    keep({ title, draft: { from, to, reason, note }, sending: true });
    try {
      await addUnavailability(venueId, {
        staffMemberId: record.id,
        startsAt: new Date(rotaInstant(from, 0, week.timeZone)).toISOString(),
        endsAt: new Date(rotaInstant(addRotaDays(to, 1), 0, week.timeZone)).toISOString(),
        reason,
        note: note.trim() === "" ? null : note.trim(),
      });
      keepWords(person, "leave", record.id, null);
      onChanged({ tone: "settled", text: `${STAFF_UNAVAILABILITY_LABELS[reason]} recorded for ${record.displayName}. Shifts on those days now say so.` }, true);
    } catch (caught) {
      amendWords(person, "leave", record.id, (held) => ({ ...held, sending: false }));
      onFailed({ tone: "alert", text: answerUnknown(caught)
        ? "No answer came, so nobody can tell whether it was recorded. Look at those days on the rota before you record it again."
        : rotaRefusalWords(caught, "That could not be recorded. Try again.") });
    }
  };

  const remove = async (id: string): Promise<void> => {
    setRemoving(id);
    try {
      await removeUnavailability(venueId, id);
      onChanged({ tone: "settled", text: "Removed." });
    } catch (caught) {
      onFailed({ tone: "alert", text: answerUnknown(caught)
        ? "No answer came, so nobody can tell whether it was removed. Look at those days once the rota has been read again."
        : rotaRefusalWords(caught, "That could not be removed. Try again.") });
    } finally {
      setRemoving(null);
    }
  };

  return (
    <section className="rota-leave" aria-labelledby={`${formId}-title`}>
      <h3 id={`${formId}-title`}>Leave and unavailability</h3>
      {entries.length === 0
        ? <p className="rota-field__hint">Nothing recorded for this week.</p>
        : (
          <ul className="rota-leave__list">
            {entries.map((entry) => (
              <li key={entry.id}>
                <span>{STAFF_UNAVAILABILITY_LABELS[entry.reason]} · {leaveSpan(entry, week.timeZone)}{entry.note === null ? "" : ` · ${entry.note}`}</span>
                <button type="button" className="rota-link" disabled={busy !== null} aria-busy={busy === entry.id}
                  aria-label={`Remove ${STAFF_UNAVAILABILITY_LABELS[entry.reason].toLowerCase()}, ${leaveSpan(entry, week.timeZone)}`}
                  onClick={() => { void remove(entry.id); }}>
                  {busy === entry.id && <ActivityIndicator size={14} />}
                  {busy === entry.id ? "Removing…" : "Remove"}
                </button>
              </li>
            ))}
          </ul>
        )}
      <form className="rota-form__grid" noValidate onSubmit={(event) => { void add(event); }}>
        <label className="rota-field">
          <span>From</span>
          <input type="date" max="9999-12-31" value={from} ref={fromRef} disabled={busy !== null} onChange={(event) => { update({ from: event.target.value, to: event.target.value > to ? event.target.value : to }); }} />
        </label>
        <label className="rota-field">
          <span>To, and including</span>
          <input type="date" max="9999-12-31" value={to} min={from} disabled={busy !== null} onChange={(event) => { update({ to: event.target.value }); }} />
        </label>
        <fieldset className="rota-choice rota-field--wide">
          <legend>Reason</legend>
          <div className="rota-choice__options">
            {(["leave", "unavailable"] as const).map((value) => (
              <label key={value} className="rota-choice__option">
                <input type="radio" name={`${formId}-reason`} value={value} checked={reason === value} disabled={busy !== null}
                  onChange={() => { update({ reason: value }); }} />
                <span>{STAFF_UNAVAILABILITY_LABELS[value]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="rota-field rota-field--wide">
          <span>Note</span>
          <input type="text" maxLength={300} value={note} disabled={busy !== null} onChange={(event) => { update({ note: event.target.value }); }} />
        </label>
        <div className="rota-actions rota-field--wide">
          <button type="submit" className="rota-button" disabled={!valid || busy !== null} aria-busy={busy === "add"}
            aria-disabled={justRecorded} aria-describedby={justRecorded ? `${formId}-recorded` : undefined}>
            {busy === "add" && <ActivityIndicator size={16} />}
            {busy === "add" ? "Recording…" : "Record"}
          </button>
          {words !== null && (
            <button type="button" className="rota-button" disabled={busy !== null}
              onClick={() => { keep(null); setPast(message); fromRef.current?.focus(); }}>Clear</button>
          )}
        </div>
        {justRecorded && <p className="rota-field__hint rota-field--wide" id={`${formId}-recorded`}>To record something else, change the form first.</p>}
      </form>
      <Notice message={message === past ? null : message} noticeRef={noticeRef} />
    </section>
  );
}

export function StaffDrawer({ venueId, week, today, openPersonId, onChanged, onAside, onClose }: {
  readonly venueId: string;
  readonly week: RotaWeek;
  /** The venue's date today, for what has run out and who is under 18. */
  readonly today: string;
  /** Open straight at one person's record; "new" for the add form. */
  readonly openPersonId: string | null;
  /** Something changed: the saved record when there is one, then read the week again. */
  readonly onChanged: (saved: StaffRecord | null) => void;
  /** What became of a record or leave the person has left since, by name;
   *  `said` when they have it open again, and it was said there. */
  readonly onAside: (name: string, end: StaffEnd, said: boolean) => void;
  readonly onClose: () => void;
}): ReactElement {
  const titleId = useId();
  const person = useAuthStore((store) => store.user?.id ?? "");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [view, setView] = useState<DrawerView>(() => openPersonId === "new" ? { kind: "new" }
    : openPersonId === null ? { kind: "list" } : { kind: "person", id: openPersonId });
  const [said, setSaid] = useState<{ readonly message: PanelMessage | null; readonly turn: number }>({ message: null, turn: 0 });
  const [leaveSaid, setLeaveSaid] = useState<Pick<StaffEnd, "message" | "recorded"> | null>(null);
  const listButtons = useRef(new Map<string, HTMLButtonElement>());
  const leftPerson = useRef<string | null>(null);
  const record = view.kind === "person" ? week.records.find((candidate) => candidate.id === view.id) ?? null : null;
  const active = week.records.filter((candidate) => candidate.isActive);
  const inactive = week.records.filter((candidate) => !candidate.isActive);

  // Opened at the list, focus starts at the drawer's heading; opened at a
  // record, the record's form takes it.
  useLayoutEffect(() => { if (openPersonId === null) headingRef.current?.focus(); }, []);

  // An answer can come after the person has gone back to the list, to somebody
  // else or away. It is then said on the page, by name, and moves nothing. Where
  // the drawer has been opened again at the same form, it is said there: one that
  // added a person goes on to them, and is never a blank one to add them again.
  const onScreen = useRef<DrawerView | null>(view);
  useLayoutEffect(() => {
    onScreen.current = view;
    return () => { onScreen.current = null; };
  }, [view]);
  const sayHere = ({ at, form, message, saved, recorded }: StaffEnd): boolean => {
    const now = onScreen.current;
    if ((now?.kind === "person" ? now.id : now?.kind) !== at) return false;
    if (saved !== null && at === "new") setView({ kind: "person", id: saved.id });
    if (form === "leave") setLeaveSaid({ message, recorded });
    else setSaid((last) => ({ message, turn: last.turn + 1 }));
    return true;
  };
  useLeftSave("staff", venueId, sayHere);
  const say = (name: string, end: StaffEnd): void => {
    if (sayHere(end)) return;
    onAside(name, end, onScreen.current === null && tellDeskOnScreen("staff", { person, venueId }, end));
  };

  const show = (next: DrawerView): void => {
    setSaid({ message: null, turn: 0 });
    setLeaveSaid(null);
    leftPerson.current = view.kind === "person" ? view.id : null;
    setView(next);
  };

  // Back at the list, focus returns to the person just left, or to the heading.
  useEffect(() => {
    if (view.kind !== "list" || leftPerson.current === null) return;
    (listButtons.current.get(leftPerson.current) ?? headingRef.current)?.focus();
    leftPerson.current = null;
  }, [view]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    onClose();
  };

  const item = (candidate: StaffRecord): ReactElement => {
    const facts = personFacts(candidate, today);
    return (
      <li key={candidate.id}>
        <button type="button" className="rota-staff__item"
          ref={(element) => { if (element === null) listButtons.current.delete(candidate.id); else listButtons.current.set(candidate.id, element); }}
          onClick={() => { show({ kind: "person", id: candidate.id }); }}>
          <span className="rota-staff__name">{candidate.displayName}</span>
          <span className="rota-staff__meta">{personMeta(candidate)}</span>
          {facts.map((fact) => (
            <span key={fact.text} className="rota-staff__fact" data-tone={fact.attention ? "attention" : undefined}>{fact.text}</span>
          ))}
        </button>
      </li>
    );
  };

  return (
    <section className="rota-panel" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <header className="rota-panel__head">
        <div>
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>Staff</h2>
          <p className="rota-panel__sub">The people you roster. They need no login.</p>
        </div>
        <button type="button" className="rota-icon-button" aria-label="Close staff" onClick={onClose}><X aria-hidden="true" size={18} /></button>
      </header>

      {view.kind === "list" && (
        <>
          <div className="rota-actions">
            <button type="button" className="rota-button rota-button--primary" onClick={() => { show({ kind: "new" }); }}>Add a person</button>
          </div>
          {week.records.length === 0 && <p className="rota-field__hint">Nobody is on the rota yet. Add the people you roster, with or without an account.</p>}
          <ul className="rota-staff">{active.map(item)}</ul>
          {inactive.length > 0 && (
            <>
              <h3 className="rota-staff__group">No longer on the rota</h3>
              <ul className="rota-staff">{inactive.map(item)}</ul>
            </>
          )}
        </>
      )}

      {view.kind === "new" && (
        <PersonForm key={`new:${String(said.turn)}`} venueId={venueId} week={week} record={null} message={said.message}
          onBack={() => { show({ kind: "list" }); }}
          onSaved={(saved, message) => { onChanged(saved); say(saved.displayName, { at: "new", form: "staff", message, saved }); }}
          onFailed={(message) => { onChanged(null); say("A new person", { at: "new", form: "staff", message, saved: null }); }} />
      )}

      {view.kind === "person" && record === null && (
        <ActivityStatus>Loading the record…</ActivityStatus>
      )}

      {view.kind === "person" && record !== null && (
        <>
          <PersonForm key={`${record.id}:${String(said.turn)}`} venueId={venueId} week={week} record={record}
            message={said.message}
            onBack={() => { show({ kind: "list" }); }}
            onSaved={(saved, message) => { onChanged(saved); say(record.displayName, { at: record.id, form: "staff", message, saved }); }}
            onFailed={(message) => { onChanged(null); say(record.displayName, { at: record.id, form: "staff", message, saved: null }); }} />
          <LeaveSection key={`leave:${record.id}`} venueId={venueId} week={week} record={record}
            message={leaveSaid?.message ?? null} recorded={leaveSaid?.recorded === true}
            onChanged={(message, recorded) => { onChanged(null); say(`Leave for ${record.displayName}`, { at: record.id, form: "leave", message, saved: null, recorded }); }}
            onFailed={(message) => { onChanged(null); say(`Leave for ${record.displayName}`, { at: record.id, form: "leave", message, saved: null }); }} />
        </>
      )}
    </section>
  );
}
