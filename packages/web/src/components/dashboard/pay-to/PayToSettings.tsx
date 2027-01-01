import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement } from "react";
import { useInRouterContext, useLocation } from "react-router-dom";
import { PAY_TO_FIELDS, type ClientPayTo, type VenuePayTo } from "@omnitwin/types";
import { getBillingDetails } from "../../../api/billing-details.js";
import { getPayTo, payToFromRefusal, savePayTo } from "../../../api/pay-to.js";
import { useLatestRequest } from "../../../hooks/use-latest-request.js";
import { READ_AGAIN_LIMIT_MS, readingIsOld, useReadInSight, useReadOnReturn } from "../../../hooks/use-read-on-return.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { routeNotThere } from "../../../lib/older-api.js";
import { useJustCame } from "../../../lib/press-settles.js";
import { useHashTarget } from "../../../lib/use-hash-target.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { useSecondTap } from "../../hallkeeper/second-tap.js";
import { AccountDigits } from "../../shared/AccountDigits.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { MAY_STILL_STAND, changedWords, lastSavedWords } from "../billing-details/billing-details-form.js";
import { amendWords, keepWords, recallWords, useDeskWords } from "../desk-words.js";
import { SavedOrYours } from "../SavedOrYours.js";
import { Account } from "./Account.js";
import { EarlierPayTo } from "./EarlierPayTo.js";
import {
  CHANGED_SINCE_BEGUN, FIELD_NAMES, FOLLOWED_NOT_READ, FOLLOWED_THE_SAME, HINTS, NOT_KNOWN, NOT_THERE, NUMBERS_NOT_FILLED_IN, NUMBERS_NOT_KEPT, WENT_THROUGH, WENT_THROUGH_TYPED_ON,
  changedFields, changedSinceWords, clientsToldWords, differsWords, emailsWords, payToRefusedWords, readFields, samePayTo, startOf, toldElsewhere, type PayToField, type PayToTyped,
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
// "Clients read this now" and "What stands now" are said of a reading that is
// true now. So they are read again as somebody comes back to the page, as they
// follow the notice of a change to it, as they are asked over an older one, as
// they close a form that was open over one, and by itself while the page is in
// sight and somebody is at it. The page says that it reads, but not of a reading
// that it makes by itself, and "When last read" where it could not, or did not.
//
// An open form or question is in the middle of something: what is typed stays,
// and a change that the page has read of since is told under it. Words begun over
// details that were changed since are saved over the revision they were begun
// from, so that such a save is refused and both accounts are shown. While a save
// is on its way nothing is read: its answer says what stands.
// ---------------------------------------------------------------------------

const PLACE = "bank-transfers";
const NO_DETAILS = { accountName: null, sortCode: null, accountNumber: null } as const;
const WHOSE = "Nothing here can tell whose account it is. Compare it with a bank statement.";
/** After these, what stands can be looked at again. */
const UNSETTLED: readonly string[] = [NOT_KNOWN, NOT_THERE, MAY_STILL_STAND];
/** News of nothing that went wrong. */
const NOTHING_WRONG: readonly string[] = [NUMBERS_NOT_KEPT, NUMBERS_NOT_FILLED_IN, WENT_THROUGH, WENT_THROUGH_TYPED_ON];
const TEST_VENUE = "This is a test venue and takes no money, so its clients are not shown these.";

type LoadState =
  | { readonly status: "loading" | "error" | "not there" }
  | { readonly status: "ready"; readonly standing: VenuePayTo };
/** What is known of the details that are shown: they stand now, they are being read again, or they stood when they were last read. */
type Known = "now" | "reading" | "last";
/** What came of following the notice of a change while a form or a question was open. */
type Followed = "reading" | "read" | "failed" | null;

export function PayToSettings({ venueId, canEdit }: { readonly venueId: string; readonly canEdit: boolean }): ReactElement | null {
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [known, setKnown] = useState<Known>("now");
  /** Nobody has been at the page for a while, so that it did not read either: "last" is then no failure. */
  const [left, setLeft] = useState(false);
  const [followed, setFollowed] = useState<Followed>(null);
  const [kept] = useDeskWords("payTo", venueId);
  /** A save sent before the person looked elsewhere is still on its way: what stands is read once it has ended. */
  const [waits, setWaits] = useState(kept?.sending === true);
  if (waits && kept?.sending !== true) setWaits(false);
  const reads = useLatestRequest();
  /** Whether somebody is in the middle of something, how often that has begun or ended, whether a save is on its way, and whether a reading was left out for it. */
  const [busy, turns, saving, leftOut] = [useRef(false), useRef(0), useRef(false), useRef(false)];
  /** Whether somebody waits for a reading. */
  const awaited = useRef(false);
  /** When the last answer was asked for. */
  const askedAtMs = useRef(0);

  /** What stands, as the API has just said it to what was asked then. */
  const take = useCallback((standing: VenuePayTo, askedAt: number): void => {
    askedAtMs.current = askedAt;
    setKnown("now");
    setLeft(false);
    setLoad({ status: "ready", standing });
  }, []);
  /** Reads what stands; null where that failed, or had no answer within the limit. One that comes later is still taken.
   *  `byItself`: nobody asked for it, so nothing is said of it until it has an answer, or none. */
  const look = useCallback(async (byItself = false): Promise<VenuePayTo | null> => {
    const isCurrent = reads.begin();
    if (!byItself) setKnown("reading");
    awaited.current = !byItself;
    const missed = (status: "error" | "not there"): void => {
      if (!isCurrent()) return;
      awaited.current = false;
      setKnown("last");
      setLeft(false);
      setLoad((now) => (now.status === "ready" ? now : { status }));
    };
    const askedAt = Date.now();
    const answer = await answeredWithin(getPayTo(venueId).then(
      (standing) => { if (isCurrent()) { awaited.current = false; take(standing, askedAt); } return standing; },
      (error: unknown) => { missed(routeNotThere(error) ? "not there" : "error"); return null; },
    ), READ_AGAIN_LIMIT_MS);
    if (!answer.answered) missed("error");
    return answer.answered ? answer.value : null;
  }, [reads, take, venueId]);
  const read = useCallback((): void => {
    setLoad({ status: "loading" });
    void look();
  }, [look]);
  useEffect(() => { if (!waits) read(); }, [read, waits]);
  const readAgain = useCallback((): void => {
    if (saving.current) leftOut.current = true;
    else void look();
  }, [leftOut, look, saving]);
  useReadOnReturn(readAgain, load.status === "ready");
  const readByItself = useCallback((): void => {
    if (!saving.current && !awaited.current) void look(true);
  }, [awaited, look, saving]);
  const onLeft = useCallback((): void => {
    if (saving.current || awaited.current || known !== "now") return;
    setKnown("last");
    setLeft(true);
  }, [awaited, known, saving]);
  useReadInSight(readByItself, load.status === "ready", onLeft);
  /** As they are asked about: what the question says of them is to be true now. */
  const freshen = useCallback((): void => {
    if (!awaited.current && (known !== "now" || readingIsOld(askedAtMs.current))) void look();
  }, [awaited, known, look]);
  /** The notice of a change was followed to this very page: under an open form it is only told. */
  const follow = useCallback((): void => {
    if (!busy.current) { void look(); return; }
    turns.current += 1;
    const turn = turns.current;
    setFollowed("reading");
    void look().then((found) => { if (turn === turns.current) setFollowed(found === null ? "failed" : "read"); });
  }, [busy, look, turns]);
  /** Told by the desk as somebody begins and as they are done: what was read before that may not stand any more. */
  const onBusy = useCallback((now: boolean, isSaving: boolean): void => {
    saving.current = isSaving;
    if (busy.current === now) return;
    busy.current = now;
    turns.current += 1;
    setFollowed(null);
    if (now) return;
    if (!awaited.current && (leftOut.current || readingIsOld(askedAtMs.current))) void look();
    leftOut.current = false;
  }, [awaited, busy, leftOut, look, saving, turns]);
  /** What a save was answered with. A reading that was begun before it takes nothing of it back. */
  const onFound = useCallback((standing: VenuePayTo): void => { reads.invalidate(); take(standing, Date.now()); }, [reads, take]);
  const linked = useInRouterContext();
  const tryAgain = (): void => { titleRef.current?.focus(); void look(); };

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
          {linked && <ArriveHere onAgain={follow} />}
          {canEdit ? (
            <>
              <PayToDesk venueId={venueId} standing={load.standing} known={known} left={left} followed={followed} look={look} freshen={freshen} onFound={onFound} onBusy={onBusy} onTryAgain={tryAgain} />
              {load.standing.revision > 1 && <EarlierPayTo venueId={venueId} revision={load.standing.revision} />}
            </>
          ) : (
            <>
              <Standing standing={load.standing} known={known} />
              {known === "last" && !left && <NotReadAgain onTryAgain={tryAgain} />}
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

/** What clients read, and no more of it than is known. */
function Standing({ standing, known }: { readonly standing: VenuePayTo; readonly known: Known }): ReactElement {
  const { payTo, revision, testVenue } = standing;
  const emails = emailsWords(standing.emails);
  return (
    <div className="venue-rule__standing" data-testid="pay-to-standing">
      {known === "reading" ? <p className="pay-to__heading"><ActivityStatus>Reading the bank details again…</ActivityStatus></p>
        : (payTo !== null || known === "last") && <p className="pay-to__heading">{known === "last" ? "When last read:" : testVenue ? "On record:" : "Clients read this now:"}</p>}
      {payTo === null ? (known === "now"
        ? <p>{revision === 0 ? "No bank details are given yet, so clients read none." : "The bank details were taken away. Clients read none now."}</p>
        : <p>{revision === 0 ? "No bank details were given." : "The bank details were taken away."}</p>
      ) : (
        <dl className="billing-details__facts">
          <div><dt>{FIELD_NAMES.accountName}</dt><dd>{payTo.accountName}</dd></div>
          <div><dt>{FIELD_NAMES.sortCode}</dt><dd><AccountDigits of="sortCode" digits={payTo.sortCode} /></dd></div>
          <div><dt>{FIELD_NAMES.accountNumber}</dt><dd><AccountDigits of="accountNumber" digits={payTo.accountNumber} /></dd></div>
        </dl>
      )}
      {testVenue && <p>{TEST_VENUE}</p>}
      {revision > 0 && <p className="venue-rule__by">{lastSavedWords(standing)}</p>}
      {emails !== null && <p role="status">{emails}</p>}
    </div>
  );
}

/** Under what was read before: a later reading failed. */
function NotReadAgain({ onTryAgain }: { readonly onTryAgain: () => void }): ReactElement {
  return (
    <div className="venue-rule__failed">
      <p role="alert">The bank details could not be read again just now.</p>
      <button type="button" className="venue-rule__quiet" onClick={onTryAgain}>Try again</button>
    </div>
  );
}

/** A change as it is asked about. */
interface Asked {
  /** The account it is to be; null to take the details away. */
  readonly mine: ClientPayTo | null;
  /** What stood as the question was asked, and is shown in it. */
  readonly over: VenuePayTo;
  /** The revision it is saved over: the one that the words typed were begun from. */
  readonly revision: number;
}

interface Held {
  readonly step: "closed" | "form" | "question" | "clash";
  /** What stood as the words typed were begun; null where there are none. */
  readonly begun: VenuePayTo | null;
  readonly typed: PayToTyped;
  /** Save was pressed with a mistake in it: from then on each is said at its field. */
  readonly tried: boolean;
  /** What the question, or the choice after a colleague's change, is about. */
  readonly asked: Asked | null;
  readonly sending: boolean;
  /** The newest revision that was known as the save was sent. What is read beyond that meanwhile may be that very save. */
  readonly sentAt: number | null;
  /** What was sent over that revision and never answered: it may be stored, or come to be. */
  readonly lost: { readonly payTo: ClientPayTo | null; readonly revision: number } | null;
  readonly said: string | null;
}
const CLOSED: Held = { step: "closed", begun: null, typed: {}, tried: false, asked: null, sending: false, sentAt: null, lost: null, said: null };

function PayToDesk({ venueId, standing, known, left, followed, look, freshen, onFound, onBusy, onTryAgain }: {
  readonly venueId: string;
  /** The newest that is known to have stood. */
  readonly standing: VenuePayTo;
  readonly known: Known;
  readonly left: boolean;
  readonly followed: Followed;
  readonly look: () => Promise<VenuePayTo | null>;
  readonly freshen: () => void;
  readonly onFound: (standing: VenuePayTo) => void;
  readonly onBusy: (busy: boolean, saving: boolean) => void;
  readonly onTryAgain: () => void;
}): ReactElement {
  const id = useId();
  const person = useAuthStore((state) => state.user?.id ?? "");
  const addToast = useToastStore((state) => state.addToast);
  const [held, setHeld] = useState<Held>(() => {
    const kept = recallWords(person, "payTo", venueId);
    // Nothing typed: what is left of details that were to be taken away.
    if (kept === null || (kept.accountName === null && !kept.numbers)) return CLOSED;
    const since = kept.begun !== standing.revision;
    return {
      ...CLOSED, step: "form", begun: { ...standing, revision: kept.begun }, said: kept.numbers ? NUMBERS_NOT_KEPT : since ? NUMBERS_NOT_FILLED_IN : null,
      // Never the numbers that stand beside a name that was typed for others.
      typed: { ...(kept.accountName === null ? {} : { accountName: kept.accountName }), ...(kept.numbers || since ? { sortCode: "", accountNumber: "" } : {}) },
    };
  });
  const { step, begun, typed, asked, sending, lost, said } = held;
  const [legalName, setLegalName] = useState<string | null>(null);
  const change = (part: Partial<Held>): void => { setHeld((now) => ({ ...now, ...part })); };
  const occupied = step !== "closed" || sending;
  useLayoutEffect(() => { onBusy(occupied, sending); }, [occupied, onBusy, sending]);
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

  /** What the fields start from, and are saved over. */
  const from = begun ?? standing;
  const bare = from.payTo === null;
  const opened = step === "form";
  useEffect(() => {
    if (!opened || !bare) return undefined;
    let current = true;
    // Without them the field starts empty: they are only a start.
    getBillingDetails(venueId).then((details) => { if (current) setLegalName(details.legalName); }, () => undefined);
    return () => { current = false; };
  }, [opened, bare, venueId]);

  const start = startOf(from.payTo, legalName);
  const changed = changedFields(typed, start);
  const nameKept = changed.includes("accountName") ? typed.accountName ?? null : null;
  const numbersTyped = changed.some((field) => field !== "accountName");
  useEffect(() => {
    keepWords(person, "payTo", venueId, sending || nameKept !== null || numbersTyped ? { accountName: nameKept, numbers: numbersTyped, begun: from.revision, sending } : null);
  }, [from.revision, nameKept, numbersTyped, person, sending, venueId]);

  const fields = { ...start, ...typed };
  const { payTo: whole, mistakes } = readFields(fields);
  const standsSo = whole !== null && samePayTo(whole, from.payTo);
  if (step === "closed" && !sending) {
    // Once the count has moved on, nothing sent over the older one can still be stored.
    if (lost !== null && standing.revision > lost.revision) change({ lost: null, said: null });
    // Words that say what stands already, or nothing of their own, are nobody's changes any more.
    else if (begun !== null && (changed.length === 0 || (whole !== null && samePayTo(whole, standing.payTo)))) change({ begun: null, typed: {} });
  }
  if (step === "form" && lost !== null && standing.revision > lost.revision) {
    // The page has read since what became of it. Stored, it is nobody else's change, and what is typed goes on from there; the form stays as it is under the hands.
    if (samePayTo(standing.payTo, lost.payTo)) change({ lost: null, begun: standing, ...(samePayTo(whole, lost.payTo) ? { typed: {}, said: WENT_THROUGH } : { said: WENT_THROUGH_TYPED_ON }) });
    else change({ lost: null, said: said !== null && UNSETTLED.includes(said) ? null : said });
  }

  /** What became of a save over `revision`, from what stands: in the API's answer that it is saved or refused, or, that being lost, as read again (null where that failed too). */
  const meet = (found: VenuePayTo | null, { mine: sent, revision }: Pick<Asked, "mine" | "revision">, answer: "saved" | "refused" | "lost" = "lost"): void => {
    if (found !== null && answer !== "lost") onFound(found);
    const told = (words: string, part: Partial<Held>): void => {
      change({ ...part, said: words, sending: false });
      if (here.current) return;
      amendWords(person, "payTo", venueId, (now) => ({ ...now, sending: false }));
      addToast(toldElsewhere(words, sent), "error", { person, stay: true });
    };
    if (found !== null && (answer === "saved" || samePayTo(found.payTo, sent))) {
      goes.current = "open";
      change(CLOSED);
      if (!here.current) keepWords(person, "payTo", venueId, null);
      addToast(sent === null ? "The bank details are taken away" : "The bank details are saved", "success", here.current ? undefined : { person, stay: false });
      return;
    }
    if (found !== null && found.revision !== revision) {
      // One account or the other: what was typed is offered whole, never field by field.
      told(changedWords(found, answer === "lost", Date.now(), "bank details"), {
        step: "clash", asked: { mine: sent, over: found, revision: found.revision }, begun: sent === null ? null : found, typed: sent === null ? {} : startOf(sent, null), lost: null,
      });
      return;
    }
    const back = step === "closed" || sent === null ? "closed" : "form";
    goes.current = back === "closed" ? "open" : "save";
    told(found === null ? NOT_KNOWN : back === "closed" ? MAY_STILL_STAND : NOT_THERE, { step: back, asked: null, lost: { payTo: sent, revision } });
  };

  const send = async (what: Asked): Promise<void> => {
    if (sending) return;
    const { mine: sent, revision } = what;
    change({ sending: true, sentAt: standing.revision, said: null });
    try {
      meet(await savePayTo(venueId, { ...(sent ?? NO_DETAILS), revision }), what, "saved");
    } catch (error: unknown) {
      const stands = payToFromRefusal(error);
      if (stands !== null) meet(stands, what, "refused");
      else if (saveMayHaveLanded(error)) meet(await look(), what);
      else {
        const words = payToRefusedWords(error, sent);
        goes.current = sent === null ? "away" : "save";
        change({ step: sent === null ? "closed" : "form", asked: null, sending: false, said: words });
        if (!here.current) {
          amendWords(person, "payTo", venueId, (now) => ({ ...now, sending: false }));
          addToast(toldElsewhere(words, sent), "error", { person, stay: true });
        }
      }
    }
  };
  const looking = known === "reading";
  const lookAgain = async (sent: NonNullable<Held["lost"]>): Promise<void> => {
    if (!looking) meet(await look(), { mine: sent.payTo, revision: sent.revision });
  };
  /** That nobody can tell holds until the next reading: that one has what stood then, and a save may still go through. */
  const words = step === "closed" && lost !== null && (said === null || (said === NOT_KNOWN && known === "now")) ? MAY_STILL_STAND : said;
  /** Closed, the details above say that they are being read. */
  const spins = looking && step !== "closed";
  const saidHere = words !== null && (
    <div className="pay-to__said">
      <p className={NOTHING_WRONG.includes(words) ? "venue-rule__notice" : "billing-details__mistake"} role={NOTHING_WRONG.includes(words) ? "status" : "alert"}>{words}</p>
      {lost !== null && UNSETTLED.includes(words) && (
        <button type="button" className="venue-rule__quiet" aria-disabled={looking} aria-busy={spins} onClick={() => { void lookAgain(lost); }}>
          {spins && <ActivityIndicator size={16} />}
          {spins ? "Looking…" : "Look again"}
        </button>
      )}
    </div>
  );
  const changedSince = standing.revision > (asked?.revision ?? from.revision) && !(sending && held.sentAt !== null && standing.revision > held.sentAt);
  const since = changedSince ? changedSinceWords(standing, Date.now())
    : followed === "failed" ? FOLLOWED_NOT_READ : followed === "read" ? FOLLOWED_THE_SAME : null;
  /** Under everything that is open, so that nothing in it moves. */
  const toldHere = (
    <div className="pay-to__since" data-testid="pay-to-since">
      {followed === "reading" ? <ActivityStatus>Reading the bank details again…</ActivityStatus> : since !== null && <p className="venue-rule__notice" role="status">{since}</p>}
    </div>
  );

  /** What a question can say of the account that it is asked over. While a save is on its way nothing is read, so nobody can say that anything stands now. */
  const over = asked !== null && standing.revision !== asked.over.revision ? "before" : known === "now" && !sending ? "now" : "last";
  // The line that says it stands above the buttons and can move them: a tap that was on its way to one is not a press on the other.
  const { moved, around } = useSecondTap();
  const toldOver = useRef(over);
  useLayoutEffect(() => {
    if (toldOver.current === over) return;
    toldOver.current = over;
    moved();
  }, [moved, over]);

  if (step === "clash" && asked !== null) {
    const inWords = (payTo: ClientPayTo | null): ReactElement => (payTo === null ? <>No bank details</> : <Account of={payTo} />);
    return (
      <div ref={deskRef} className="billing-details__desk">
        <SavedOrYours words={`${said ?? ""} Choose which are to stand.`} fields={[{ field: "payTo", label: "Bank details", saved: inWords(asked.over.payTo), yours: inWords(asked.mine) }]}
          onChoose={(_field, choice) => {
            goes.current = choice === "saved" ? "open" : "question";
            if (choice !== "saved") freshen();
            // Keeping one's own is a change like any other, so it is asked about like one.
            change(choice === "saved" ? CLOSED : { step: "question", said: null });
          }} />
        {toldHere}
      </div>
    );
  }
  if (step === "question" && asked !== null) {
    const { mine, over: stands } = asked;
    const stood = { before: "What stood before is", now: "What stands now is", last: "When last read it was" }[over];
    const back = (): void => {
      goes.current = mine === null ? "away" : "save";
      change({ step: mine === null ? "closed" : "form", asked: null });
    };
    return (
      <div ref={deskRef} className="billing-details__desk" {...around}>
        <div className="venue-rule__panel" data-register="forest" role="group" aria-labelledby={`${id}-asks`} aria-describedby={`${id}-more`} tabIndex={-1} data-goes="question" data-testid="pay-to-question"
          onKeyDown={(event) => { if (event.key === "Escape" && !sending) { event.preventDefault(); back(); } }}>
          <p id={`${id}-asks`} className="pay-to__asks">
            {mine !== null ? (stands.testVenue ? <><strong><Account of={mine} /></strong> will be on record here from now on.</> : <>Clients will be told to pay into <strong><Account of={mine} /></strong> from now on.</>)
              : stands.payTo === null ? "There will be no bank details here from now on."
              : stands.testVenue ? <><strong><Account of={stands.payTo} /></strong> will not be on record here from now on.</>
              : <>Clients will not be told to pay into <strong><Account of={stands.payTo} /></strong> any more. They will read no bank details.</>}
          </p>
          <div id={`${id}-more`} className="pay-to__more">
            <p data-testid="pay-to-over">
              {stands.payTo === null ? over === "now" ? "No bank details stand now." : "There were none when they were last read."
                : mine === null ? { before: "That account stood there before.", now: "That account stands there now.", last: "That account stood there when last read." }[over]
                : <>{stood} <Account of={stands.payTo} />. {differsWords(mine, stands.payTo)}</>}
            </p>
            <p>{stands.testVenue ? TEST_VENUE : clientsToldWords(mine, stands.payTo, stands.revision > 0)}</p>
            <p>The venue&rsquo;s administrators and managers are told of the change{stands.testVenue ? "" : ", here and by email"}.</p>
            {mine !== null && <p className="billing-details__hint">{WHOSE}</p>}
          </div>
          <div className="venue-rule__actions">
            {/* It comes where Save was: the second tap of that press is not a yes. */}
            <button type="button" className="venue-rule__primary" aria-disabled={sending} aria-busy={sending} onClick={(event) => { if (!justCame(event.timeStamp)) void send(asked); }}>
              {sending && <ActivityIndicator size={16} />}
              {sending ? (mine === null ? "Taking them away…" : "Saving the bank details…") : mine === null ? "Yes, take them away" : "Yes, use this account"}
            </button>
            <button type="button" className="venue-rule__quiet" disabled={sending} onClick={back}>{mine === null ? "Leave them as they are" : "Go on with the changes"}</button>
          </div>
        </div>
        {toldHere}
      </div>
    );
  }
  if (step === "closed") {
    return (
      <div ref={deskRef} className="billing-details__desk">
        <Standing standing={standing} known={lost !== null && known === "now" ? "last" : known} />
        {saidHere}
        {known === "last" && !left && lost === null && <NotReadAgain onTryAgain={onTryAgain} />}
        {begun !== null && <p className="venue-rule__notice" role="status">{standing.revision > begun.revision ? CHANGED_SINCE_BEGUN : "Your changes are still here, not saved yet."}</p>}
        <div className="venue-rule__actions">
          <button type="button" className="venue-rule__primary" data-goes="open" onClick={() => { goes.current = "form"; change({ step: "form", begun: from, said: null }); }}>
            {begun !== null ? "Go on with the changes" : standing.payTo === null ? "Give the bank details" : "Change the bank details"}
          </button>
          {standing.payTo !== null && (
            <button type="button" className="venue-rule__quiet" data-goes="away"
              onClick={() => { goes.current = "question"; freshen(); change({ step: "question", asked: { mine: null, over: standing, revision: standing.revision }, said: null }); }}>Take them away</button>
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
    freshen();
    change({ step: "question", asked: { mine: whole, over: standing, revision: from.revision }, said: null });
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
            // A save that was never answered can still go through: the closed section says that until it is known.
            change({ step: "closed", begun: null, typed: {}, tried: false, said: null });
          }}>Cancel</button>
        </div>
      </form>
      {toldHere}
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
        aria-invalid={wrong} aria-describedby={wrong ? `${id}-mistake` : `${id}-hint`} data-goes={[first ? "form" : "", wrong ? "mistake" : ""].join(" ").trim()}
        onChange={(event) => { onType(event.target.value); }} />
      {/* A refusal says what the hint does, and stands in its place. */}
      {wrong ? <p id={`${id}-mistake`} className="billing-details__mistake">{mistake}</p> : <p id={`${id}-hint`} className="billing-details__hint">{HINTS[field]}</p>}
    </div>
  );
}
