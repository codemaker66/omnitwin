import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement } from "react";
import type { VenuePaymentPlan } from "@omnitwin/types";
import { getPaymentPlan, planFromRefusal, savePaymentPlan } from "../../../api/payment-plan.js";
import { useLatestRequest } from "../../../hooks/use-latest-request.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { UPDATING_WORDS, routeNotThere } from "../../../lib/older-api.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { useSecondTap } from "../../hallkeeper/second-tap.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { MAY_STILL_STAND, lastSavedWords, refusedWords } from "../billing-details/billing-details-form.js";
import { amendWords, keepWords, recallWords, useDeskWords } from "../desk-words.js";
import { PaymentRows, mark, usePaymentsFocus } from "../proposals/PaymentRows.js";
import { judgedOnLeaving, problemsToSay, type Judged } from "../proposals/payments-draft.js";
import { SavedOrYours } from "../SavedOrYours.js";
import { NONE, NOT_KNOWN, exampleWords, isPlanUnsaved, meetPlan, openedWords, planRows, planWords, readPlan, restingWords, settlePlan, standsSo, typeIn, type PlanWords } from "./payment-plan-form.js";
import "../billing-details/BillingDetailsSettings.css";
import "../enquiries/EnquiriesDesk.css";
import "../venue-rule/VenueRule.css";
import "./PaymentPlanSettings.css";

// ---------------------------------------------------------------------------
// When the venue's clients usually pay (T-NNN). It is read first and opened by a
// press, and what was typed is the person's until it is saved or let go, as with
// the billing details above it, whose classes and words it has.
// ---------------------------------------------------------------------------

type LoadState =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly updating: boolean }
  | { readonly status: "ready"; readonly plan: VenuePaymentPlan };

export function PaymentPlanSettings({ venueId, canEdit }: { readonly venueId: string; readonly canEdit: boolean }): ReactElement {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const person = useAuthStore((state) => state.user?.id ?? "");
  const reads = useLatestRequest();
  /** What a save let go without an answer was begun from: while that revision stands, it may still go through. */
  const [letGo, setLetGo] = useState<number | null>(null);

  const read = useCallback((): void => {
    const isCurrent = reads.begin();
    setLoad({ status: "loading" });
    getPaymentPlan(venueId).then(
      (plan) => {
        if (!isCurrent()) return;
        const kept = recallWords(person, "plan", venueId);
        if (canEdit) keepWords(person, "plan", venueId, kept === null ? restingWords(plan) : meetPlan(kept, plan, Date.now()));
        setLoad({ status: "ready", plan });
      },
      (error: unknown) => { if (isCurrent()) setLoad({ status: "error", updating: routeNotThere(error) }); },
    );
  }, [canEdit, person, reads, venueId]);
  useEffect(() => { read(); }, [read]);
  const readAgain = (): void => {
    titleRef.current?.focus();
    read();
  };

  return (
    <section className="venue-rule billing-details" data-register="ivory" aria-labelledby={titleId} data-testid="payment-plan-settings">
      <header className="venue-rule__head">
        <h3 id={titleId} ref={titleRef} tabIndex={-1}>When clients pay</h3>
        <p>A first version starts with these payments. You can change them in each version, and versions already saved do not change.</p>
      </header>
      {load.status === "loading" && <ActivityStatus>Reading the usual payments…</ActivityStatus>}
      {load.status === "error" && (
        <div className="venue-rule__failed">
          <p role="alert">The usual payments could not be read.{load.updating && ` ${UPDATING_WORDS}`}</p>
          <button type="button" className="venue-rule__quiet" onClick={readAgain}>Try again</button>
        </div>
      )}
      {load.status === "ready" && (canEdit
        ? <PlanDesk venueId={venueId} person={person} read={load.plan} letGo={letGo} onUnsure={(revision) => { setLetGo(revision); readAgain(); }} />
        : (
          <>
            <Standing plan={load.plan} />
            <p className="venue-rule__by">The venue&rsquo;s administrators and managers set these.</p>
          </>
        ))}
    </section>
  );
}

function Standing({ plan }: { readonly plan: VenuePaymentPlan }): ReactElement {
  const example = plan.parts === null ? null : exampleWords(plan.parts);
  return (
    <div className="venue-rule__standing" data-testid="payment-plan-standing">
      {plan.revision === 0 ? <p>Nothing is set. {NONE}</p>
        : <ul className="payment-plan__list">{planWords(planRows(plan)).map((words) => <li key={words}>{words}</li>)}</ul>}
      {example !== null && <p>{example}</p>}
      {plan.revision > 0 && <p className="venue-rule__by">{lastSavedWords(plan)}</p>}
    </div>
  );
}

function PlanDesk({ venueId, person, read, letGo, onUnsure }: {
  readonly venueId: string;
  readonly person: string;
  /** The plan as this page read it, for a form whose words were let go at Sign Out. */
  readonly read: VenuePaymentPlan;
  readonly letGo: number | null;
  /** A save begun from this revision was let go, and nobody knows what became of it. */
  readonly onUnsure: (revision: number) => void;
}): ReactElement {
  const [kept] = useDeskWords("plan", venueId);
  const held = kept ?? restingWords(read);
  const { from, typed, asked, sending, said } = held;
  const id = useId();
  const addToast = useToastStore((state) => state.addToast);
  const [judged, setJudged] = useState<Judged | null>(null);
  const focus = usePaymentsFocus();
  const { moved, around } = useSecondTap();
  const desk = useRef<HTMLDivElement>(null);
  /** Where the keyboard goes once what it stood on has gone. */
  const goes = useRef<"open" | "save" | null>(null);
  /** Whether this desk is still the one on screen when a save it sent ends. */
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  useLayoutEffect(() => {
    if (goes.current === null) return;
    const place = desk.current?.querySelector<HTMLElement>(`[data-goes="${goes.current}"]`) ?? null;
    goes.current = null;
    place?.focus();
  });
  const change = (next: PlanWords): void => { keepWords(person, "plan", venueId, next); };
  const close = (next: PlanWords): void => {
    goes.current = "open";
    moved();
    setJudged(null);
    change({ ...next, open: false });
  };
  const plan = typed === null ? null : readPlan(typed);

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (sending || asked || standsSo(held) || recallWords(person, "plan", venueId)?.sending === true) return;
    const wrong = plan?.problems[0];
    if (wrong !== undefined) {
      setJudged({ rows: typed ?? [], totalMinor: null, pressed: true });
      focus.to(mark(wrong.at, wrong.field));
      return;
    }
    change({ ...held, sending: true, said: null });
    /** The save has ended. Words let go at Sign Out meanwhile stay gone, and what became of it is told all the same. */
    const end = (next: (now: PlanWords) => PlanWords): void => {
      const ended = next({ ...held, sending: false, said: null });
      if (here.current) moved();
      if (!ended.open && here.current) goes.current = "open";
      // Words begun afresh since Sign Out are not this save's to change.
      amendWords(person, "plan", venueId, (now) => (now.sending ? ended : now));
      if (!ended.open) addToast("The usual payments are saved", "success", here.current ? undefined : { person, stay: false });
      // Beside the form while it is on screen; in a notice that stays once it has gone.
      else if (!here.current && ended.said !== null) addToast(`The usual payments: ${ended.said}`, "error", { person, stay: true });
    };
    try {
      const saved = await savePaymentPlan(venueId, { parts: plan === null || plan.parts === null ? null : [...plan.parts], revision: from.revision });
      end(() => restingWords(saved));
    } catch (error: unknown) {
      const stands = planFromRefusal(error);
      if (stands !== null) end((now) => meetPlan(now, stands, Date.now(), true));
      else if (saveMayHaveLanded(error)) {
        const found = await getPaymentPlan(venueId).catch(() => null);
        end((now) => {
          const lost = { ...now, unanswered: [...now.unanswered, typed] };
          return found === null ? { ...lost, said: NOT_KNOWN } : meetPlan(lost, found, Date.now());
        });
      } else end((now) => ({ ...now, said: refusedWords(error, "these payments") }));
    }
  };

  if (!held.open) {
    const left = isPlanUnsaved(held);
    return (
      <div ref={desk} className="billing-details__desk" {...around}>
        <Standing plan={from} />
        {letGo === from.revision && <p className="venue-rule__by">{MAY_STILL_STAND}</p>}
        {left && <p className="venue-rule__notice" role="status">Your changes are still here, not saved yet.</p>}
        <div className="venue-rule__actions">
          <button type="button" className="venue-rule__primary" data-goes="open" onClick={() => { moved(); change(left ? { ...held, open: true } : openedWords(held)); focus.to(left && typed === null ? "say" : mark(0, "figure")); }}>
            {left ? "Go on with the changes" : from.parts === null ? "Set the usual payments" : "Change the usual payments"}
          </button>
        </div>
      </div>
    );
  }
  const example = plan === null || plan.parts === null ? null : exampleWords(plan.parts);
  const onEscape = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || sending) return;
    event.preventDefault();
    close(isPlanUnsaved(held) ? held : restingWords(from));
  };
  return (
    <div ref={desk} className="billing-details__desk" {...around}>
      <form className="billing-details__form venue-rule__panel payment-plan__form" data-register="forest" noValidate aria-label="When clients pay" onSubmit={(event) => { void save(event); }} onKeyDown={onEscape}>
        <div ref={focus.around} role="group" aria-label="Payments">
          {typed === null || plan === null ? (
            <>
              <p>{NONE}</p>
              <button type="button" className="venue-rule__quiet" data-pays="say" disabled={sending} onClick={() => { moved(); change(typeIn(openedWords(held), openedWords(held).typed)); focus.to(mark(0, "figure")); }}>
                Set the usual payments
              </button>
            </>
          ) : (
            <PaymentRows rows={typed} reading={plan.reading} problems={problemsToSay(plan.problems, typed, null, judged, false)} today="" dates={false} disabled={sending} focus={focus} moved={moved}
              onChange={(rows) => { change(typeIn(held, rows)); }} onLeft={() => { setJudged(judgedOnLeaving(judged, typed, null)); }}
              beside={<button type="button" className="enq-quiet" disabled={sending} onClick={() => { moved(); change(typeIn(held, null)); focus.to("say"); }}>Start without payments</button>} />
          )}
        </div>
        <p id={`${id}-example`} aria-live="polite" data-testid="payment-plan-example">{example}</p>
        {asked && (
          <SavedOrYours words={said ?? ""} fields={[{ field: "plan", label: "When clients pay", saved: planWords(planRows(from)).join("\n"), yours: planWords(typed).join("\n") }]}
            onChoose={(_field, choice) => {
              goes.current = choice === "saved" ? "open" : "save";
              change(settlePlan(held, choice));
            }} />
        )}
        {said !== null && !asked && <p className="billing-details__mistake" role="alert">{said}</p>}
        <div className="venue-rule__actions">
          {/* Never switched off: the keyboard stays on it while the save is on its way. */}
          <button type="submit" className="venue-rule__primary" data-goes="save" aria-disabled={sending || asked || standsSo(held)} aria-busy={sending} aria-describedby={`${id}-example`} data-testid="payment-plan-save">
            {sending && <ActivityIndicator size={16} />}
            {sending ? "Saving the usual payments…" : "Save"}
          </button>
          <button type="button" className="venue-rule__quiet" disabled={sending} onClick={() => {
            // A save that was never answered may stand by now: what is shown next is read first.
            const unsure = held.unanswered.length > 0;
            close(restingWords(from));
            if (unsure) onUnsure(from.revision);
          }}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
