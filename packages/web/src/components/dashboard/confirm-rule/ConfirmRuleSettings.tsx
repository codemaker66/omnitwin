import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { CONFIRM_FACTS, ruleConsequence, ruleNeeds, type ConfirmFact, type ConfirmRule, type ConfirmRuleStanding } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { getConfirmRule, ruleFromRefusal, saveConfirmRule } from "../../../api/confirm-rule.js";
import { useLatestRequest } from "../../../hooks/use-latest-request.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import {
  CHANGED_ELSEWHERE, FACT_CHOICES, NOTHING_CHOSEN, SETTERS_ONLY, TURN_OFF_CONSEQUENCE, UNHEARD, changeWords, sameRule, standingWords,
} from "./confirm-rule-format.js";
import "./ConfirmRuleSettings.css";

// ---------------------------------------------------------------------------
// Confirming a booking (T-1116): what must be on record first, set by the
// venue itself. A venue that sets nothing works as before. What the rule will
// do from now on is said before it is saved, and turning it off is a press of
// its own. A colleague's newer rule is shown and never written over unseen;
// when an answer never comes the rule is read again before anything is said.
// ---------------------------------------------------------------------------

type LoadState =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "ready"; readonly standing: ConfirmRuleStanding };

type Open = { readonly kind: "set"; readonly draft: ConfirmRule } | { readonly kind: "off" };

const NO_RULE: ConfirmRule = { needsAccepted: false, needsSigned: false, needsDeposit: false, allowsException: false };

function withFact(rule: ConfirmRule, fact: ConfirmFact, asked: boolean): ConfirmRule {
  switch (fact) {
    case "accepted": return { ...rule, needsAccepted: asked };
    case "signed": return { ...rule, needsSigned: asked };
    case "deposit": return { ...rule, needsDeposit: asked };
  }
}

export interface ConfirmRuleSettingsProps {
  readonly venueId: string;
  /** Whether this person may set the rule: the venue's own administrators and
   *  managers (CONFIRM_RULE_ROLES). The API enforces the same. */
  readonly canSet: boolean;
}

export function ConfirmRuleSettings({ venueId, canSet }: ConfirmRuleSettingsProps): ReactElement {
  const titleId = useId();
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);
  const [open, setOpen] = useState<Open | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // An answer for a venue since left changes nothing here.
  const presses = useLatestRequest();
  const sectionRef = useRef<HTMLElement>(null);
  const focusNext = useRef<"action" | "panel" | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    presses.invalidate();
    setLoad({ status: "loading" });
    setOpen(null);
    setSaving(false);
    setNotice(null);
    getConfirmRule(venueId, controller.signal)
      .then((standing) => { if (!controller.signal.aborted) setLoad({ status: "ready", standing }); })
      .catch(() => { if (!controller.signal.aborted) setLoad({ status: "error" }); });
    return () => { controller.abort(); };
  }, [presses, venueId, reloadCount]);

  // Focus follows the reader: into the panel when it opens, back to what
  // opened it when it closes.
  useEffect(() => {
    if (focusNext.current === null) return;
    const element = sectionRef.current?.querySelector<HTMLElement>(`[data-focus="${focusNext.current}"]`);
    if (element === null || element === undefined) return;
    focusNext.current = null;
    element.focus();
  });

  const openPanel = (next: Open): void => {
    setNotice(null);
    focusNext.current = "panel";
    setOpen(next);
  };
  const close = (): void => {
    focusNext.current = "action";
    setOpen(null);
  };

  const save = async (standing: ConfirmRuleStanding, rule: ConfirmRule | null): Promise<void> => {
    const isCurrent = presses.begin();
    /** The rule as it stands now: this one, or somebody else's since. */
    const meet = (now: ConfirmRuleStanding): void => {
      if (!isCurrent()) return;
      setLoad({ status: "ready", standing: now });
      if (sameRule(now.rule, rule)) close();
      else setNotice(now.revision === standing.revision ? UNHEARD.missing : CHANGED_ELSEWHERE);
    };
    setSaving(true);
    setNotice(null);
    try {
      meet(await saveConfirmRule(venueId, { rule, seen: standing.revision }));
    } catch (error) {
      const stands = ruleFromRefusal(error);
      if (stands !== null) meet(stands);
      else if (saveMayHaveLanded(error)) {
        const now = await getConfirmRule(venueId).catch(() => null);
        if (now !== null) meet(now);
        else if (isCurrent()) setNotice(UNHEARD.unread);
      } else if (isCurrent()) {
        setNotice(error instanceof ApiError && error.status === 403 ? SETTERS_ONLY : "That could not be saved. Nothing has changed; try again.");
      }
    } finally {
      if (isCurrent()) setSaving(false);
    }
  };

  const standing = load.status === "ready" ? load.standing : null;
  const changed = standing === null ? null : changeWords(standing);
  const onEscape = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || saving) return;
    event.preventDefault();
    close();
  };

  return (
    <section ref={sectionRef} className="confirm-rule" data-register="ivory" aria-labelledby={titleId}>
      <header className="confirm-rule__head">
        <h3 id={titleId}>Confirming a booking</h3>
        <p>What must be on record before a provisional booking is confirmed. Nothing is ever confirmed by itself: somebody in the office always presses.</p>
      </header>

      {load.status === "loading" && <ActivityStatus>Loading the rule…</ActivityStatus>}
      {load.status === "error" && (
        <div className="confirm-rule__failed">
          <p role="alert">The rule could not be loaded.</p>
          <button type="button" className="confirm-rule__quiet" onClick={() => { setReloadCount((count) => count + 1); }}>Try again</button>
        </div>
      )}

      {standing !== null && (
        <>
          <div className="confirm-rule__standing" data-testid="confirm-rule-standing">
            <p>{standingWords(standing)}</p>
            {changed !== null && <p className="confirm-rule__by">{changed}</p>}
          </div>

          {canSet && open === null && (
            <div className="confirm-rule__actions">
              <button type="button" className="confirm-rule__primary" data-focus="action"
                onClick={() => { openPanel({ kind: "set", draft: standing.rule ?? NO_RULE }); }}>
                {standing.rule === null ? "Set a rule" : "Change the rule"}
              </button>
              {standing.rule !== null && (
                <button type="button" className="confirm-rule__quiet" onClick={() => { openPanel({ kind: "off" }); }}>Turn the rule off</button>
              )}
            </div>
          )}

          {open?.kind === "set" && (
            <form className="confirm-rule__panel" data-register="forest" noValidate aria-label="The rule for confirming a booking"
              onKeyDown={onEscape}
              onSubmit={(event) => {
                event.preventDefault();
                void save(standing, open.draft);
              }}>
              <fieldset className="confirm-rule__choices" disabled={saving}>
                <legend>Before a booking is confirmed</legend>
                {CONFIRM_FACTS.map((fact, index) => (
                  <label key={fact}>
                    <input type="checkbox" checked={ruleNeeds(open.draft, fact)} {...(index === 0 ? { "data-focus": "panel" } : {})}
                      onChange={(event) => { setOpen({ kind: "set", draft: withFact(open.draft, fact, event.target.checked) }); }} />
                    <span>{FACT_CHOICES[fact]}</span>
                  </label>
                ))}
              </fieldset>
              <fieldset className="confirm-rule__choices" disabled={saving}>
                <legend>When some of it is missing</legend>
                <label>
                  <input type="checkbox" checked={open.draft.allowsException}
                    onChange={(event) => { setOpen({ kind: "set", draft: { ...open.draft, allowsException: event.target.checked } }); }} />
                  <span>A booking may still be confirmed, for a written reason</span>
                </label>
              </fieldset>
              <p id={`${titleId}-then`} className="confirm-rule__consequence" aria-live="polite">
                {CONFIRM_FACTS.some((fact) => ruleNeeds(open.draft, fact)) ? ruleConsequence(open.draft) : NOTHING_CHOSEN}
              </p>
              <div className="confirm-rule__actions">
                <button type="submit" className="confirm-rule__primary" aria-busy={saving} aria-describedby={`${titleId}-then`}
                  disabled={saving || !CONFIRM_FACTS.some((fact) => ruleNeeds(open.draft, fact))}>
                  {saving && <ActivityIndicator size={16} />}
                  {saving ? "Saving…" : "Save the rule"}
                </button>
                <button type="button" className="confirm-rule__quiet" disabled={saving} onClick={close}>Cancel</button>
              </div>
            </form>
          )}

          {open?.kind === "off" && (
            <div className="confirm-rule__panel" data-register="forest" role="group" aria-label="Turn the rule off?" onKeyDown={onEscape}>
              <p id={`${titleId}-then`} className="confirm-rule__consequence">{TURN_OFF_CONSEQUENCE}</p>
              <div className="confirm-rule__actions">
                <button type="button" className="confirm-rule__primary" data-focus="panel" disabled={saving} aria-busy={saving}
                  aria-describedby={`${titleId}-then`} onClick={() => { void save(standing, null); }}>
                  {saving && <ActivityIndicator size={16} />}
                  {saving ? "Turning it off…" : "Turn the rule off"}
                </button>
                <button type="button" className="confirm-rule__quiet" disabled={saving} onClick={close}>Keep the rule</button>
              </div>
            </div>
          )}

          {notice !== null && <p className="confirm-rule__notice" role="status">{notice}</p>}
          {!canSet && <p className="confirm-rule__by">The venue&rsquo;s administrators and managers set this rule.</p>}
        </>
      )}
    </section>
  );
}
