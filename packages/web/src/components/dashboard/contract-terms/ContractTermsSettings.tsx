import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import { MAX_CONTRACT_TERMS_LENGTH, type VenueContractTerms } from "@omnitwin/types";
import { getVenueContractTerms, saveVenueContractTerms, termsFromRefusal } from "../../../api/agreements.js";
import { ApiError } from "../../../api/client.js";
import { useLatestRequest } from "../../../hooks/use-latest-request.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { UPDATING_WORDS, routeNotThere } from "../../../lib/older-api.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { amendWords, keepWords, recallWords, useDeskWords } from "../desk-words.js";
import { SavedOrYours } from "../SavedOrYours.js";
import {
  changedTermsWords, isTermsUnsaved, lastSavedWords, meetTerms, openTerms, savingDoes, settleTerms, typedTerms, type TermsWords,
} from "./contract-terms-form.js";
import "./ContractTermsSettings.css";

// ---------------------------------------------------------------------------
// The venue's own terms, kept once (T-1115): what an agreement is prepared from
// the moment a client accepts, so nobody types them again for each booking.
// The venue's administrator or manager changes them, and what a save does is
// said before the press; the rest of the commercial team reads them. Terms a
// colleague has saved since are never put aside unseen, and a save whose
// answer never came is looked for before anything is said of it.
// ---------------------------------------------------------------------------

/** Who sets them, said to everyone else (canSetContractTerms). */
const TERMS_SETTERS = "The venue's administrators and managers set these terms.";
const NOT_THERE = "We could not confirm that save. The terms, read again just now, do not have it. Your words are still here: save them again.";
const NOT_KNOWN = "We cannot tell whether that was saved: no answer came, and the terms could not be read again. Your words are still here. Saving them again is safe.";

type LoadState =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "ready"; readonly terms: VenueContractTerms };

export function ContractTermsSettings({ venueId, canEdit }: { readonly venueId: string; readonly canEdit: boolean }): ReactElement {
  const titleId = useId();
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const person = useAuthStore((state) => state.user?.id ?? "");
  const reads = useLatestRequest();

  const read = useCallback((): void => {
    const isCurrent = reads.begin();
    setLoad({ status: "loading" });
    getVenueContractTerms(venueId).then(
      (terms) => {
        if (!isCurrent()) return;
        const kept = recallWords(person, "terms", venueId);
        if (canEdit) keepWords(person, "terms", venueId, kept === null ? openTerms(terms) : meetTerms(kept, terms));
        setLoad({ status: "ready", terms });
      },
      () => { if (isCurrent()) setLoad({ status: "error" }); },
    );
  }, [canEdit, person, reads, venueId]);
  useEffect(() => { read(); }, [read]);

  return (
    <section className="agreement-terms" data-register="ivory" aria-labelledby={titleId} data-testid="contract-terms-settings">
      <header className="agreement-terms__head">
        <h3 id={titleId} tabIndex={-1} data-goes="title">Terms for agreements</h3>
        <p>The venue&rsquo;s own terms, kept once, for the agreement a client signs after accepting a proposal.</p>
        {!canEdit && <p>{TERMS_SETTERS}</p>}
      </header>
      {load.status === "loading" && <ActivityStatus>Reading the venue&rsquo;s terms…</ActivityStatus>}
      {load.status === "error" && (
        <div className="agreement-terms__notice">
          <p role="alert">The venue&rsquo;s terms could not be read.</p>
          <button type="button" className="venue-settings__quiet" onClick={read}>Try again</button>
        </div>
      )}
      {load.status === "ready" && (canEdit
        ? <TermsForm venueId={venueId} person={person} read={load.terms} />
        : (
          <>
            {load.terms.terms !== null && <p className="agreement-terms__text" data-testid="contract-terms-text">{load.terms.terms}</p>}
            <p className="agreement-terms__hint">{lastSavedWords(load.terms)}</p>
          </>
        ))}
    </section>
  );
}

function TermsForm({ venueId, person, read }: {
  readonly venueId: string;
  readonly person: string;
  /** The terms as this page read them, for a form whose words were let go at Sign Out. */
  readonly read: VenueContractTerms;
}): ReactElement {
  const ids = { terms: useId(), does: useId() };
  const [kept] = useDeskWords("terms", venueId);
  const held = kept ?? openTerms(read);
  const { words, from, theirs, sending, said } = held;
  const unsaved = isTermsUnsaved(held);
  const canSave = unsaved && !sending && theirs === null;
  const addToast = useToastStore((state) => state.addToast);
  const formRef = useRef<HTMLFormElement>(null);
  /** Where the keyboard goes once the question it stood in has been answered. */
  const goes = useRef<"title" | "save" | null>(null);
  /** Whether this desk is still the one on screen when a save it sent ends. */
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  useLayoutEffect(() => {
    if (goes.current === null) return;
    const place = formRef.current?.closest("section")?.querySelector<HTMLElement>(`[data-goes="${goes.current}"]`) ?? null;
    goes.current = null;
    place?.focus();
  });
  const change = (next: TermsWords): void => { keepWords(person, "terms", venueId, next); };

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!canSave || recallWords(person, "terms", venueId)?.sending === true) return;
    const sent = typedTerms(words);
    change({ ...held, sending: true, said: null });
    /** The save has ended. Words let go at Sign Out meanwhile stay gone. */
    const end = (next: (now: TermsWords) => TermsWords): void => {
      amendWords(person, "terms", venueId, (now) => next({ ...now, sending: false }));
    };
    const saved = (now: VenueContractTerms): void => {
      end(() => openTerms(now));
      const done = now.terms === null ? "The venue keeps no terms for agreements now" : "The venue's terms for agreements are saved";
      if (here.current) addToast(done, "success");
      else addToast(done, "success", { person, stay: false });
    };
    const notSaved = (why: string, next: (typed: TermsWords) => TermsWords = (typed) => ({ ...typed, said: why })): void => {
      end(next);
      // Beside the form while it is on screen; in a notice that stays once it has gone.
      if (!here.current) addToast(`The venue's terms for agreements: ${why}`, "error", { person, stay: true });
    };
    const changed = (now: VenueContractTerms): void => {
      notSaved(changedTermsWords(now, Date.now()), (typed) => meetTerms(typed, now));
    };
    try {
      saved(await saveVenueContractTerms(venueId, { terms: sent, revision: from.revision }));
    } catch (error: unknown) {
      const now = termsFromRefusal(error);
      if (now !== null) changed(now);
      else if (saveMayHaveLanded(error)) {
        const found = await getVenueContractTerms(venueId).catch(() => null);
        if (found === null) notSaved(NOT_KNOWN);
        else if (found.terms === sent) saved(found);
        else if (found.revision === from.revision) notSaved(NOT_THERE);
        else changed(found);
      } else {
        notSaved(error instanceof ApiError && error.status === 403 ? `${TERMS_SETTERS} Nothing has changed.`
          : routeNotThere(error) ? `This save did not go through, and your words are still here. ${UPDATING_WORDS}`
          : error instanceof ApiError && error.message !== "" ? error.message : "The terms were not saved. Please try again.");
      }
    }
  };

  return (
    <form ref={formRef} className="agreement-terms__form" noValidate onSubmit={(event) => { void save(event); }}>
      <label className="agreement-terms__field" htmlFor={ids.terms}>
        <span>The venue&rsquo;s terms</span>
        {/* Held still while they are on their way: what was sent is what the box shows. */}
        <textarea id={ids.terms} rows={12} maxLength={MAX_CONTRACT_TERMS_LENGTH} value={words} readOnly={sending} aria-describedby={ids.does}
          onChange={(event) => { change({ ...held, words: event.target.value, said: null }); }} data-testid="venue-terms" />
      </label>
      <p className="agreement-terms__hint">{lastSavedWords(from)}</p>
      <p id={ids.does} className="agreement-terms__does" data-testid="venue-terms-does">{savingDoes(words, from)}</p>
      {theirs !== null ? (
        <SavedOrYours words={changedTermsWords(theirs, Date.now())}
          fields={[{ field: "terms", label: "Terms for agreements", saved: theirs.terms ?? "None kept", yours: typedTerms(words) ?? "None kept" }]}
          onChoose={(_field, choice) => {
            goes.current = choice === "saved" ? "title" : "save";
            change(settleTerms(held, choice));
          }} />
      ) : said !== null && <p className="venue-settings__alert" role="alert">{said}</p>}
      <div className="venue-settings__actions">
        <button type="button" className="venue-settings__quiet" disabled={!unsaved || sending || theirs !== null}
          onClick={() => { goes.current = "title"; change(openTerms(from)); }}>
          Go back to the saved terms
        </button>
        <button type="submit" className="venue-settings__primary" data-goes="save" aria-disabled={!canSave} aria-busy={sending} data-testid="venue-terms-save">
          {sending && <ActivityIndicator size={16} />}
          {sending ? "Saving the terms…" : typedTerms(words) === null && from.terms !== null ? "Keep no terms" : "Save the terms"}
        </button>
      </div>
    </form>
  );
}
