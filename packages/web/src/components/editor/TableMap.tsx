import { useMemo, type ReactElement } from "react";
import { assetForObject, editorPositionToBlueprintPoint } from "../../lib/blueprint/adapt.js";
import { changeoverSets } from "../../lib/blueprint/changeover.js";
import { itemBoundingBox } from "../../lib/blueprint/geometry.js";
import type { BlueprintScene } from "../../lib/blueprint/types.js";
import { normalizeFurnitureScale } from "../../lib/furniture-scale.js";
import type { EditorObject } from "../../stores/editor-store.js";
import { PlanArchitecture } from "./PlanArchitecture.js";
import "./TableMap.css";

interface TableMapProps {
  scene: BlueprintScene;
  objects: readonly EditorObject[];
  tableNumbers: ReadonlyMap<string, number>;
  current: number;
  choose: (n: number) => void;
}

const margin = 1.25; // metres outside the room, including the door swings

export function TableMap({ scene, objects, tableNumbers, current, choose }: TableMapProps): ReactElement {
  const width = scene.room.widthM + 2 * margin;
  const height = scene.room.lengthM + 2 * margin;
  const sets = useMemo(() => changeoverSets(objects), [objects]);
  const active = sets.find(set => set.table !== null && tableNumbers.get(set.table.id) === current);
  const chairs = new Set(active?.chairs.map(chair => chair.id));
  const tables = scene.items.flatMap(item => {
    const number = tableNumbers.get(item.id);
    if (number === undefined) return [];
    const box = itemBoundingBox(item);
    return [{ id: item.id, number, x: box.x + box.width / 2, y: box.y + box.height / 2 }];
  }).sort((a, b) => a.number - b.number);

  return (
    <div className="pd-table-map" role="group" aria-label={scene.roomName + " tables"}>
      <svg aria-hidden="true" viewBox={[-margin, -margin, width, height].join(" ")}>
        <PlanArchitecture scene={scene} pxPerM={1} />
        {scene.items.map(item => {
          const number = tableNumbers.get(item.id);
          const fill = number === undefined ? "#a58c6770" : number === current ? "var(--map-copper)" : "var(--map-pine)";
          if (item.shape === "round") {
            return <circle key={item.id} cx={item.center.x} cy={item.center.y} r={item.diameterM / 2} fill={fill} />;
          }
          const { x, y, width: w, height: h } = itemBoundingBox(item);
          return (
            <rect key={item.id} x={x} y={y} width={w} height={h} rx=".055" fill={fill}
              transform={`rotate(${String(-(item.rotationDeg ?? 0))} ${String(x + w / 2)} ${String(y + h / 2)})`} />
          );
        })}
        {objects.map(object => {
          const asset = assetForObject(object);
          if (asset?.category !== "chair") return null;
          const scale = normalizeFurnitureScale(object.scale);
          const w = asset.widthM * scale, h = asset.depthM * scale;
          const { x, y } = editorPositionToBlueprintPoint(object.positionX, object.positionZ, scene.room);
          const selected = chairs.has(object.id);
          return (
            <rect key={object.id} x={x - w / 2} y={y - h / 2} width={w} height={h} rx={w * .12}
              fill={selected ? "#f5d1af" : "#fff9eb"} stroke={selected ? "var(--map-copper)" : "var(--map-pine)"}
              strokeWidth=".85" vectorEffect="non-scaling-stroke"
              transform={`rotate(${String(-object.rotationY * 180 / Math.PI)} ${String(x)} ${String(y)})`} />
          );
        })}
      </svg>
      {/* Native controls keep touch targets and focus rings in screen pixels. */}
      {tables.map(({ id, number, x, y }) => {
        const label = String(number).padStart(2, "0");
        return (
          <button key={id} type="button" aria-label={"Table " + label} aria-current={number === current}
            style={{ left: String((x + margin) / width * 100) + "%", top: String((y + margin) / height * 100) + "%" }}
            onClick={() => { choose(number); }}>
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
