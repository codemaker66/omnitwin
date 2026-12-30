import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement } from "react";
import { useInRouterContext, useLocation } from "react-router-dom";
import { PAY_TO_FIELDS, type ClientPayTo, type VenuePayTo } from "@omnitwin/types";
import { getBillingDetails } from "../../../api/billing-details.js";
import { getPayTo, payToFromRefusal, savePayTo } from "../../../api/pay-to.js";
import { useLatestRequest } from "../../../hooks/use-latest-request.js";
import { useReadOnReturn } from "../../../hooks/use-read-on-return.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { routeNotThere } from "../../../lib/older-api.js";
import { useJustCame } from "../../../lib/press-settles.js";
import { useHashTarget } from "../../../lib/use-hash-target.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { AccountDigits } from "../../shared/AccountDigits.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { MAY_STILL_STAND, changedWords, lastSavedWords } from "../billing-details/billing-details-form.js";
import { amendWords, keepWords, recallWords, useDeskWords } from "../desk-words.js";
import { SavedOrYours } from "../SavedOrYours.js";
import {
  FIELD_NAMES, HINTS, NOT_KNOWN, NOT_THERE, NUMBERS_NOT_KEPT, changedFields, payToRefusedWords, readFields, samePayTo, startOf, toldElsewhere, type PayToField, type PayToTyped,
} from "./pay-to-form.js";
import "../billing-details/BillingDetailsSettings.css";
import "../venue-rule/VenueRule.css";
import "./PayToSettings.css";

// ---------------------------------------------------------------------------
// Where the venue's clients pay by bank transfer (T-NNN). Money sent to a wrong
// account cannot be fetched back, so a save asks once more, with all that will
// hold in the question, and the page then says what clients read.
//
// The two numbers as typed are held by this section alone and are gone with it:
// desk-words.ts keeps the name, and that numbers were typed, so that the page
// asks before it is left. Whether anything was saved is said only from what the
// API answered, or from a new reading where its answer was lost.
//
// "Clients read this now" is said of the last reading. So they are read again as
// somebody comes back to the page, and as they follow the notice of a change to
// it, but never under what is being typed: that save is refused if a colleague's
// came first, and both are shown.
// ---------------------------------------------------------------------------

const PLACE = "bank-transfers";
const NO_DETAILS = { accountName: null, sortCode: null, accountNumber: null } as const;
const WHOSE = "Nothing here can tell whose account it is. Compare it with a bank statement.";
/** After these, what stands can be looked at again. */
const UNSETTLED: readonly string[] = [NOT_KNOWN, NOT_THERE, MAY_STILL_STAND];
const TEST_VENUE = "This is a test venue and takes no money, so its clients are not shown these.";

type LoadState =
  | { readonly status: "loading" | "error" | "not there" }
  | { readonly status: "ready"; readonly standing: VenuePayTo };

export function PayToSettings({ venueId, canEdit }: { readonly venueId: string; readonly canEdit: boolean }): ReactElement | null {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [kept] = useDeskWords("payTo", venueId);
  /** A save sent before the person looked elsewhere is still on its way: what stands is read once it has ended. */
  const [waits, setWaits] = useState(kept?.sending === true);
  if (waits && kept?.sending !== true) setWaits(false);
  const reads = useLatestRequest();
  /** Whether something typed, or a save on its way, is in the form. */
  const busy = useRef(false);
  useLayoutEffect(() => { busy.current = kept !== null; }, [kept]);

  const read = useCallback((again = false): void => {
    if (again && busy.current) return;
    const isCurrent = reads.begin();
    if (!again) setLoad({ status: "loading" });
    getPayTo(venueId).then(
      (standing) => { if (isCurrent()) setLoad({ status: "ready", standing }); },
      (error: unknown) => { if (isCurrent() && !(again && busy.current)) setLoad({ status: routeNotThere(error) ? "not there" : "error" }); },
    );
  }, [reads, venueId]);
  useEffect(() => { if (!waits) read(); }, [read, waits]);
  const readAgain = useCallback((): void => { read(true); }, [read]);
  useReadOnReturn(readAgain, load.status === "ready");
  const linked = useInRouterContext();

  // An API from before these details: there is nothing to set here yet.
  if (load.status === "not there") return null;
  return (
    <section id={PLACE} className="venue-rule billing-details pay-to" data-register="ivory" aria-labelledby={titleId} data-testid="pay-to-settings">
      <header className="venue-rule__head">
        <h3 id={titleId} ref={titleRef} tabIndex={-1}>Bank transfers</h3>
        <p>Clients who have accepted a proposal with payments read these beside what is due.</p>
      </header>
      {load.status === "loading" && <ActivityStatus>{waits ? "Saving the bank details…" : "Reading the bank details…"}</ActivityStatus>}
      {load.status === "error" && (
        <div className="venue-rule__failed">
          <p role="alert">The bank details could not be read.</p>
          <button type="button" className="venue-rule__quiet" onClick={() => { titleRef.current?.focus(); read(); }}>Try again</button>
        </div>
      )}
      {load.status === "ready" && (
        <>
          {linked && <ArriveHere onAgain={readAgain} />}
          {canEdit ? <PayToDesk venueId={venueId} read={load.standing} /> : (
            <>
              <Standing standing={load.standing} />
              <p className="venue-rule__by">Only the venue&rsquo;s administrators can change these.</p>
            </>
          )}
        </>
      )}
    </section>
  );
}

/** Brings the section into view for somebody who followed the link of a notice to it, once it is whole; followed on this very page, it is read again too. */
function ArriveHere({ onAgain }: { readonly onAgain: () => void }): null {
  const { hash, key } = useLocation();
  const arrival = hash === `#${PLACE}` ? key : null;
  const last = useRef(arrival);
  useHashTarget([arrival]);
  useEffect(() => {
    if (arrival === null || arrival === last.current) return;
    last.current = arrival;
    onAgain();
  }, [arrival, onAgain]);
  return null;
}

/** What clients read now, and no more than that. */
function Standing({ standing }: { readonly standing: VenuePayTo }): ReactElement {
  const { payTo, revision, testVenue } = standing;
  return (
    <div className="venue-rule__standing" data-testid="pay-to-standing">
      {payTo === null ? <p>{revision === 0 ? "No bank details are given yet, so clients read none." : "The bank details were taken away. Clients read none now."}</p> : (
        <>
          <p>{testVenue ? "On record:" : "Clients read this now:"}</p>
          <dl className="billing-details__facts">
            <div><dt>{FIELD_NAMES.accountName}</dt><dd>{payTo.accountName}</dd></div>
            <div><dt>{FIELD_NAMES.sortCode}</dt><dd><AccountDigits of="sortCode" digits={payTo.sortCode} /></dd></div>
            <div><dt>{FIELD_NAMES.accountNumber}</dt><dd><AccountDigits of="accountNumber" digits={payTo.accountNumber} /></dd></div>
          </dl>
        </>
      )}
      {testVenue && <p>{TEST_VENUE}</p>}
      {revision > 0 && <p className="venue-rule__by">{lastSavedWords(standing)}</p>}
    </div>
  );
}

/** The whole of an account in one line, sort code first. */
function Account({ of }: { readonly of: ClientPayTo }): ReactElement {
  return <><AccountDigits of="sortCode" digits={of.sortCode} />, <AccountDigits of="accountNumber" digits={of.accountNumber} />, {of.accountName}</>;
}

interface Held {
  readonly standing: VenuePayTo;
  readonly step: "closed" | "form" | "question" | "clash";
  readonly typed: PayToTyped;
  /** Save was pressed with a mistake in it: from then on each is said at its field. */
  readonly tried: boolean;
  /** What the question, or the choice after a colleague's change, is about; null to take the details away. */
  readonly mine: ClientPayTo | null;
  readonly sending: boolean;
  /** What was sent and never answered: it may be stored, or come to be. */
  readonly lost: { readonly payTo: ClientPayTo | null } | null;
  readonly said: string | null;
}

function PayToDesk({ venueId, read }: { readonly venueId: string; readonly read: VenuePayTo }): ReactElement {
  const id = useId();
  const person = useAuthStore((state) => state.user?.id ?? "");
  const addToast = useToastStore((state) => state.addToast);
  const [held, setHeld] = useState<Held>(() => {
    const kept = recallWords(person, "payTo", venueId);
    const closed: Held = { standing: read, step: "closed", typed: {}, tried: false, mine: null, sending: false, lost: null, said: null };
    if (kept === null) return closed;
    return { ...closed, step: "form", typed: kept.accountName === null ? {} : { accountName: kept.accountName }, said: kept.numbers ? NUMBERS_NOT_KEPT : null };
  });
  const { standing, step, typed, mine, sending, lost, said } = held;
  const [legalName, setLegalName] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const change = (part: Partial<Held>): void => { setHeld((now) => ({ ...now, ...part })); };
  // Read again: what a colleague changed since is shown wherever nobody is at work on it.
  if (step === "closed" && Object.keys(typed).length === 0 && read.revision > standing.revision) change({ standing: read, lost: null, said: null });
  const justCame = useJustCame(step);
  const deskRef = useRef<HTMLDivElement>(null);
  /** Where the keyboard goes once what it stood on has gone. */
  const goes = useRef<"open" | "away" | "form" | "save" | "mistake" | "question" | null>(null);
  /** Whether this desk is still the one on screen when a save it sent ends. */
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  useLayoutEffect(() => {
    if (goes.current === null) return;
    const place = deskRef.current?.querySelector<HTMLElement>(`[data-goes~="${goes.current}"]`) ?? null;
    goes.current = null;
    place?.focus();
  });

  const nothingYet = standing.payTo === null;
  const opened = step === "form";
  useEffect(() => {
    if (!opened || !nothingYet) return undefined;
    let current = true;
    // Without them the field starts empty: they are only a start.
    getBillingDetails(venueId).then((details) => { if (current) setLegalName(details.legalName); }, () => undefined);
    return () => { current = false; };
  }, [opened, nothingYet, venueId]);

  const start = startOf(standing.payTo, legalName);
  const changed = changedFields(typed, start);
  const nameKept = changed.includes("accountName") ? typed.accountName ?? null : null;
  const numbersTyped = changed.some((field) => field !== "accountName");
  useEffect(() => {
    keepWords(person, "payTo", venueId, sending || nameKept !== null || numbersTyped ? { accountName: nameKept, numbers: numbersTyped, sending } : null);
  }, [nameKept, numbersTyped, person, sending, venueId]);

  const fields = { ...start, ...typed };
  const { payTo: whole, mistakes } = readFields(fields);
  const standsSo = whole !== null && samePayTo(whole, standing.payTo);

  /** What became of a save, from what stands: in the API's answer that it is saved or refused, or, that being lost, as read again (null where that failed too). */
  const meet = (found: VenuePayTo | null, sent: ClientPayTo | null, answer: "saved" | "refused" | "lost" = "lost"): void => {
    const told = (words: string, part: Partial<Held>): void => {
      change({ ...part, said: words, sending: false });
      if (here.current) return;
      amendWords(person, "payTo", venueId, (now) => ({ ...now, sending: false }));
      addToast(toldElsewhere(words, sent), "error", { person, stay: true });
    };
    if (found !== null && (answer === "saved" || samePayTo(found.payTo, sent))) {
      goes.current = "open";
      change({ standing: found, step: "closed", typed: {}, tried: false, sending: false, lost: null, said: null });
      if (!here.current) keepWords(person, "payTo", venueId, null);
      addToast(sent === null ? "The bank details are taken away" : "The bank details are saved", "success", here.current ? undefined : { person, stay: false });
      return;
    }
    if (found !== null && found.revision !== standing.revision) {
      // One account or the other: what was typed is offered whole, never field by field.
      told(changedWords(found, answer === "lost", Date.now(), "bank details"), { standing: found, step: "clash", mine: sent, typed: sent === null ? {} : startOf(sent, null), lost: null });
      return;
    }
    const back = step === "closed" || sent === null ? "closed" : "form";
    goes.current = back === "closed" ? "open" : "save";
    told(found === null ? NOT_KNOWN : back === "closed" ? MAY_STILL_STAND : NOT_THERE, { standing: found ?? standing, step: back, lost: { payTo: sent } });
  };

  const send = async (sent: ClientPayTo | null): Promise<void> => {
    if (sending) return;
    change({ sending: true, said: null });
    try {
      meet(await savePayTo(venueId, { ...(sent ?? NO_DETAILS), revision: standing.revision }), sent, "saved");
    } catch (error: unknown) {
      const stands = payToFromRefusal(error);
      if (stands !== null) meet(stands, sent, "refused");
      else if (saveMayHaveLanded(error)) meet(await getPayTo(venueId).catch(() => null), sent);
      else {
        const words = payToRefusedWords(error, sent);
        goes.current = sent === null ? "away" : "save";
        change({ step: sent === null ? "closed" : "form", sending: false, said: words });
        if (!here.current) {
          amendWords(person, "payTo", venueId, (now) => ({ ...now, sending: false }));
          addToast(toldElsewhere(words, sent), "error", { person, stay: true });
        }
      }
    }
  };
  const lookAgain = async (sent: ClientPayTo | null): Promise<void> => {
    if (looking) return;
    setLooking(true);
    const found = await getPayTo(venueId).catch(() => null);
    setLooking(false);
    meet(found, sent);
  };
  const saidHere = said !== null && (
    <div className="pay-to__said">
      <p className={said === NUMBERS_NOT_KEPT ? "venue-rule__notice" : "billing-details__mistake"} role={said === NUMBERS_NOT_KEPT ? "status" : "alert"}>{said}</p>
      {lost !== null && UNSETTLED.includes(said) && (
        <button type="button" className="venue-rule__quiet" aria-disabled={looking} aria-busy={looking} onClick={() => { void lookAgain(lost.payTo); }}>
          {looking && <ActivityIndicator size={16} />}
          {looking ? "Looking…" : "Look again"}
        </button>
      )}
    </div>
  );

  if (step === "clash") {
    const inWords = (payTo: ClientPayTo | null): ReactElement => (payTo === null ? <>No bank details</> : <Account of={payTo} />);
    return (
      <div ref={deskRef} className="billing-details__desk">
        <SavedOrYours words={`${said ?? ""} Choose which are to stand.`} fields={[{ field: "payTo", label: "Bank details", saved: inWords(standing.payTo), yours: inWords(mine) }]}
          onChoose={(_field, choice) => {
            goes.current = choice === "saved" ? "open" : "question";
            // Keeping one's own is a change like any other, so it is asked about like one.
            change(choice === "saved" ? { step: "closed", typed: {}, tried: false, said: null } : { step: "question", said: null });
          }} />
      </div>
    );
  }
  if (step === "question") {
    const back = (): void => {
      goes.current = mine === null ? "away" : "save";
      change({ step: mine === null ? "closed" : "form" });
    };
    return (
      <div ref={deskRef} className="billing-details__desk">
        <div className="venue-rule__panel" data-register="forest" role="group" aria-labelledby={`${id}-asks`} tabIndex={-1} data-goes="question" data-testid="pay-to-question"
          onKeyDown={(event) => { if (event.key === "Escape" && !sending) { event.preventDefault(); back(); } }}>
          <p id={`${id}-asks`} className="pay-to__asks">
            {mine === null ? "Clients will read no bank details from now on."
              : standing.testVenue ? <><strong><Account of={mine} /></strong> will be on record here from now on. {TEST_VENUE}</>
              : <>Clients will be told to pay into <strong><Account of={mine} /></strong> from now on.</>}
            {" "}The venue&rsquo;s administrators and managers are told of the change.
          </p>
          {mine !== null && <p className="billing-details__hint">{WHOSE}</p>}
          <div className="venue-rule__actions">
            {/* It comes where Save was: the second tap of that press is not a yes. */}
            <button type="button" className="venue-rule__primary" aria-disabled={sending} aria-busy={sending} onClick={(event) => { if (!justCame(event.timeStamp)) void send(mine); }}>
              {sending && <ActivityIndicator size={16} />}
              {sending ? (mine === null ? "Taking them away…" : "Saving the bank details…") : mine === null ? "Yes, take them away" : "Yes, use this account"}
            </button>
            <button type="button" className="venue-rule__quiet" disabled={sending} onClick={back}>{mine === null ? "Leave them as they are" : "Go on with the changes"}</button>
          </div>
        </div>
      </div>
    );
  }
  if (step === "closed") {
    return (
      <div ref={deskRef} className="billing-details__desk">
        <Standing standing={standing} />
        {saidHere}
        {changed.length > 0 && <p className="venue-rule__notice" role="status">Your changes are still here, not saved yet.</p>}
        <div className="venue-rule__actions">
          <button type="button" className="venue-rule__primary" data-goes="open" onClick={() => { goes.current = "form"; change({ step: "form", said: null }); }}>
            {changed.length > 0 ? "Go on with the changes" : nothingYet ? "Give the bank details" : "Change the bank details"}
          </button>
          {!nothingYet && (
            <button type="button" className="venue-rule__quiet" data-goes="away" onClick={() => { goes.current = "question"; change({ step: "question", mine: null, said: null }); }}>Take them away</button>
          )}
        </div>
      </div>
    );
  }

  const onSave = (event: FormEvent): void => {
    event.preventDefault();
    if (standsSo) return;
    if (whole === null) {
      goes.current = "mistake";
      change({ tried: true, said: null });
      return;
    }
    goes.current = "question";
    change({ step: "question", mine: whole, said: null });
  };
  const onEscape = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    goes.current = "open";
    change({ step: "closed", tried: false });
  };
  return (
    <div ref={deskRef} className="billing-details__desk">
      <form className="billing-details__form" noValidate aria-label="Bank transfers" onSubmit={onSave} onKeyDown={onEscape}>
        <div className="billing-details__part">
          {PAY_TO_FIELDS.map((field, at) => (
            <Field key={field} id={`${id}-${field}`} field={field} value={fields[field]} mistake={held.tried ? mistakes[field] : undefined} first={at === 0}
              onType={(value) => { change({ typed: { ...typed, [field]: value }, said: null }); }} />
          ))}
        </div>
        <p>{WHOSE}</p>
        <p className="billing-details__hint">If you leave this page before you save, the two numbers you typed are not kept.</p>
        {saidHere}
        <div className="venue-rule__actions">
          <button type="submit" className="venue-rule__primary" data-goes="save" aria-disabled={standsSo}>Save the bank details</button>
          <button type="button" className="venue-rule__quiet" onClick={() => {
            goes.current = "open";
            // A save that was never answered can still go through: that is said until it is known.
            change({ step: "closed", typed: {}, tried: false, said: lost === null ? null : MAY_STILL_STAND });
          }}>Cancel</button>
        </div>
      </form>
    </div>
  );
}

function Field({ id, field, value, mistake, first, onType }: {
  readonly id: string;
  readonly field: PayToField;
  readonly value: string;
  readonly mistake: string | undefined;
  readonly first: boolean;
  readonly onType: (value: string) => void;
}): ReactElement {
  const wrong = mistake !== undefined;
  return (
    <div className={field === "accountName" ? "billing-details__field billing-details__wide" : "billing-details__field"}>
      <label htmlFor={id}>{FIELD_NAMES[field]}</label>
      {/* The browser is not to remember any of them either. */}
      <input id={id} type="text" {...(field === "accountName" ? {} : { inputMode: "numeric" as const })} autoComplete="off" spellCheck={false} value={value}
        aria-invalid={wrong} aria-describedby={wrong ? `${id}-mistake ${id}-hint` : `${id}-hint`} data-goes={[first ? "form" : "", wrong ? "mistake" : ""].join(" ").trim()}
        onChange={(event) => { onType(event.target.value); }} />
      <p id={`${id}-hint`} className="billing-details__hint">{HINTS[field]}</p>
      {wrong && <p id={`${id}-mistake`} className="billing-details__mistake">{mistake}</p>}
    </div>
  );
}
