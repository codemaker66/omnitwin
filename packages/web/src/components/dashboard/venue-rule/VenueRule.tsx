import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { ApiError } from "../../../api/client.js";
import { useLatestRequest } from "../../../hooks/use-latest-request.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { useHashTarget } from "../../../lib/use-hash-target.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { RULE_WORDS, changeWords, type RuleStanding, type VenueRuleWords } from "./venue-rule-format.js";
import "./VenueRule.css";

// ---------------------------------------------------------------------------
// A rule that the venue sets for itself (T-1116, T-NNN), and works without
// until it does. What it will do from now on is said before it is saved, and
// turning it off is a press of its own. A colleague's newer rule is shown and
// never written over unseen; when an answer never comes the rule is read again
// before anything is said. Each rule brings its words, its fields and its two
// calls (ConfirmRuleSettings, HoldRuleSettings, NumbersToldSettings); one with
// fields to type in keeps what was typed until it is saved or let go.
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

/** Where a rule as typed is kept while the person looks elsewhere. */
export interface VenueRuleKept<Draft, Standing> {
  /** What was typed and not saved, over the rule as it stands now, and whether
   *  that one has changed since. Null for none, or where it stands by now. */
  readonly pickUp: (standing: Standing) => { readonly draft: Draft; readonly changed: boolean } | null;
  readonly keep: (draft: Draft, standing: Standing) => void;
  /** Forgets it; given what was sent, only while nothing else was typed since. */
  readonly letGo: (sent?: Draft) => void;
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
  /** What it is called on its buttons, where that is not a rule. The same ones for the life of the page. */
  readonly words?: VenueRuleWords;
  /** For a rule with something to type in it. The same one for as long as the person and the venue are. */
  readonly kept?: VenueRuleKept<Draft, Standing>;
}

/** How long the typing has paused before what it comes to is said aloud. */
const SAID_AFTER_MS = 1_000;

/** What the rule as chosen would do. Every letter typed can change it, so it is read out once the typing has paused. */
function Consequence({ id, words }: { readonly id: string; readonly words: string }): ReactElement {
  const [said, setSaid] = useState("");
  const unsaid = useRef(words);
  useEffect(() => {
    if (unsaid.current === words) return undefined;
    unsaid.current = "";
    const pause = window.setTimeout(() => { setSaid(words); }, SAID_AFTER_MS);
    return () => { window.clearTimeout(pause); };
  }, [words]);
  return (
    <>
      <p id={id} className="venue-rule__consequence">{words}</p>
      <span className="venue-rule__spoken" aria-live="polite">{said}</span>
    </>
  );
}

/** Brings the section into view for somebody who followed a link to it, once it is there. */
function ArriveHere(): null {
  useHashTarget();
  return null;
}

export function VenueRule<Rule, Draft, Standing extends RuleStanding<Rule>>(props: VenueRuleProps<Rule, Draft, Standing>): ReactElement {
  const { venueId, canSet, name, read, kept, words = RULE_WORDS } = props;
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
      .then((standing) => {
        if (controller.signal.aborted) return;
        setLoad({ status: "ready", standing });
        const left = canSet ? kept?.pickUp(standing) ?? null : null;
        if (left === null) return;
        setOpen({ kind: "set", draft: left.draft, tried: false });
        if (left.changed) setNotice(words.changedElsewhere);
      })
      .catch(() => { if (!controller.signal.aborted) setLoad({ status: "error" }); });
    return () => { controller.abort(); };
  }, [canSet, kept, presses, read, venueId, reloadCount, words]);

  // Focus follows the reader: into the panel when it opens, to the first
  // mistake in it, and back to what opened it when it closes.
  useLayoutEffect(() => {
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
  /** The rule to change: as it was last typed, or as it stands. */
  const openRule = (standing: Standing): void => {
    const left = kept?.pickUp(standing) ?? null;
    openPanel({ kind: "set", draft: left === null ? props.draftOf(standing.rule) : left.draft, tried: false });
    if (left?.changed === true) setNotice(words.changedElsewhere);
  };
  const close = (): void => {
    focusNext.current = "action";
    setOpen(null);
  };

  const save = async (standing: Standing, rule: Rule | null, sent?: Draft): Promise<void> => {
    const isCurrent = presses.begin();
    /** The rule as it stands now: this one, or somebody else's since. */
    const meet = (now: Standing): void => {
      // Saved is saved, though the person has gone to another desk since.
      if (sent !== undefined && props.same(now.rule, rule)) kept?.letGo(sent);
      // Turned off by themselves, over what they had typed and not saved: that is still theirs, and nobody else's change came between.
      const left = sent === undefined && props.same(now.rule, rule) ? kept?.pickUp(standing) ?? null : null;
      if (left !== null && !left.changed) kept?.keep(left.draft, now);
      if (!isCurrent()) return;
      setLoad({ status: "ready", standing: now });
      if (props.same(now.rule, rule)) close();
      else setNotice(now.revision === standing.revision ? words.missing : words.changedElsewhere);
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
        else if (isCurrent()) setNotice(words.unheard);
      } else if (isCurrent()) {
        setNotice(error instanceof ApiError && error.status === 403 ? words.settersOnly : "That could not be saved. Nothing has changed; try again.");
      }
    } finally {
      if (isCurrent()) setSaving(false);
    }
  };

  const standing = load.status === "ready" ? load.standing : null;
  const changed = standing === null ? null : changeWords(standing, words);
  const chosen = open?.kind === "set" ? props.ruleOf(open.draft) : null;
  const onEscape = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || saving) return;
    event.preventDefault();
    close();
    // A key pressed in passing takes nothing that was typed; Cancel does.
    if (open?.kind === "set" && standing !== null && (kept?.pickUp(standing) ?? null) !== null) setNotice(words.stillHere);
  };
  /** The same words stand in every rule's section: read out, each says whose it is. */
  const named = (press: string): string => `${press}: ${props.title}`;

  return (
    <section ref={sectionRef} className={`venue-rule ${name}`} data-register="ivory" aria-labelledby={titleId} {...(props.id === undefined ? {} : { id: props.id })}>
      <header className="venue-rule__head">
        <h3 id={titleId}>{props.title}</h3>
        <p>{props.intro}</p>
      </header>

      {load.status === "loading" && <ActivityStatus>{words.loading}</ActivityStatus>}
      {load.status === "error" && (
        <div className="venue-rule__failed">
          <p role="alert">{words.unloaded}</p>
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
                aria-label={named(standing.rule === null ? words.set : words.change)} onClick={() => { openRule(standing); }}>
                {standing.rule === null ? words.set : words.change}
              </button>
              {standing.rule !== null && (
                <button type="button" className="venue-rule__quiet" aria-label={named(words.turnOff)}
                  onClick={() => { openPanel({ kind: "off" }); }}>{words.turnOff}</button>
              )}
            </div>
          )}

          {open?.kind === "set" && (
            <form className="venue-rule__panel" data-register="forest" noValidate aria-label={props.formName}
              onKeyDown={onEscape}
              onSubmit={(event) => {
                event.preventDefault();
                if (saving) return;
                if (chosen !== null) void save(standing, chosen, open.draft);
                else {
                  focusNext.current = "mistake";
                  setNotice(null);
                  setOpen({ ...open, tried: true });
                }
              }}>
              {props.fields({ draft: open.draft, change: (draft) => { setOpen({ ...open, draft }); kept?.keep(draft, standing); }, saving, tried: open.tried })}
              <Consequence id={`${titleId}-then`} words={props.consequence(open.draft, standing)} />
              <div className="venue-rule__actions">
                <button type="submit" className="venue-rule__primary" aria-busy={saving} aria-describedby={`${titleId}-then`}
                  aria-label={saving ? undefined : named(words.save)} disabled={saving || (props.saveWaits === true && chosen === null)}>
                  {saving && <ActivityIndicator size={16} />}
                  {saving ? "Saving…" : words.save}
                </button>
                <button type="button" className="venue-rule__quiet" disabled={saving} onClick={() => { kept?.letGo(); close(); }}>Cancel</button>
              </div>
            </form>
          )}

          {open?.kind === "off" && (
            <div className="venue-rule__panel" data-register="forest" role="group" aria-label={words.turnOffAsked} onKeyDown={onEscape}>
              <p id={`${titleId}-then`} className="venue-rule__consequence">{props.turnOffConsequence}</p>
              <div className="venue-rule__actions">
                <button type="button" className="venue-rule__primary" data-focus="panel" disabled={saving} aria-busy={saving}
                  aria-label={saving ? undefined : named(words.turnOff)} aria-describedby={`${titleId}-then`} onClick={() => { void save(standing, null); }}>
                  {saving && <ActivityIndicator size={16} />}
                  {saving ? words.turningOff : words.turnOff}
                </button>
                <button type="button" className="venue-rule__quiet" disabled={saving} onClick={close}>{words.keep}</button>
              </div>
            </div>
          )}

          {notice !== null && <p className="venue-rule__notice" role="status">{notice}</p>}
          {!canSet && <p className="venue-rule__by">{words.setters}</p>}
        </>
      )}
    </section>
  );
}
