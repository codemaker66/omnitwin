import { useEffect, useId, useRef, useState, type ReactElement, type RefObject } from "react";
import {
  CAPTURE_INCLUDES,
  SUGGESTED_COMPETITOR_SET,
  captureSourceRefusal,
  pricePageRefusal,
  reviewDueFrom,
  websiteRefusal,
  type CaptureCreateInput,
  type CaptureInclude,
  type CaptureSourceKind,
  type Competitor,
  type CompetitorCapture,
  type CompetitorCreate,
  type CompetitorSeen,
  type CompetitorSeenField,
  type CompetitorTier,
  type CompetitorUpdate,
  type CompetitorWatch,
  type PriceBasis,
  type VatStatement,
} from "@omnitwin/types";
import { getEvidenceLinks } from "../../../api/competitor-watch.js";
import { useFigureFault } from "../../../hooks/use-figure-fault.js";
import { poundsRefusal } from "../../../lib/money-input.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { LEFT_BLANK, savedElsewhereWords } from "../changed-elsewhere.js";
import { useDeskWords } from "../desk-words.js";
import { changedByBoth, changeRecord, withChanges } from "../record-changes.js";
import { PanelFrame } from "./PricingPanels.js";
import { captureRecord, competitorRecord } from "./pricing-unsaved.js";
import {
  ATTENTION_WORDS,
  FRESHNESS_HINTS,
  FRESHNESS_WORDS,
  INCLUDE_WORDS,
  VAT_WORDS,
  attentionOf,
  figureWords,
  includesWords,
  pageCheckWords,
  poundsTyped,
  reviewWords,
  seenWords,
  sourceWords,
  splitCaptures,
  tierWords,
  watchSummary,
  yearWords,
} from "./competitor-watch-format.js";
import { dateWords, momentWords } from "./pricing-desk-format.js";

// ---------------------------------------------------------------------------
// The competitor watch's faces in the forest panel: the watch at rest, one
// venue in the set (why it is there, its dated figures, the page check, the
// deals lost to it), and the two forms. Every action says what it does
// before it does it; every refusal says what to do instead.
// ---------------------------------------------------------------------------

export type WatchBusy = "start" | "add" | "change" | "review" | "remove" | "allow" | "stop" | "dismiss" | "capture" | "gone" | "check";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_PDF_BYTES = 25 * 1024 * 1024;
const EVIDENCE_TYPES = ["image/png", "image/jpeg", "image/webp", "application/pdf"];

function capitalised(words: string): string {
  return words.replace(/^the /u, "").replace(/^./u, (first) => first.toUpperCase());
}

// ---------------------------------------------------------------------------
// At rest
// ---------------------------------------------------------------------------

export function WatchOverview({ watch, busy, onStart, onAdd, onCheckPages }: {
  readonly watch: CompetitorWatch;
  readonly busy: WatchBusy | null;
  readonly onStart: () => void;
  readonly onAdd: () => void;
  readonly onCheckPages: () => void;
}): ReactElement {
  const allowed = watch.competitors.filter((competitor) => competitor.pageCheck.allowedAt !== null).length;
  return (
    <aside className="enq-panel pdk-panel" data-register="forest" aria-label="The competitor watch">
      <div className="enq-panel__body enq-overview">
        <h2>The competitor watch</h2>
        <p>Other venues' own published prices, each dated and sourced, kept beside yours. Context only: nothing here sets or suggests a price.</p>
        {watch.suggestedSetOffered ? (
          <>
            <div className="enq-actions">
              <button type="button" className="enq-cta" disabled={busy !== null} aria-busy={busy === "start"} onClick={onStart}>
                {busy === "start" && <ActivityIndicator size={18} />}
                {busy === "start" ? "Adding the suggested set…" : "Start from the suggested set"}
              </button>
            </div>
            <p className="enq-next__hint">Adds these ten, each with the reason it is in the set. Page checks stay off until you allow each one. You can change or remove any of them.</p>
            <ul className="cw-suggested">
              {SUGGESTED_COMPETITOR_SET.map((entry) => <li key={entry.name}>{entry.name}<span>{tierWords(entry.tier)}</span></li>)}
            </ul>
          </>
        ) : (
          <>
            <p>{watchSummary(watch.competitors)}</p>
            <div className="enq-actions">
              {allowed > 0 && (
                <button type="button" className="enq-cta" disabled={busy !== null} aria-busy={busy === "check"} onClick={onCheckPages}>
                  {busy === "check" && <ActivityIndicator size={18} />}
                  {busy === "check" ? "Checking the pages…" : "Check the pages now"}
                </button>
              )}
              {watch.competitors.length < watch.limit && (
                <button type="button" className={allowed > 0 ? "enq-quiet" : "enq-cta"} disabled={busy !== null} onClick={onAdd}>Add a venue</button>
              )}
            </div>
            <p className="enq-next__hint">
              {allowed > 0
                ? `Reads only the ${allowed === 1 ? "page" : `${String(allowed)} pages`} whose check is allowed, at most once a week each, and says which have changed.`
                : "Choose a venue to record a figure, or to allow its weekly page check."}
            </p>
          </>
        )}
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// One venue in the set
// ---------------------------------------------------------------------------

export function CompetitorPanel(props: {
  readonly competitor: Competitor;
  readonly today: string;
  readonly timeZone: string;
  readonly busy: WatchBusy | null;
  readonly error: string | null;
  readonly layout: "wide" | "single";
  readonly headingRef: RefObject<HTMLHeadingElement>;
  readonly onClose: () => void;
  readonly onRecord: (replaces: CompetitorCapture | null) => void;
  readonly onChange: () => void;
  readonly onReviewed: () => void;
  readonly onRemove: () => void;
  readonly onAllowCheck: () => void;
  readonly onStopCheck: () => void;
  readonly onDismissChange: () => void;
  readonly onSourceGone: (capture: CompetitorCapture) => void;
}): ReactElement {
  const { competitor, busy, timeZone } = props;
  const [removing, setRemoving] = useState(false);
  const whyId = useId();
  const attention = attentionOf(competitor);
  const latest = splitCaptures(competitor.captures).standing[0] ?? null;
  return (
    <PanelFrame label={`Competitor: ${competitor.name}`} layout={props.layout} onClose={props.onClose}>
      <p className="enq-eyebrow">{tierWords(competitor.tier)} · in the set since {momentWords(competitor.addedAt, timeZone).split(",")[0] ?? ""}</p>
      <h2 className="enq-panel__name" ref={props.headingRef} tabIndex={-1}>{competitor.name}</h2>
      {attention.length > 0 && (
        <div className="enq-panel__status">
          {attention.map((entry) => <span key={entry} className="enq-chip pdk-chip cw-chip" data-attention={entry}>{ATTENTION_WORDS[entry]}</span>)}
        </div>
      )}

      <section className="enq-section" aria-labelledby={whyId}>
        <h3 id={whyId}>Why it is in the set</h3>
        <p className="cw-reason">{competitor.reason}</p>
        <dl className="cw-facts">
          <div>
            <dt>Website</dt>
            <dd>{competitor.website === null ? "Not recorded" : <a className="cw-link" href={competitor.website} target="_blank" rel="noopener noreferrer">{competitor.website}<span className="vv-sr-only"> (opens in a new tab)</span></a>}</dd>
          </div>
          <div>
            <dt>Page with their prices</dt>
            <dd>{competitor.pricePageUrl === null ? "Not recorded" : <a className="cw-link" href={competitor.pricePageUrl} target="_blank" rel="noopener noreferrer">{competitor.pricePageUrl}<span className="vv-sr-only"> (opens in a new tab)</span></a>}</dd>
          </div>
          <div>
            <dt>Review</dt>
            <dd>{reviewWords(competitor)}{competitor.reviewedAt !== null ? `; last reviewed by ${competitor.reviewedByName ?? "someone no longer on the team"}, ${momentWords(competitor.reviewedAt, timeZone)}` : ""}</dd>
          </div>
        </dl>
      </section>

      {props.error !== null && <p className="enq-confirm__error" role="alert">{props.error}</p>}

      {!removing ? (
        <>
          <div className="enq-actions pdk-panel__actions">
            <button type="button" className="enq-cta" disabled={busy !== null} onClick={() => { props.onRecord(null); }}>Record a figure</button>
            <button type="button" className="enq-quiet" disabled={busy !== null} onClick={props.onChange}>Change</button>
            <button type="button" className="enq-quiet" disabled={busy !== null} aria-busy={busy === "review"} onClick={props.onReviewed}>
              {busy === "review" && <ActivityIndicator size={16} />}
              {busy === "review" ? "Saving…" : "Mark reviewed"}
            </button>
            <button type="button" className="enq-quiet" disabled={busy !== null} onClick={() => { setRemoving(true); }}>Remove…</button>
          </div>
          <p className="enq-next__hint">Marking it reviewed sets the next review for {dateWords(reviewDueFrom(props.today))}.</p>
        </>
      ) : (
        <div className="enq-confirm" data-tone="declined">
          <p className="enq-confirm__question">Remove {competitor.name} from the set?</p>
          <p className="enq-confirm__consequence">It leaves the set and the market context. Its figures and the deals lost to it are kept, under its name.</p>
          <div className="enq-actions">
            <button type="button" className="enq-cta" disabled={busy !== null} aria-busy={busy === "remove"} onClick={props.onRemove}>
              {busy === "remove" && <ActivityIndicator size={18} />}
              {busy === "remove" ? "Removing…" : "Remove"}
            </button>
            <button type="button" className="enq-quiet" disabled={busy !== null} onClick={() => { setRemoving(false); }}>Keep it</button>
          </div>
        </div>
      )}

      <FiguresSection competitor={competitor} busy={busy} onRecord={props.onRecord} onSourceGone={props.onSourceGone} />
      {/* Its ticks are for one site: a website or page changed under them
          asks for them again. */}
      <PageCheckSection key={`${competitor.website ?? ""}\n${competitor.pricePageUrl ?? ""}`} competitor={competitor} timeZone={timeZone} busy={busy}
        onAllow={props.onAllowCheck} onStop={props.onStopCheck} onDismiss={props.onDismissChange}
        onRecord={() => { props.onRecord(latest); }} />
      <LossesSection competitor={competitor} timeZone={timeZone} />
    </PanelFrame>
  );
}

/** How long before a signed link lapses it is read again. */
const LINK_RENEW_MARGIN_MS = 60_000;
/** How often an open panel checks, by the wall clock, whether its links are due. */
const LINK_CHECK_MS = 15_000;

/** A signed link's lifetime in seconds from when it was signed (X-Amz-Expires,
 *  as the uploads route signs a private file's link); null for any other link. */
function linkLifeSeconds(url: string): number | null {
  try {
    const raw = new URL(url).searchParams.get("X-Amz-Expires");
    const seconds = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  } catch {
    return null;
  }
}

/** When the soonest of these links lapses, counted on this device's clock
 *  from when they were read; null when none of them lapses. */
function linksLapseAt(links: ReadonlyMap<string, string | null>, readAtMs: number): number | null {
  let soonest: number | null = null;
  for (const url of links.values()) {
    const seconds = url === null ? null : linkLifeSeconds(url);
    if (seconds !== null) soonest = Math.min(soonest ?? Number.POSITIVE_INFINITY, readAtMs + seconds * 1000);
  }
  return soonest;
}

/** The kept screenshots' links, read once a venue with any is opened, and
 *  read again before they lapse for as long as the venue stays open. */
function useEvidenceLinks(competitor: Competitor): ReadonlyMap<string, string | null> | "unavailable" | null {
  const wanted = competitor.captures.some((capture) => capture.evidenceFileId !== null);
  const [links, setLinks] = useState<ReadonlyMap<string, string | null> | "unavailable" | null>(null);
  const [lapsesAt, setLapsesAt] = useState<number | null>(null);
  const [read, setRead] = useState(0);
  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    getEvidenceLinks(competitor.id, controller.signal)
      .then((found) => { setLinks(found); setLapsesAt(linksLapseAt(found, Date.now())); })
      .catch(() => { if (!controller.signal.aborted) setLinks("unavailable"); });
    return () => { controller.abort(); };
  }, [competitor.id, wanted, read]);
  // Checked by the wall clock, not one long timer, so a tab held back in the
  // background or a laptop woken from sleep reads them again within moments.
  useEffect(() => {
    if (lapsesAt === null) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now < lapsesAt - LINK_RENEW_MARGIN_MS) return;
      // A link already lapsed is not offered while the new one is read.
      if (now >= lapsesAt) setLinks(null);
      setLapsesAt(null);
      setRead((count) => count + 1);
    }, LINK_CHECK_MS);
    return () => { window.clearInterval(timer); };
  }, [lapsesAt]);
  return links;
}

function EvidenceLine({ capture, links }: { readonly capture: CompetitorCapture; readonly links: ReadonlyMap<string, string | null> | "unavailable" | null }): ReactElement | null {
  if (capture.evidenceFileId === null) return null;
  const url = links === null || links === "unavailable" ? null : links.get(capture.evidenceFileId) ?? null;
  if (url !== null) {
    return (
      <p className="cw-capture__source">
        <a className="cw-link" href={url} target="_blank" rel="noopener noreferrer">Open the screenshot<span className="vv-sr-only"> for {capture.packageName} (opens in a new tab)</span></a>
      </p>
    );
  }
  return <p className="cw-capture__hint">{links === null ? "A screenshot is kept with it." : "A screenshot is kept with it; it cannot be opened from here."}</p>;
}

function CaptureItem({ capture, busy, replaced, links, onRecord, onSourceGone }: {
  readonly capture: CompetitorCapture;
  readonly busy: WatchBusy | null;
  readonly replaced: boolean;
  readonly links: ReadonlyMap<string, string | null> | "unavailable" | null;
  readonly onRecord?: () => void;
  readonly onSourceGone?: () => void;
}): ReactElement {
  const [confirming, setConfirming] = useState(false);
  return (
    <li className="cw-capture">
      <div className="cw-capture__head">
        <span className="cw-capture__name">{capture.packageName}</span>
        <span className="enq-chip pdk-chip cw-chip" data-freshness={replaced ? "replaced" : capture.freshness}>{replaced ? "Replaced" : FRESHNESS_WORDS[capture.freshness]}</span>
      </div>
      <p className="cw-capture__figure">{figureWords(capture)}</p>
      <p className="cw-capture__terms">{yearWords(capture.priceYear)} · {VAT_WORDS[capture.vat]} · {includesWords(capture.includes, capture.includesNote)}</p>
      <p className="cw-capture__source">
        {seenWords(capture.seenOn, capture.capturedByName)} · {sourceWords(capture.sourceKind, capture.sourceUrl)} ·{" "}
        <a className="cw-link" href={capture.sourceUrl} target="_blank" rel="noopener noreferrer">Open the source<span className="vv-sr-only"> for {capture.packageName} (opens in a new tab)</span></a>
      </p>
      <EvidenceLine capture={capture} links={links} />
      {capture.note !== null && <p className="cw-capture__note">{capture.note}</p>}
      {!replaced && <p className="cw-capture__hint">{FRESHNESS_HINTS[capture.freshness]}</p>}
      {capture.sourceGoneAt !== null && (
        <p className="cw-capture__hint">Marked gone by {capture.sourceGoneByName ?? "someone no longer on the team"}.</p>
      )}
      {!replaced && onRecord !== undefined && (
        confirming ? (
          <div className="enq-confirm cw-capture__confirm">
            <p className="enq-confirm__question">Mark its source gone?</p>
            <p className="enq-confirm__consequence">The figure stays on record, marked Source gone, and leaves the market context. It cannot be unmarked; a newer figure can be recorded at any time.</p>
            <div className="enq-actions">
              <button type="button" className="enq-cta" disabled={busy !== null} aria-busy={busy === "gone"} onClick={() => { onSourceGone?.(); }}>
                {busy === "gone" && <ActivityIndicator size={18} />}
                {busy === "gone" ? "Marking…" : "Mark gone"}
              </button>
              <button type="button" className="enq-quiet" disabled={busy !== null} onClick={() => { setConfirming(false); }}>Keep it</button>
            </div>
          </div>
        ) : (
          <div className="enq-actions cw-capture__actions">
            <button type="button" className="enq-quiet" disabled={busy !== null} onClick={onRecord}>Record a newer figure</button>
            {capture.sourceGoneAt === null && (
              <button type="button" className="enq-quiet" disabled={busy !== null} onClick={() => { setConfirming(true); }}>Source gone…</button>
            )}
          </div>
        )
      )}
    </li>
  );
}

function FiguresSection({ competitor, busy, onRecord, onSourceGone }: {
  readonly competitor: Competitor;
  readonly busy: WatchBusy | null;
  readonly onRecord: (replaces: CompetitorCapture | null) => void;
  readonly onSourceGone: (capture: CompetitorCapture) => void;
}): ReactElement {
  const headingId = useId();
  const { standing, replaced } = splitCaptures(competitor.captures);
  const links = useEvidenceLinks(competitor);
  return (
    <section className="enq-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Their figures</h3>
      {standing.length === 0 ? (
        <p className="pdk-quiet">No figure recorded yet. Record one from their own page or brochure, with the date you saw it.</p>
      ) : (
        <ul className="cw-captures">
          {standing.map((capture) => (
            <CaptureItem key={capture.id} capture={capture} busy={busy} replaced={false} links={links}
              onRecord={() => { onRecord(capture); }} onSourceGone={() => { onSourceGone(capture); }} />
          ))}
        </ul>
      )}
      {replaced.length > 0 && (
        <details className="cw-replaced">
          <summary>Replaced figures, {replaced.length.toLocaleString("en-GB")}</summary>
          <ul className="cw-captures">
            {replaced.map((capture) => <CaptureItem key={capture.id} capture={capture} busy={busy} replaced links={links} />)}
          </ul>
        </details>
      )}
    </section>
  );
}

function PageCheckSection({ competitor, timeZone, busy, onAllow, onStop, onDismiss, onRecord }: {
  readonly competitor: Competitor;
  readonly timeZone: string;
  readonly busy: WatchBusy | null;
  readonly onAllow: () => void;
  readonly onStop: () => void;
  readonly onDismiss: () => void;
  readonly onRecord: () => void;
}): ReactElement {
  const headingId = useId();
  const [termsRead, setTermsRead] = useState(false);
  const [robotsRead, setRobotsRead] = useState(false);
  const check = competitor.pageCheck;
  return (
    <section className="enq-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Weekly page check</h3>
      {competitor.pricePageUrl === null ? (
        <p className="pdk-quiet">No page with their prices is recorded. Add it with Change: a page on their own website.</p>
      ) : check.allowedAt === null ? (
        <>
          <p className="pdk-quiet">{pageCheckWords(check, timeZone)}</p>
          <fieldset className="cw-ticks">
            <legend>Before turning it on</legend>
            <label className="pdk-check"><input type="checkbox" checked={termsRead} onChange={(event) => { setTermsRead(event.target.checked); }} />I have read the site's terms, and they allow an automated check</label>
            <label className="pdk-check"><input type="checkbox" checked={robotsRead} onChange={(event) => { setRobotsRead(event.target.checked); }} />I have read its robots.txt, and it allows this page</label>
          </fieldset>
          <p className="enq-next__hint">At most once a week the check reads this one page, names itself as Venviewer's page check, obeys robots.txt and keeps no copy of the page: only enough to tell whether its words have changed, and the date. It never reads a price. Your name and the date are recorded.</p>
          <div className="enq-actions">
            <button type="button" className="enq-cta" disabled={busy !== null || !termsRead || !robotsRead} aria-busy={busy === "allow"} onClick={onAllow}>
              {busy === "allow" && <ActivityIndicator size={18} />}
              {busy === "allow" ? "Saving…" : "Allow the weekly check"}
            </button>
          </div>
        </>
      ) : (
        <>
          {check.changedAt !== null && (
            <div className="enq-confirm cw-changed">
              <p className="enq-confirm__question">Page changed: re-capture</p>
              <p className="enq-confirm__consequence">Found {momentWords(check.changedAt, timeZone)}. Its figures seen before then are due a check. Record what the page says now, or say it was no real change.</p>
              <div className="enq-actions">
                <button type="button" className="enq-cta" disabled={busy !== null} onClick={onRecord}>Record a newer figure</button>
                <button type="button" className="enq-quiet" disabled={busy !== null} aria-busy={busy === "dismiss"} onClick={onDismiss}>
                  {busy === "dismiss" && <ActivityIndicator size={16} />}
                  {busy === "dismiss" ? "Saving…" : "No real change"}
                </button>
              </div>
            </div>
          )}
          <p className="pdk-quiet">{pageCheckWords(check, timeZone)}</p>
          <div className="enq-actions">
            <button type="button" className="enq-quiet" disabled={busy !== null} aria-busy={busy === "stop"} onClick={onStop}>
              {busy === "stop" && <ActivityIndicator size={16} />}
              {busy === "stop" ? "Stopping…" : "Stop the check"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function LossesSection({ competitor, timeZone }: { readonly competitor: Competitor; readonly timeZone: string }): ReactElement {
  const headingId = useId();
  const { losses } = competitor;
  return (
    <section className="enq-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Deals lost to them</h3>
      {losses.count === 0 ? (
        <p className="pdk-quiet">No deal has been marked lost to them in the last twelve months.</p>
      ) : (
        <>
          <p className="pdk-quiet">{losses.count === 1 ? "1 deal" : `${losses.count.toLocaleString("en-GB")} deals`} marked lost to them in the last twelve months.</p>
          <ol className="enq-timeline">
            {losses.recent.map((loss) => (
              <li key={`${loss.at}-${loss.dealTitle}`}>
                <span className="enq-dot" aria-hidden="true" />
                <strong>{loss.dealTitle}</strong>
                {loss.reason !== null && <q className="pl-quote">{loss.reason}</q>}
                <span>{momentWords(loss.at, timeZone)}</span>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Adding or changing a venue
// ---------------------------------------------------------------------------

export interface CompetitorDraft {
  readonly name: string;
  readonly website: string;
  readonly pricePageUrl: string;
  readonly tier: CompetitorTier;
  readonly reason: string;
}

function draftOfCompetitor(competitor: Competitor | null): CompetitorDraft {
  return competitor === null
    ? { name: "", website: "", pricePageUrl: "", tier: "primary", reason: "" }
    : { name: competitor.name, website: competitor.website ?? "", pricePageUrl: competitor.pricePageUrl ?? "", tier: competitor.tier, reason: competitor.reason };
}

/** What stops a venue being saved, in the order the form reads. */
export function competitorDraftProblem(draft: CompetitorDraft): string | null {
  if (draft.name.trim() === "") return "Give the venue's name.";
  const website = draft.website.trim();
  if (website !== "") {
    const refused = websiteRefusal(website);
    if (refused !== null) return refused;
  }
  const page = draft.pricePageUrl.trim();
  if (page !== "") {
    const refused = pricePageRefusal(page, website === "" ? null : website);
    if (refused !== null) return refused;
  }
  if (draft.reason.trim() === "") return "Say why it is in the set: who it competes for, and how.";
  return null;
}

/** A venue's fields as the watch stores them: an address left blank is null. */
type CompetitorFields = Readonly<Pick<Competitor, CompetitorSeenField>>;

function fieldsOfCompetitor(competitor: CompetitorFields): CompetitorFields {
  return { name: competitor.name, website: competitor.website, pricePageUrl: competitor.pricePageUrl, tier: competitor.tier, reason: competitor.reason };
}

function fieldsOfDraft(draft: CompetitorDraft): CompetitorFields {
  const address = (value: string): string | null => value.trim() === "" ? null : value.trim();
  return { name: draft.name.trim(), website: address(draft.website), pricePageUrl: address(draft.pricePageUrl), tier: draft.tier, reason: draft.reason.trim() };
}

const SEEN_FIELDS: readonly CompetitorSeenField[] = ["name", "website", "pricePageUrl", "tier", "reason"];

/**
 * What is typed stays when the form is put away (desk-words.ts), over the
 * venue as it then stands: a colleague's change shows in every field left
 * alone, and under the person's own words in one they both changed.
 */
export function CompetitorForm({ venueId, competitor, today, saving: savingHere, waiting, error, headingRef, onCancel, onSave, onChange }: {
  readonly venueId: string;
  readonly competitor: Competitor | null;
  readonly today: string;
  readonly saving: boolean;
  /** Another change is being saved, and this one waits for it. */
  readonly waiting: boolean;
  readonly error: string | null;
  readonly headingRef: RefObject<HTMLHeadingElement>;
  readonly onCancel: () => void;
  /** Adds a new venue. */
  readonly onSave: (body: CompetitorCreate) => void;
  /** Changes the venue open: only the fields the person changed, with what
   *  they saw of each. */
  readonly onChange: (body: CompetitorUpdate) => void;
}): ReactElement {
  const [kept, keep] = useDeskWords("competitor", competitorRecord(venueId, competitor?.id ?? null));
  // Sent from here, or from a desk the person has left and come back to.
  const saving = savingHere || kept?.sending === true;
  const standing = draftOfCompetitor(competitor);
  const changes = kept?.changes ?? [];
  const draft = withChanges(standing, changes);
  // The venue as it is shown beside what was typed: what a change says the
  // person saw.
  const base = competitor === null ? null : fieldsOfCompetitor(competitor);
  const both = base === null ? [] : changedByBoth(standing, changes).map(({ field }) => field);
  const formId = useId();
  const [tried, setTried] = useState(false);
  const problem = competitorDraftProblem(draft);
  const set = <K extends keyof CompetitorDraft>(key: K, value: CompetitorDraft[K]): void => {
    const next = changeRecord(standing, changes, { [key]: value });
    keep(next.length === 0 ? null : { venueId, id: competitor?.id ?? null, name: competitor?.name ?? null, changes: next, sending: false });
  };
  const letGo = (): void => {
    keep(null);
    onCancel();
  };
  const typed = fieldsOfDraft(draft);
  const addressChanged = base !== null && (typed.website !== base.website || typed.pricePageUrl !== base.pricePageUrl);
  const hintId = (field: CompetitorSeenField): string => `${formId}-${field}-elsewhere`;
  /** The field is described by the hint that speaks of it, once there is one. */
  const describedBy = (field: CompetitorSeenField): string | undefined => both.includes(field) ? hintId(field) : undefined;
  const savedElsewhere = (field: CompetitorSeenField): ReactElement | null => !both.includes(field) ? null : (
    <p className="pdk-quiet pdk-field--wide" id={hintId(field)} data-testid={`competitor-${field}-elsewhere`}>
      {savedElsewhereWords(standing[field].trim() === "" ? LEFT_BLANK : standing[field])}
    </p>
  );
  const consequence = competitor === null
    ? `Adds ${draft.name.trim() === "" ? "the venue" : draft.name.trim()} to the set, to be reviewed again on ${dateWords(reviewDueFrom(today))}. Its page check stays off until you allow it.`
    : addressChanged && competitor.pageCheck.allowedAt !== null
      ? "Changing the website or the page turns the weekly check off until someone records again that it is allowed."
      : "Saves the change. Its figures and the deals lost to it stay with it.";

  const save = (): void => {
    setTried(true);
    if (problem !== null || saving || waiting) return;
    if (base === null) {
      onSave({ name: typed.name, website: typed.website, pricePageUrl: typed.pricePageUrl, tier: typed.tier, reason: typed.reason });
      return;
    }
    // Only what the person changed is sent, with what they saw of it, so a
    // colleague's address, permission, tier or reason saved meanwhile is
    // never put back.
    const changed = SEEN_FIELDS.filter((field) => typed[field] !== base[field]);
    if (changed.length === 0) {
      letGo();
      return;
    }
    const body: CompetitorUpdate = {
      ...(changed.includes("name") ? { name: draft.name.trim() } : {}),
      ...(changed.includes("website") ? { website: typed.website } : {}),
      ...(changed.includes("pricePageUrl") ? { pricePageUrl: typed.pricePageUrl } : {}),
      ...(changed.includes("tier") ? { tier: draft.tier } : {}),
      ...(changed.includes("reason") ? { reason: draft.reason.trim() } : {}),
    };
    const seen: CompetitorSeen = {
      ...(changed.includes("name") ? { name: base.name } : {}),
      ...(changed.includes("website") ? { website: base.website } : {}),
      ...(changed.includes("pricePageUrl") ? { pricePageUrl: base.pricePageUrl } : {}),
      ...(changed.includes("tier") ? { tier: base.tier } : {}),
      ...(changed.includes("reason") ? { reason: base.reason } : {}),
    };
    onChange({ ...body, seen });
  };

  return (
    <form className="pdk-form" onSubmit={(event) => { event.preventDefault(); save(); }} noValidate>
      <p className="enq-eyebrow">The competitor set</p>
      <h2 className="enq-panel__name" ref={headingRef} tabIndex={-1}>{competitor === null ? "Add a venue" : `Change ${competitor.name}`}</h2>
      <div className="pdk-fields">
        <label className="pdk-field pdk-field--wide">
          <span>Name</span>
          <input value={draft.name} maxLength={160} disabled={saving} aria-describedby={describedBy("name")} onChange={(event) => { set("name", event.target.value); }} />
        </label>
        {savedElsewhere("name")}
        <label className="pdk-field pdk-field--wide">
          <span>Their website</span>
          <input type="url" inputMode="url" value={draft.website} placeholder="https://" maxLength={2000} disabled={saving} aria-describedby={describedBy("website")}
            onChange={(event) => { set("website", event.target.value); }} />
        </label>
        {savedElsewhere("website")}
        <label className="pdk-field pdk-field--wide">
          <span>The page with their prices, on that website (optional)</span>
          <input type="url" inputMode="url" value={draft.pricePageUrl} placeholder="https://" maxLength={2000} disabled={saving} aria-describedby={describedBy("pricePageUrl")}
            onChange={(event) => { set("pricePageUrl", event.target.value); }} />
        </label>
        {savedElsewhere("pricePageUrl")}
        {/* Of two, a choice that both have changed is the same choice. */}
        <fieldset className="pdk-pair pdk-field--wide">
          <legend>In the set as</legend>
          {(["primary", "secondary"] as const).map((tier) => (
            <label key={tier} className="pdk-check">
              <input type="radio" name="cw-tier" checked={draft.tier === tier} disabled={saving} onChange={() => { set("tier", tier); }} />
              {tierWords(tier)}
            </label>
          ))}
        </fieldset>
        <label className="pdk-field pdk-field--wide">
          <span>Why it is in the set</span>
          <textarea className="cw-textarea" rows={3} value={draft.reason} maxLength={400} disabled={saving}
            aria-invalid={tried && draft.reason.trim() === "" ? "true" : undefined} aria-describedby={describedBy("reason")}
            onChange={(event) => { set("reason", event.target.value); }} />
        </label>
        {savedElsewhere("reason")}
      </div>
      {tried && problem !== null && <p className="pdk-problem" role="alert">{problem}</p>}
      {error !== null && <p className="enq-confirm__error" role="alert">{error}</p>}
      <p className="enq-confirm__consequence pdk-consequence">{consequence}</p>
      {waiting && <p className="pdk-problem">Waiting for the other change to save.</p>}
      <div className="enq-actions pdk-form__actions">
        <button type="submit" className="enq-cta" disabled={saving || waiting} aria-busy={saving}>
          {saving && <ActivityIndicator size={18} />}
          {saving ? "Saving…" : competitor === null ? "Add to the set" : "Save the change"}
        </button>
        <button type="button" className="enq-quiet" disabled={saving} onClick={letGo}>{kept === null ? "Cancel" : "Discard changes"}</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Recording a figure
// ---------------------------------------------------------------------------

export interface CaptureDraft {
  readonly sourceKind: CaptureSourceKind;
  readonly sourceUrl: string;
  readonly seenOn: string;
  readonly packageName: string;
  readonly price: string;
  readonly priceBasis: PriceBasis;
  readonly guests: string;
  readonly priceYear: string;
  readonly noYear: boolean;
  readonly includes: readonly CaptureInclude[];
  readonly includesNote: string;
  readonly vat: VatStatement | null;
  readonly note: string;
}

export function captureDraft(competitor: Pick<Competitor, "pricePageUrl">, replaces: CompetitorCapture | null, today: string): CaptureDraft {
  if (replaces !== null) {
    return {
      sourceKind: replaces.sourceKind, sourceUrl: replaces.sourceUrl, seenOn: today, packageName: replaces.packageName, price: "",
      priceBasis: replaces.priceBasis, guests: replaces.guests === null ? "" : String(replaces.guests),
      priceYear: replaces.priceYear === null ? "" : String(replaces.priceYear), noYear: replaces.priceYear === null,
      includes: replaces.includes, includesNote: replaces.includesNote ?? "", vat: replaces.vat, note: "",
    };
  }
  return {
    sourceKind: "own_page", sourceUrl: competitor.pricePageUrl ?? "", seenOn: today, packageName: "", price: "", priceBasis: "per_head",
    guests: "", priceYear: "", noYear: false, includes: [], includesNote: "", vat: null, note: "",
  };
}

function priceRefusal(typed: string): string {
  return poundsRefusal(typed, "Give the price in pounds, such as 130 or 11,000.");
}

/** The draft as the API takes it, or the first thing wrong with it. */
export function readCaptureDraft(draft: CaptureDraft, website: string | null, today: string): { readonly body: CaptureCreateInput } | { readonly problem: string; readonly about?: "price" } {
  const url = draft.sourceUrl.trim();
  if (url === "") return { problem: "Give the address of the page or brochure you saw it on." };
  const refused = captureSourceRefusal(url, draft.sourceKind, website);
  if (refused !== null) return { problem: refused };
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(draft.seenOn)) return { problem: "Give the date you saw it." };
  if (draft.seenOn > today) return { problem: "The date seen cannot be after today." };
  if (draft.packageName.trim() === "") return { problem: "Give the package's name, as they write it." };
  const amountMinor = poundsTyped(draft.price);
  if (amountMinor === null) return { problem: priceRefusal(draft.price), about: "price" };
  const guests = draft.guests.trim() === "" ? null : Number(draft.guests.trim());
  if (guests !== null && (!Number.isInteger(guests) || guests < 1 || guests > 5000)) return { problem: "Give the guests as a whole number." };
  const year = draft.noYear ? null : Number(draft.priceYear.trim());
  if (year !== null && (draft.priceYear.trim() === "" || !Number.isInteger(year) || year < 2000 || year > 2100)) {
    return { problem: "Give the year the price is for, or tick that the page gives none." };
  }
  if (draft.vat === null) return { problem: "Say what the page says about VAT." };
  return {
    body: {
      sourceUrl: url, sourceKind: draft.sourceKind, seenOn: draft.seenOn, packageName: draft.packageName.trim(), amountMinor,
      currency: "GBP", priceBasis: draft.priceBasis, guests, priceYear: year, includes: [...draft.includes],
      includesNote: draft.includesNote.trim() === "" ? null : draft.includesNote.trim(), vat: draft.vat,
      evidenceFileId: null, note: draft.note.trim() === "" ? null : draft.note.trim(), supersedesId: null,
    },
  };
}

function evidenceProblem(file: File | null): string | null {
  if (file === null) return null;
  if (!EVIDENCE_TYPES.includes(file.type)) return "A screenshot must be a PNG, JPEG or WebP image, or a PDF.";
  const limit = file.type === "application/pdf" ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
  if (file.size > limit) return file.type === "application/pdf" ? "A PDF must be under 25 MB." : "An image must be under 10 MB.";
  return null;
}

/** What is seen is kept as it is typed (desk-words.ts), its screenshot too,
 *  until the figure is saved or let go. */
export function CaptureForm({ venueId, competitor, replaces, today, saving: savingHere, waiting, uploadPercent, error, headingRef, onCancel, onSave }: {
  readonly venueId: string;
  readonly competitor: Competitor;
  readonly replaces: CompetitorCapture | null;
  readonly today: string;
  readonly saving: boolean;
  /** Another change is being saved, and this one waits for it. */
  readonly waiting: boolean;
  /** Measured upload progress while a screenshot goes up; null otherwise. */
  readonly uploadPercent: number | null;
  readonly error: string | null;
  readonly headingRef: RefObject<HTMLHeadingElement>;
  readonly onCancel: () => void;
  readonly onSave: (body: CaptureCreateInput, evidence: File | null) => void;
}): ReactElement {
  const [kept, keep] = useDeskWords("figure", captureRecord(venueId, competitor.id, replaces));
  // As for a venue: from here, or from a desk come back to.
  const saving = savingHere || kept?.sending === true;
  const [opened] = useState(() => captureDraft(competitor, replaces, today));
  const draft = kept?.draft ?? opened;
  const file = kept?.file ?? null;
  // A file kept from before cannot be put back in the browser's own control,
  // which would say that none is chosen: it is named in its place.
  const [pickedHere, setPickedHere] = useState(false);
  const focusFile = useRef(false);
  const [tried, setTried] = useState(false);
  const read = readCaptureDraft(draft, competitor.website, today);
  const fileProblem = evidenceProblem(file);
  const problem = "problem" in read ? read.problem : fileProblem;
  const price = useFigureFault(draft.price, poundsTyped, priceRefusal);
  // Said beside the price itself, and not a second time at the foot of the form.
  const saidAbove = "problem" in read && read.about === "price" && price.fault !== null;
  const hold = (next: CaptureDraft, evidence: File | null): void => {
    const asOpened = evidence === null && JSON.stringify(next) === JSON.stringify(opened);
    keep(asOpened ? null : { venueId, competitorId: competitor.id, competitorName: competitor.name, replaces, draft: next, file: evidence, sending: false });
  };
  const set = <K extends keyof CaptureDraft>(key: K, value: CaptureDraft[K]): void => { hold({ ...draft, [key]: value }, file); };
  const toggleInclude = (entry: CaptureInclude): void => {
    set("includes", draft.includes.includes(entry) ? draft.includes.filter((item) => item !== entry) : [...draft.includes, entry]);
  };

  const save = (): void => {
    setTried(true);
    if ("problem" in read && read.about === "price") price.refuse();
    if (saving || waiting || !("body" in read) || fileProblem !== null) return;
    onSave({ ...read.body, supersedesId: replaces?.id ?? null }, file);
  };

  const seen = /^\d{4}-\d{2}-\d{2}$/u.test(draft.seenOn) ? dateWords(draft.seenOn) : "on the date you give";
  return (
    <form className="pdk-form" onSubmit={(event) => { event.preventDefault(); save(); }} noValidate>
      <p className="enq-eyebrow">{competitor.name}</p>
      <h2 className="enq-panel__name" ref={headingRef} tabIndex={-1}>{replaces === null ? "Record a figure" : "Record a newer figure"}</h2>
      {replaces !== null && <p className="pdk-quiet">For {replaces.packageName}, last seen {dateWords(replaces.seenOn)} at {figureWords(replaces)}.</p>}
      <div className="pdk-fields">
        <fieldset className="pdk-pair pdk-field--wide">
          <legend>Where you saw it</legend>
          <label className="pdk-check"><input type="radio" name="cw-kind" checked={draft.sourceKind === "own_page"} disabled={saving} onChange={() => { set("sourceKind", "own_page"); }} />Their own website</label>
          <label className="pdk-check"><input type="radio" name="cw-kind" checked={draft.sourceKind === "brochure"} disabled={saving} onChange={() => { set("sourceKind", "brochure"); }} />Their brochure</label>
        </fieldset>
        <label className="pdk-field pdk-field--wide">
          <span>{draft.sourceKind === "own_page" ? "The page's address" : "The brochure's address"}</span>
          <input type="url" inputMode="url" value={draft.sourceUrl} placeholder="https://" maxLength={2000} disabled={saving} onChange={(event) => { set("sourceUrl", event.target.value); }} />
        </label>
        <label className="pdk-field">
          <span>Seen on</span>
          <input type="date" value={draft.seenOn} max={today} disabled={saving} onChange={(event) => { set("seenOn", event.target.value); }} />
        </label>
        <label className="pdk-field">
          <span>Package, as they name it</span>
          <input value={draft.packageName} maxLength={160} disabled={saving} onChange={(event) => { set("packageName", event.target.value); }} />
        </label>
        <label className="pdk-field">
          <span>Price, £</span>
          <input inputMode="decimal" value={draft.price} disabled={saving}
            aria-invalid={price.fault !== null} aria-describedby={price.fault === null ? undefined : price.faultId}
            onBlur={price.leave} onChange={(event) => { set("price", event.target.value); }} />
        </label>
        {price.fault !== null && <p className="pdk-problem pdk-field--wide" id={price.faultId} role="alert">{price.fault}</p>}
        <fieldset className="pdk-pair">
          <legend>Charged</legend>
          <label className="pdk-check"><input type="radio" name="cw-basis" checked={draft.priceBasis === "per_head"} disabled={saving} onChange={() => { set("priceBasis", "per_head"); }} />A head</label>
          <label className="pdk-check"><input type="radio" name="cw-basis" checked={draft.priceBasis === "fixed"} disabled={saving} onChange={() => { set("priceBasis", "fixed"); }} />In total</label>
        </fieldset>
        <label className="pdk-field">
          <span>{draft.priceBasis === "per_head" ? "At least how many guests (optional)" : "For how many guests (optional)"}</span>
          <input inputMode="numeric" value={draft.guests} disabled={saving} onChange={(event) => { set("guests", event.target.value); }} />
        </label>
        <div className="pdk-field">
          <label className="cw-stack">
            <span>The year it is for</span>
            <input inputMode="numeric" value={draft.noYear ? "" : draft.priceYear} disabled={saving || draft.noYear}
              onChange={(event) => { set("priceYear", event.target.value); }} />
          </label>
          <label className="pdk-check"><input type="checkbox" checked={draft.noYear} disabled={saving} onChange={(event) => { set("noYear", event.target.checked); }} />The page gives no year</label>
        </div>
        <fieldset className="pdk-pair pdk-field--wide cw-includes">
          <legend>What it includes</legend>
          {CAPTURE_INCLUDES.map((entry) => (
            <label key={entry} className="pdk-check">
              <input type="checkbox" checked={draft.includes.includes(entry)} disabled={saving} onChange={() => { toggleInclude(entry); }} />
              {capitalised(INCLUDE_WORDS[entry])}
            </label>
          ))}
        </fieldset>
        <label className="pdk-field pdk-field--wide">
          <span>Anything else it includes (optional)</span>
          <input value={draft.includesNote} maxLength={400} disabled={saving} onChange={(event) => { set("includesNote", event.target.value); }} />
        </label>
        <fieldset className="pdk-pair pdk-field--wide">
          <legend>VAT, as the page says</legend>
          {(["included", "excluded", "not_stated"] as const).map((vat) => (
            <label key={vat} className="pdk-check">
              <input type="radio" name="cw-vat" checked={draft.vat === vat} disabled={saving} onChange={() => { set("vat", vat); }} />
              {capitalised(VAT_WORDS[vat])}
            </label>
          ))}
        </fieldset>
        {file !== null && !pickedHere ? (
          <div className="pdk-field pdk-field--wide">
            <span>A screenshot or the brochure (optional)</span>
            <p className="pdk-quiet">{file.name}</p>
            <button type="button" className="enq-quiet" disabled={saving} aria-label={`Take out ${file.name}`}
              onClick={() => { focusFile.current = true; hold(draft, null); }}>Take it out</button>
          </div>
        ) : (
          <label className="pdk-field pdk-field--wide">
            <span>A screenshot or the brochure (optional)</span>
            <input type="file" accept={EVIDENCE_TYPES.join(",")} disabled={saving}
              ref={(input) => {
                if (input === null || !focusFile.current) return;
                focusFile.current = false;
                input.focus();
              }}
              onChange={(event) => {
                setPickedHere(true);
                hold(draft, event.target.files?.[0] ?? null);
              }} />
          </label>
        )}
        <label className="pdk-field pdk-field--wide">
          <span>Note (optional)</span>
          <input value={draft.note} maxLength={1000} disabled={saving} onChange={(event) => { set("note", event.target.value); }} />
        </label>
      </div>
      {tried && problem !== null && !saidAbove && <p className="pdk-problem" role="alert">{problem}</p>}
      {error !== null && <p className="enq-confirm__error" role="alert">{error}</p>}
      {uploadPercent !== null && <ActivityStatus progress={uploadPercent}>Storing the screenshot…</ActivityStatus>}
      <p className="enq-confirm__consequence pdk-consequence">
        Saving adds this figure, seen {seen}, to {competitor.name}'s record under your name. It is never edited afterwards; a newer figure replaces it.
        {replaces !== null ? ` It replaces the figure seen ${dateWords(replaces.seenOn)}.` : ""}
      </p>
      {waiting && <p className="pdk-problem">Waiting for the other change to save.</p>}
      <div className="enq-actions pdk-form__actions">
        <button type="submit" className="enq-cta" disabled={saving || waiting} aria-busy={saving}>
          {saving && <ActivityIndicator size={18} />}
          {saving ? "Saving…" : "Save the figure"}
        </button>
        <button type="button" className="enq-quiet" disabled={saving}
          onClick={() => { keep(null); onCancel(); }}>{kept === null ? "Cancel" : "Discard this figure"}</button>
      </div>
    </form>
  );
}
