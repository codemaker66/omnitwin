import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from "react";
import type { TurnaroundRuleSetting, TurnaroundRulesResponse } from "@omnitwin/types";
import {
  CHANGEOVER_SETTERS, createTurnaroundRule, isPermissionRefusal, listTurnaroundRules, retireTurnaroundRule, ruleFromRefusal,
  updateTurnaroundRule,
} from "../../../api/turnaround-rules.js";
import { ApiError } from "../../../api/client.js";
import { useLatestRequest } from "../../../hooks/use-latest-request.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import {
  changeoverDuration, changeoverDurationWords, confirmationWords, eventTypeLabel, firstOpenRoom, parseMinutes,
  removalConsequence, roomLabel, sortRules,
} from "./changeover-format.js";
import "./ChangeoverSettings.css";

// ---------------------------------------------------------------------------
// Changeovers: how long each room needs between two functions (T-637, slice
// A). The Diary warns when a gap is shorter. Seeded demo values read "Not
// confirmed" until someone keeps or changes them; every save records who set
// the time. A colleague's newer change is never overwritten or removed
// unseen: the section shows what the rule says now instead. When an answer
// never comes the times are read again, and only what they say is claimed.
// ---------------------------------------------------------------------------

type LoadState =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "ready"; readonly data: TurnaroundRulesResponse };

interface RowNotice {
  readonly id: string;
  readonly text: string;
}

interface Draft {
  /** "" is all rooms. */
  readonly spaceId: string;
  /** "" is any event. */
  readonly eventType: string;
  readonly minutes: string;
}

const NEW_DRAFT: Draft = { spaceId: "", eventType: "", minutes: "60" };

/** After a press whose answer never came, and a read that failed too. */
const UNREAD = {
  save: "We cannot tell whether that was saved: no answer came, and the times could not be read again. Saving again is safe.",
  remove: "We cannot tell whether that was removed: no answer came, and the times could not be read again. Removing it again is safe.",
  add: "We cannot tell whether that was added: no answer came, and the times could not be read again. Adding it again is safe: it can never be listed twice.",
} as const;

const changedWords = (minutes: number): string => `Someone changed this a moment ago. It now says ${changeoverDuration(minutes)}.`;
/** The time stored is one this page asked for in a press that was never
 *  answered: nobody else is said to have set it. */
const askedForWords = (minutes: number): string => `It now says ${changeoverDuration(minutes)}, the time you asked for earlier.`;
const isGone = (error: unknown): boolean => error instanceof ApiError && error.status === 404;

/** Where keyboard focus goes once the next render shows it: a row's control,
 *  or the add form's room when no row is left to land on. */
type FocusTarget =
  | { readonly kind: "row"; readonly ruleId: string; readonly action: "change" | "remove" }
  | { readonly kind: "add" };

/** Everyone who reads the Diary may read the times; only the venue's
 *  administrators (`canAdministerVenue`) are offered the controls that change
 *  them, so nobody presses a button the API refuses. */
export function ChangeoverSettings({ venueId, canEdit }: { readonly venueId: string; readonly canEdit: boolean }): ReactElement {
  const titleId = useId();
  const formId = useId();
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);
  /** The row open for a change or a removal, with its time as it stood when the
   *  row was opened: that is what the press is checked against, also when the
   *  list has been read again meanwhile and shows a colleague's newer one. */
  const [editing, setEditing] = useState<{ readonly rule: TurnaroundRuleSetting; readonly minutes: string } | null>(null);
  const [removing, setRemoving] = useState<TurnaroundRuleSetting | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<RowNotice | null>(null);
  const [draft, setDraft] = useState<Draft>(NEW_DRAFT);
  /** Until someone uses the add form, it follows the first room without a time. */
  const [draftTouched, setDraftTouched] = useState(false);
  const [addNotice, setAddNotice] = useState<string | null>(null);
  /** Said of a time that is no longer in the list. */
  const [goneNotice, setGoneNotice] = useState<string | null>(null);
  // An answer for a venue since left changes nothing here.
  const presses = useLatestRequest();
  const sectionRef = useRef<HTMLElement>(null);
  const focusNext = useRef<FocusTarget | null>(null);
  /** The minutes each time was asked to take by presses never answered. */
  const unanswered = useRef(new Map<string, readonly number[]>());

  // A venue's times are never shown under another venue's name, so a new
  // load starts from nothing.
  useEffect(() => {
    const controller = new AbortController();
    presses.invalidate();
    focusNext.current = null;
    unanswered.current.clear();
    setLoad({ status: "loading" });
    setBusy(null);
    setEditing(null);
    setRemoving(null);
    setNotice(null);
    setAddNotice(null);
    setGoneNotice(null);
    listTurnaroundRules(venueId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setLoad({ status: "ready", data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ status: "error" });
      });
    return () => { controller.abort(); };
  }, [presses, venueId, reloadCount]);

  // Focus follows the reader: back to the row's control after an edit, a
  // keep or a cancelled removal; on to the next row after a removal. A control
  // held while a press is out takes it once that is answered, and someone who
  // is typing another row's minutes keeps their place. Run with the render, not
  // after it: a press that came in between would send focus to a control about
  // to be held.
  useLayoutEffect(() => {
    const target = focusNext.current;
    if (target === null || sectionRef.current === null) return;
    const selector = target.kind === "add"
      ? "[data-add-room]"
      : `[data-rule-id="${target.ruleId}"][data-rule-action="${target.action}"]`;
    const element = sectionRef.current.querySelector<HTMLElement>(selector);
    if (element === null || (element instanceof HTMLButtonElement && element.disabled)) return;
    focusNext.current = null;
    if (document.activeElement?.matches(".changeovers__edit input") === true) return;
    element.focus();
  });

  const data = load.status === "ready" ? load.data : null;
  const roomNames = useMemo(() => new Map((data?.rooms ?? []).map((room) => [room.id, room.name])), [data]);
  const roomOrder = useMemo(() => (data?.rooms ?? []).map((room) => room.id), [data]);
  const openRoom = data === null ? "" : firstOpenRoom(data.rules, roomOrder);
  const shownDraft = draftTouched ? draft : { ...draft, spaceId: openRoom };

  const replaceRules = (next: (rules: readonly TurnaroundRuleSetting[]) => TurnaroundRuleSetting[]): void => {
    setLoad((previous) => previous.status !== "ready" ? previous
      : { status: "ready", data: { ...previous.data, rules: sortRules(next(previous.data.rules), roomOrder) } });
  };

  const scopeWords = (rule: Pick<TurnaroundRuleSetting, "spaceId" | "eventType">): string =>
    `${roomLabel(rule.spaceId, roomNames)}, ${eventTypeLabel(rule.eventType).toLowerCase()}`;

  /** The times read again after an answer that never came, and shown; null
   *  when they cannot be. */
  const readAgain = async (isCurrent: () => boolean): Promise<TurnaroundRulesResponse | null> => {
    const now = await listTurnaroundRules(venueId).catch(() => null);
    if (now !== null && isCurrent()) setLoad({ status: "ready", data: now });
    return now;
  };

  /** Whether the time found is one an earlier press of this page asked for. */
  const askedFor = (rule: TurnaroundRuleSetting): boolean => unanswered.current.get(rule.id)?.includes(rule.minutes) === true;
  const wentUnanswered = (rule: TurnaroundRuleSetting, minutes: number): void => {
    unanswered.current.set(rule.id, [...(unanswered.current.get(rule.id) ?? []), minutes]);
  };
  /** Closes what is open on one row; what is being typed in another stays. */
  const closeRow = (ruleId: string): void => {
    setEditing((open) => open?.rule.id === ruleId ? null : open);
    setRemoving((open) => open?.id === ruleId ? null : open);
  };

  /** Takes a time off the list: on to the next row, or to the add form. */
  const dropRule = (rule: TurnaroundRuleSetting): void => {
    const rules = data?.rules ?? [];
    const index = rules.findIndex((candidate) => candidate.id === rule.id);
    const neighbour = rules[index + 1] ?? rules[index - 1];
    focusNext.current = neighbour === undefined ? { kind: "add" } : { kind: "row", ruleId: neighbour.id, action: "change" };
    replaceRules((held) => held.filter((candidate) => candidate.id !== rule.id));
    closeRow(rule.id);
  };

  const save = async (rule: TurnaroundRuleSetting, minutes: number): Promise<void> => {
    const isCurrent = presses.begin();
    setBusy(rule.id);
    setNotice(null);
    setGoneNotice(null);
    focusNext.current = { kind: "row", ruleId: rule.id, action: "change" };
    /** The rule as it stands: what was asked for, or a colleague's newer time. */
    const show = (now: TurnaroundRuleSetting): void => {
      replaceRules((rules) => rules.map((candidate) => candidate.id === now.id ? now : candidate));
      closeRow(rule.id);
      if (now.minutes !== minutes) setNotice({ id: rule.id, text: askedFor(now) ? `${askedForWords(now.minutes)} Your last press changed nothing.` : `${changedWords(now.minutes)} Nothing of yours has been saved.` });
      unanswered.current.delete(rule.id);
    };
    const gone = (): void => {
      dropRule(rule);
      setGoneNotice(`The time for ${scopeWords(rule)} was removed a moment ago, so yours was not saved. Add it again if it is still needed.`);
    };
    try {
      const saved = await updateTurnaroundRule(venueId, rule, minutes);
      if (isCurrent()) show(saved);
    } catch (error) {
      const current = ruleFromRefusal(error);
      if (current !== null) {
        if (isCurrent()) show(current);
      } else if (isGone(error)) {
        if (isCurrent()) gone();
      } else if (saveMayHaveLanded(error)) {
        const now = await readAgain(isCurrent);
        if (!isCurrent()) return;
        const read = now?.rules.find((candidate) => candidate.id === rule.id);
        if (now === null || read?.updatedAt === rule.updatedAt) wentUnanswered(rule, minutes);
        if (now === null) setNotice({ id: rule.id, text: UNREAD.save });
        else if (read === undefined) gone();
        else if (read.updatedAt !== rule.updatedAt) show(read);
        else setNotice({ id: rule.id, text: `We could not confirm that save. Read again just now, it still says ${changeoverDuration(read.minutes)}. Save it again.` });
      } else if (isCurrent()) {
        setNotice({ id: rule.id, text: isPermissionRefusal(error) ? `${CHANGEOVER_SETTERS} Nothing has changed.` : "The time could not be saved. Try again." });
      }
    } finally {
      if (isCurrent()) setBusy(null);
    }
  };

  const remove = async (rule: TurnaroundRuleSetting): Promise<void> => {
    const isCurrent = presses.begin();
    setBusy(rule.id);
    setNotice(null);
    setGoneNotice(null);
    const say = (text: string): void => {
      focusNext.current = { kind: "row", ruleId: rule.id, action: "remove" };
      setNotice({ id: rule.id, text });
    };
    /** A time set since the row was read stays, and is shown before anyone
     *  asks again whether to remove it. */
    const changed = (now: TurnaroundRuleSetting): void => {
      replaceRules((rules) => rules.map((candidate) => candidate.id === now.id ? now : candidate));
      closeRow(rule.id);
      say(`${askedFor(now) ? askedForWords(now.minutes) : changedWords(now.minutes)} It has not been removed.`);
      unanswered.current.delete(rule.id);
    };
    try {
      await retireTurnaroundRule(venueId, rule);
      if (isCurrent()) dropRule(rule);
    } catch (error) {
      const current = ruleFromRefusal(error);
      if (current !== null) {
        if (isCurrent()) changed(current);
      } else if (isGone(error)) {
        if (isCurrent()) dropRule(rule);
      } else if (saveMayHaveLanded(error)) {
        const now = await readAgain(isCurrent);
        if (!isCurrent()) return;
        const read = now?.rules.find((candidate) => candidate.id === rule.id);
        if (now === null) say(UNREAD.remove);
        else if (read === undefined) dropRule(rule);
        else if (read.updatedAt !== rule.updatedAt) changed(read);
        else say("We could not confirm that. Read again just now, the time is still here. Remove it again.");
      } else if (isCurrent()) {
        say(isPermissionRefusal(error) ? `${CHANGEOVER_SETTERS} Nothing has changed.` : "The time could not be removed. Try again.");
      }
    } finally {
      if (isCurrent()) setBusy(null);
    }
  };

  const draftMinutes = parseMinutes(shownDraft.minutes);
  const draftSpace = shownDraft.spaceId === "" ? null : shownDraft.spaceId;
  const draftType = shownDraft.eventType === "" ? null : shownDraft.eventType;
  const editDraft = (change: Partial<Draft>): void => {
    setAddNotice(null);
    setDraftTouched(true);
    setDraft({ ...shownDraft, ...change });
  };
  const draftTaken = data?.rules.some((rule) => rule.spaceId === draftSpace && rule.eventType === draftType) ?? false;

  const add = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (draftMinutes === null || draftTaken || busy !== null) return;
    const isCurrent = presses.begin();
    setBusy("new");
    setAddNotice(null);
    setGoneNotice(null);
    const added = (rule: TurnaroundRuleSetting): void => {
      replaceRules((rules) => rules.some((held) => held.id === rule.id) ? [...rules] : [...rules, rule]);
      setDraft(NEW_DRAFT);
      setDraftTouched(false);
      focusNext.current = { kind: "row", ruleId: rule.id, action: "change" };
    };
    const already = (existing: TurnaroundRuleSetting): void => {
      replaceRules((rules) => rules.some((rule) => rule.id === existing.id) ? [...rules] : [...rules, existing]);
      setAddNotice(`${roomLabel(existing.spaceId, roomNames)} already has a time for ${eventTypeLabel(existing.eventType).toLowerCase()}. It is listed above.`);
    };
    try {
      const created = await createTurnaroundRule(venueId, { spaceId: draftSpace, eventType: draftType, minutes: draftMinutes });
      if (isCurrent()) added(created);
    } catch (error) {
      const existing = ruleFromRefusal(error);
      if (existing !== null) {
        if (isCurrent()) already(existing);
      } else if (saveMayHaveLanded(error)) {
        const now = await readAgain(isCurrent);
        if (!isCurrent()) return;
        const read = now?.rules.find((rule) => rule.spaceId === draftSpace && rule.eventType === draftType);
        if (now === null) setAddNotice(UNREAD.add);
        else if (read === undefined) setAddNotice("We could not confirm that. The times, read again just now, do not have it. Add it again.");
        else if (read.minutes === draftMinutes) added(read);
        else already(read);
      } else if (isCurrent()) {
        setAddNotice(isPermissionRefusal(error) ? `${CHANGEOVER_SETTERS} Nothing was added.` : "The time could not be added. Try again.");
      }
    } finally {
      if (isCurrent()) setBusy(null);
    }
  };

  return (
    <section ref={sectionRef} className="changeovers" data-register="ivory" aria-labelledby={titleId}>
      <header className="changeovers__head">
        <h3 id={titleId}>Changeovers</h3>
        <p>How long a room needs between two functions. The Diary warns when a gap is shorter.</p>
        {!canEdit && <p className="changeovers__hint">{CHANGEOVER_SETTERS}</p>}
      </header>

      {load.status === "loading" && <ActivityStatus>Loading changeover times…</ActivityStatus>}

      {load.status === "error" && (
        <div className="changeovers__notice">
          <p role="alert">Changeover times could not be loaded.</p>
          <button type="button" className="changeovers__quiet" onClick={() => { setReloadCount((count) => count + 1); }}>
            Try again
          </button>
        </div>
      )}

      {data !== null && (
        <>
          {goneNotice !== null && <p className="changeovers__hint" role="status">{goneNotice}</p>}
          {data.rules.length === 0 ? (
            <p className="changeovers__empty">
              No changeover times yet. Until a room has one, the Diary does not check the gaps between its functions.
            </p>
          ) : (
            <ul className="changeovers__list">
              {data.rules.map((rule) => {
                const scope = scopeWords(rule);
                const saving = busy === rule.id;
                const draftEdit = editing?.rule.id === rule.id ? editing : null;
                const editMinutes = draftEdit === null ? null : parseMinutes(draftEdit.minutes);
                return (
                  <li key={rule.id} className="changeovers__row" data-state={rule.confirmedAt === null ? "unconfirmed" : "confirmed"}>
                    <div className="changeovers__scope">
                      <span className="changeovers__room">{roomLabel(rule.spaceId, roomNames)}</span>
                      <span className="changeovers__kind">{eventTypeLabel(rule.eventType)}</span>
                    </div>
                    <p className="changeovers__time">
                      <span aria-hidden="true">{changeoverDuration(rule.minutes)}</span>
                      <span className="vv-sr-only">{changeoverDurationWords(rule.minutes)}</span>
                    </p>
                    <p className="changeovers__confirmation">{confirmationWords(rule)}</p>
                    {canEdit && draftEdit === null && removing?.id !== rule.id && (
                      <div className="changeovers__actions">
                        {rule.confirmedAt === null && (
                          <button type="button" className="changeovers__primary" disabled={busy !== null} aria-busy={saving}
                            aria-label={`Keep ${changeoverDurationWords(rule.minutes)} for ${scope}`}
                            onClick={() => { void save(rule, rule.minutes); }}>
                            {saving && <ActivityIndicator size={14} />}
                            Keep {changeoverDuration(rule.minutes)}
                          </button>
                        )}
                        <button type="button" className="changeovers__quiet" disabled={busy !== null}
                          data-rule-id={rule.id} data-rule-action="change"
                          aria-label={`Change the time for ${scope}`}
                          onClick={() => { setNotice(null); setRemoving(null); setEditing({ rule, minutes: String(rule.minutes) }); }}>
                          Change
                        </button>
                        <button type="button" className="changeovers__quiet" disabled={busy !== null}
                          data-rule-id={rule.id} data-rule-action="remove"
                          aria-label={`Remove the time for ${scope}`}
                          onClick={() => { setNotice(null); setEditing(null); setRemoving(rule); }}>
                          Remove
                        </button>
                      </div>
                    )}
                    {draftEdit !== null && (
                      <form className="changeovers__edit" noValidate
                        onSubmit={(event) => {
                          event.preventDefault();
                          if (editMinutes !== null && busy === null) void save(draftEdit.rule, editMinutes);
                        }}>
                        <label>
                          <span>Minutes</span>
                          <input type="number" inputMode="numeric" min={0} max={1440} step={5} value={draftEdit.minutes}
                            aria-label={`Minutes for ${scope}`} disabled={saving} autoFocus
                            onChange={(event) => { setEditing({ rule: draftEdit.rule, minutes: event.target.value }); }}
                            onKeyDown={(event) => {
                              if (event.key !== "Escape") return;
                              event.preventDefault();
                              focusNext.current = { kind: "row", ruleId: rule.id, action: "change" };
                              setEditing(null);
                            }} />
                        </label>
                        <span className="changeovers__preview" aria-live="polite">
                          {editMinutes === null ? "Enter 0 to 1,440 minutes" : changeoverDuration(editMinutes)}
                        </span>
                        <button type="submit" className="changeovers__primary" disabled={editMinutes === null || busy !== null} aria-busy={saving}>
                          {saving && <ActivityIndicator size={14} />}
                          {saving ? "Saving…" : "Save"}
                        </button>
                        <button type="button" className="changeovers__quiet" disabled={saving}
                          onClick={() => { focusNext.current = { kind: "row", ruleId: rule.id, action: "change" }; setEditing(null); }}>
                          Cancel
                        </button>
                      </form>
                    )}
                    {removing?.id === rule.id && (
                      <div className="changeovers__confirm" role="group" aria-label={`Remove the time for ${scope}?`}>
                        <p>{removalConsequence(rule, data.rules, roomNames)}</p>
                        <div className="changeovers__actions">
                          <button type="button" className="changeovers__primary" disabled={busy !== null} aria-busy={saving}
                            onClick={() => { void remove(removing); }}>
                            {saving && <ActivityIndicator size={14} />}
                            {saving ? "Removing…" : "Remove"}
                          </button>
                          <button type="button" className="changeovers__quiet" disabled={saving}
                            onClick={() => { focusNext.current = { kind: "row", ruleId: rule.id, action: "remove" }; setRemoving(null); }}>
                            Keep it
                          </button>
                        </div>
                      </div>
                    )}
                    {notice?.id === rule.id && <p className="changeovers__row-notice" role="status">{notice.text}</p>}
                  </li>
                );
              })}
            </ul>
          )}

          {canEdit && <form className="changeovers__add" aria-labelledby={`${formId}-title`} noValidate onSubmit={(event) => { void add(event); }}>
            <h4 id={`${formId}-title`}>Add a changeover time</h4>
            <div className="changeovers__fields">
              <label>
                <span>Room</span>
                <select value={shownDraft.spaceId} disabled={busy === "new"} data-add-room
                  onChange={(event) => { editDraft({ spaceId: event.target.value }); }}>
                  <option value="">All rooms</option>
                  {data.rooms.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
                </select>
              </label>
              <label>
                <span>Event</span>
                <select value={shownDraft.eventType} disabled={busy === "new"}
                  onChange={(event) => { editDraft({ eventType: event.target.value }); }}>
                  <option value="">Any event</option>
                  {data.eventTypes.map((type) => <option key={type} value={type}>{eventTypeLabel(type)}</option>)}
                </select>
              </label>
              <label>
                <span>Minutes</span>
                <input type="number" inputMode="numeric" min={0} max={1440} step={5} value={shownDraft.minutes} disabled={busy === "new"}
                  onChange={(event) => { editDraft({ minutes: event.target.value }); }} />
              </label>
              <span className="changeovers__preview" aria-live="polite">
                {draftMinutes === null ? "Enter 0 to 1,440 minutes" : changeoverDuration(draftMinutes)}
              </span>
              <button type="submit" className="changeovers__primary" disabled={draftMinutes === null || draftTaken || busy !== null}
                aria-busy={busy === "new"}>
                {busy === "new" && <ActivityIndicator size={14} />}
                {busy === "new" ? "Adding…" : "Add"}
              </button>
            </div>
            {draftTaken && addNotice === null && busy === null && (
              <p className="changeovers__hint">
                {roomLabel(draftSpace, roomNames)} already has a time for {eventTypeLabel(draftType).toLowerCase()}. Change it above.
              </p>
            )}
            {addNotice !== null && <p className="changeovers__hint" role="status">{addNotice}</p>}
          </form>}
        </>
      )}
    </section>
  );
}
