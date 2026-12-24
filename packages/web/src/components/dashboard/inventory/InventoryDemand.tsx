import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import type { InventoryAssessment, InventoryAssessmentItem, InventoryRemedy, InventoryReservationRelease, InventoryReservationSource, InventoryWindow } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ActivityStatus } from "../../shared/Activity.js";
import { NotSavedYet, type NotSaved } from "../NotSavedYet.js";
import { keepWords, useUnsavedRecords } from "../desk-words.js";
import { assessVenueInventory, getInventoryRemedy } from "../../../api/venue-inventory-demand.js";
import { InventoryWindowForm } from "./InventoryWindowForm.js";
import { defaultInventoryWindow, inventoryClockLabel, inventoryWindowInput, localInventoryInstant, type InventoryWindowDraft } from "./inventory-window.js";
import { afterOwnStep, inventoryErrorMessage } from "./inventory-form.js";
import { InventoryDemandEvidence } from "./InventoryDemandEvidence.js";
import { InventoryActionDialog } from "./InventoryActionDialog.js";
import { InventoryReservationReview, ReservationReceipt } from "./InventoryReservationReview.js";
import { InventoryRemedyForm, InventoryRemedyReview } from "./InventoryRemedyReview.js";
import { inventoryActionKey, readInventoryAction, runInventoryAction, writeInventoryAction, type InventoryPendingAction } from "./inventory-action-pending.js";
import { decisionTitle, forgetTyped, keepTyped, sameWindow, typedFor, type KeptDecision } from "./stock-unsaved.js";

type Review = { readonly kind: "source"; readonly source: InventoryReservationSource }
  | { readonly kind: "prepare"; readonly item: InventoryAssessmentItem; readonly again: InventoryRemedy | null }
  | { readonly kind: "remedy"; readonly remedy: InventoryRemedy; readonly original: InventoryRemedy | null }
  | { readonly kind: "receipt"; readonly release: InventoryReservationRelease; readonly replayed: boolean; readonly timeZone: string }
  | { readonly kind: "pending" } | { readonly kind: "loading"; readonly remedyId: string; readonly original: InventoryRemedy | null }
  | { readonly kind: "readError"; readonly remedyId: string; readonly message: string; readonly original: InventoryRemedy | null };

function reviewTitle(review: Review): string {
  switch (review.kind) {
    case "source": return "Review reservation";
    case "prepare": return "Prepare internal request";
    case "remedy": return review.remedy.kind === "hire_request" ? "Hire request" : "Stock inspection";
    case "receipt": return "Reservation decision recorded";
    case "pending": return "Check recorded result";
    case "loading": return "Opening internal request";
    case "readError": return "Request unavailable";
  }
}

/** Where a decision not recorded yet is taken up again in this assessment; null when it cannot be from here. */
function reviewIn(assessment: InventoryAssessment, kept: KeptDecision): Review | null {
  if (kept.form === "reservation") {
    const source = assessment.sources.find((entry) => entry.eventId === kept.words.eventId && entry.spaceId === kept.words.spaceId);
    return source === undefined ? null : { kind: "source", source };
  }
  const item = assessment.coverage === "historical_unsupported" ? undefined
    : assessment.items.find((entry) => entry.assetDefinitionId === kept.words.assetDefinitionId);
  return item === undefined ? null : { kind: "prepare", item, again: null };
}

/** Why no period can bring it back; null while one may. */
function goneFrom(assessment: InventoryAssessment, kept: KeptDecision): string | null {
  if (kept.form === "request") return assessment.items.some((item) => item.assetDefinitionId === kept.words.assetDefinitionId)
    ? null : "is about an item no longer in the catalogue";
  return sameWindow(assessment.window, kept.words.window) && reviewIn(assessment, kept) === null
    ? "is about a room no longer among that period's events" : null;
}

export interface InventoryDemandContext {
  readonly assessment: InventoryAssessment | null;
  readonly assessmentCurrent: boolean;
  readonly loading: boolean;
  readonly canAct: boolean;
  readonly windowForm: ReactNode;
  readonly onRemedy: (item: InventoryAssessmentItem) => void;
}

function windowDraft(window: InventoryWindow): InventoryWindowDraft {
  return { startsAt: localInventoryInstant(new Date(window.startsAt)), endsAt: localInventoryInstant(new Date(window.endsAt)) };
}

export function InventoryDemand({ actorId, venueId, refreshKey, children }: {
  readonly actorId: string; readonly venueId: string; readonly refreshKey: string | number;
  readonly children?: (context: InventoryDemandContext) => ReactNode;
}): ReactElement {
  const key = inventoryActionKey(actorId, venueId);
  const [pending, setPending] = useState(() => readInventoryAction(key));
  const person = useAuthStore((store) => store.user?.id ?? "");
  // The period on the form, which is made afresh when a kept decision brings its own.
  const [period, setPeriod] = useState(() => ({ turn: 0,
    draft: pending === null ? defaultInventoryWindow() : windowDraft(pending.kind === "approve" ? pending.window : pending.input.window) }));
  const [window, setWindow] = useState<InventoryWindow | null>(() => {
    const parsed = inventoryWindowInput(period.draft); return parsed.success ? parsed.data : null;
  });
  const [assessment, setAssessment] = useState<InventoryAssessment | null>(null);
  const [loading, setLoading] = useState(false);
  const [assessmentUsable, setAssessmentUsable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [identityConflict, setIdentityConflict] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [view, setView] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const detailController = useRef<AbortController | null>(null);
  const refreshController = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  /** A decision not recorded yet, to open as soon as its period has been read. */
  const reopening = useRef<KeptDecision | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const noticeText = useRef<HTMLParagraphElement>(null);
  const [noticesSaid, setNoticesSaid] = useState(0);
  /** Said where the keyboard then is: what it was on has gone from the screen. */
  const say = (text: string): void => { setNotice(text); setNoticesSaid((count) => count + 1); };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; detailController.current?.abort(); refreshController.current?.abort(); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    detailController.current?.abort();
    refreshController.current?.abort();
    setView((current) => current?.kind === "pending" ? current : null);
    setAssessment(null); setAssessmentUsable(false); setError(null);
    if (window === null) { setLoading(false); return () => { controller.abort(); }; }
    setLoading(true);
    void assessVenueInventory(venueId, window, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setAssessment(result); setAssessmentUsable(true);
      const kept = reopening.current;
      reopening.current = null;
      if (kept === null) return;
      const review = reviewIn(result, kept);
      if (review !== null) setView(review);
      else say(`${decisionTitle(kept)} cannot be opened from the records as they stand. What you typed is kept.`);
    }).catch((failure: unknown) => {
      if (controller.signal.aborted) return;
      reopening.current = null;
      setError(inventoryErrorMessage(failure));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); };
  }, [venueId, window, refreshKey, retry]);

  // A closing review hands the keyboard back to what opened it. Where that
  // has gone with it, the keyboard goes to this section, not to the page.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (view === null && wasOpen.current && document.activeElement === document.body) heading.current?.focus();
    wasOpen.current = view !== null;
  }, [view]);
  useEffect(() => { if (noticesSaid > 0) noticeText.current?.focus(); }, [noticesSaid]);

  const close = (): void => {
    if (busyRef.current) return;
    detailController.current?.abort(); setView(null); if (pending === null && assessmentUsable) setError(null);
  };
  const refreshAssessment = (message = "Current assessment could not be refreshed. The recorded request remains readable."): void => {
    if (window === null) return;
    refreshController.current?.abort();
    const controller = new AbortController(); refreshController.current = controller;
    setLoading(true); setAssessmentUsable(false);
    void assessVenueInventory(venueId, window, controller.signal).then((current) => {
      if (!controller.signal.aborted) { setAssessment(current); setAssessmentUsable(true); }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(`${message} ${inventoryErrorMessage(failure)}`);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
  };
  const perform = async (action: InventoryPendingAction): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setPending(action); writeInventoryAction(key, action);
    setError(null); setIdentityConflict(false); setNotice(null); setView({ kind: "pending" });
    try {
      const response = await runInventoryAction(venueId, action);
      writeInventoryAction(key, null);
      forgetTyped(person, venueId, action);
      if (!mounted.current) return;
      setPending(null);
      if (response.kind === "reservation") {
        setAssessment(response.result.assessment);
        setAssessmentUsable(true);
        setView({ kind: "receipt", release: response.result.release, replayed: response.result.replayed, timeZone: response.result.assessment.timeZone });
      } else {
        const remedy = response.result.remedy;
        if (response.result.replayed) readRequest(remedy.id, remedy);
        else {
          setAssessment((current) => current === null ? null : { ...current,
            remedies: [...current.remedies.filter((entry) => entry.id !== remedy.id), remedy] });
          setView({ kind: "remedy", remedy, original: null });
        }
        if (action.kind === "approve" && !response.result.replayed)
          refreshAssessment("The request was approved, but the current assessment could not be refreshed.");
      }
    } catch (failure: unknown) {
      if (!mounted.current) return;
      if (failure instanceof ApiError && ["INVENTORY_IDEMPOTENCY_CONFLICT", "IDEMPOTENCY_CONFLICT"].includes(failure.code)) {
        setIdentityConflict(true);
        setError("This command identifier conflicts with a recorded action. Automatic retries have stopped. Review the retained attempt and venue records before preparing another action.");
      } else if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500) {
        writeInventoryAction(key, null); setPending(null); setView(null);
        const kept = keepTyped(person, venueId, action) ? " What you typed is kept." : "";
        if (failure.status === 409) {
          say(`Facts changed. Review a fresh assessment before choosing an action.${kept}`);
          setRetry((value) => value + 1);
        } else say(`${inventoryErrorMessage(failure)}${kept}`);
      } else setError(`The result is not confirmed.${afterOwnStep(failure)}`);
    } finally {
      busyRef.current = false; if (mounted.current) setBusy(false);
    }
  };
  const readRequest = (remedyId: string, original: InventoryRemedy | null = null): void => {
    detailController.current?.abort();
    const controller = new AbortController(); detailController.current = controller;
    setView({ kind: "loading", remedyId, original });
    void getInventoryRemedy(venueId, remedyId, controller.signal).then((remedy) => {
      if (!controller.signal.aborted) {
        const known = assessment?.remedies.find((entry) => entry.id === remedy.id);
        setAssessment((current) => current === null ? null : { ...current,
          remedies: [...current.remedies.filter((entry) => entry.id !== remedy.id), remedy] });
        setView({ kind: "remedy", remedy, original });
        if (original !== null || known?.status !== remedy.status || known.check !== remedy.check) refreshAssessment();
      }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setView({ kind: "readError", remedyId, message: inventoryErrorMessage(failure), original });
    });
  };
  const openRequest = (remedyId: string): void => {
    if (pending === null && !busyRef.current && assessmentUsable) readRequest(remedyId);
  };
  const onAction = (action: InventoryPendingAction): void => { if (pending === null && assessmentUsable) void perform(action); };

  const kept: readonly KeptDecision[] = [
    ...useUnsavedRecords("reservation").map(({ record, words }) => ({ form: "reservation" as const, record, words })),
    ...useUnsavedRecords("request").map(({ record, words }) => ({ form: "request" as const, record, words })),
  ];
  const unconfirmed = pending === null ? null : typedFor(venueId, pending);
  const waiting = busy || pending !== null || loading;
  const takeUp = (decision: KeptDecision): void => {
    if (waiting) return;
    const review = assessmentUsable && assessment !== null ? reviewIn(assessment, decision) : null;
    if (review !== null) { setView(review); return; }
    const draft = decision.form === "reservation" ? windowDraft(decision.words.window) : defaultInventoryWindow();
    const parsed = inventoryWindowInput(draft);
    if (!parsed.success) return;
    reopening.current = decision;
    setNotice(null); setPeriod(({ turn }) => ({ turn: turn + 1, draft })); setWindow(parsed.data);
  };
  const notRecorded = kept.filter(({ form, record, words }) => words.venueId === venueId
    && !(unconfirmed?.form === form && unconfirmed.record === record)).map((decision): NotSaved => {
    const gone = assessmentUsable && assessment !== null ? goneFrom(assessment, decision) : null;
    return { key: `${decision.form}:${decision.record}`, title: decisionTitle(decision), opening: waiting,
      onOpen: gone === null ? () => { takeUp(decision); } : null, ...(gone === null ? {} : { gone }),
      onLetGo: () => { keepWords(person, decision.form, decision.record, null); heading.current?.focus(); } };
  });

  const windowForm = <InventoryWindowForm key={period.turn} initial={period.draft} disabled={pending !== null || busy} busy={loading}
    onChange={() => { setWindow(null); setNotice(null); }} onAssess={(value) => { setWindow(value); setNotice(null); }} />;
  const canAct = !busy && pending === null && !loading && assessmentUsable;
  return <>{children?.({ assessment, assessmentCurrent: assessmentUsable, loading, canAct, windowForm,
    onRemedy: (item) => { if (canAct) setView({ kind: "prepare", item, again: null }); } })}
  <section className="inventory-demand" id="inventory-decisions" aria-labelledby="inventory-demand-title">
    <div className="inventory-section-heading"><h2 id="inventory-demand-title" ref={heading} tabIndex={-1}>Demand & decisions</h2></div>
    <div role="status"><NotSavedYet on="stock" intro="Not recorded yet:" items={notRecorded} /></div>
    {pending !== null && view?.kind !== "pending" ? <section className="inventory-notice" role="status"><h3>An earlier action is not confirmed</h3>
      <p>{pending.title}. Check its recorded result before making another reservation or request.</p>
      <button type="button" className="inventory-button" disabled={busy} onClick={() => {
        if (identityConflict) setView({ kind: "pending" }); else void perform(pending);
      }}>{identityConflict ? "Review command conflict" : "Check recorded result"}</button></section> : null}
    {children === undefined ? windowForm : null}
    {notice !== null ? <p className="inventory-notice" role="status" ref={noticeText} tabIndex={-1}>{notice}</p> : null}
    {error !== null && view?.kind !== "pending" ? <p className="inventory-error" role="alert">{error}</p> : null}
    {loading ? <ActivityStatus className="inventory-muted">Assessing recorded demand and stock…</ActivityStatus> : null}
    {window === null ? <p className="inventory-muted">Assess the selected window to review current choices.</p> : null}
    {assessment !== null ? <InventoryDemandEvidence assessment={assessment} disabled={busy || pending !== null || loading || !assessmentUsable}
      onSource={(source) => { setView({ kind: "source", source }); }} onRemedy={(item) => { setView({ kind: "prepare", item, again: null }); }} onRequest={openRequest} /> : null}
    {view !== null ? <InventoryActionDialog title={reviewTitle(view)} busy={busy} onClose={close}>
      {view.kind === "source" && assessment !== null ? <InventoryReservationReview source={view.source} assessment={assessment} actorId={actorId}
        busy={busy} onAction={onAction} onClose={close} /> : null}
      {view.kind === "prepare" && assessment !== null ? <InventoryRemedyForm item={view.item} assessment={assessment} busy={busy} again={view.again} onAction={onAction} onClose={close} /> : null}
      {view.kind === "remedy" ? <InventoryRemedyReview remedy={view.remedy} timeZone={assessment?.timeZone ?? inventoryClockLabel()} actorId={actorId} busy={busy} canAct={assessmentUsable && !loading}
        onAction={onAction} onClose={close} onPrepareAgain={() => {
          const item = assessment?.items.find((entry) => entry.assetDefinitionId === view.remedy.assetDefinitionId);
          if (item !== undefined) setView({ kind: "prepare", item, again: view.remedy });
          else { close(); setNotice("The item is no longer present in this assessment. Refresh inventory before preparing another request."); }
        }} /> : null}
      {view.kind === "pending" && pending !== null ? <section aria-busy={busy}><h3>{busy ? <ActivityStatus>Recording your action…</ActivityStatus> : "Result not confirmed"}</h3>
        <p>{pending.title}</p>{error !== null ? <p className="inventory-error" role="alert">{error}</p> : null}
        <p className="inventory-muted">{identityConflict ? "Dismissal removes this retained attempt only. Check venue records before preparing another action. " : "Retry checks the same command. "}Closing this review does not cancel an action the server may have recorded.</p>
        <details className="inventory-evidence"><summary>Retained attempt</summary><p>{pending.title}</p>
          <code>{pending.input.commandId}</code>{"reason" in pending.input ? <p>{pending.input.reason}</p> : null}</details>
        {/* Neither is switched off while the same command is checked again: a switched-off button that has the
            keyboard drops it to the page. Each says it takes no press, and perform() and close() take none then. */}
        <div className="inventory-actions">{!identityConflict ? <button type="button" className="inventory-button inventory-button--primary"
          aria-disabled={busy || undefined} aria-busy={busy} onClick={() => { void perform(pending); }}>Check recorded result</button> : <button type="button" className="inventory-button" onClick={() => {
            const kept = keepTyped(person, venueId, pending) ? " What you typed is kept." : "";
            writeInventoryAction(key, null); setPending(null); setIdentityConflict(false); setError(null); setView(null);
            say(`The retained attempt was dismissed. This does not cancel any recorded action. Review the refreshed records before proceeding.${kept}`);
            setRetry((value) => value + 1);
          }}>Dismiss retained attempt</button>}
          <button type="button" className="inventory-button" aria-disabled={busy || undefined} onClick={close}>Close and check later</button></div></section> : null}
      {view.kind === "receipt" ? <><h3>{view.release.action === "approved" ? "Reservation approved" : "Reservation revoked"}</h3>
        <p className="inventory-muted">{view.replayed ? "This is the earlier recorded decision. " : ""}This receipt records demand allocation; it does not confirm equipment supply. Current availability is assessed separately.</p>
        <ReservationReceipt release={view.release} actorId={actorId} timeZone={view.timeZone} />
        <div className="inventory-actions"><button type="button" className="inventory-button" onClick={close}>Done</button></div></> : null}
      {view.kind === "loading" ? <ActivityStatus>Reading the prepared request and its current status…</ActivityStatus> : null}
      {view.kind === "readError" ? <div role="alert"><p>{view.message}</p><button type="button" className="inventory-button"
        onClick={() => { readRequest(view.remedyId, view.original); }}>Retry request</button></div> : null}
      {(view.kind === "remedy" || view.kind === "readError") && view.original !== null ? <details className="inventory-evidence">
        <summary>Original command result</summary><p>The earlier command was recorded with status “{view.original.status}”. Current request status is read separately.</p>
        <p>{view.original.quantity.toLocaleString("en-GB")} × {view.original.assetName} · {view.original.reason}</p>
        <code>{view.original.id}</code><code>{view.original.assessmentDigest}</code></details> : null}
    </InventoryActionDialog> : null}
  </section></>;
}
