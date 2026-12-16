import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { useInRouterContext } from "react-router-dom";
import { Check, ChevronDown, Download, X } from "lucide-react";
import { scaleForRendering } from "../../constants/scale.js";
import { resolveRoomGeometry } from "../../data/room-geometries.js";
import { useFreezePhaseLayoutSnapshot } from "../../hooks/use-freeze-phase-layout-snapshot.js";
import { hasEventLayout } from "../../lib/event-linked-layouts.js";
import { useLinkedEvent } from "../../hooks/use-linked-event.js";
import { adaptEditorStateToBlueprintScene } from "../../lib/blueprint/adapt.js";
import {
  changeoverSets, previewChangeover, selectedAt, selectionLines, setIds, targetOffset,
  togglePieces, type ChangeAction, type ChangeoverSet,
} from "../../lib/blueprint/changeover.js";
import { roomDoorClearSpaces } from "../../lib/door-clear-spaces.js";
import { createGhostWorld } from "../../lib/ghost-truth.js";
import { carriedNoteIds, heldNoteIds } from "../../lib/guest-plan-notes.js";
import { sameObjectState } from "../../lib/layout-live/live-document.js";
import { isLayoutTimelineMutationLocked } from "../../lib/layout-timeline-preview-lock.js";
import { plannerRoomOf } from "../../lib/room-floor.js";
import { useEscapeToClose, useFocusTrap } from "../../lib/use-focus-trap.js";
import { useAuthStore } from "../../stores/auth-store.js";
import {
  captureEditorSession, isCurrentEditorSession, isEditorGestureActive, useEditorStore,
  type EditorObject,
} from "../../stores/editor-store.js";
import { useLayoutLiveStore } from "../../stores/layout-live-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { useModelledGrandHall } from "../grand-hall/hall-space.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { canFreezePhaseLayoutForVenue } from "./cockpit/PhaseLayoutSnapshotAction.js";
import { ChangeoverFloor } from "./ChangeoverFloor.js";
import { editorToPlacedItem, scheduleAutoSave } from "./EditorBridge.js";
import "./ChangeoverPanel.css";

interface ChangeoverProps {
  readonly onClose: () => void;
  readonly initialSelectedId?: string | null;
}

type Step = "choose" | "review" | "applied";
type Editor = ReturnType<typeof useEditorStore.getState>;

function pendingPeerEdit(): boolean {
  return useLayoutLiveStore.getState().overlay.size > 0;
}

function blocked(state: Editor): boolean {
  return state.lockReason !== null || state.saveConflict !== null || state.isLoading || state.reviewLockRefused
    || isEditorGestureActive() || isLayoutTimelineMutationLocked();
}

function phaseReady(state: Editor): boolean {
  return !pendingPeerEdit() && !blocked(state) && !state.isPublicPreview && !state.isDirty && !state.isSaving && state.pendingChanges === 0
    && state.isOnline && state.saveError === null && state.noteClearsRefused.length === 0
    && state.configId !== null && state.configRevision !== null
    && canFreezePhaseLayoutForVenue(useAuthStore.getState().user, state.venueId);
}

/** The room timeline only freezes saved plans. Applying a move never issues
 * a phase snapshot. Each side requires a separate choice of a real phase. */
function PhaseChoice({ editor, applied, setBusy, onInterrupted }: {
  readonly onInterrupted: () => void;
  readonly editor: Editor;
  readonly applied: boolean;
  readonly setBusy: (value: boolean) => void;
}): ReactElement | null {
  const linked = useLinkedEvent(editor.venueId);
  const [id, select] = useState("");
  const { freeze, status, error, result } = useFreezePhaseLayoutSnapshot();
  const sending = useRef(false);
  if (linked.status === "loading") return <ActivityStatus>Reading event phases…</ActivityStatus>;
  if (linked.status === "error") return <p>Could not load the event phases. You can still edit this plan.</p>;
  const graph = linked.graph;
  if (graph === null || graph.event.venueId !== editor.venueId
    || editor.configId === null || editor.spaceId === null
    || !hasEventLayout(graph, editor.configId, editor.spaceId)) return null;
  const phases = graph.phases.filter((p) => p.spaceId === editor.spaceId && p.eventId === graph.event.id);
  if (phases.length === 0) return null;
  const phase = phases.find((p) => p.id === id);
  const save = async (): Promise<void> => {
    const current = useEditorStore.getState();
    if (sending.current || current.configId === null || !phaseReady(current) || phase === undefined
      || current.configId !== editor.configId || current.configRevision !== editor.configRevision || current.objects !== editor.objects
      || current.spaceId !== phase.spaceId || current.venueId !== graph.event.venueId) return;
    sending.current = true;
    setBusy(true);
    // A freeze already accepted by the server cannot be recalled. If the
    // room changes in flight, don't present its result as the current plan.
    const stop = useLayoutLiveStore.subscribe((s) => {
      if (s.overlay.size > 0) onInterrupted();
    });
    try {
      await freeze({ eventId: graph.event.id, phaseId: phase.id }, { configurationId: current.configId });
    } finally {
      stop();
      sending.current = false;
      setBusy(false);
    }
  };
  return (
    <div className="vv-co__phase">
      <label>{applied ? "After" : "Before"} · {linked.eventName}
        <select value={id} disabled={status === "saving"} onChange={(e) => { select(e.target.value); }}>
          <option value="">Choose a phase (optional)</option>
          {phases.map((p) => <option value={p.id} key={p.id}>{p.name}</option>)}
        </select>
      </label>
      {phase !== undefined && (result?.phaseId === id
        ? <p role="status">Snapshot saved for {phase.name}.</p>
        : <button type="button" disabled={status === "saving" || !phaseReady(editor)}
            aria-busy={status === "saving"} onClick={() => { void save(); }}>
            {status === "saving" ? <><ActivityIndicator size={14} /> Freezing plan…</> : "Freeze current saved plan"}
          </button>)}
      {phase !== undefined && !phaseReady(editor) && <p>The plan must finish saving before you can freeze it.</p>}
      {error !== null && <p role="alert">{error}</p>}
    </div>
  );
}

function SelectionRow({ set, selected, toggle, highlight }: {
  readonly highlight: (id: string | null) => void;
  readonly set: ChangeoverSet;
  readonly selected: ReadonlySet<string>;
  readonly toggle: (ids: readonly string[]) => void;
}): ReactElement {
  const ids = setIds(set);
  const count = ids.filter((id) => selected.has(id)).length;
  const table = set.table;
  const menuId = useId();
  const [expanded, expand] = useState(false);
  const unit = table === null ? "chairs" : set.chairs.length === 0 ? "table" : "set";
  return (
    <li className="vv-co__set">
      <div>
        <label>
          <input type="checkbox" aria-label={set.title + (unit === "set" ? " with chairs" : "")}
            checked={count === ids.length}
            ref={(control) => { if (control !== null) control.indeterminate = count > 0 && count < ids.length; }}
            onChange={() => { toggle(ids); }} />
          <span>{set.title}</span>
        </label>
        {set.chairs.length > 0 && (
          <button type="button" aria-expanded={expanded} aria-controls={menuId}
            aria-label={`Choose individual pieces for ${set.title}`} onClick={() => { expand(!expanded); }}>
            {set.chairs.length} {set.chairs.length === 1 ? "chair" : "chairs"}
            <ChevronDown size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      {set.chairs.length > 0 && (
        <div className="vv-co__pieces" hidden={!expanded} id={menuId}>
          {table !== null && <button type="button" aria-label={`${set.title} alone`} aria-pressed={selected.has(table.id)}
            onClick={() => { toggle([table.id]); }}>Table</button>}
          {expanded && set.chairs.map((chair, i) => (
            <button key={chair.id} type="button" aria-pressed={selected.has(chair.id)}
              aria-label={`${set.title}, chair ${String(i + 1)}`} onFocus={() => { highlight(chair.id); }} onBlur={() => { highlight(null); }}
              onPointerEnter={() => { highlight(chair.id); }} onPointerLeave={() => { highlight(null); }}
              onClick={() => { toggle([chair.id]); }}>
              {i + 1}
            </button>
          ))}
        </div>
      )}
    </li>
  );
}

function actionName(action: ChangeAction): string {
  if (action.kind === "clear") return "Clear from the room";
  const axes = [
    action.dxM === 0 ? "" : `${Math.abs(action.dxM).toFixed(2)} m ${action.dxM < 0 ? "left" : "right"}`,
    action.dzM === 0 ? "" : `${Math.abs(action.dzM).toFixed(2)} m ${action.dzM < 0 ? "up" : "down"}`,
  ];
  return "Move " + axes.filter((a) => a.length > 0).join(" and ");
}

function downloadList(room: string, action: ChangeAction, lines: readonly string[], applied: boolean): void {
  const text = [
    "Venviewer   /   " + room,
    applied ? "Changeover   /   Working copy" : "Changeover   /   Preview",
    "", actionName(action),
    "Use the orientation and table numbers on the starting plan.",
    "", ...lines.map((line) => "[ ]  " + line),
  ].join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "Changeover.txt";
  a.click();
  window.setTimeout(() => { URL.revokeObjectURL(url); }, 1000);
}

function distance(value: string): number {
  return /^-?(?:\d+(?:[.,]\d{0,2})?|[.,]\d{1,2})$/u.test(value) ? Number(value.replace(",", ".")) : NaN;
}

interface Receipt {
  readonly before: readonly EditorObject[];
  readonly after: readonly EditorObject[];
}

export function ChangeoverPanel({ onClose, initialSelectedId }: ChangeoverProps): ReactElement {
  const editor = useEditorStore();
  const pending = useLayoutLiveStore((state) => state.overlay.size > 0);
  const [interrupted, interrupt] = useState(false);
  const [phaseChanged, setPhaseChanged] = useState(false);
  const user = useAuthStore((state) => state.user);
  const router = useInRouterContext();
  const [session] = useState(captureEditorSession);
  const [step, setStep] = useState<Step>("choose");
  const [view, show] = useState<"Before" | "Changes" | "After">("Before");
  const [move, setMove] = useState(false);
  const [delta, setDelta] = useState({ x: "0", z: "0" });
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const review = useRef<HTMLHeadingElement>(null);
  const dialog = useFocusTrap<HTMLDivElement>();
  const heading = useId();
  const choosing = step === "choose";
  const applied = step === "applied";
  // Even a short-lived overlay invalidates a review. A fresh review is
  // required once the peer edit has settled into the saved document.
  useEffect(() => {
    if (step !== "review") return;
    if (pendingPeerEdit()) interrupt(true);
    return useLayoutLiveStore.subscribe((s) => {
      if (s.overlay.size > 0) interrupt(true);
    });
  }, [step]);
  const { space } = editor;
  const before = receipt?.before ?? editor.objects;
  const sets = useMemo(() => changeoverSets(before), [before]);
  const [ids, setIdsChosen] = useState(() => selectedAt(sets, initialSelectedId ?? editor.selectedObjectId));
  const [account] = useState(user);
  const [focusPiece, highlight] = useState<string | null>(null);
  const [scene, room] = useMemo(() => {
    const scene = adaptEditorStateToBlueprintScene({ space, objects: [], lastSavedAt: null });
    const geometry = space === null ? null : resolveRoomGeometry(space);
    const room = geometry === null
      ? scaleForRendering({ width: scene.room.widthM, length: scene.room.lengthM, height: Number(space?.heightM ?? 0) })
      : plannerRoomOf(geometry.wallPolygon, geometry.ceilingHeight);
    return [scene, room] as const;
  }, [space]);
  const hall = useModelledGrandHall();
  const doors = roomDoorClearSpaces(hall ? "grand-hall" : null) ?? [];
  const world = useMemo(() => createGhostWorld(before.map(editorToPlacedItem), room), [before, room]);
  const action: ChangeAction = move
    ? { kind: "move", dxM: distance(delta.x), dzM: distance(delta.z) }
    : { kind: "clear" };
  const preview = previewChangeover(before, ids, action, world, doors, heldNoteIds(editor), carriedNoteIds(editor));
  const after = receipt?.after ?? preview.after;
  const lines = selectionLines(sets, ids);
  const tableCount = sets.filter((set) => set.table !== null && ids.has(set.table.id)).length;
  const chairCount = ids.size - tableCount;
  const clearCount = before.filter((piece) => ids.has(piece.id) && piece.notes.trim().length > 0).length;
  const identityChanged = account !== user || !isCurrentEditorSession(session);
  const stale = step === "review" && editor.objects !== before;
  // Saves may replace temporary ids. A phase is still safe to offer for the
  // same arrangement, but never after an undo or a different peer edit.
  const replaced = applied && editor.objects !== after && (editor.objects.length !== after.length
    || after.some((piece, index) => {
      const current = editor.objects[index];
      return current === undefined || !sameObjectState(piece, current);
    }));
  const problem = identityChanged ? "Another plan is open. Close this changeover."
    : phaseChanged ? "The room changed during the phase save. Check the event timeline before continuing."
    : pending ? "A teammate is editing this plan. Wait for their changes to settle, then review the layout."
    : blocked(editor) ? "Editing is paused. Return to the plan to continue."
    : space === null || space.id !== editor.spaceId || space.venueId !== editor.venueId ? "The room is unavailable. Reopen the plan."
    : stale || interrupted ? "The plan changed. Review the latest layout before applying."
    : replaced ? "The plan has changed since this changeover. Close to see the latest layout."
    : applied ? null : preview.problem;

  function choose(members: readonly string[]): void {
    setIdsChosen((current) => togglePieces(current, members));
    setNotice(null);
    show("Before");
  }
  function edit(): void {
    interrupt(false);
    setPhaseChanged(false);
    setReceipt(null);
    setStep("choose");
    setNotice(null);
    show("Before");
  }
  function close(): void {
    if (!busy) onClose();
  }
  useEscapeToClose(() => {
    if (busy) return;
    if (step === "review") edit();
    else close();
  });
  function target(x: number, z: number): void {
    const offset = targetOffset(ids, world, x, z);
    if (offset.kind !== "move") return;
    setDelta({ x: String(offset.dxM), z: String(offset.dzM) });
    show("Changes");
  }
  function advance(): void {
    if (busy) return;
    if (applied) { close(); return; }
    if (problem !== null || pendingPeerEdit()) return;
    if (choosing) {
      setReceipt({ before, after });
      setStep("review");
      show("Changes");
    } else {
      const state = useEditorStore.getState();
      if (blocked(state) || state.objects !== before || !isCurrentEditorSession(session)
        || state.space !== space || state.isSaving || account !== useAuthStore.getState().user) {
        setNotice("Return to the latest plan and review your changes again.");
        return;
      }
      // Recheck the document and note protections at the one write boundary.
      const fresh = previewChangeover(before, ids, action, world, doors, heldNoteIds(state), carriedNoteIds(state));
      if (fresh.problem !== null) { setNotice(fresh.problem); return; }
      state.bumpHistoryEpoch();
      state.replaceObjectsFromScene(fresh.after);
      state.bumpHistoryEpoch();
      if (useEditorStore.getState().objects !== fresh.after) {
        setNotice("The change could not be applied. Reopen the plan to try again.");
        return;
      }
      // Keep the 2D inspector and the scene's multi-selection in sync.
      // A move selects exactly the moved pieces. Clearing keeps only survivors.
      const selection = useSelectionStore.getState();
      const retained = new Set(selection.selectedIds);
      if (state.selectedObjectId !== null) retained.add(state.selectedObjectId);
      const selected = fresh.after.filter((piece) => (move ? ids : retained).has(piece.id)).map((piece) => piece.id);
      selection.selectMultiple(selected);
      const primary = state.selectedObjectId !== null && selected.includes(state.selectedObjectId)
        ? state.selectedObjectId : selected[0];
      if (primary === undefined) state.deselectObject();
      else state.selectObject(primary);
      if (state.configId !== null) scheduleAutoSave(useAuthStore.getState().isAuthenticated);
      setReceipt({ before, after: fresh.after });
      setStep("applied");
      show("After");
      setNotice(null);
    }
    window.requestAnimationFrame(() => { review.current?.focus(); });
  }

  const message = problem ?? notice ?? (applied ? "Change applied. Undo in the plan restores the previous layout."
    : choosing && move ? "Tap empty floor to place the selection or enter a distance."
    : choosing ? "Choose a whole table or open its list to pick individual chairs."
    : "Check the starting positions and the new layout.");
  return createPortal(
    <div className="vv-co">
      <div role="dialog" aria-modal="true" aria-labelledby={heading} ref={dialog} className="vv-co__sheet">
        <div className="vv-co__top">
          <div>
            <p>{space?.name}</p>
            <h2 id={heading}>Changeover</h2>
          </div>
          <button type="button" aria-label="Close changeover" onClick={close} disabled={busy}><X size={22} /></button>
        </div>
        {identityChanged ? <p role="alert">{problem}</p> : (
          <div className="vv-co__workspace">
            <div className="vv-co__drawing">
              <div className="vv-co__paper">
                <ChangeoverFloor focusPiece={choosing ? focusPiece : null} scene={scene} room={room} doors={doors} sets={sets} selected={ids}
                  before={before} after={after} view={view} blocked={problem !== null && ids.size > 0}
                  onChoose={choosing && view === "Before" ? choose : undefined}
                  onDestination={choosing && move && ids.size > 0 ? target : undefined} />
              </div>
              <div className="vv-co__film" role="group" aria-label="Compare changeover">
                {(["Before", "Changes", "After"] as const).map((label) => (
                  <button key={label} type="button" aria-pressed={view === label} onClick={() => { show(label); }}>
                    {label}
                  </button>
                ))}
              </div>
              <p role="status" className="vv-co__hint" data-warning={ids.size > 0 && problem !== null}>{message}</p>
            </div>
            <div className="vv-co__decisions">
              <div className="vv-co__scroll">
                {choosing ? (
                  <>
                    <div className="vv-co__mode" role="group" aria-label="Change the selection">
                      <button type="button" aria-pressed={!move} onClick={() => { setMove(false); show("Before"); }}>Clear away</button>
                      <button type="button" aria-pressed={move} onClick={() => { setMove(true); show("Before"); }}>Move in room</button>
                    </div>
                    {move && (
                      <div className="vv-co__move">
                        <label>Right (m)<input value={delta.x} maxLength={8} aria-invalid={!Number.isFinite(distance(delta.x))} onFocus={(e) => { e.currentTarget.select(); }} onChange={(e) => {
                          setDelta({ ...delta, x: e.target.value }); show("Changes");
                        }} /></label>
                        <label>Down (m)<input value={delta.z} maxLength={8} aria-invalid={!Number.isFinite(distance(delta.z))} onFocus={(e) => { e.currentTarget.select(); }} onChange={(e) => {
                          setDelta({ ...delta, z: e.target.value }); show("Changes");
                        }} /></label>
                        <small>Use a minus sign to move left or up.</small>
                      </div>
                    )}
                    <div className="vv-co__label">
                      <h3>Choose pieces</h3>
                      {ids.size > 0 && <button type="button" onClick={() => {
                        setIdsChosen(new Set()); show("Before");
                      }}>Deselect all</button>}
                    </div>
                    {sets.length === 0 ? <p>Place a table or chair on the plan first.</p> : (
                      <ul className="vv-co__list">
                        {sets.map((set) => <SelectionRow key={set.table?.id ?? "loose"} set={set} selected={ids} toggle={choose} highlight={highlight} />)}
                      </ul>
                    )}
                  </>
                ) : (
                  <>
                    <h3 ref={review} tabIndex={-1}>{applied ? "Applied to plan" : "Review changes"}</h3>
                    <p className="vv-co__action">{actionName(action)}</p>
                    <ul className="vv-co__review">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
                    {preview.detached > 0 && <p>{preview.detached} {preview.detached === 1 ? "chair becomes" : "chairs become"} ungrouped.</p>}
                    {!move && !applied && <p>The selected pieces{clearCount > 0 ? " and their notes" : ""} will be removed from the open plan.</p>}
                    {!applied && <p>Guest assignments stay as they are. Removing a table can renumber the others. Check the seating list before setup.</p>}
                    <button type="button" disabled={problem !== null || busy} className="vv-co__download" onClick={() => { downloadList(scene.roomName, action, lines, applied); }}>
                      <Download size={16} aria-hidden="true" /> Download move list
                    </button>
                    {router && problem === null && !editor.isPublicPreview && editor.configId !== null
                      && canFreezePhaseLayoutForVenue(user, editor.venueId) && (
                      <PhaseChoice key={step} editor={editor} applied={applied} setBusy={setBusy} onInterrupted={() => { setPhaseChanged(true); }} />
                    )}
                    {busy && problem !== null && <ActivityStatus>Finishing phase save…</ActivityStatus>}
                    {applied && editor.isSaving && <ActivityStatus>Saving changes…</ActivityStatus>}
                    {applied && editor.saveError !== null && <p role="alert">{editor.saveError}</p>}
                  </>
                )}
              </div>
              <div className="vv-co__foot">
                <p aria-live="polite">{tableCount} {tableCount === 1 ? "table" : "tables"} · {chairCount} {chairCount === 1 ? "chair" : "chairs"}</p>
                <div>
                  {step === "review" && <button type="button" onClick={edit} disabled={busy}>Back</button>}
                  <button type="button" className="vv-co__apply" disabled={busy || (!applied && (problem !== null || editor.isSaving))} onClick={advance}>
                    {applied ? <><Check size={16} aria-hidden="true" /> Done</>
                      : editor.isSaving ? <><ActivityIndicator size={14} /> Saving…</>
                      : choosing ? "Review changes" : "Apply to plan"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>, document.body,
  );
}
