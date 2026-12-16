import type { MouseEvent, ReactElement } from "react";
import { toRenderSpace, RENDER_SCALE } from "../../constants/scale.js";
import { setIds, type ChangeoverSet } from "../../lib/blueprint/changeover.js";
import type { BlueprintScene } from "../../lib/blueprint/types.js";
import { PlanArchitecture } from "./PlanArchitecture.js";
import { getCatalogueItem } from "../../lib/catalogue.js";
import type { DoorClearSpace } from "../../lib/door-clear-spaces.js";
import { normalizeFurnitureScale } from "../../lib/furniture-scale.js";
import type { PlannerRoomDimensions } from "../../lib/room-floor.js";
import { isTableDressingApplicator } from "../../lib/table-dressing.js";
import type { EditorObject } from "../../stores/editor-store.js";

interface FloorProps {
  readonly scene: BlueprintScene;
  readonly focusPiece: string | null;
  readonly room: PlannerRoomDimensions;
  readonly doors: readonly DoorClearSpace[];
  readonly sets: readonly ChangeoverSet[];
  readonly before: readonly EditorObject[];
  readonly after: readonly EditorObject[];
  readonly selected: ReadonlySet<string>;
  readonly onChoose?: (ids: readonly string[]) => void;
  readonly onDestination?: (x: number, z: number) => void;
  readonly blocked: boolean;
  readonly view: "Before" | "Changes" | "After";
}

/** Draw both positions on the same surveyed metre grid. The list supplies
 * the text and keyboard equivalents for the small targets on this map. */
export function ChangeoverFloor({
  scene, room, doors, sets, before, after, selected, onChoose, onDestination, blocked, view, focusPiece,
}: FloorProps): ReactElement {
  const w = room.width;
  const h = room.length;
  const x = room.floor?.minX ?? -w / 2;
  const z = room.floor?.minZ ?? -h / 2;
  const tables = new Map(sets.flatMap((set) => set.table === null ? [] : [[set.table.id, set] as const]));
  const chairs = new Map(sets.flatMap((set) => set.chairs.map((chair, index) => [
    chair.id, { number: index + 1, title: set.title },
  ] as const)));
  const tap = (event: MouseEvent<SVGSVGElement>): void => {
    if (onDestination === undefined) return;
    const matrix = event.currentTarget.getScreenCTM();
    if (matrix === null) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    onDestination(point.x, point.y);
  };
  const piece = (object: EditorObject, ghost = false): ReactElement | null => {
    const asset = getCatalogueItem(object.assetDefinitionId);
    if (asset === undefined || isTableDressingApplicator(asset.id)) return null;
    const set = tables.get(object.id);
    const chair = asset.category === "chair";
    const width = toRenderSpace(asset.width) * normalizeFurnitureScale(object.scale);
    const depth = toRenderSpace(asset.depth) * normalizeFurnitureScale(object.scale);
    const seat = chairs.get(object.id);
    const active = selected.has(object.id);
    const clickable = !ghost && onChoose !== undefined && (set !== undefined || chair);
    const state = ghost ? "ghost" : active ? "marked" : set !== undefined ? "table" : chair ? "chair" : "other";
    return (
      <g key={(ghost ? "from-" : "to-") + object.id}
        transform={`translate(${String(object.positionX)} ${String(object.positionZ)})`}
        data-piece={state} data-pick={clickable || undefined}
        onClick={clickable ? (event) => {
          event.stopPropagation();
          onChoose(set === undefined ? [object.id] : setIds(set));
        } : undefined}
      >
        {seat !== undefined && <title>{seat.title}, chair {seat.number}</title>}
        {!ghost && focusPiece === object.id && <circle r={Math.max(width, depth) * 0.92}
          stroke="#a85222" strokeWidth=".06" fill="none" pointerEvents="none" />}
        {asset.tableShape === "round"
          ? <circle r={width / 2} />
          : <rect width={width} height={depth} x={-width / 2} y={-depth / 2} rx={chair ? 0.08 : 0.045}
              transform={`rotate(${String(-object.rotationY * 180 / Math.PI)})`} />}
        {seat !== undefined && !ghost && (
          <text textAnchor="middle" dominantBaseline="central" className="vv-co__seat"
            fontSize={Math.min(width, depth) * (seat.number > 99 ? 0.43 : 0.61)}>{seat.number}</text>
        )}
        {set?.number !== null && set?.number !== undefined && (
          <text textAnchor="middle" dominantBaseline="central"
            fontSize={Math.min(0.64, Math.max(width, depth) * 0.37)}>{String(set.number).padStart(2, "0")}</text>
        )}
      </g>
    );
  };
  const changes = view === "Changes";
  const placed = view === "Before" ? before : after;
  const lookup = new Map(after.map((o) => [o.id, o]));
  const groups = before.filter((o) => selected.has(o.id));
  return (
    <svg className="vv-co__map" aria-hidden="true" focusable="false" data-blocked={blocked}
      viewBox={[x - 1.25, z - 1.25, w + 2.5, h + 2.5].join(" ")}
      data-targeting={onDestination !== undefined} onClick={tap}
    >
      <g transform={`translate(${String(x)} ${String(z)})`}><PlanArchitecture scene={scene} pxPerM={RENDER_SCALE} /></g>
      {doors.map(({ id, rect }) => (
        <rect key={id} x={toRenderSpace(rect.minX)} y={toRenderSpace(rect.minZ)}
          width={toRenderSpace(rect.maxX - rect.minX)} height={toRenderSpace(rect.maxZ - rect.minZ)}
          fill="#d6c8a9" fillOpacity=".45" stroke="#a08865" strokeWidth=".023" strokeDasharray=".09 .09" />
      ))}
      {changes && groups.map((o) => piece(o, true))}
      {changes && groups.map((o) => {
        const next = lookup.get(o.id);
        return next === undefined ? null : (
          <line key={o.id} x1={o.positionX} y1={o.positionZ} x2={next.positionX} y2={next.positionZ}
            stroke="#a3542d" strokeDasharray=".1 .09" strokeWidth=".04" />
        );
      })}
      {placed.map((o) => piece(o))}
    </svg>
  );
}
