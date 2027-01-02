import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { AI_USAGE_READ_ROLES, CONFIRM_RULE_ROLES, FORWARD_BOOK_RECORD_ROLES, HOLD_RULE_ROLES, NUMBERS_TOLD_ROLES, PAY_TO_ROLES } from "@omnitwin/types";
import * as spacesApi from "../../api/spaces.js";
import type { Venue, VenueDetail, VenueFormValues } from "../../api/spaces.js";
import { ApiError } from "../../api/client.js";
import { useLatestRequest } from "../../hooks/use-latest-request.js";
import { COMMERCIAL_ROLES, administersVenue, diaryVenueOf, hasRole, setsContractTerms } from "../../lib/role-capabilities.js";
import { saveMayHaveLanded } from "../../lib/may-have-landed.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useToastStore } from "../../stores/toast-store.js";
import { ActivityIndicator } from "../shared/Activity.js";
import { AIUsageSettings } from "./ai-usage/AIUsageSettings.js";
import { ChangeoverSettings } from "./changeovers/ChangeoverSettings.js";
import { ConfirmRuleSettings } from "./confirm-rule/ConfirmRuleSettings.js";
import { BillingDetailsSettings } from "./billing-details/BillingDetailsSettings.js";
import { PaymentPlanSettings } from "./payment-plan/PaymentPlanSettings.js";
import { PayToSettings } from "./pay-to/PayToSettings.js";
import { ContractTermsSettings } from "./contract-terms/ContractTermsSettings.js";
import { ForwardBookSettings } from "./forward-book/ForwardBookSettings.js";
import { HoldRuleSettings } from "./hold-rule/HoldRuleSettings.js";
import { NumbersToldSettings } from "./numbers-told/NumbersToldSettings.js";
import { amendWords, keepWords, recallWords, useDeskWords } from "./desk-words.js";
import { SavedOrYours } from "./SavedOrYours.js";
import { markInitials, markInk } from "./venue-mark.js";
import {
  NOT_THERE, afterSave, changedFields, meetStored, openVenueDesk, pickFields, reopenVenueWords, settleField, storedValues, typedValues, venueWords,
  type VenueField, type VenueForm, type VenueWords,
} from "./venue-settings-form.js";
import { SiteImage } from "../shared/SiteImage.js";
import "./VenueSettings.css";

type LoadState = "loading" | "loaded" | "error";

const DEFAULT_BRAND_COLOUR = "#c98a5b";
/** Who sets the venue's details, said to everyone else (canAdministerVenue). */
const VENUE_DETAILS_SETTERS = "The venue's administrators, managers and office staff set these details.";
const HEX_COLOUR_PATTERN = /^#[0-9a-fA-F]{6}$/u;

const FIELD_LABELS: Readonly<Record<VenueField, string>> = {
  name: "Venue name", address: "Address", brandColour: "Brand colour", logoUrl: "Logo link",
};
const NO_FORM: VenueForm = { name: "", address: "", brandColour: "", logoUrl: "" };

const CHANGED_ELSEWHERE = "Someone changed these details before yours were saved. Choose what each is to say, then save.";
const CHANGED_AND_SHOWN = "Someone changed these details while you had them open. The boxes show what is saved now.";
const NOT_KNOWN = "We cannot tell whether that was saved: no answer came, and the venue could not be read again. Your changes are still here. Pressing Save changes again is safe.";

function validLogoUrl(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function VenueSettings(): ReactElement {
  const venueId = useAuthStore((state) => state.user?.venueId) ?? null;
  const user = useAuthStore((state) => state.user);
  // Which rooms' dates the public may read: shown to everyone who reads the
  // Diary (the API's canReadDiary); recorded or cleared only by the venue's
  // own admin or manager (canRecordForwardBook).
  const readsDiary = user !== null && diaryVenueOf(user) !== null;
  const recordsForwardBook = user !== null && user.venueId === venueId && hasRole(FORWARD_BOOK_RECORD_ROLES, user.role);
  // What must be on record before a booking is confirmed (T-1116): read by the
  // same people, set by the venue's own admin or manager (canSetConfirmRule).
  const setsConfirmRule = user !== null && user.venueId === venueId && hasRole(CONFIRM_RULE_ROLES, user.role);
  // How long a new hold is kept for (T-1157): the same people (canSetHoldRule).
  const setsHoldRule = user !== null && user.venueId === venueId && hasRole(HOLD_RULE_ROLES, user.role);
  // Which departments are told an event's guest numbers (T-1160): the same people (canSetNumbersTold).
  const namesDepartments = user !== null && user.venueId === venueId && hasRole(NUMBERS_TOLD_ROLES, user.role);
  // What the venue's AI use has cost: money, so its own admin and manager
  // read it (the API's canReadAIUsage, T-656).
  const readsAIUsage = user !== null && user.venueId === venueId && hasRole(AI_USAGE_READ_ROLES, user.role);
  // The venue's record and its changeover times: changed only by the venue's
  // administrators (the API's canAdministerVenue), read by everyone else here.
  const editsVenue = administersVenue(user, venueId);
  // The terms every new agreement is prepared from (T-1115): read by the
  // commercial team (the API's canManageCommercial), changed by the venue's
  // own administrator or manager.
  const readsTerms = user !== null && (user.platformRole === "admin" || hasRole(COMMERCIAL_ROLES, user.role));
  // Where its clients pay (T-NNN): read by the same people, changed by the
  // venue's own administrators alone (the API's canSetPayTo).
  const setsPayTo = user !== null && user.venueId === venueId && hasRole(PAY_TO_ROLES, user.role);
  const addToast = useToastStore((state) => state.addToast);

  // The venue as it is stored, what the boxes hold, and what waits to be
  // settled: kept for the person (desk-words.ts), so another desk opened, or a
  // save that ends after this one was left, takes nothing typed away.
  const person = user?.id ?? "";
  const [words] = useDeskWords("venue", venueId ?? "");
  /** The venue as this page read it, for a form whose words were let go at Sign Out. */
  const [read, setRead] = useState<VenueDetail | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);

  const shown = words ?? (read === null ? null : venueWords(read));
  const desk = shown?.desk ?? null;
  const saveError = shown?.said ?? null;
  const saving = shown !== null && shown.sending !== null;
  const venue = desk?.venue ?? null;
  const { name, address, brandColour, logoUrl } = desk?.form ?? NO_FORM;
  const asked = desk?.asked ?? [];
  /** Changes the form by the person's own hand. */
  const change = (next: (held: VenueWords) => VenueWords): void => {
    if (venueId === null || shown === null) return;
    keepWords(person, "venue", venueId, next(recallWords(person, "venue", venueId) ?? shown));
  };
  const write = (field: VenueField, value: string): void => {
    change((held) => ({ ...held, desk: { ...held.desk, form: { ...held.desk.form, [field]: value } } }));
  };

  // An answer for a venue since left changes nothing on the page.
  const loadRequest = useLatestRequest();
  /** Whether this desk is still the one on screen when a save it sent ends. */
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const settledHere = useRef(false);

  const loadVenue = useCallback(async (): Promise<void> => {
    const isCurrent = loadRequest.begin();
    if (venueId === null) {
      setRead(null);
      setLoadState("loaded");
      setLoadError(null);
      return;
    }

    setLoadState("loading");
    setLoadError(null);
    try {
      const storedFromHere = (): number => recallWords(person, "venue", venueId)?.stored ?? 0;
      let before: number;
      let data: VenueDetail;
      do {
        // One read while a save of this form was being stored may be older than it.
        before = storedFromHere();
        data = await spacesApi.getVenue(venueId);
        if (!isCurrent()) return;
      } while (storedFromHere() !== before);
      const left = recallWords(person, "venue", venueId);
      keepWords(person, "venue", venueId, left === null ? venueWords(data) : reopenVenueWords(left, data));
      setRead(data);
      setLoadState("loaded");
    } catch (error: unknown) {
      if (!isCurrent()) return;
      setLoadState("error");
      setLoadError(error instanceof Error ? error.message : "Venue settings could not be loaded.");
      addToast("Failed to load venue settings", "error");
    }
  }, [addToast, loadRequest, person, venueId]);

  useEffect(() => {
    void loadVenue();
  }, [loadVenue]);

  // Once the last field is settled its buttons are gone: on to Save, or to
  // the heading when nothing is left to save.
  useEffect(() => {
    if (!settledHere.current || asked.length > 0) return;
    settledHere.current = false;
    if (saveRef.current !== null && !saveRef.current.disabled) saveRef.current.focus();
    else titleRef.current?.focus();
  });

  const isDirty = desk !== null && changedFields(desk).length > 0;

  const brandColourIsValid = brandColour.trim().length === 0 || HEX_COLOUR_PATTERN.test(brandColour.trim());
  const logoUrlIsValid = validLogoUrl(logoUrl);
  const canSave = venueId !== null &&
    venue?.id === venueId &&
    !saving &&
    asked.length === 0 &&
    isDirty &&
    name.trim().length > 0 &&
    address.trim().length > 0 &&
    brandColourIsValid &&
    logoUrlIsValid;
  // The mark shows only a colour the venue could save: an unfinished code keeps the last good one.
  const markColour = brandColourIsValid && brandColour.trim().length > 0 ? brandColour.trim() : DEFAULT_BRAND_COLOUR;

  const handleReset = (): void => {
    change((held) => ({ ...held, desk: openVenueDesk(held.desk.venue), said: null }));
  };

  /** Saves over what the form was showing. What stands there instead may be
   *  this form's own earlier press, whose answer never came: that is nobody
   *  else's change, so the save goes once more, over it. */
  const sendChanges = async (
    changes: Partial<VenueFormValues>, shown: Partial<VenueFormValues>, unanswered: VenueWords["unanswered"],
  ): Promise<Venue> => {
    if (venueId === null) throw new Error("No venue to save.");
    try {
      return await spacesApi.updateVenue(venueId, { ...changes, expected: shown });
    } catch (error: unknown) {
      const now = spacesApi.venueFromRefusal(error);
      const ownEarlier = now?.changed.every((field) => unanswered.some((sent) => sent[field] !== undefined && sent[field] === now[field])) ?? false;
      if (now === null || !ownEarlier) throw error;
      return await spacesApi.updateVenue(venueId, { ...changes, expected: { ...shown, ...pickFields(now, now.changed) } });
    }
  };

  const handleSave = async (): Promise<void> => {
    if (desk === null || shown === null || venueId === null || !canSave) return;
    if ((recallWords(person, "venue", venueId)?.sending ?? null) !== null) return;

    // Only what this person changed goes, with what the form showed for it:
    // a field left alone is never written back over a colleague's newer one.
    const pressed = desk.form;
    const sending = changedFields(desk);
    const changes = pickFields(typedValues(pressed), sending);
    const before = shown.unanswered;
    /** The save has ended. Words let go at Sign Out meanwhile stay gone. */
    const end = (ended: (held: VenueWords) => Partial<VenueWords>): void => {
      amendWords(person, "venue", venueId, (held) => ({ ...held, sending: null, ...ended(held) }));
    };
    const saved = (stored: VenueFormValues): void => {
      end((held) => ({ desk: afterSave(held.desk, stored, pressed), unanswered: [], said: null, stored: held.stored + 1 }));
      if (here.current) addToast("Venue settings saved", "success");
      else addToast("Venue settings saved", "success", { person, stay: false });
    };
    /** Not saved, or not known to be: beside the form, and in a notice, which stays once the form has gone. */
    const notSaved = (said: string, notice: string, away: string, ended: (held: VenueWords) => Partial<VenueWords> = () => ({})): void => {
      end((held) => ({ said, ...ended(held) }));
      if (here.current) addToast(notice, "error");
      else {
        // Let go at Sign Out meanwhile, they are not promised.
        const kept = recallWords(person, "venue", venueId) === null ? "" : " What you typed is kept there.";
        addToast(`${away}${kept}`, "error", { person, stay: true });
      }
    };

    change((held) => ({ ...held, sending: changes, said: null }));
    try {
      saved(await sendChanges(changes, pickFields(storedValues(desk.venue), sending), before));
    } catch (error: unknown) {
      const changed = spacesApi.venueFromRefusal(error);
      if (changed !== null) {
        // Said in the question itself; these words are for a box emptied of the change since.
        const notice = "Venue settings not saved yet: someone else changed them";
        notSaved(CHANGED_AND_SHOWN, notice, `${notice}.`, (held) => ({ desk: meetStored(held.desk, changed) }));
      } else if (saveMayHaveLanded(error)) {
        const now = await spacesApi.getVenue(venueId).catch(() => null);
        if (now !== null && sending.every((field) => now[field] === changes[field])) {
          saved(now);
        } else {
          const notice = now === null ? "Could not confirm whether the venue settings were saved" : "Venue settings not saved yet";
          notSaved(now === null ? NOT_KNOWN : NOT_THERE, notice, `${notice}.`, (held) => ({
            unanswered: [...held.unanswered, changes],
            ...(now === null ? {} : { desk: meetStored(held.desk, now) }),
          }));
        }
      } else {
        const why = error instanceof ApiError && error.status === 403
          ? `${VENUE_DETAILS_SETTERS} Nothing has changed.`
          : error instanceof Error ? error.message : "Venue settings could not be saved.";
        notSaved(why, "Failed to save venue settings", `Venue settings not saved: ${why}`);
      }
    }
  };

  const fieldsToSettle = desk === null ? [] : asked.map((field) => ({
    field,
    label: FIELD_LABELS[field],
    saved: desk.venue[field] ?? "Not set",
    yours: typedValues(desk.form)[field] ?? "Not set",
  }));

  if (loadState === "loading") {
    return (
      <section className="venue-settings" aria-labelledby="venue-settings-title">
        <div className="venue-settings__sheet venue-settings__state" data-register="ivory" role="status" aria-live="polite">
          <h2 id="venue-settings-title"><ActivityIndicator size={24} /> Loading venue settings</h2>
        </div>
      </section>
    );
  }

  if (venueId === null) {
    return (
      <section className="venue-settings" aria-labelledby="venue-settings-title">
        <div className="venue-settings__sheet venue-settings__state" data-register="ivory" role="status">
          <h2 id="venue-settings-title">No venue assigned</h2>
          <p>Ask an admin to assign your account to a venue.</p>
        </div>
      </section>
    );
  }

  if (loadState === "error" || venue === null) {
    return (
      <section className="venue-settings" aria-labelledby="venue-settings-title">
        <div className="venue-settings__sheet venue-settings__state" data-register="ivory" role="alert">
          <h2 id="venue-settings-title">Venue settings did not load</h2>
          <p>{loadError ?? "Venue settings could not be loaded."}</p>
          <button type="button" className="venue-settings__primary" onClick={() => { void loadVenue(); }}>
            Retry
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="venue-settings" aria-labelledby="venue-settings-title">
      <div className="venue-settings__sheet" data-register="ivory">
        <header className="venue-settings__head">
          <div>
            <h2 id="venue-settings-title" ref={titleRef} tabIndex={-1}>Venue settings</h2>
            <p>The name and address people see across Venviewer.</p>
          </div>
          {editsVenue && (
            <p className="venue-settings__status" data-state={isDirty ? "dirty" : "clean"} role="status" aria-live="polite">
              {isDirty ? "Unsaved changes" : "Saved"}
            </p>
          )}
        </header>

        <div className="venue-settings__grid">
          {!editsVenue ? (
            <div className="venue-settings__form">
              <p>{VENUE_DETAILS_SETTERS}</p>
              <dl className="venue-settings__meta">
                <div>
                  <dt>Venue name</dt>
                  <dd>{venue.name}</dd>
                </div>
                <div>
                  <dt>Address</dt>
                  <dd>{venue.address}</dd>
                </div>
                <div>
                  <dt>Brand colour</dt>
                  <dd>{venue.brandColour ?? "Not set"}</dd>
                </div>
                <div>
                  <dt>Logo link</dt>
                  <dd>{venue.logoUrl ?? "Not set"}</dd>
                </div>
              </dl>
            </div>
          ) : (
          <form
            className="venue-settings__form"
            onSubmit={(event) => {
              event.preventDefault();
              void handleSave();
            }}
          >
            <label className="venue-settings__field" htmlFor="venue-settings-name">
              <span>Venue name</span>
              <input
                id="venue-settings-name"
                type="text"
                value={name}
                onChange={(event) => { write("name", event.target.value); }}
                autoComplete="organization"
                required
              />
            </label>

            <label className="venue-settings__field" htmlFor="venue-settings-address">
              <span>Address</span>
              <input
                id="venue-settings-address"
                type="text"
                value={address}
                onChange={(event) => { write("address", event.target.value); }}
                autoComplete="street-address"
                required
              />
            </label>

            <div className="venue-settings__split">
              <div className="venue-settings__field">
                <span id="venue-settings-brand-colour-label">Brand colour</span>
                <div className="venue-settings__colour">
                  <input
                    aria-label="Pick a colour"
                    type="color"
                    value={markColour}
                    onChange={(event) => { write("brandColour", event.target.value); }}
                  />
                  <input
                    id="venue-settings-brand-colour"
                    type="text"
                    value={brandColour}
                    onChange={(event) => { write("brandColour", event.target.value); }}
                    placeholder={DEFAULT_BRAND_COLOUR}
                    maxLength={7}
                    aria-labelledby="venue-settings-brand-colour-label"
                    aria-invalid={!brandColourIsValid}
                    aria-describedby={brandColourIsValid ? undefined : "venue-settings-brand-colour-error"}
                  />
                </div>
                {!brandColourIsValid ? (
                  <span id="venue-settings-brand-colour-error" className="venue-settings__error">
                    Use a six-digit colour code, like #c98a5b.
                  </span>
                ) : null}
              </div>

              <label className="venue-settings__field" htmlFor="venue-settings-logo-url">
                <span>Logo link</span>
                <input
                  id="venue-settings-logo-url"
                  type="url"
                  value={logoUrl}
                  onChange={(event) => { write("logoUrl", event.target.value); }}
                  aria-invalid={!logoUrlIsValid}
                  aria-describedby={logoUrlIsValid ? undefined : "venue-settings-logo-url-error"}
                />
                {!logoUrlIsValid ? (
                  <span id="venue-settings-logo-url-error" className="venue-settings__error">
                    Use a full link, starting https://
                  </span>
                ) : null}
              </label>
            </div>

            {fieldsToSettle.length > 0 ? (
              <SavedOrYours
                words={CHANGED_ELSEWHERE}
                fields={fieldsToSettle}
                onChoose={(field, choice) => {
                  settledHere.current = true;
                  change((held) => ({ ...held, said: null, desk: settleField(held.desk, field, choice) }));
                }}
              />
            ) : saveError !== null ? <p className="venue-settings__alert" role="alert">{saveError}</p> : null}

            <div className="venue-settings__actions">
              <button
                type="button"
                className="venue-settings__quiet"
                disabled={!isDirty || saving}
                onClick={handleReset}
              >
                Undo changes
              </button>
              <button ref={saveRef} type="submit" className="venue-settings__primary" disabled={!canSave}>
                {saving ? <ActivityIndicator size={16} /> : null}
                {saving ? "Saving" : "Save changes"}
              </button>
            </div>
          </form>
          )}

          <aside className="venue-settings__preview" aria-label="Preview">
            <div className="venue-settings__card">
              <p className="venue-settings__kicker">Preview</p>
              <div className="venue-settings__mark" data-ink={markInk(markColour)} style={{ background: markColour }}>
                {logoUrl.trim().length > 0 && logoUrlIsValid ? (
                  <SiteImage src={logoUrl.trim()} alt="Venue logo preview" />
                ) : (
                  <span aria-hidden="true">{markInitials(name || venue.name)}</span>
                )}
              </div>
              <h3>{name.trim() || venue.name}</h3>
              <p>{address.trim() || venue.address}</p>
            </div>

            <dl className="venue-settings__meta">
              <div>
                <dt>Name in web links</dt>
                <dd>{venue.slug}</dd>
              </div>
              <div>
                <dt>Rooms</dt>
                <dd>{venue.spaces.length}</dd>
              </div>
            </dl>
          </aside>
        </div>
      </div>

      {readsTerms && <ContractTermsSettings key={venueId} venueId={venueId} canEdit={setsContractTerms(user, venueId)} />}
      {readsTerms && <BillingDetailsSettings key={`billing-${venueId}`} venueId={venueId} canEdit={setsContractTerms(user, venueId)} />}
      {readsTerms && <PaymentPlanSettings key={`plan-${venueId}`} venueId={venueId} canEdit={setsContractTerms(user, venueId)} />}
      {readsTerms && <PayToSettings key={`pay-to-${venueId}`} venueId={venueId} canEdit={setsPayTo} />}
      {/* The API gives the times to those who read the Diary, and to no one else. */}
      {readsDiary && <ChangeoverSettings venueId={venueId} canEdit={editsVenue} />}
      {readsDiary && <HoldRuleSettings venueId={venueId} canSet={setsHoldRule} />}
      {readsDiary && <ConfirmRuleSettings venueId={venueId} canSet={setsConfirmRule} />}
      {readsDiary && <NumbersToldSettings venueId={venueId} canSet={namesDepartments} />}
      {readsDiary && <ForwardBookSettings venueId={venueId} canRecord={recordsForwardBook} />}
      {readsAIUsage && <AIUsageSettings venueId={venueId} />}
    </section>
  );
}
