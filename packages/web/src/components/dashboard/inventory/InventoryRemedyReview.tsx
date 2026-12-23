import { useId, useState, type ReactElement } from "react";
import { InventoryRemedyPrepareInputSchema, type InventoryAssessment, type InventoryAssessmentItem, type InventoryRemedy } from "@omnitwin/types";
import type { InventoryPendingAction } from "./inventory-action-pending.js";
import { InventoryInterval } from "./InventoryDemandEvidence.js";
import { inventoryTime } from "./inventory-window.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import { useDeskWords } from "../desk-words.js";
import { inventoryRoleName, inventoryRoleWords } from "./inventory-roles.js";
import { requestKindName, requestRecord, sameWindow, shortageOf, type RequestKind, type RequestWords } from "./stock-unsaved.js";

/** What the assessment says of a shortage: a request to hire can be made only for one it shows. */
function shortageSentence(item: InventoryAssessmentItem): string {
  if (item.availability === null) return "The stock of this item is not recorded, so no shortage can be shown and no hire asked for. An inspection can be.";
  const short = shortageOf(item);
  return short > 0 ? `${short.toLocaleString("en-GB")} short in this period.`
    : "Nothing is short in this period, so there is nothing to hire. An inspection can be asked for.";
}

export function InventoryRemedyForm({ item, assessment, busy, again = null, onAction, onClose }: {
  readonly item: InventoryAssessmentItem; readonly assessment: InventoryAssessment; readonly busy: boolean;
  /** An earlier request whose facts have changed, being made afresh. */
  readonly again?: InventoryRemedy | null;
  readonly onAction: (action: InventoryPendingAction) => void; readonly onClose: () => void;
}): ReactElement {
  const shortage = shortageOf(item);
  const [words, keep] = useDeskWords("request", requestRecord(assessment.venueId, item.assetDefinitionId));
  /** Taken up again later, the words themselves know which one they were begun from. */
  const earlier = again ?? words?.again ?? null;
  const opensWith: RequestWords = { venueId: assessment.venueId, assetDefinitionId: item.assetDefinitionId, name: item.name, window: assessment.window,
    kind: shortage > 0 && earlier?.kind !== "stock_inspection" ? "hire_request" : "stock_inspection", quantity: null, reason: null, again: earlier };
  const { kind, window: begunFor } = words ?? opensWith;
  const quantity = words?.quantity ?? (shortage > 0 ? String(shortage) : "");
  const reason = words?.reason ?? earlier?.reason ?? "";
  const noHire = kind === "hire_request" && shortage === 0;
  const change = (part: Partial<Pick<RequestWords, "kind" | "quantity" | "reason">>): void => {
    const next = { ...(words ?? opensWith), again: earlier, ...part };
    keep(next.kind === opensWith.kind && next.quantity === null && next.reason === null ? null : next);
    setError(null);
  };
  const setKind = (value: RequestKind): void => { change({ kind: value }); };
  const setQuantity = (value: string): void => { change({ quantity: value === (shortage > 0 ? String(shortage) : "") ? null : value }); };
  const setReason = (value: string): void => { change({ reason: value === (earlier?.reason ?? "") ? null : value }); };
  const [error, setError] = useState<string | null>(null);
  const shortageId = useId();
  return <form onSubmit={(event) => {
    event.preventDefault(); if (busy) return;
    if (noHire) { setError("A hire request needs a shortage in this period, and there is none. Choose Stock inspection, or discard the request."); return; }
    if (!/^\d+$/u.test(quantity.trim()) || !Number.isSafeInteger(Number(quantity)) || Number(quantity) < 1) {
      setError("Enter a whole requested quantity greater than zero."); return;
    }
    if (reason.trim() === "") { setError("Say what the request is for."); return; }
    const result = InventoryRemedyPrepareInputSchema.safeParse({ commandId: crypto.randomUUID(), kind,
      assetDefinitionId: item.assetDefinitionId, window: assessment.window, quantity: Number(quantity),
      expectedAssessmentDigest: assessment.assessmentDigest, reason });
    if (!result.success) { setError(result.error.issues[0]?.message ?? "Check the request details."); return; }
    setError(null); onAction({ kind: "prepare", title: `${requestKindName(kind)} · ${item.name}`, input: result.data });
  }}>
    <p className="inventory-review-context">{item.name}</p>
    <p><InventoryInterval window={assessment.window} timeZone={assessment.timeZone} /> · {assessment.timeZone}</p>
    <p className="inventory-muted">Internal request only. No supplier contact, equipment confirmation or stock change.</p>
    {!sameWindow(begunFor, assessment.window) ? <p className="inventory-notice">You began this request for another
      period: <InventoryInterval window={begunFor} timeZone={assessment.timeZone} />. It would now be for the one above.</p> : null}
    <label className="inventory-field"><span>Request type</span><select value={kind} disabled={busy} aria-describedby={shortageId}
      onChange={(event) => { setKind(event.target.value === "stock_inspection" ? "stock_inspection" : "hire_request"); }}>
      <option value="hire_request" disabled={shortage === 0}>Hire request</option><option value="stock_inspection">Stock inspection</option></select></label>
    <p id={shortageId} className={noHire ? "inventory-error" : "inventory-muted inventory-small"}>{shortageSentence(item)}</p>
    <label className="inventory-field"><span>Requested quantity</span><input type="text" inputMode="numeric" value={quantity}
      disabled={busy} onChange={(event) => { setQuantity(event.target.value); }} /></label>
    <label className="inventory-field"><span>Reason for request</span><textarea rows={3} value={reason} maxLength={1000}
      disabled={busy} onChange={(event) => { setReason(event.target.value); }} /></label>
    {error !== null ? <p className="inventory-error" role="alert">{error}</p> : null}
    <div className="inventory-actions"><button type="submit" className="inventory-button inventory-button--primary" disabled={busy} aria-busy={busy}>
      {busy ? <ActivityIndicator size={18} /> : null}{busy ? "Preparing…" : "Prepare request"}</button><button type="button" className="inventory-button" disabled={busy}
        onClick={() => { keep(null); onClose(); }}>{words === null ? "Cancel" : "Discard request"}</button></div>
  </form>;
}

export function InventoryRemedyReview({ remedy, timeZone, actorId, busy, canAct, onAction, onPrepareAgain, onClose }: {
  readonly remedy: InventoryRemedy; readonly timeZone: string; readonly actorId: string; readonly busy: boolean; readonly canAct: boolean;
  readonly onAction: (action: InventoryPendingAction) => void; readonly onPrepareAgain: () => void; readonly onClose: () => void;
}): ReactElement {
  const stale = remedy.check === "stale";
  const own = remedy.preparedBy === actorId;
  return <>
    <p className="inventory-review-context">{remedy.assetName} · {remedy.quantity.toLocaleString("en-GB")} requested</p>
    <p><InventoryInterval window={remedy.window} timeZone={timeZone} /> · {timeZone}</p>
    <div className={remedy.status === "approved" ? "inventory-success" : "inventory-coverage"}>
      <h3>{remedy.status === "approved" ? "Internal request approved" : "Prepared for your review"}</h3>
      <p>This internal request does not add supply or resolve the shortage. {remedy.kind === "hire_request"
        ? "Supplier availability, price and delivery still need confirmation." : "An inspection must establish whether equipment can return to use."}</p>
    </div>
    <p>{remedy.reason}</p>
    <h3>Evidence at preparation</h3>
    <p className="inventory-small inventory-muted">{remedy.evidence.stockRevision === null ? "Stock not recorded" : `Stock revision ${String(remedy.evidence.stockRevision)}`}</p>
    {remedy.evidence.shortageSegments.length === 0 ? <p>No confirmed shortages at preparation.</p> :
      remedy.evidence.shortageSegments.map((segment) => <div className="inventory-demand-segment" key={`${segment.startsAt}:${segment.endsAt}`}>
        <InventoryInterval window={segment} timeZone={timeZone} />
        <p><strong className="inventory-shortage">{segment.shortageQuantity.toLocaleString("en-GB")} short</strong> · {segment.remainingQuantity.toLocaleString("en-GB")} remaining · {segment.reservedQuantity.toLocaleString("en-GB")} reserved</p>
      </div>)}
    {remedy.evidence.affectedReservations.length > 0 ? <><h4>Affected reservations</h4><ul>{remedy.evidence.affectedReservations.map((reservation) =>
      <li key={reservation.releaseId}>{reservation.eventName} · {reservation.spaceName}</li>)}</ul></> : null}
    {remedy.evidence.missingFacts.length > 0 ? <div className="inventory-notice"><h4>Still to establish</h4>
      <ul>{remedy.evidence.missingFacts.map((fact) => <li key={fact}>{fact}</li>)}</ul></div> : null}
    {stale ? <p className="inventory-notice">{remedy.status === "approved" ? "The evidence for this approved request has since changed." : "Facts changed. Prepare a fresh request before approval."}</p> : null}
    {remedy.check === "not_checked" ? <p className="inventory-notice">Current evidence could not be verified. Approval remains unavailable; the recorded request is still readable.</p> : null}
    <div className="inventory-actions">
      {remedy.status === "prepared" && remedy.check === "current" ? <button type="button" className="inventory-button inventory-button--primary" disabled={busy || !canAct}
        onClick={() => { onAction({ kind: "approve", remedyId: remedy.id, window: remedy.window, title: `${requestKindName(remedy.kind)} · ${remedy.assetName}`,
          input: { commandId: crypto.randomUUID(), expectedAssessmentDigest: remedy.assessmentDigest } }); }}>Approve internal request</button> : null}
      {remedy.status === "prepared" && stale ? <button type="button" className="inventory-button" disabled={busy || !canAct} onClick={onPrepareAgain}>Prepare fresh request</button> : null}
      <button type="button" className="inventory-button" disabled={busy} onClick={onClose}>Done</button>
    </div>
    <details className="inventory-evidence"><summary>Request record and audit identifiers</summary><dl className="inventory-audit">
      <div><dt>Status</dt><dd>{remedy.status}</dd></div><div><dt>Prepared</dt><dd>{inventoryTime(remedy.preparedAt, timeZone)}</dd></div>
      <div><dt>Prepared by</dt><dd>{own ? "You" : inventoryRoleName(remedy.preparedByRole)}<code>{remedy.preparedBy}</code></dd></div>
      {remedy.approvedAt !== null ? <div><dt>Approved</dt><dd>{inventoryTime(remedy.approvedAt, timeZone)}, by {remedy.approvedBy === actorId ? "you"
        : inventoryRoleWords(remedy.approvedByRole)}<code>{remedy.approvedBy}</code></dd></div> : null}
      <div><dt>Request</dt><dd>{remedy.id}</dd></div><div><dt>Evidence</dt><dd>{remedy.assessmentDigest}</dd></div>
    </dl></details>
  </>;
}
