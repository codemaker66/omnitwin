import { useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowRightLeft, Check, ChevronDown, Layers3, Minus, Plus, Redo2, Undo2, UsersRound, X } from "lucide-react";
import { z } from "zod";
import { useTradesHallVenue } from "../../hooks/use-trades-hall-venue.js";
import { assetForObject, editorPositionToBlueprintPoint } from "../../lib/blueprint/adapt.js";
import type { BlueprintScene, Point } from "../../lib/blueprint/types.js";
import { computeStatusMetrics } from "../../lib/blueprint/geometry.js";
import { changeoverSets } from "../../lib/blueprint/changeover.js";
import { issuePartySnapshot } from "../../lib/blueprint/party-handoff.js";
import { getCatalogueItem } from "../../lib/catalogue.js";
import { addDeskFurniture, type DeskPiece } from "../../lib/blueprint/desk-add.js";
import { desktopMove, gapMovement, groupEdges, groupFor } from "../../lib/blueprint/desk-move.js";
import { diaryRoomPhoto } from "../../lib/diary-room-photos.js";
import { canRedo, canUndo } from "../../lib/editor-history.js";
import { createGhostWorld } from "../../lib/ghost-truth.js";
import { isLayoutTimelineMutationLocked } from "../../lib/layout-timeline-preview-lock.js";
import { useEditorStore, isEditorGestureActive, type EditorObject } from "../../stores/editor-store.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useLayoutLiveStore } from "../../stores/layout-live-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { useRoomDimensionsStore } from "../../stores/room-dimensions-store.js";
import { useEscapeLayer } from "../../lib/planner-keys.js";
import { useStoreStock } from "../planner-chrome/store-figures.js";
import { ActivityIndicator } from "../shared/Activity.js";
import { editorToPlacedItem, scheduleAutoSave } from "./EditorBridge.js";
import { PlanRooms } from "./PlanRooms.js";
import { ChangeoverPanel } from "./ChangeoverPanel.js";
import { PlanSurface, type PieceLabels } from "./PlanSurface.js";
import "./PlanDesk.css";

interface Props extends PieceLabels {
  mobile: boolean;
  scene: BlueprintScene;
  saving: boolean;
  dirty: boolean;
  savedLabel: string;
  onRoom: (() => void) | undefined;
  plannedGuests: number | null;
  onGuestsDelta: (delta: number) => void;
  children: ReactNode;
}
const catalogue = [
  ["round-table-6ft", "Round table", 8], ["trestle-6ft", "Trestle", 0],
  ["banquet-chair", "Chair", 0], ["poseur-table", "Poseur", 0], ["bar-counter", "Bar", 0],
] as const;

export function deskLocked(s: ReturnType<typeof useEditorStore.getState>): boolean {
  return s.isLoading || s.reviewLockRefused || s.lockReason !== null || s.saveConflict !== null;
}

export function selectDeskPiece(id: string | null): void {
  const selection = useSelectionStore.getState();
  const editor = useEditorStore.getState();
  if (id === null) { selection.clearSelection(); editor.deselectObject(); }
  else { selection.select(id); editor.selectObject(id); }
}

function Measure({ value, onMove }: { value: number; onMove: (dx: number) => void }): ReactElement {
  const [input, setInput] = useState(value.toFixed(3));
  const dx = gapMovement(value, input);
  return (
    <form className="pd-measure" onSubmit={e => { e.preventDefault(); if (dx !== null && dx !== 0) onMove(dx); }}>
      <label htmlFor="pd-gap">Right edge gap</label>
      <div><input id="pd-gap" inputMode="decimal" maxLength={9} value={input} aria-invalid={dx === null}
        title="Gap from the group to the right edge of the room’s bounding box, in metres"
        onFocus={e => { e.currentTarget.select(); }}
        onChange={e => { setInput(e.target.value); }}/> m</div>
      <button type="submit" disabled={dx === null || dx === 0} aria-label="Apply gap"><Check size={17}/></button>
    </form>
  );
}

export function PlanDesk({ scene, mobile, onRoom, plannedGuests, onGuestsDelta, savedLabel, saving, dirty, children, ...labels }: Props): ReactElement {
  useStoreStock();
  const objects = useEditorStore(s => s.objects);
  const venueId = useEditorStore(s => s.venueId);
  const space = useEditorStore(s => s.space);
  const tradesHall = useTradesHallVenue(venueId) === true && space !== null && space.venueId === venueId && space.name === scene.roomName;
  const photo = tradesHall ? diaryRoomPhoto(space.slug) : null;
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const configId = useEditorStore(s => s.configId);
  const id = useEditorStore(s => s.selectedObjectId);
  const history = useEditorStore(s => s.history);
  const peerChanges = useLayoutLiveStore(s => s.overlay.size > 0);
  const readOnly = useEditorStore(deskLocked) || peerChanges;
  const dimensions = useRoomDimensionsStore(s => s.dimensions);
  const [zoom, setZoom] = useState(1);
  const [piece, setPiece] = useState<DeskPiece | null>(null);
  const [chairs, setChairs] = useState(8);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState(false);
  const [targeting, setTargeting] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  const furnitureKey = useRef<HTMLButtonElement>(null);
  const sets = useMemo(() => changeoverSets(objects), [objects]);
  const numbers = useMemo(() => {
    const map = new Map<string, number>();
    for (const set of sets) if (set.table && set.number !== null) map.set(set.table.id, set.number);
    return map;
  }, [sets]);
  const world = useMemo(() => createGhostWorld(objects.map(editorToPlacedItem), dimensions), [objects, dimensions]);
  const selected = objects.find(o => o.id === id);
  const selection = useMemo(() => groupFor(objects, id ?? ""), [objects, id]);
  const group = sets.find(set => set.table?.id === id || (set.table !== null && set.chairs.some(c => c.id === id)));
  const gap = useMemo(() => groupEdges(selection, world, scene.room), [selection, world, scene.room]);
  const metrics = useMemo(() => computeStatusMetrics(scene), [scene]);
  const partyLink = z.uuid().safeParse(configId).success && configId !== null
    ? `/plan/${configId}/guests?kit=on&view=party&table=${String(group?.number ?? 1)}#desk=missing` : null;
  const label = group?.title ?? (selected && assetForObject(selected)?.name) ?? "Room plan";
  const point = selected ? editorPositionToBlueprintPoint(selected.positionX, selected.positionZ, scene.room) : null;
  function cancel(): void {
    setAdding(false); setPiece(null); setTargeting(false); setError("");
    if (details.current) details.current.open = false;
  }
  function select(next: string | null): void {
    cancel();
    selectDeskPiece(next);
  }
  useEscapeLayer("selection", { open: !changing && id !== null, onEscape: () => { selectDeskPiece(null); } });
  useEscapeLayer("panel", { open: !changing && adding, onEscape: cancel, returnFocusTo: furnitureKey });
  useEscapeLayer("popover", {
    open: () => !changing && details.current?.open === true,
    onEscape: () => { if (details.current) details.current.open = false; },
    returnFocusTo: () => details.current?.querySelector("summary") ?? null,
  });
  useEscapeLayer("operation", {
    open: !changing && (targeting || piece !== null),
    onEscape: () => { setTargeting(false); setPiece(null); setError(""); },
  });
  function move(key: string, delta: Point, source: readonly EditorObject[]): void {
    const s = useEditorStore.getState();
    if (deskLocked(s) || useLayoutLiveStore.getState().overlay.size > 0 || isEditorGestureActive()
        || isLayoutTimelineMutationLocked() || s.objects !== source || source !== objects) {
      setError("The plan changed. Select the item again."); return;
    }
    if (Math.hypot(delta.x, delta.y) < .00001) return;
    const next = desktopMove(source, groupFor(source, key), delta, world);
    if (next.problem !== null) { setError(next.problem); return; }
    s.bumpHistoryEpoch();
    s.replaceObjectsFromScene(next.after);
    s.bumpHistoryEpoch();
    if (s.configId !== null && useEditorStore.getState().objects !== source) scheduleAutoSave(useAuthStore.getState().isAuthenticated);
    cancel();
  }
  function nudge(delta: Point): void { if (id !== null) move(id, delta, objects); }
  function place(p: Point): void {
    if (piece) {
      const result = addDeskFurniture(piece, p, scene.room, chairs);
      if (result.ok) select(result.id); else setError(result.message);
    } else if (id !== null && point) move(id, { x: p.x - point.x, y: p.y - point.y }, objects);
  }
  const currentPiece = catalogue.find(row => row[0] === piece);
  const max = piece === "round-table-6ft" ? 12 : piece === "trestle-6ft" ? 8 : 0;
  return (
    <div className={mobile ? "bp-root pd pd-phone" : "bp-root pd"} data-register="ivory">
      <header className="bp-chrome pd-head">
        <div className="pd-brand"><span>Venviewer</span><strong>{tradesHall ? "Trades Hall Glasgow" : "Room planner"}</strong></div>
        {onRoom && <div role="group" aria-label="View mode" className="pd-views">
          <button type="button" aria-pressed title="Fit the drawing" onClick={() => { setZoom(1); }}>2D</button><button type="button" aria-pressed={false} onClick={onRoom}>3D</button>
        </div>}
        <div className="pd-actions">
          <span role="status" className={dirty ? "pd-dirty" : ""}>{saving && <ActivityIndicator size={15}/>}{savedLabel}</span>
          <button type="button" title="Undo (⌘Z)" aria-label="Undo" disabled={readOnly || !canUndo(history)}
            onClick={() => { cancel(); useEditorStore.getState().undo(); }}><Undo2 size={18}/></button>
          <button type="button" title="Redo (⌘⇧Z)" aria-label="Redo" disabled={readOnly || !canRedo(history)}
            onClick={() => { cancel(); useEditorStore.getState().redo(); }}><Redo2 size={18}/></button>
          <button ref={furnitureKey} className="pd-add" type="button" aria-expanded={adding} disabled={readOnly}
            onClick={() => { cancel(); setAdding(!adding); }}><Plus size={19}/> Furniture</button>
        </div>
      </header>
      <main id="main-content" className="pd-body">
        <div className="pd-paper">
          <div className="pd-tools">
            <div className="pd-room">
              <span className="pd-size">{scene.room.widthM} × {scene.room.lengthM} m</span>
              <h1><PlanRooms /></h1>
            </div>
            <div className="pd-group">
              <button type="button" title="Zoom out" disabled={zoom <= .5} onClick={() => { setZoom(Math.max(.5,zoom-.25)); }}><Minus size={16}/></button>
              <button type="button" title="Reset zoom" onClick={() => { setZoom(1); }}>{Math.round(zoom*100)}%</button>
              <button type="button" title="Zoom in" disabled={zoom >= 4} onClick={() => { setZoom(Math.min(4,zoom+.25)); }}><Plus size={16}/></button>
            </div>
            <div className="pd-right">
            <span id="plan-desk-send" />
            <details ref={details} className="pd-details">
              <summary><Layers3 size={16}/> Details <ChevronDown size={15}/></summary>
              <div className="pd-inspector">
                <div className="pd-meta"><strong>{scene.roomName}</strong><button type="button" onClick={cancel} aria-label="Close details"><X size={18}/></button></div>
                <p>Floor used &nbsp;{metrics.floorUsedPercent}%</p>
                <div id="reference-object-notes" />
                {children}
              </div>
            </details>
            </div>
          </div>
          <PlanSurface {...labels} scene={scene} objects={objects} tableNumbers={numbers}
            selection={selection} zoom={zoom} setZoom={setZoom} move={move} nudge={nudge}
            place={(piece || targeting) && !readOnly ? place : null} gap={gap} select={select} />
          <div className="pd-baseline">
            <span><span>Seats placed</span><strong>{metrics.totalSeats}</strong></span>
            <span><span>Rounds</span><strong>{metrics.roundCount}</strong></span>
            <div className="pd-guests">
              <button type="button" aria-label="Decrease guest count" onClick={() => { onGuestsDelta(-5); }}><Minus size={14}/></button>
              <span>{plannedGuests ?? "Not set"}</span>
              <button type="button" aria-label="Increase guest count" onClick={() => { onGuestsDelta(5); }}><Plus size={14}/></button>
              <small>Guests</small>
            </div>
          </div>
          {peerChanges ? <div className="pd-warning" role="status">Someone else is editing. This drawing shows your version. Return to 3D to see live changes.</div>
            : error && <div className="pd-warning" role="status">{error}<button type="button" aria-label="Dismiss" onClick={() => { setError(""); }}><X size={16}/></button></div>}
        </div>
        <aside className="pd-folio" data-register="forest">
          <div className="pd-panel">
            {photo && photo.src !== failedPhoto && (
              <div className="pd-room-photo" aria-hidden="true">
                <img src={photo.src} srcSet={photo.srcSet} sizes="(max-width: 830px) 0px, min(30vw, 480px)"
                  width={photo.width} height={photo.height} style={{ objectPosition: photo.objectPosition }}
                  alt="" onError={() => { setFailedPhoto(photo.src); }}/>
              </div>
            )}
            <div className="pd-selection">
              <p>{adding ? "Add to plan" : selected ? "Selected" : "Layout"}</p>
              <h2>{adding ? "Furniture" : label}</h2>
              {!adding && group && <span>{group.chairs.length} {group.chairs.length === 1 ? "chair" : "chairs"}</span>}
            </div>
            {adding ? (
              <div className="pd-shelf">
                {catalogue.map(([slug, name, count]) => <button type="button" key={slug} aria-pressed={piece === slug}
                  onClick={() => { setPiece(slug); setChairs(count); setError(""); }}>{name}</button>)}
                {max > 0 && <label>Chairs <select value={chairs} onChange={e => { setChairs(Number(e.target.value)); }}>
                  {Array.from({ length: max + 1 }, (_, i) => <option key={i}>{i}</option>)}</select></label>}
                <span>{currentPiece ? "Tap the plan to place" : "Choose a piece"}</span>
                {piece && <button type="button" onClick={() => { place({x: scene.room.widthM / 2, y: scene.room.lengthM / 2}); }}>Place centrally</button>}
                <button type="button" onClick={cancel} aria-label="Close furniture"><X size={18}/></button>
              </div>
            ) : (
              <>
                {selected && gap && !readOnly ? <div className="pd-move">
                  <button type="button" aria-pressed={targeting} onClick={() => { setTargeting(!targeting); setError(""); }}>
                    {targeting ? "Cancel move" : "Move"}</button>
                  {targeting ? <span>Tap the new position</span> : <>
                    <div className="pd-group">
                      {([[-1,0,ArrowLeft,"left"],[0,-1,ArrowUp,"up"],[0,1,ArrowDown,"down"],[1,0,ArrowRight,"right"]] as const)
                        .map(([x,y,Icon,dir]) => <button key={dir} type="button" aria-label={"Move "+dir+" by one centimetre"}
                          title="Move 1 cm" onClick={() => { nudge({x:x*.01,y:y*.01}); }}><Icon size={16}/></button>)}
                    </div>
                    <Measure key={selected.id + String(gap.right)} value={gap.right} onMove={x => { nudge({x,y:0}); }}/>
                  </>}
                </div> : <p className="pd-guide">{readOnly ? "Editing unavailable" : numbers.size > 0
                  ? "Click a table to seat guests. Drag to move it with its chairs."
                  : objects.length ? "Select a piece to move it with its group." : "Choose Furniture to start your plan."}</p>}
                <div className="pd-jobs">
                  {partyLink !== null && !peerChanges && <a href={partyLink} target="_blank" rel="noopener noreferrer" title="Opens the guest list on this browser in a new tab"
                    onClick={(event) => {
                      if (configId === null) return;
                      const rows = sets.flatMap(({ number, table, chairs }) => number !== null && table !== null
                        ? [{ number, seats: chairs.length, round: getCatalogueItem(table.assetDefinitionId)?.tableShape === "round" }]
                        : []);
                      event.currentTarget.hash = "desk=" + issuePartySnapshot(configId, rows);
                    }}><UsersRound size={17}/>Seat a party</a>}
                  <button type="button" disabled={readOnly || sets.length === 0} onClick={() => { cancel(); setChanging(true); }}>
                    <ArrowRightLeft size={17}/>Changeover</button>
                </div>
                {!readOnly && objects.length > 0 && !targeting && (
                  <div className="pd-keys">
                    <div><kbd>Space</kbd> Select a piece</div>
                    {numbers.size > 0 && <div><kbd>Enter</kbd> Open a table</div>}
                    <div><kbd>Arrows</kbd> Move by 1 cm</div>
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
      </main>
      {changing && <ChangeoverPanel onClose={() => { setChanging(false); }} initialSelectedId={id}/>}
    </div>
  );
}
