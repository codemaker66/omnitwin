import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { ApiError } from "../../../api/client.js";
import { useLatestRequest } from "../../../hooks/use-latest-request.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { useHashTarget } from "../../../lib/use-hash-target.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { CHANGED_ELSEWHERE, SETTERS_ONLY, UNHEARD, changeWords, type RuleStanding } from "./venue-rule-format.js";
import "./VenueRule.css";

// ---------------------------------------------------------------------------
// A rule that the venue sets for itself (T-1116, T-NNN), and works without
// until it does. What it will do from now on is said before it is saved, and
// turning it off is a press of its own. A colleague's newer rule is shown and
// never written over unseen; when an answer never comes the rule is read again
// before anything is said. Each rule brings its words, its fields and its two
// calls (ConfirmRuleSettings, HoldRuleSettings).
// ---------------------------------------------------------------------------

type LoadState<Standing> =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "ready"; readonly standing: Standing };

/** What is chosen in the panel; `tried` once it was pressed with a mistake in it. */
type Open<Draft> = { readonly kind: "set"; readonly draft: Draft; readonly tried: boolean } | { readonly kind: "off" };

export interface VenueRuleFields<Draft> {
  readonly draft: Draft;
  readonly change: (draft: Draft) => void;
  readonly saving: boolean;
  /** Whether to say what is wrong with it. */
  readonly tried: boolean;
}

export interface VenueRuleProps<Rule, Draft, Standing extends RuleStanding<Rule>> {
  readonly venueId: string;
  /** Whether this person may set the rule. The API enforces the same. */
  readonly canSet: boolean;
  /** The section's class, and what its parts are found by. */
  readonly name: string;
  /** Where a link to `#…` arrives. */
  readonly id?: string;
  readonly title: string;
  readonly intro: string;
  readonly formName: string;
  readonly turnOffConsequence: string;
  readonly read: (venueId: string, signal?: AbortSignal) => Promise<Standing>;
  readonly save: (venueId: string, change: { readonly rule: Rule | null; readonly seen: number }) => Promise<Standing>;
  /** The rule as it stands, from the refusal of a save made over an older one. */
  readonly fromRefusal: (error: unknown) => Standing | null;
  readonly same: (one: Rule | null, other: Rule | null) => boolean;
  readonly standingWords: (standing: Standing) => string;
  /** The panel as it opens, over the rule that stands or none. */
  readonly draftOf: (rule: Rule | null) => Draft;
  readonly ruleOf: (draft: Draft) => Rule | null;
  /** Whether Save waits for a whole rule. Otherwise it can be pressed, and the fields say what is missing. */
  readonly saveWaits?: boolean;
  /** What the rule would do from now on, or what it still needs. */
  readonly consequence: (draft: Draft, standing: Standing) => string;
  readonly fields: (panel: VenueRuleFields<Draft>) => ReactElement;
}

/** Brings the section into view for somebody who followed a link to it, once it is there. */
function ArriveHere(): null {
  useHashTarget();
  return null;
}

export function VenueRule<Rule, Draft, Standing extends RuleStanding<Rule>>(props: VenueRuleProps<Rule, Draft, Standing>): ReactElement {
  const { venueId, canSet, name, read } = props;
  const titleId = useId();
  const [load, setLoad] = useState<LoadState<Standing>>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);
  const [open, setOpen] = useState<Open<Draft> | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // An answer for a venue since left changes nothing here.
  const presses = useLatestRequest();
  const sectionRef = useRef<HTMLElement>(null);
  const focusNext = useRef<"action" | "panel" | "mistake" | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    presses.invalidate();
    setLoad({ status: "loading" });
    setOpen(null);
    setSaving(false);
    setNotice(null);
    read(venueId, controller.signal)
      .then((standing) => { if (!controller.signal.aborted) setLoad({ status: "ready", standing }); })
      .catch(() => { if (!controller.signal.aborted) setLoad({ status: "error" }); });
    return () => { controller.abort(); };
  }, [presses, read, venueId, reloadCount]);

  // Focus follows the reader: into the panel when it opens, to the first
  // mistake in it, and back to what opened it when it closes.
  useEffect(() => {
    if (focusNext.current === null) return;
    const element = sectionRef.current?.querySelector<HTMLElement>(focusNext.current === "mistake" ? '[aria-invalid="true"]' : `[data-focus="${focusNext.current}"]`);
    if (element === null || element === undefined) return;
    focusNext.current = null;
    element.focus();
  });

  const openPanel = (next: Open<Draft>): void => {
    setNotice(null);
    focusNext.current = "panel";
    setOpen(next);
  };
  const close = (): void => {
    focusNext.current = "action";
    setOpen(null);
  };

  const save = async (standing: Standing, rule: Rule | null): Promise<void> => {
    const isCurrent = presses.begin();
    /** The rule as it stands now: this one, or somebody else's since. */
    const meet = (now: Standing): void => {
      if (!isCurrent()) return;
      setLoad({ status: "ready", standing: now });
      if (props.same(now.rule, rule)) close();
      else setNotice(now.revision === standing.revision ? UNHEARD.missing : CHANGED_ELSEWHERE);
    };
    setSaving(true);
    setNotice(null);
    try {
      meet(await props.save(venueId, { rule, seen: standing.revision }));
    } catch (error) {
      const stands = props.fromRefusal(error);
      if (stands !== null) meet(stands);
      else if (saveMayHaveLanded(error)) {
        const now = await read(venueId).catch(() => null);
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
  const chosen = open?.kind === "set" ? props.ruleOf(open.draft) : null;
  const onEscape = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || saving) return;
    event.preventDefault();
    close();
  };

  return (
    <section ref={sectionRef} className={`venue-rule ${name}`} data-register="ivory" aria-labelledby={titleId} {...(props.id === undefined ? {} : { id: props.id })}>
      <header className="venue-rule__head">
        <h3 id={titleId}>{props.title}</h3>
        <p>{props.intro}</p>
      </header>

      {load.status === "loading" && <ActivityStatus>Loading the rule…</ActivityStatus>}
      {load.status === "error" && (
        <div className="venue-rule__failed">
          <p role="alert">The rule could not be loaded.</p>
          <button type="button" className="venue-rule__quiet" onClick={() => { setReloadCount((count) => count + 1); }}>Try again</button>
        </div>
      )}

      {standing !== null && (
        <>
          {props.id !== undefined && <ArriveHere />}
          <div className="venue-rule__standing" data-testid={`${name}-standing`}>
            <p>{props.standingWords(standing)}</p>
            {changed !== null && <p className="venue-rule__by">{changed}</p>}
          </div>

          {canSet && open === null && (
            <div className="venue-rule__actions">
              <button type="button" className="venue-rule__primary" data-focus="action"
                onClick={() => { openPanel({ kind: "set", draft: props.draftOf(standing.rule), tried: false }); }}>
                {standing.rule === null ? "Set a rule" : "Change the rule"}
              </button>
              {standing.rule !== null && (
                <button type="button" className="venue-rule__quiet" onClick={() => { openPanel({ kind: "off" }); }}>Turn the rule off</button>
              )}
            </div>
          )}

          {open?.kind === "set" && (
            <form className="venue-rule__panel" data-register="forest" noValidate aria-label={props.formName}
              onKeyDown={onEscape}
              onSubmit={(event) => {
                event.preventDefault();
                if (saving) return;
                if (chosen !== null) void save(standing, chosen);
                else {
                  focusNext.current = "mistake";
                  setNotice(null);
                  setOpen({ ...open, tried: true });
                }
              }}>
              {props.fields({ draft: open.draft, change: (draft) => { setOpen({ ...open, draft }); }, saving, tried: open.tried })}
              <p id={`${titleId}-then`} className="venue-rule__consequence" aria-live="polite">{props.consequence(open.draft, standing)}</p>
              <div className="venue-rule__actions">
                <button type="submit" className="venue-rule__primary" aria-busy={saving} aria-describedby={`${titleId}-then`}
                  disabled={saving || (props.saveWaits === true && chosen === null)}>
                  {saving && <ActivityIndicator size={16} />}
                  {saving ? "Saving…" : "Save the rule"}
                </button>
                <button type="button" className="venue-rule__quiet" disabled={saving} onClick={close}>Cancel</button>
              </div>
            </form>
          )}

          {open?.kind === "off" && (
            <div className="venue-rule__panel" data-register="forest" role="group" aria-label="Turn the rule off?" onKeyDown={onEscape}>
              <p id={`${titleId}-then`} className="venue-rule__consequence">{props.turnOffConsequence}</p>
              <div className="venue-rule__actions">
                <button type="button" className="venue-rule__primary" data-focus="panel" disabled={saving} aria-busy={saving}
                  aria-describedby={`${titleId}-then`} onClick={() => { void save(standing, null); }}>
                  {saving && <ActivityIndicator size={16} />}
                  {saving ? "Turning it off…" : "Turn the rule off"}
                </button>
                <button type="button" className="venue-rule__quiet" disabled={saving} onClick={close}>Keep the rule</button>
              </div>
            </div>
          )}

          {notice !== null && <p className="venue-rule__notice" role="status">{notice}</p>}
          {!canSet && <p className="venue-rule__by">The venue&rsquo;s administrators and managers set this rule.</p>}
        </>
      )}
    </section>
  );
}
