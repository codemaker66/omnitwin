import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement } from "react";
import { ENQUIRY_OCCASION_KEYS, VAT_TREATMENTS, occasionLabel, type VenueBillingDetails } from "@omnitwin/types";
import { billingDetailsFromRefusal, getBillingDetails, saveBillingDetails } from "../../../api/billing-details.js";
import { useLatestRequest } from "../../../hooks/use-latest-request.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { UPDATING_WORDS, routeNotThere } from "../../../lib/older-api.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { amendWords, keepWords, recallWords, useDeskWords } from "../desk-words.js";
import { SavedOrYours } from "../SavedOrYours.js";
import {
  FIELD_NAMES, MAY_STILL_STAND, NOT_KNOWN, PAPER_FIELDS, SETTERS, basisHint, draftOf, fieldWords, isBillingUnsaved, lastSavedWords, meetDetails, mistakesOf,
  refusedWords, restingWords, saveName, saveOf, savingDoes, settleField, treatmentName, typeIn, vatDay, vatFacts,
  type BillingDraft, type BillingFact, type BillingWords, type PaperField,
} from "./billing-details-form.js";
import "../venue-rule/VenueRule.css";
import "./BillingDetailsSettings.css";

// ---------------------------------------------------------------------------
// Who the venue is on paper, and how its prices stand with VAT (T-1162). The
// venue's administrators and managers write it down; whoever writes its quotes
// reads it. It is read first and opened by a press, as the venue's rules are.
// What an answer means for a price is said before the press, and a press that
// changes that is named for it. What a client pays is said only as it is today:
// the figures on the quote. What was typed is the person's until it is saved or
// let go, a colleague's newer answers are never written over unseen, and a save
// whose answer never came is looked for before anything is said of it.
// ---------------------------------------------------------------------------

const HINTS: Readonly<Record<PaperField, string>> = {
  legalName: "A company's full registered name, or the owner's own name with the business name.",
  billingAddress: "Line by line, as it is to stand on paper.",
  companyNumber: "Leave empty if there is none.",
  billContact: "An email address or a phone number.",
};
const REGISTERED = [
  { value: "yes", words: "Yes", hint: null },
  { value: "no", words: "No", hint: null },
  { value: "later", words: "Not answered yet", hint: "Nothing is kept about VAT until somebody answers. Choose this too while the venue waits for its number." },
] as const;
const WRITTEN = [{ value: "included", words: "Include VAT" }, { value: "added", words: "Are before VAT" }] as const;

/** How long the typing has paused before what a save does is said aloud. */
const SAID_AFTER_MS = 1_000;

type LoadState =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly updating: boolean }
  | { readonly status: "ready"; readonly details: VenueBillingDetails };

export function BillingDetailsSettings({ venueId, canEdit }: { readonly venueId: string; readonly canEdit: boolean }): ReactElement {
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
    getBillingDetails(venueId).then(
      (details) => {
        if (!isCurrent()) return;
        const kept = recallWords(person, "onPaper", venueId);
        if (canEdit) keepWords(person, "onPaper", venueId, kept === null ? restingWords(details) : meetDetails(kept, details, Date.now()));
        setLoad({ status: "ready", details });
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
    <section className="venue-rule billing-details" data-register="ivory" aria-labelledby={titleId} data-testid="billing-details-settings">
      <header className="venue-rule__head">
        <h3 id={titleId} ref={titleRef} tabIndex={-1}>Billing details and VAT</h3>
        <p>Who the venue is on paper, and how its prices stand with VAT. Colleagues who write quotes can read this; hallkeepers and clients cannot.</p>
      </header>
      {load.status === "loading" && <ActivityStatus>Reading the venue&rsquo;s billing details…</ActivityStatus>}
      {load.status === "error" && (
        <div className="venue-rule__failed">
          <p role="alert">The venue&rsquo;s billing details could not be read.{load.updating && ` ${UPDATING_WORDS}`}</p>
          <button type="button" className="venue-rule__quiet" onClick={readAgain}>Try again</button>
        </div>
      )}
      {load.status === "ready" && (canEdit
        ? <BillingDesk venueId={venueId} person={person} read={load.details} letGo={letGo} onUnsure={(revision) => { setLetGo(revision); readAgain(); }} />
        : (
          <>
            <Standing details={load.details} />
            <p className="venue-rule__by">{SETTERS}.</p>
          </>
        ))}
    </section>
  );
}

/** The details as they stand, to be read. */
function Standing({ details }: { readonly details: VenueBillingDetails }): ReactElement {
  const day = vatDay(Date.now());
  const facts: readonly BillingFact[] = [...PAPER_FIELDS.map((field) => ({ name: FIELD_NAMES[field], words: fieldWords(draftOf(details), field, day) })), ...vatFacts(details, day)];
  return (
    <div className="venue-rule__standing" data-testid="billing-details-standing">
      {details.revision > 0 && (
        <dl className="billing-details__facts">
          {facts.map(({ name, words, note }) => <div key={name}><dt>{name}</dt><dd>{words}{note !== undefined && <p className="billing-details__note">{note}</p>}</dd></div>)}
        </dl>
      )}
      <p className={details.revision > 0 ? "venue-rule__by" : undefined}>{lastSavedWords(details)}</p>
    </div>
  );
}

function BillingDesk({ venueId, person, read, letGo, onUnsure }: {
  readonly venueId: string;
  readonly person: string;
  /** The details as this page read them, for a form whose words were let go at Sign Out. */
  readonly read: VenueBillingDetails;
  readonly letGo: number | null;
  /** A save begun from this revision was let go, and nobody knows what became of it. */
  readonly onUnsure: (revision: number) => void;
}): ReactElement {
  const [kept] = useDeskWords("onPaper", venueId);
  const held = kept ?? restingWords(read);
  const { typed, from, asked, sending } = held;
  const addToast = useToastStore((state) => state.addToast);
  /** Presses of Save with a mistake in the form: from the first one on, each is said at its field. */
  const [tries, setTries] = useState(0);
  const deskRef = useRef<HTMLDivElement>(null);
  /** Where the keyboard goes once what it stood on has gone. */
  const goes = useRef<"open" | "form" | "save" | "mistake" | null>(null);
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
  const change = (next: BillingWords): void => { keepWords(person, "onPaper", venueId, next); };
  const close = (next: BillingWords): void => {
    goes.current = "open";
    setTries(0);
    change({ ...next, open: false });
  };

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (sending || asked.length > 0 || !isBillingUnsaved(held) || recallWords(person, "onPaper", venueId)?.sending === true) return;
    const sent = saveOf(typed, from.revision);
    if (sent === null) {
      goes.current = "mistake";
      setTries((count) => count + 1);
      return;
    }
    change({ ...held, sending: true, said: null });
    /** The save has ended. Words let go at Sign Out meanwhile stay gone, and what became of it is told all the same. */
    const end = (next: (now: BillingWords) => BillingWords): void => {
      const ended = next({ ...held, sending: false, said: null });
      const stands = !isBillingUnsaved(ended);
      if (stands && here.current) {
        goes.current = "open";
        setTries(0);
      }
      // Words begun afresh since Sign Out are not this save's to change.
      amendWords(person, "onPaper", venueId, (now) => (now.sending ? ended : now));
      if (stands) {
        if (here.current) addToast("The billing details are saved", "success");
        else addToast("The billing details are saved", "success", { person, stay: false });
      } else if (!here.current && ended.said !== null) {
        // Beside the form while it is on screen; in a notice that stays once it has gone.
        addToast(`The venue's billing details: ${ended.said}`, "error", { person, stay: true });
      }
    };
    try {
      const saved = await saveBillingDetails(venueId, sent);
      end(() => restingWords(saved));
    } catch (error: unknown) {
      const stands = billingDetailsFromRefusal(error);
      if (stands !== null) end((now) => meetDetails(now, stands, Date.now(), true));
      else if (saveMayHaveLanded(error)) {
        const found = await getBillingDetails(venueId).catch(() => null);
        end((now) => {
          const lost = { ...now, unanswered: [...now.unanswered, typed] };
          return found === null ? { ...lost, said: NOT_KNOWN } : meetDetails(lost, found, Date.now());
        });
      } else end((now) => ({ ...now, said: refusedWords(error) }));
    }
  };

  if (!held.open) {
    const left = isBillingUnsaved(held);
    return (
      <div ref={deskRef} className="billing-details__desk">
        <Standing details={from} />
        {letGo === from.revision && <p className="venue-rule__by">{MAY_STILL_STAND}</p>}
        {left && <p className="venue-rule__notice" role="status">Your changes are still here, not saved yet.</p>}
        <div className="venue-rule__actions">
          <button type="button" className="venue-rule__primary" data-goes="open" onClick={() => { goes.current = "form"; change({ ...held, open: true }); }}>
            {left ? "Go on with the changes" : from.revision === 0 ? "Write down the billing details" : "Change the billing details"}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div ref={deskRef} className="billing-details__desk">
      <BillingForm held={held} tried={tries > 0}
        onType={(part) => { change(typeIn(held, part)); }}
        onSettle={(field, choice) => {
          const settled = settleField(held, field, choice);
          if (settled.asked.length === 0) goes.current = settled.open ? "save" : "open";
          change(settled);
        }}
        onSave={(event) => { void save(event); }}
        onLeave={() => { close(isBillingUnsaved(held) ? held : restingWords(from)); }}
        onCancel={() => {
          // A save that was never answered may stand by now: what is shown next is read first.
          const unsure = held.unanswered.length > 0;
          close(restingWords(from));
          if (unsure) onUnsure(from.revision);
        }} />
    </div>
  );
}

function BillingForm({ held, tried, onType, onSettle, onSave, onLeave, onCancel }: {
  readonly held: BillingWords;
  readonly tried: boolean;
  readonly onType: (part: Partial<BillingDraft>) => void;
  readonly onSettle: (field: BillingWords["asked"][number], choice: "saved" | "yours") => void;
  readonly onSave: (event: FormEvent) => void;
  /** Escape: the form closes and keeps what was typed. */
  readonly onLeave: () => void;
  readonly onCancel: () => void;
}): ReactElement {
  const id = useId();
  const { typed, from, asked, sending, said } = held;
  const day = vatDay(Date.now());
  const does = savingDoes(typed, from, day);
  const mistakes = tried ? mistakesOf(typed) : {};
  const waits = sending || asked.length > 0 || !isBillingUnsaved(held);
  const onEscape = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || sending) return;
    event.preventDefault();
    onLeave();
  };

  return (
    <form className="billing-details__form" noValidate aria-label="Billing details and VAT" onSubmit={onSave} onKeyDown={onEscape}>
      {/* Held still while they are on their way: what was sent is what the form shows. */}
      <fieldset className="billing-details__part" disabled={sending}>
        <legend>On paper</legend>
        {PAPER_FIELDS.map((field, index) => (
          <TextField key={field} id={`${id}-${field}`} label={FIELD_NAMES[field]} hint={HINTS[field]} value={typed[field]} mistake={mistakes[field]}
            lines={field === "billingAddress" ? 4 : 1} goes={index === 0 ? "form" : undefined} onType={(value) => { onType({ [field]: value }); }} />
        ))}
      </fieldset>
      <fieldset className="billing-details__part" disabled={sending}>
        <legend>VAT</legend>
        <fieldset className="venue-rule__choices billing-details__wide">
          <legend>Is the venue registered for VAT?</legend>
          {REGISTERED.map(({ value, words, hint }) => (
            <Choice key={value} type="radio" name={`${id}-registered`} words={words} hint={hint} checked={typed.registered === value} onPick={() => { onType({ registered: value }); }} />
          ))}
        </fieldset>
        {typed.registered === "yes" && (
          <>
            <TextField id={`${id}-number`} label="VAT number" hint="GB and nine digits, sometimes twelve. Only the way it is written is checked here." value={typed.vatNumber}
              mistake={mistakes.vatNumber} lines={1} onType={(vatNumber) => { onType({ vatNumber }); }} />
            <fieldset className="venue-rule__choices billing-details__wide">
              <legend>The prices on your price list and in your quotes</legend>
              {WRITTEN.map(({ value, words }, index) => (
                <Choice key={value} type="radio" name={`${id}-basis`} words={words} hint={basisHint(value, day)} checked={typed.basis === value}
                  mistakeId={index === 0 && mistakes.basis !== undefined ? `${id}-basis-mistake` : undefined} onPick={() => { onType({ basis: value }); }} />
              ))}
              <Mistake id={`${id}-basis-mistake`} words={mistakes.basis} />
            </fieldset>
            <fieldset className="venue-rule__choices billing-details__wide" aria-describedby={`${id}-usual-hint`}>
              <legend>Usual VAT</legend>
              <p id={`${id}-usual-hint`} className="billing-details__hint">For every price and line that does not say otherwise.</p>
              <div className="billing-details__row">
                {VAT_TREATMENTS.map((usual, index) => (
                  <Choice key={usual} type="radio" name={`${id}-usual`} words={treatmentName(usual, day)} checked={typed.usual === usual}
                    mistakeId={index === 0 && mistakes.usual !== undefined ? `${id}-usual-mistake` : undefined} onPick={() => { onType({ usual }); }} />
                ))}
              </div>
              <Mistake id={`${id}-usual-mistake`} words={mistakes.usual} />
            </fieldset>
            <fieldset className="venue-rule__choices billing-details__wide" aria-describedby={`${id}-occasions-hint`}>
              <legend>Everything at {treatmentName("standard", day)} for</legend>
              <p id={`${id}-occasions-hint`} className="billing-details__hint">
                Occasions where every item is at {treatmentName("standard", day)}, whatever it would be by itself. Ask your accountant which. None is chosen to begin with.
              </p>
              <div className="billing-details__row">
                {ENQUIRY_OCCASION_KEYS.map((key) => (
                  <Choice key={key} type="checkbox" name={`${id}-occasions`} words={occasionLabel(key) ?? key} checked={typed.occasions.includes(key)}
                    onPick={() => { onType({ occasions: typed.occasions.includes(key) ? typed.occasions.filter((one) => one !== key) : [...typed.occasions, key] }); }} />
                ))}
              </div>
            </fieldset>
          </>
        )}
      </fieldset>

      {asked.length > 0 && (
        <SavedOrYours words={said ?? ""} onChoose={onSettle}
          fields={asked.map((field) => ({ field, label: FIELD_NAMES[field], saved: fieldWords(draftOf(from), field, day), yours: fieldWords(typed, field, day) }))} />
      )}

      <div className="venue-rule__panel" data-register="forest" role="group" aria-labelledby={`${id}-when`}>
        <div id={`${id}-does`} className="billing-details__does" data-testid="billing-details-does">
          <h4 id={`${id}-when`}>When you save</h4>
          {does.map((words) => <p key={words}><Sums words={words} /></p>)}
        </div>
        <SaidAloud words={does.join(" ")} />
        {said !== null && asked.length === 0 && <p className="billing-details__mistake" role="alert">{said}</p>}
        <div className="venue-rule__actions">
          {/* Never switched off: the keyboard stays on it while the save is on its way. */}
          <button type="submit" className="venue-rule__primary" data-goes="save" aria-disabled={waits} aria-busy={sending} aria-describedby={`${id}-does`} data-testid="billing-details-save">
            {sending && <ActivityIndicator size={16} />}
            {sending ? "Saving the billing details…" : saveName(typed, from, day)}
          </button>
          <button type="button" className="venue-rule__quiet" disabled={sending} onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </form>
  );
}

/** A sentence with its sums set in copper: they are what the answer decides. */
function Sums({ words }: { readonly words: string }): ReactElement {
  return <>{words.split(/(£[\d,]+\.\d{2})/u).map((part, index) => (index % 2 === 1 ? <b key={`${String(index)}-${part}`}>{part}</b> : part))}</>;
}

/** What a save does, for whoever hears the page. Every letter can change it, so it is said once the typing has paused. */
function SaidAloud({ words }: { readonly words: string }): ReactElement {
  const [aloud, setAloud] = useState("");
  const first = useRef(words);
  useEffect(() => {
    if (first.current === words) return undefined;
    first.current = "";
    const pause = window.setTimeout(() => { setAloud(words); }, SAID_AFTER_MS);
    return () => { window.clearTimeout(pause); };
  }, [words]);
  return <span className="venue-rule__spoken" aria-live="polite">{aloud}</span>;
}

function Mistake({ id, words }: { readonly id: string; readonly words: string | undefined }): ReactElement | null {
  return words === undefined ? null : <p id={id} className="billing-details__mistake">{words}</p>;
}

function TextField({ id, label, hint, value, mistake, lines, goes, onType }: {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly value: string;
  readonly mistake: string | undefined;
  readonly lines: number;
  readonly goes?: "form" | undefined;
  readonly onType: (value: string) => void;
}): ReactElement {
  const wrong = mistake !== undefined;
  const box = {
    id, value, "aria-invalid": wrong, "aria-describedby": wrong ? `${id}-mistake ${id}-hint` : `${id}-hint`, autoComplete: "off", spellCheck: false,
    "data-goes": [goes, wrong ? "mistake" : undefined].filter((one) => one !== undefined).join(" "),
  };
  return (
    <div className={lines > 1 ? "billing-details__field billing-details__wide" : "billing-details__field"}>
      <label htmlFor={id}>{label}</label>
      {lines > 1
        ? <textarea {...box} rows={lines} onChange={(event) => { onType(event.target.value); }} />
        : <input {...box} type="text" onChange={(event) => { onType(event.target.value); }} />}
      <p id={`${id}-hint`} className="billing-details__hint">{hint}</p>
      <Mistake id={`${id}-mistake`} words={mistake} />
    </div>
  );
}

function Choice({ type, name, words, hint = null, checked, mistakeId, onPick }: {
  readonly type: "radio" | "checkbox";
  readonly name: string;
  readonly words: string;
  readonly hint?: string | null;
  readonly checked: boolean;
  /** Of the mistake said under the group, on its first choice: the keyboard goes there and it is read out. */
  readonly mistakeId?: string | undefined;
  readonly onPick: () => void;
}): ReactElement {
  const hintId = useId();
  const described = [mistakeId, hint === null ? undefined : hintId].filter((one) => one !== undefined).join(" ");
  return (
    <label>
      <input type={type} name={name} checked={checked} onChange={onPick} {...(described === "" ? {} : { "aria-describedby": described })}
        {...(mistakeId === undefined ? {} : { "data-goes": "mistake" })} />
      <span>
        {words}
        {hint !== null && <span id={hintId} className="billing-details__hint" aria-hidden="true">{hint}</span>}
      </span>
    </label>
  );
}
