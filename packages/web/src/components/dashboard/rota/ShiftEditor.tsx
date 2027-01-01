import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement } from "react";
import { X } from "lucide-react";
import {
  ROTA_SKILLS,
  ROTA_SKILL_LABELS,
  RotaWarningCodeSchema,
  rotaDayMonth,
  rotaDurationWords,
  rotaIsUnder18On,
  rotaLocalDate,
  rotaMondayOf,
  rotaWeekdayName,
  type RotaIssue,
  type RotaShift,
  type RotaWarningCode,
  type RotaWeek,
  type StaffRecord,
} from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import {
  cancelRotaShift, createRotaShift, keepRotaWarning, removeRotaShift, rotaRefusalWords, shiftFromRefusal, updateRotaShift,
} from "../../../api/rota.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import { answerUnknown } from "../answer-unknown.js";
import { keepWords, recallWords, useDeskWords } from "../desk-words.js";
import { changeRecord, changedByBoth, unsavedChanges, withChanges } from "../record-changes.js";
import { AlsoChanged } from "./AlsoChanged.js";
import {
  draftFromShift, draftMinutes, nameList, noticeSentence, prefillShift, shiftDate, shiftTimes, suggestedBreak,
  type DayFunctions, type FunctionLine, type ShiftDraft,
} from "./rota-format.js";
import {
  startsInWeek, leftUnsaved, nameOnRota, newShiftTitle, peopleAreToldOf, savedPart, shiftBody, shiftBothChanged, shiftTitle,
  type ShiftWords,
} from "./rota-unsaved.js";

// ---------------------------------------------------------------------------
// One shift, beside the week: add it, change it, remove a draft, cancel a
// published one, or keep a warning with the reason why. Consequences are said
// before acting: who is told, and how much notice they have.
//
// What is typed is kept apart from the shift (desk-words.ts, record-changes.ts)
// until it is saved or undone by a press. So a panel closed, a week changed or
// a shift read again takes none of it, and a colleague's newer change shows in
// every field the person left alone. Where both changed the same thing, both
// are shown, and theirs is replaced only by a press made knowing it.
// ---------------------------------------------------------------------------

/** What the panel says after an action; the view keeps it across re-reads. */
export interface PanelMessage {
  readonly tone: "alert" | "settled";
  readonly text: string;
}

function warningCode(issue: RotaIssue): RotaWarningCode | null {
  const parsed = RotaWarningCodeSchema.safeParse(issue.code);
  return issue.severity === "warning" && parsed.success ? parsed.data : null;
}

function nothingKept(words: ShiftWords): boolean {
  return words.changes.length === 0 && words.reasons.every(({ reason }) => reason === "") && !words.sending && words.asked === null;
}

/** What a person has given to these words, to tell whether it is still the
 *  same. The shift beside it is renewed by a week read again, which is no
 *  change of theirs. */
function typedIn(words: ShiftWords | null): string {
  return JSON.stringify(words === null ? null : [words.changes, words.reasons, words.sending, words.asked]);
}

/**
 * Mounted afresh for each shift, and for each thing an action said about it
 * (the view keys it so). A shift read again does neither: focus and typing
 * stay where they are.
 */
export function ShiftEditor({
  venueId, week, functions, record, shift, gone, newDraft, canManage, message, onSaved, onRemoved, onFailed, onClose,
}: {
  readonly venueId: string;
  readonly week: RotaWeek;
  readonly functions: ReadonlyMap<string, DayFunctions> | null;
  /** What the words typed here are kept under: the shift's id, or newShiftRecord(). */
  readonly record: string;
  /** The saved shift, or null for a new one described by `newDraft`. */
  readonly shift: RotaShift | null;
  /** The week was read again without this shift: somebody removed it, or moved it. */
  readonly gone: boolean;
  readonly newDraft: ShiftDraft | null;
  readonly canManage: boolean;
  readonly message: PanelMessage | null;
  /** Each says what became of this shift, though its panel may have closed since. */
  readonly onSaved: (shift: RotaShift, message: PanelMessage) => void;
  readonly onRemoved: (words: string) => void;
  readonly onFailed: (message: PanelMessage) => void;
  readonly onClose: () => void;
}): ReactElement {
  const titleId = useId();
  const formId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const tz = week.timeZone;
  const person = useAuthStore((store) => store.user?.id ?? "");
  const personName = useAuthStore((store) => store.user?.name ?? null);
  const [words, keep] = useDeskWords("shift", record);
  const dayFunctions = (date: string): readonly FunctionLine[] => functions?.get(date)?.confirmed ?? [];
  const [prefill] = useState<ShiftDraft>(() => newDraft ?? prefillShift({ record: null, date: week.weekStart, functions: [], timeZone: tz }));
  /** What is on record, or what a new shift's form began with. */
  const base = shift === null ? words?.from ?? prefill : draftFromShift(shift, tz, dayFunctions(shiftDate(shift, tz)));
  const changes = unsavedChanges(base, words?.changes ?? []);
  const draft = withChanges(base, changes);
  const both = shift === null ? [] : savedPart(changedByBoth(base, changes));
  const timesTouched = words?.timesTouched ?? shift !== null;
  const [acting, setActing] = useState<string | null>(null);
  // An action of this panel's says so on its own button; one sent before the panel was opened again, on Save.
  const busy = acting ?? (words?.sending === true ? "save" : null);
  const [confirming, setConfirming] = useState<"remove" | "cancel" | null>(null);
  const [notice, setNotice] = useState<PanelMessage | null>(null);
  /** What the last action said stops being true once the form is changed again. */
  const [changedSince, setChangedSince] = useState(false);
  const [undone, setUndone] = useState<ShiftWords | null>(null);
  const [openReason, setOpenReason] = useState<RotaWarningCode | null>(() => words?.reasons.find(({ reason }) => reason.trim() !== "")?.code ?? null);
  const reasonFor = (code: RotaWarningCode): string => words?.reasons.find((kept) => kept.code === code)?.reason ?? "";

  // Focus. Mounted after an action (the view mounts the editor afresh for each
  // thing an action says), the panel starts at what the action said; otherwise at
  // its heading. A question takes the place of the button that asked it, and
  // focus goes back to that button when the question is put away.
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const questionRef = useRef<HTMLParagraphElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const keepButtons = useRef(new Map<string, HTMLButtonElement>());
  const lastConfirming = useRef<"remove" | "cancel" | null>(null);
  const lastKeeping = useRef<RotaWarningCode | null>(null);

  // In the commit, before paint, as in StaffDrawer: never a frame unfocused.
  useLayoutEffect(() => { (noticeRef.current ?? headingRef.current)?.focus(); }, []);
  useEffect(() => {
    if (confirming !== null) questionRef.current?.focus();
    else if (lastConfirming.current === "remove") removeRef.current?.focus();
    else if (lastConfirming.current === "cancel") cancelRef.current?.focus();
    lastConfirming.current = confirming;
  }, [confirming]);
  useEffect(() => {
    if (openReason === null && lastKeeping.current !== null) keepButtons.current.get(lastKeeping.current)?.focus();
    lastKeeping.current = openReason;
  }, [openReason]);

  // Undoing puts its own way back in the button's place, and the other way round.
  const undoRef = useRef<HTMLButtonElement>(null);
  const bringBackRef = useRef<HTMLButtonElement>(null);
  const broughtBack = useRef(false);
  useLayoutEffect(() => {
    if (undone !== null) bringBackRef.current?.focus();
    else if (broughtBack.current) undoRef.current?.focus();
    broughtBack.current = false;
  }, [undone]);

  const records = useMemo(() => new Map(week.records.map((one) => [one.id, one])), [week.records]);
  const rostered: StaffRecord | undefined = draft.staffMemberId === null ? undefined : records.get(draft.staffMemberId);
  const originalPerson = shift?.staffMemberId === null || shift === null ? undefined : records.get(shift.staffMemberId);
  const under18 = rostered !== undefined && rotaIsUnder18On(rostered.turns18On, draft.date);
  const minutes = draftMinutes(draft, tz);
  const body = shiftBody(draft, tz);
  const breakValid = minutes !== null && draft.breakMinutes >= 0 && draft.breakMinutes < minutes;
  const unsaved = savedPart(changes).length > 0;
  // Added again before its own week has been read, a shift could stand on the rota twice.
  const waiting = shift === null ? words?.asked?.body ?? null : null;
  const unknown = waiting !== null;
  const canSave = canManage && !unknown && body !== null && breakValid && (shift === null || unsaved) && busy === null && !gone && shift?.status !== "cancelled";
  const published = shift?.status === "published";

  /** Keeps what is typed; forgets it once nothing differs from what is on record. */
  const hold = (next: Partial<ShiftWords>): void => {
    const made: ShiftWords = {
      shift, from: shift === null ? base : null, title: shift === null ? newShiftTitle(week, base) : shiftTitle(week, shift),
      week: words?.week ?? week.weekStart, changes, timesTouched, reasons: words?.reasons ?? [], sending: words?.sending ?? false,
      toldOf: words?.toldOf ?? null, asked: words?.asked ?? null,
      ...next,
    };
    keep(nothingKept(made) ? null : made);
  };

  /** The same once an answer has come, however long after. The panel may have
   *  closed since, and another person signed in: these are the sender's words,
   *  and words let go meanwhile stay gone. */
  const settle = (next: Partial<ShiftWords>): void => {
    const kept = recallWords(person, "shift", record);
    if (kept === null) return;
    const made = { ...kept, sending: false, ...next };
    keepWords(person, "shift", record, nothingKept(made) ? null : made);
  };

  /** A shift removed or cancelled takes what was typed on it along, as the
   *  question had said. What was typed since, in the panel opened again, stays. */
  const letGoWithShift = (): void => {
    if (typedIn(recallWords(person, "shift", record)) === typedIn(words)) keepWords(person, "shift", record, null);
  };

  const update = (change: Partial<ShiftDraft>, touchedTimes = timesTouched): void => {
    setNotice(null);
    setUndone(null);
    setChangedSince(true);
    hold({ changes: changeRecord(base, changes, change), timesTouched: touchedTimes });
  };

  const typeReason = (code: RotaWarningCode, reason: string): void => {
    hold({ reasons: [...(words?.reasons ?? []).filter((kept) => kept.code !== code), ...(reason === "" ? [] : [{ code, reason }])] });
  };

  const undo = (): void => {
    if (words === null) return;
    setUndone(words);
    setNotice(null);
    setChangedSince(true);
    hold({ changes: [], timesTouched: shift !== null });
    // On a cancelled shift the words had the panel to themselves.
    if (shift?.status === "cancelled") headingRef.current?.focus();
  };

  const choosePerson = (id: string): void => {
    const next = id === "" ? null : records.get(id) ?? null;
    const change: Partial<ShiftDraft> = { staffMemberId: next?.id ?? null };
    // A new shift takes the person's own first skill, as it was prefilled.
    if (shift === null && next !== null) {
      const role = ROTA_SKILLS.find((skill) => next.skills.includes(skill));
      if (role !== undefined) Object.assign(change, { role });
    }
    update(change);
  };

  const chooseFunction = (id: string): void => {
    const line = dayFunctions(draft.date).find((candidate) => candidate.id === id);
    if (line === undefined) {
      update({ functionId: null, eventId: null });
      return;
    }
    const change: Partial<ShiftDraft> = { functionId: line.id, eventId: line.eventId, spaceId: line.spaceId };
    if (!timesTouched) {
      const suggested = prefillShift({ record: rostered ?? null, date: draft.date, functions: [line], timeZone: tz });
      Object.assign(change, { start: suggested.start, end: suggested.end, breakMinutes: suggested.breakMinutes });
    }
    update(change);
  };

  const changeTimes = (change: Partial<Pick<ShiftDraft, "start" | "end">>): void => {
    const next = { ...draft, ...change };
    const worked = draftMinutes(next, tz);
    // Keep the break the law asks for in step while nobody has chosen one.
    const breakMinutes = worked !== null && draft.breakMinutes === suggestedBreak(draftMinutes(draft, tz) ?? 0, under18)
      ? suggestedBreak(worked, under18) : draft.breakMinutes;
    update({ ...change, breakMinutes }, true);
  };

  const who = (id: string | null): string => id === null ? "Nobody" : nameOnRota(week, id) ?? "Someone no longer on the rota";
  const told = (id: string | null): boolean => week.people.find((candidate) => candidate.id === id)?.hasAccount ?? false;

  /** Who hears of a change to a published shift, said before it is saved. */
  const changeConsequence = (): string | null => {
    if (!published) return null;
    const affected = [...new Set([shift.staffMemberId, draft.staffMemberId].filter((id): id is string => id !== null))];
    if (affected.length === 0) return "Nobody is on this shift, so nobody is told.";
    const names = nameList(affected.map(who));
    if (unsaved && !peopleAreToldOf(changes)) {
      return `${names} ${affected.length === 1 ? "is" : "are"} not told of this: only a change of person, role, time, break or room is. Let them know yourself if it matters.`;
    }
    const inApp = affected.filter(told).map(who);
    const inPerson = affected.filter((id) => !told(id)).map(who);
    const parts: string[] = [];
    if (inApp.length > 0) parts.push(`${nameList(inApp)} will be told in the app${unsaved ? "" : " of a change of person, role, time, break or room"}.`);
    if (inPerson.length > 0) parts.push(`${nameList(inPerson)} ${inPerson.length === 1 ? "has" : "have"} no account, so let them know yourself.`);
    return parts.join(" ");
  };

  const stillHere = unsaved ? " Your other changes are still here, and not saved yet." : "";

  /** What an action on the shift as saved was refused with. The words typed here stay. */
  const refused = (error: unknown, fallback: string): void => {
    const current = shiftFromRefusal(error);
    if (current !== null && error instanceof ApiError && error.code === "WARNING_CHANGED") {
      onSaved(current, { tone: "alert", text: `This warning has changed since you read it, so it was not kept. Here is how it stands now.${stillHere}` });
    } else if (current !== null) onSaved(current, { tone: "alert", text: `Someone changed this shift a moment ago, so that was not done. Here is how it stands now.${stillHere}` });
    else if (answerUnknown(error)) onFailed({ tone: "alert", text: `No answer came, so nobody can tell whether that was done. Look at the shift once the week has been read again.${stillHere}` });
    else onFailed({ tone: "alert", text: rotaRefusalWords(error, fallback) });
  };

  const save = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!canSave) return;
    if (shift !== null && both.length > 0 && words?.toldOf !== shift.revision) {
      hold({ toldOf: shift.revision });
      setNotice({ tone: "alert", text: "Not saved yet: someone else has changed the same thing. Look at both, then save again to put yours in its place." });
      return;
    }
    const settled = shift === null ? "Added as a draft. Nobody is told until the week is published."
      : published ? `Saved. ${changeConsequence() ?? ""}`.trim() : "Saved.";
    setNotice(null);
    hold({ sending: true });
    try {
      const saved = shift === null ? await createRotaShift(venueId, body) : await updateRotaShift(venueId, shift.id, { ...body, expectedRevision: shift.revision });
      settle({ changes: [], toldOf: null, asked: null });
      onSaved(saved, { tone: "settled", text: settled });
    } catch (error) {
      const current = shiftFromRefusal(error);
      if (current !== null && current.status !== "cancelled" && leftUnsaved(current, changes, tz).length === 0) {
        settle({ changes: [], toldOf: null, asked: null });
        onSaved(current, { tone: "settled", text: "The shift already stands as you wrote it." });
        return;
      }
      if (current !== null) {
        settle({ shift: current, toldOf: current.revision, asked: null });
        onSaved(current, { tone: "alert", text: current.status === "cancelled"
          ? "This shift was cancelled a moment ago, so your changes were not saved."
          : "Someone changed this shift a moment ago, so yours was not saved. Your changes are still here: look at how it stands now, then save again." });
      } else if (answerUnknown(error)) {
        settle({ asked: { body, known: startsInWeek(week, body) ? week.shifts.map(({ id }) => id) : null, by: personName } });
        onFailed({ tone: "alert", text: shift !== null
          ? "No answer came, so nobody can tell yet whether this was saved. Your changes are still here. Reading the week again will show it."
          : startsInWeek(week, body)
            ? "No answer came, so nobody can tell yet whether the shift was added. Reading the week again will show it."
            : "No answer came, so nobody can tell whether the shift was added. Look for it in its own week before you add it again." });
      } else {
        settle({});
        onFailed({ tone: "alert", text: rotaRefusalWords(error, "The shift could not be saved. Nothing has changed, and your changes are still here.") });
      }
    }
  };

  const remove = async (): Promise<void> => {
    if (shift === null) return;
    setActing("remove");
    setNotice(null);
    try {
      await removeRotaShift(venueId, shift);
      letGoWithShift();
      onRemoved("Removed the draft. Nobody had been told of it.");
    } catch (error) {
      setConfirming(null);
      refused(error, "The shift could not be removed. Try again.");
    } finally {
      setActing(null);
    }
  };

  const cancel = async (): Promise<void> => {
    if (shift === null) return;
    setActing("cancel");
    setNotice(null);
    try {
      const cancelled = await cancelRotaShift(venueId, shift);
      const name = who(shift.staffMemberId);
      setConfirming(null);
      letGoWithShift();
      onSaved(cancelled, {
        tone: "settled",
        text: shift.staffMemberId === null ? "Cancelled." : told(shift.staffMemberId)
          ? `Cancelled. ${name} has been told in the app.` : `Cancelled. Let ${name} know yourself.`,
      });
    } catch (error) {
      setConfirming(null);
      refused(error, "The shift could not be cancelled. Try again.");
    } finally {
      setActing(null);
    }
  };

  const keepWarning = async (issue: RotaIssue): Promise<void> => {
    const code = warningCode(issue);
    if (shift === null || code === null || busy !== null) return;
    setActing(`keep:${code}`);
    setNotice(null);
    hold({ sending: true });
    try {
      const kept = await keepRotaWarning(venueId, shift, code, reasonFor(code).trim(), issue.extent);
      setOpenReason(null);
      // Only this one: a reason for another warning may have been put away since.
      settle({ reasons: (recallWords(person, "shift", record)?.reasons ?? []).filter((one) => one.code !== code) });
      onSaved(kept, { tone: "settled", text: `Kept, with your reason.${stillHere}` });
    } catch (error) {
      settle({});
      refused(error, "The warning could not be kept. Try again.");
    } finally {
      setActing(null);
    }
  };

  const putReasonAway = (code: RotaWarningCode): void => {
    typeReason(code, "");
    setOpenReason(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    if (confirming !== null) { setConfirming(null); return; }
    if (openReason !== null) { putReasonAway(openReason); return; }
    onClose();
  };

  const heading = shift === null ? "New shift" : shift.status === "cancelled" ? "Cancelled shift" : shift.status === "draft" ? "Draft shift" : "Shift";
  // A saved shift is headed, and cancelled, by the person and day on record, not by what is being typed.
  const recordedDay = shift === null ? draft.date : shiftDate(shift, tz);
  const subtitle = `${who(shift === null ? draft.staffMemberId : shift.staffMemberId)} · ${rotaWeekdayName(recordedDay)} ${rotaDayMonth(recordedDay)}`;
  const functionOptions = dayFunctions(draft.date);
  const linkedElsewhere = draft.eventId !== null && !functionOptions.some((line) => line.eventId === draft.eventId);
  const activePeople = week.records.filter((one) => one.isActive || one.id === draft.staffMemberId);
  const neededBreak = minutes === null ? 0 : suggestedBreak(minutes, under18);
  const endsNextDay = body !== null && draft.end <= draft.start;
  const consequence = changeConsequence();
  const said = notice ?? (changedSince ? null : message);
  const chosenFunction = functionOptions.some((line) => line.id === draft.functionId) ? draft.functionId : null;

  return (
    <section className="rota-panel" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <header className="rota-panel__head">
        <div>
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>{heading}</h2>
          <p className="rota-panel__sub">{subtitle}</p>
        </div>
        <button type="button" className="rota-icon-button" aria-label="Close" onClick={onClose}><X aria-hidden="true" size={18} /></button>
      </header>

      {said !== null && (
        <p className="rota-notice" data-tone={said.tone} role={said.tone === "alert" ? "alert" : "status"} ref={noticeRef} tabIndex={-1}>{said.text}</p>
      )}

      {gone && (
        <p className="rota-notice" data-tone="alert" role="alert">This shift is no longer on this week&apos;s rota: somebody has removed it, or moved it to another week.</p>
      )}

      {/* What the shift needs comes first: it is why the panel was opened. */}
      {canManage && shift !== null && shift.issues.length > 0 && (
        <section className="rota-issues" aria-label="Warnings">
          <h3>{!shift.issues.some((issue) => issue.severity === "block") ? "Warnings" : shift.status === "draft" ? "Before this can be published" : "Before this shift is worked"}</h3>
          {unsaved && shift.status !== "cancelled" && <p className="rota-field__hint">These are for the shift as saved. Save to check your changes.</p>}
          <ul>
            {shift.issues.map((issue) => (
              <li key={issue.code} className="rota-issue" data-tone={issue.severity === "block" ? "alert" : issue.kept === null ? "attention" : "kept"}>
                <p className="rota-issue__message">{issue.message}</p>
                {issue.kept !== null && (
                  <p className="rota-issue__kept">
                    Kept{issue.kept.byName === null ? "" : ` by ${issue.kept.byName}`}: {issue.kept.reason}
                  </p>
                )}
                {issue.kept === null && issue.keptBefore !== undefined && (
                  <p className="rota-issue__kept">
                    It has changed since it was kept{issue.keptBefore.byName === null ? "" : ` by ${issue.keptBefore.byName}`}: {issue.keptBefore.reason}
                  </p>
                )}
                {warningCode(issue) !== null && issue.kept === null && originalPerson !== undefined && openReason !== issue.code && (
                  <button type="button" className="rota-link" disabled={busy !== null}
                    ref={(element) => { if (element === null) keepButtons.current.delete(issue.code); else keepButtons.current.set(issue.code, element); }}
                    onClick={() => { setOpenReason(warningCode(issue)); }}>Keep as it is…</button>
                )}
                {openReason !== null && openReason === issue.code && issue.kept === null && (
                  <form className="rota-keep" noValidate onSubmit={(event) => { event.preventDefault(); void keepWarning(issue); }}>
                    <label className="rota-field">
                      <span>Why it stays as it is</span>
                      <input type="text" maxLength={300} value={reasonFor(openReason)} autoFocus disabled={busy !== null}
                        placeholder="Morag asked for this swap; Monday off instead"
                        onChange={(event) => { typeReason(openReason, event.target.value); }} />
                    </label>
                    <div className="rota-actions">
                      <button type="submit" className="rota-button rota-button--primary" disabled={reasonFor(openReason).trim().length < 3 || busy !== null}
                        aria-busy={busy === `keep:${issue.code}`}>
                        {busy === `keep:${issue.code}` && <ActivityIndicator size={16} />}
                        {busy === `keep:${issue.code}` ? "Saving…" : "Keep, with this reason"}
                      </button>
                      <button type="button" className="rota-button" disabled={busy !== null} onClick={() => { putReasonAway(openReason); }}>Not now</button>
                    </div>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {shift !== null && shift.status === "cancelled" && (
        <p className="rota-panel__fact">
          Cancelled{shift.cancellationNoticeHours === null ? "" : ` with ${String(shift.cancellationNoticeHours)} hours' notice`}. {shiftTimes(shift, tz).spoken}.
        </p>
      )}

      {canManage && unsaved && shift?.status === "cancelled" && (
        <section className="rota-both" aria-label="What you had typed">
          <h3>What you had typed, and not saved</h3>
          <dl>
            {savedPart(changes).map(({ field }) => {
              const typed = shiftBothChanged({ field, recorded: base, mine: draft, week, shift, functions: functionOptions });
              return <div key={field}><dt>{typed.label}</dt><dd>{typed.mine}</dd></div>;
            })}
          </dl>
          <button type="button" className="rota-button" onClick={undo}>Let it go</button>
        </section>
      )}

      {!canManage && shift !== null && (
        <dl className="rota-facts">
          <div><dt>When</dt><dd>{shiftTimes(shift, tz).spoken}</dd></div>
          <div><dt>Role</dt><dd>{ROTA_SKILL_LABELS[shift.role]}</dd></div>
          {shift.spaceName !== null && <div><dt>Room</dt><dd>{shift.spaceName}</dd></div>}
          {shift.eventName !== null && <div><dt>For</dt><dd>{shift.eventName}</dd></div>}
          {shift.breakMinutes > 0 && <div><dt>Break</dt><dd>{String(shift.breakMinutes)} minutes</dd></div>}
          {shift.note !== null && <div><dt>Note</dt><dd>{shift.note}</dd></div>}
        </dl>
      )}

      {canManage && shift?.status !== "cancelled" && (
        <AlsoChanged by={shift?.updatedByName ?? null} changes={both.map(({ field }) => shiftBothChanged({
          field, recorded: base, mine: draft, week, shift, functions: [...dayFunctions(base.date), ...functionOptions],
        }))} />
      )}

      {canManage && shift?.status !== "cancelled" && (
        <form id={formId} className="rota-form" noValidate onSubmit={(event) => { void save(event); }}>
          <div className="rota-form__grid">
            <label className="rota-field rota-field--wide">
              <span>Who</span>
              <select value={draft.staffMemberId ?? ""} disabled={busy !== null} onChange={(event) => { choosePerson(event.target.value); }}>
                <option value="">Nobody yet (an unfilled need)</option>
                {activePeople.map((one) => <option key={one.id} value={one.id}>{one.displayName}</option>)}
              </select>
            </label>
            <label className="rota-field">
              <span>Role</span>
              <select value={draft.role} disabled={busy !== null}
                onChange={(event) => { const role = ROTA_SKILLS.find((skill) => skill === event.target.value); if (role !== undefined) update({ role }); }}>
                {ROTA_SKILLS.map((skill) => <option key={skill} value={skill}>{ROTA_SKILL_LABELS[skill]}</option>)}
              </select>
            </label>
            <label className="rota-field">
              <span>Day</span>
              <input type="date" max="9999-12-31" value={draft.date} disabled={busy !== null} required
                onChange={(event) => { if (/^\d{4}-\d{2}-\d{2}$/u.test(event.target.value)) update({ date: event.target.value, functionId: null }); }} />
            </label>
            <label className="rota-field">
              <span>Starts</span>
              <input type="time" step={900} value={draft.start} disabled={busy !== null} required
                onChange={(event) => { changeTimes({ start: event.target.value }); }} />
            </label>
            <label className="rota-field">
              <span>Ends</span>
              <input type="time" step={900} value={draft.end} disabled={busy !== null} required aria-describedby={`${formId}-ends`}
                onChange={(event) => { changeTimes({ end: event.target.value }); }} />
            </label>
            <p className="rota-field__hint rota-field--wide" id={`${formId}-ends`} aria-live="polite">
              {body === null || minutes === null ? "Enter a start and an end."
                : `${rotaDurationWords(minutes)}${endsNextDay ? ", ending the next day" : ""}.`}
            </p>
            <label className="rota-field">
              <span>Break, minutes</span>
              <input type="number" inputMode="numeric" min={0} max={720} step={5} value={draft.breakMinutes} disabled={busy !== null}
                aria-describedby={`${formId}-break`}
                onChange={(event) => { const value = Number(event.target.value); if (Number.isInteger(value) && value >= 0) update({ breakMinutes: value }); }} />
            </label>
            <p className="rota-field__hint rota-field__hint--beside" id={`${formId}-break`}>
              {minutes !== null && !breakValid ? "The break must be shorter than the shift."
                : neededBreak <= draft.breakMinutes ? ""
                  : under18 ? `Someone under 18 needs a break of ${String(neededBreak)} minutes on a shift this long.`
                    : `A shift this long needs a break of ${String(neededBreak)} minutes.`}
            </p>
            <label className="rota-field rota-field--wide">
              <span>For</span>
              <select value={chosenFunction ?? (linkedElsewhere ? "linked" : "")} disabled={busy !== null}
                onChange={(event) => { if (event.target.value !== "linked") chooseFunction(event.target.value); }}>
                <option value="">No particular function</option>
                {linkedElsewhere && <option value="linked">{shift?.eventName ?? "Its linked event"}</option>}
                {functionOptions.map((line) => <option key={line.id} value={line.id}>{line.title}, {line.times}</option>)}
              </select>
            </label>
            <label className="rota-field rota-field--wide">
              <span>Room</span>
              <select value={draft.spaceId ?? ""} disabled={busy !== null} onChange={(event) => { update({ spaceId: event.target.value === "" ? null : event.target.value }); }}>
                <option value="">No particular room</option>
                {week.rooms.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
              </select>
            </label>
            <label className="rota-field rota-field--wide">
              <span>Note</span>
              <input type="text" maxLength={500} value={draft.note} disabled={busy !== null} placeholder="Keys from the hallkeeper at 07:45"
                onChange={(event) => { update({ note: event.target.value }); }} />
            </label>
          </div>

          <div className="rota-actions">
            <button type="submit" className="rota-button rota-button--primary" disabled={!canSave} aria-busy={busy === "save"}
              aria-describedby={unknown ? `${formId}-unknown` : undefined}>
              {busy === "save" && <ActivityIndicator size={16} />}
              {busy === "save" ? "Saving…" : shift === null ? "Add shift" : "Save changes"}
            </button>
            {unsaved && confirming === null && (
              <button type="button" className="rota-button" ref={undoRef} disabled={busy !== null} onClick={undo}>Undo my changes</button>
            )}
            {shift?.status === "draft" && confirming === null && !gone && (
              <button type="button" className="rota-button" ref={removeRef} disabled={busy !== null} onClick={() => { setConfirming("remove"); }}>Remove…</button>
            )}
            {published && confirming === null && !gone && (
              <button type="button" className="rota-button" ref={cancelRef} data-tone="alert" disabled={busy !== null} onClick={() => { setConfirming("cancel"); }}>Cancel this shift…</button>
            )}
          </div>
          {waiting !== null && (
            <p className="rota-field__hint" id={`${formId}-unknown`}>
              This shift cannot be added again until {startsInWeek(week, waiting) ? "this week has been read again"
                : `you have opened the week of ${rotaDayMonth(rotaMondayOf(rotaLocalDate(Date.parse(waiting.startsAt), tz)))}`}: nobody can tell yet whether it was added.
            </p>
          )}
          {undone !== null && !unsaved && (
            <p className="rota-notice" role="status">
              <span>Your changes are undone.</span>
              <button type="button" className="rota-link" ref={bringBackRef} disabled={busy !== null}
                onClick={() => { broughtBack.current = true; keep(undone); setUndone(null); }}>Bring them back</button>
            </p>
          )}
          <p className="rota-panel__consequence">
            {shift === null || shift.status === "draft" ? "Nobody is told until the week is published." : consequence}
          </p>
        </form>
      )}

      {confirming === "remove" && shift !== null && (
        <div className="rota-confirm" role="group" aria-labelledby={`${formId}-confirm`}>
          <p className="rota-confirm__question" id={`${formId}-confirm`} ref={questionRef} tabIndex={-1}>Remove this draft?</p>
          <p className="rota-confirm__consequence">Nobody has been told of it, so it simply goes{unsaved ? ", and your changes to it go too" : ""}.</p>
          <div className="rota-actions">
            <button type="button" className="rota-button rota-button--primary" disabled={busy !== null} aria-busy={busy === "remove"} onClick={() => { void remove(); }}>
              {busy === "remove" && <ActivityIndicator size={16} />}
              {busy === "remove" ? "Removing…" : "Remove"}
            </button>
            <button type="button" className="rota-button" disabled={busy !== null} onClick={() => { setConfirming(null); }}>Keep it</button>
          </div>
        </div>
      )}

      {confirming === "cancel" && shift !== null && (
        <div className="rota-confirm" role="group" aria-labelledby={`${formId}-cancel`}>
          <p className="rota-confirm__question" id={`${formId}-cancel`} ref={questionRef} tabIndex={-1}>
            Cancel {rotaWeekdayName(recordedDay)}&apos;s shift?
          </p>
          <p className="rota-confirm__consequence">
            {shift.staffMemberId === null ? "Nobody is on it, so nobody is told."
              : told(shift.staffMemberId) ? `${who(shift.staffMemberId)} will be told in the app.`
                : `${who(shift.staffMemberId)} has no account, so let them know yourself.`}
            {" "}{noticeSentence(shift.startsAt, Date.now())}{unsaved ? " Your unsaved changes to it go too." : ""}
          </p>
          <div className="rota-actions">
            <button type="button" className="rota-button rota-button--primary" disabled={busy !== null} aria-busy={busy === "cancel"} onClick={() => { void cancel(); }}>
              {busy === "cancel" && <ActivityIndicator size={16} />}
              {busy === "cancel" ? "Cancelling…" : "Cancel the shift"}
            </button>
            <button type="button" className="rota-button" disabled={busy !== null} onClick={() => { setConfirming(null); }}>Keep it</button>
          </div>
        </div>
      )}
    </section>
  );
}
