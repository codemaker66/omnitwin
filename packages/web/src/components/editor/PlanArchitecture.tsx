import { memo, useId, useMemo, type ReactElement } from "react";
import { computeBoundingBox, resolveRoomGeometry } from "../../data/room-geometries.js";
import { useTradesHallVenue } from "../../hooks/use-trades-hall-venue.js";
import type { BlueprintScene } from "../../lib/blueprint/types.js";
import { useEditorStore } from "../../stores/editor-store.js";
import {
  HALL_HALF_LENGTH, HALL_HALF_WIDTH, HALL_LENGTH, HALL_OPENINGS, HALL_WALLS,
  HALL_WALL_STRETCHES, HALL_WIDTH, hallDoor, hallGlazing, wallThicknessAt,
  type HallOpening, type HallWall,
} from "../grand-hall/hall-spec.js";

// Draw in the same metres as the furniture, with the interior corner at (0, 0).
// Wall-local +u is the reader's right when facing the wall, +depth is into the room.
function wallFrame(wall: HallWall): string {
  const { tangent, normal, origin } = wall;
  const frame = [tangent[0], tangent[2], normal[0], normal[2], origin[0] + HALL_HALF_LENGTH, origin[2] + HALL_HALF_WIDTH];
  return `matrix(${frame.join(" ")})`;
}

// Split at every opening and every change in the thickness of the masonry.
// The two long runs complete the corners. No wall is painted through a door.
function wallCut(wall: HallWall, openings: readonly HallOpening[]): string {
  const ends = new Set([0, wall.length]);
  for (const stretch of HALL_WALL_STRETCHES[wall.id]) {
    ends.add(stretch.from).add(stretch.to);
  }
  for (const o of openings) ends.add(o.centre - o.width / 2).add(o.centre + o.width / 2);
  const cuts = [...ends].sort((a, b) => a - b);
  const long = wall.id === "window" || wall.id === "door";
  const start = wall.id === "window" ? "fireplace" : "end";
  const end = wall.id === "window" ? "end" : "fireplace";
  return cuts.slice(1).map((right, i) => {
    const left = cuts[i] ?? 0;
    const middle = (left + right) / 2;
    if (openings.some(o => Math.abs(o.centre - middle) < o.width / 2)) return "";
    const a = long && left === 0 ? -wallThicknessAt(start, 0) : left;
    const b = long && right === wall.length ? right + wallThicknessAt(end, 0) : right;
    return `M${String(a)} 0V${String(-wallThicknessAt(wall.id, middle))}H${String(b)}V0Z`;
  }).join("");
}

const walls = HALL_WALLS.map(wall => {
  const openings = HALL_OPENINGS.filter(o => o.wall === wall.id);
  return { id: wall.id, frame: wallFrame(wall), cut: wallCut(wall, openings), openings };
});

function Opening({ opening, fabric }: { opening: HallOpening; fabric: string }): ReactElement | null {
  const { centre, width, id } = opening;
  const half = width / 2;
  const door = hallDoor(id);
  if (door !== undefined) {
    const split = door.meeting - centre;
    return (
      <g data-opening={id} transform={`translate(${String(centre)} 0)`} stroke="#35423a" strokeWidth=".022">
        <rect x={-half} y={-door.depth} width={width} height={door.depth + .15} fill="#f6ecdc" stroke="none" />
        <path d={`M${String(-half)} 0h${String(width)}`} stroke="#ae885c" />
        {[-1, 1].map(side => {
          const leaf = half - side * split;
          return (
            <g key={side} transform={`translate(${String(side * half)} 0) scale(${String(-side)} 1)`}>
              <path d={`M0 0V${String(-door.depth)}`} />
              <path d={`M${String(leaf)} 0A${String(leaf)} ${String(leaf)} 0 0 0 0 ${String(-leaf)}`} strokeDasharray=".055 .04" fill="none" />
              <rect y={-leaf} width=".055" height={leaf} fill="#fffbef" />
            </g>
          );
        })}
        {door.farLeaf !== null && <path d={`M${String(-half)} ${String(-door.depth)}h${String(width)}`} strokeWidth=".045" />}
      </g>
    );
  }
  const glazing = hallGlazing(id);
  if (glazing === undefined) return null;
  const { outerDepth, glassDepth, verticals } = glazing;
  return (
    <g data-opening={id} transform={`translate(${String(centre)} 0)`} stroke="#344134" strokeWidth=".019">
      <rect x={-half} y={outerDepth} width={width} height={-outerDepth} fill="#faf3e6" />
      <rect x={-half} y={glassDepth} width={width} height=".13" fill="#deebea" />
      {verticals.map(u => <path key={u} d={`M${String(u - centre)} ${String(glassDepth)}v.13`} />)}
      <path d={`M${String(-half)} -.1h${String(width)}M${String(-half)} -.16h${String(width)}`} stroke="#9b8569" />
      {[-1, 1].map(side => (
        <g key={side} transform={`translate(${String(side * half)} 0) scale(${String(-side)} 1)`}>
          <path d={`M0 ${String(glassDepth)}l.12 .16V-.13L0 0`} fill="#d6c0a5" />
          {glazing.fanlight !== null && (
            <g transform={`scale(1 ${String(-glassDepth - .12)})`} stroke="#79552e" strokeWidth=".017">
              <path d="M-.03 -1H.97Q.72 -.35 .24 -.07L.36 .11Q.30 .18 .23 .13Q.18 .2 .10 .15L0 .18Z" fill={fabric} />
              <path d="M.16 -1Q.12 -.48 .12 -.07L.10 .15M.41 -1Q.34 -.32 .16 -.07L.22 .13M.72 -1Q.54 -.46 .2 -.08L.31 .12M0 -.05L.24 -.07" fill="none" />
            </g>
          )}
        </g>
      ))}
    </g>
  );
}

// The hall-floor survey records strips 73 mm wide running along x. Keep this
// small engraving self-contained so 2D does not load Three's material graph.
const STRIP = .073;
const joints = [.28, 1.01, .73, .09, .61, 1.24, .85, .46, 1.09, .55, .22, .94];
function Finishes({ id }: { id: string }): ReactElement {
  return (
    <defs>
      <pattern id={id + "oak"} patternUnits="userSpaceOnUse" width="4" height={STRIP * joints.length}>
        {joints.map((x, i) => (
          <g key={x} transform={`translate(0 ${String(i * STRIP)})`}>
            <rect width="4" height={STRIP} fill={i % 3 === 0 ? "#ad7243" : "#fff3cb"} opacity={.03 + .08 * x} />
            <path d={`M0 0H4M${String(x)} 0v${String(STRIP)}M${String(x + 1.3)} 0v${String(STRIP)}M${String(x + 2.7)} 0v${String(STRIP)}`} stroke="#603e23" strokeWidth=".007" strokeOpacity=".17" />
            <path d={`M${String(x)} .03q.45 .019 .88 .004t.91 -.002`} stroke="#a27c5d" strokeWidth=".011" strokeOpacity=".14" fill="none" />
          </g>
        ))}
      </pattern>
      <linearGradient id={id + "silk"}>
        <stop stopColor="#c1a071" /><stop offset=".28" stopColor="#f6dfb8" />
        <stop offset=".52" stopColor="#d7b380" /><stop offset=".85" stopColor="#fff0d5" /><stop offset="1" stopColor="#d9b98f" />
      </linearGradient>
      <radialGradient id={id + "light"}>
        <stop stopColor="#fffdf1" stopOpacity=".78" /><stop offset="1" stopColor="#fff8dd" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={id + "oakLight"} cx=".46" cy=".39" r=".8">
        <stop stopColor="#f8e9d7" /><stop offset=".68" stopColor="#edd7bc" /><stop offset="1" stopColor="#d8b893" />
      </radialGradient>
      <linearGradient id={id + "wall"} x2=".3" y2="1">
        <stop stopColor="#123b34" /><stop offset="1" stopColor="#0d2c29" />
      </linearGradient>
    </defs>
  );
}

const Floor = memo(function Floor({ boundary, hall }: { boundary: string; hall: boolean }): ReactElement {
  const id = useId();
  const paint = (name: string): string => `url(#${id}${name})`;
  return (
    <>
      <Finishes id={id} />
      <defs><clipPath id={id + "inside"}><path d={boundary} /></clipPath></defs>
      <path d={boundary} stroke={paint("wall")} paintOrder="stroke" strokeWidth={hall ? 0 : .52} strokeLinejoin="round" fill={hall ? paint("oakLight") : "#f5ecdd"} />
      <g clipPath={paint("inside")}>
        {hall && (
          <>
            <path d={boundary} fill={paint("oak")} />
            {HALL_OPENINGS.filter(o => o.wall === "window").map(o => (
              <ellipse key={o.id} cx={o.centre} cy="0" rx={o.width * .97} ry={o.width * 1.94} fill={paint("light")} />
            ))}
          </>
        )}
        <path d={boundary} stroke="#ad7442" fill="none" opacity=".18" strokeWidth=".4" />
        <path d={boundary} stroke="#805c3e" fill="none" strokeWidth=".29" />
        <path d={boundary} stroke="#f5e6cf" fill="none" strokeWidth=".26" />
        <path d={boundary} stroke="#183831" fill="none" strokeWidth=".085" />
      </g>
      {hall && walls.map(wall => (
        <g key={wall.id} transform={wall.frame}>
          <path d={wall.cut} fill={paint("wall")} />
          {wall.openings.map(o => <Opening key={o.id} opening={o} fabric={paint("silk")} />)}
        </g>
      ))}
    </>
  );
});

interface PlanArchitectureProps {
  readonly scene: BlueprintScene;
  readonly pxPerM: number;
}

export function PlanArchitecture({ scene, pxPerM }: PlanArchitectureProps): ReactElement {
  const space = useEditorStore(s => s.space);
  const venue = useTradesHallVenue(space?.name === "Grand Hall" ? space.venueId : null);
  const { widthM, lengthM, originM } = scene.room;
  const x0 = originM?.x ?? -widthM / 2;
  const z0 = originM?.z ?? -lengthM / 2;
  const boundary = useMemo(() => {
    const outline = space?.name === scene.roomName ? resolveRoomGeometry(space)?.wallPolygon : undefined;
    if (outline !== undefined) {
      const bounds = computeBoundingBox(outline);
      if (bounds.width === widthM && bounds.depth === lengthM) {
        return `M${outline.map(([x, z]) => `${String(x - x0)} ${String(z - z0)}`).join("L")}Z`;
      }
    }
    return `M0 0H${String(widthM)}V${String(lengthM)}H0Z`;
  }, [space, scene.roomName, widthM, lengthM, x0, z0]);
  const hall = venue === true && scene.roomName === "Grand Hall" && widthM === HALL_LENGTH && lengthM === HALL_WIDTH;
  return (
    <g aria-hidden="true" pointerEvents="none" transform={`scale(${String(pxPerM)})`}>
      <Floor boundary={boundary} hall={hall} />
    </g>
  );
}
