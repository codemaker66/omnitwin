import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { AI_USAGE_READ_ROLES, FORWARD_BOOK_RECORD_ROLES } from "@omnitwin/types";
import * as spacesApi from "../../api/spaces.js";
import type { VenueDetail } from "../../api/spaces.js";
import { ApiError, reachedButUnread } from "../../api/client.js";
import { administersVenue, diaryVenueOf, hasRole } from "../../lib/role-capabilities.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useToastStore } from "../../stores/toast-store.js";
import { ActivityIndicator } from "../shared/Activity.js";
import { AIUsageSettings } from "./ai-usage/AIUsageSettings.js";
import { ChangeoverSettings } from "./changeovers/ChangeoverSettings.js";
import { ForwardBookSettings } from "./forward-book/ForwardBookSettings.js";
import { markInitials, markInk } from "./venue-mark.js";
import "./VenueSettings.css";

type LoadState = "loading" | "loaded" | "error";

const DEFAULT_BRAND_COLOUR = "#c98a5b";
/** Who sets the venue's details, said to everyone else (canAdministerVenue). */
const VENUE_DETAILS_SETTERS = "The venue's administrators, managers and office staff set these details.";
const HEX_COLOUR_PATTERN = /^#[0-9a-fA-F]{6}$/u;

function optionalText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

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

function venueFormChanged(
  venue: VenueDetail | null,
  name: string,
  address: string,
  brandColour: string,
  logoUrl: string,
): boolean {
  if (venue === null) return false;
  return name.trim() !== venue.name ||
    address.trim() !== venue.address ||
    optionalText(brandColour) !== venue.brandColour ||
    optionalText(logoUrl) !== venue.logoUrl;
}

export function VenueSettings(): ReactElement {
  const venueId = useAuthStore((state) => state.user?.venueId) ?? null;
  const user = useAuthStore((state) => state.user);
  // Which rooms' dates the public may read: shown to everyone who reads the
  // Diary (the API's canReadDiary); recorded or cleared only by the venue's
  // own admin or manager (canRecordForwardBook).
  const readsDiary = user !== null && diaryVenueOf(user) !== null;
  const recordsForwardBook = user !== null && user.venueId === venueId && hasRole(FORWARD_BOOK_RECORD_ROLES, user.role);
  // What the venue's AI use has cost: money, so its own admin and manager
  // read it (the API's canReadAIUsage, T-656).
  const readsAIUsage = user !== null && user.venueId === venueId && hasRole(AI_USAGE_READ_ROLES, user.role);
  // The venue's record and its changeover times: changed only by the venue's
  // administrators (the API's canAdministerVenue), read by everyone else here.
  const editsVenue = administersVenue(user, venueId);
  const addToast = useToastStore((state) => state.addToast);

  const [venue, setVenue] = useState<VenueDetail | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Whether this desk is still on the page to say a save's failure itself. */
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [brandColour, setBrandColour] = useState("");
  const [logoUrl, setLogoUrl] = useState("");

  const hydrateForm = useCallback((data: VenueDetail): void => {
    setVenue(data);
    setName(data.name);
    setAddress(data.address);
    setBrandColour(data.brandColour ?? "");
    setLogoUrl(data.logoUrl ?? "");
  }, []);

  const loadVenue = useCallback(async (): Promise<void> => {
    setSaveError(null);
    if (venueId === null) {
      setVenue(null);
      setLoadState("loaded");
      setLoadError(null);
      return;
    }

    setLoadState("loading");
    setLoadError(null);
    try {
      const data = await spacesApi.getVenue(venueId);
      hydrateForm(data);
      setLoadState("loaded");
    } catch (error: unknown) {
      setVenue(null);
      setLoadState("error");
      setLoadError(error instanceof Error ? error.message : "Venue settings could not be loaded.");
      addToast("Failed to load venue settings", "error");
    }
  }, [addToast, hydrateForm, venueId]);

  useEffect(() => {
    void loadVenue();
  }, [loadVenue]);

  const isDirty = useMemo(
    () => venueFormChanged(venue, name, address, brandColour, logoUrl),
    [address, brandColour, logoUrl, name, venue],
  );

  const brandColourIsValid = brandColour.trim().length === 0 || HEX_COLOUR_PATTERN.test(brandColour.trim());
  const logoUrlIsValid = validLogoUrl(logoUrl);
  const canSave = venueId !== null &&
    venue !== null &&
    !saving &&
    isDirty &&
    name.trim().length > 0 &&
    address.trim().length > 0 &&
    brandColourIsValid &&
    logoUrlIsValid;
  // The mark shows only a colour the venue could save: an unfinished code keeps the last good one.
  const markColour = brandColourIsValid && brandColour.trim().length > 0 ? brandColour.trim() : DEFAULT_BRAND_COLOUR;

  const handleReset = (): void => {
    if (venue === null || saving || !isDirty) return;
    hydrateForm(venue);
    setSaveError(null);
  };

  const handleSave = async (): Promise<void> => {
    if (
      venueId === null ||
      venue === null ||
      saving ||
      !isDirty ||
      name.trim().length === 0 ||
      address.trim().length === 0 ||
      !brandColourIsValid ||
      !logoUrlIsValid
    ) {
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      const updated = await spacesApi.updateVenue(venueId, {
        name: name.trim(),
        address: address.trim(),
        brandColour: optionalText(brandColour),
        logoUrl: optionalText(logoUrl),
      });
      hydrateForm({
        ...venue,
        name: updated.name,
        address: updated.address,
        brandColour: updated.brandColour,
        logoUrl: updated.logoUrl,
      });
      addToast("Venue settings saved", "success");
    } catch (error: unknown) {
      const message = error instanceof ApiError && error.status === 403
        ? `${VENUE_DETAILS_SETTERS} Nothing has changed.`
        : error instanceof Error ? error.message : "Venue settings could not be saved.";
      setSaveError(message);
      // The alert above Save says it, once. Only someone who has left the desk
      // meanwhile is told by a toast, and never that a save failed when the
      // API answered 2xx and only its answer could not be read.
      if (!mountedRef.current && !reachedButUnread(error)) addToast("Failed to save venue settings", "error");
    } finally {
      setSaving(false);
    }
  };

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
            <h2 id="venue-settings-title">Venue settings</h2>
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
                onChange={(event) => { setName(event.target.value); }}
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
                onChange={(event) => { setAddress(event.target.value); }}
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
                    onChange={(event) => { setBrandColour(event.target.value); }}
                  />
                  <input
                    id="venue-settings-brand-colour"
                    type="text"
                    value={brandColour}
                    onChange={(event) => { setBrandColour(event.target.value); }}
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
                  onChange={(event) => { setLogoUrl(event.target.value); }}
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

            {saveError !== null ? <p className="venue-settings__alert" role="alert">{saveError}</p> : null}

            <div className="venue-settings__actions">
              {/* Neither is ever switched off: a switched-off button that has the keyboard drops
                  it to the page, as Save did once its save had gone through. Each says when it
                  takes no press (aria-disabled), and its handler takes none then. */}
              <button
                type="button"
                className="venue-settings__quiet"
                aria-disabled={!isDirty || saving || undefined}
                onClick={handleReset}
              >
                Undo changes
              </button>
              <button type="submit" className="venue-settings__primary" aria-disabled={!canSave || undefined} aria-busy={saving}>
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
                  <img src={logoUrl.trim()} alt="Venue logo preview" />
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

      <ChangeoverSettings venueId={venueId} canEdit={editsVenue} />
      {readsDiary && <ForwardBookSettings venueId={venueId} canRecord={recordsForwardBook} />}
      {readsAIUsage && <AIUsageSettings venueId={venueId} />}
    </section>
  );
}
