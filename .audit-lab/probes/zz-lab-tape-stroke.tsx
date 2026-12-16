import { useEffect, useMemo, useRef, type ReactElement } from "react";
import { useFrame } from "@react-three/fiber";
import {
  CylinderGeometry,
  MeshBasicMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  Vector3,
  type Camera,
  type Mesh,
} from "three";
import type { Point3 } from "../lib/measurement.js";

// ---------------------------------------------------------------------------
// Lab look, never committed: a tape drawn as a cased stroke, a core of the
// look's colour inside a thin edge of the planner's panel ground, the same
// width on screen however far away it lies. A WebGL or WebGPU line is one
// pixel wide whatever it is asked for, so the stroke is drawn as two thin
// cylinders per piece, sized each frame from the camera. Drawn over the room
// as today's line is (no depth test), and never picked by a click.
// ---------------------------------------------------------------------------

/** The edge round every tape: the planner's panel ground. */
export const TAPE_EDGE = "#131110";
/** The core's width on screen, CSS pixels. */
const CORE_PX = 2;
/** The edge's width either side of the core, CSS pixels. */
const EDGE_PX = 1;
const UP = new Vector3(0, 1, 0);

interface Piece {
  readonly at: Vector3;
  readonly length: number;
  readonly turn: Quaternion;
}

/** The tape whole, or its dashes: each piece's centre, length and turn from upright. */
function piecesOf(start: Point3, end: Point3, dash: number | null, gap: number): readonly Piece[] {
  const from = new Vector3(start[0], start[1], start[2]);
  const along = new Vector3(end[0], end[1], end[2]).sub(from);
  const total = along.length();
  if (total < 1e-6) return [];
  const direction = along.divideScalar(total);
  const turn = new Quaternion().setFromUnitVectors(UP, direction);
  const step = dash === null ? total : dash + gap;
  const pieces: Piece[] = [];
  for (let s = 0; s < total - 1e-6; s += step) {
    const length = Math.min(dash ?? total, total - s);
    pieces.push({ at: from.clone().addScaledVector(direction, s + length / 2), length, turn });
  }
  return pieces;
}

/** World units across one CSS pixel at a point, for the camera that draws it. */
function worldPerPixel(camera: Camera, at: Vector3, rows: number): number {
  const height = Math.max(1, rows);
  if (camera instanceof OrthographicCamera) return (camera.top - camera.bottom) / camera.zoom / height;
  const fov = camera instanceof PerspectiveCamera ? camera.fov : 50;
  return (2 * Math.tan((fov * Math.PI) / 360) * camera.position.distanceTo(at)) / height;
}

export function TapeStroke({ start, end, core, dash = null, gap = 0 }: {
  readonly start: Point3;
  readonly end: Point3;
  readonly core: string;
  readonly dash?: number | null;
  readonly gap?: number;
}): ReactElement {
  const pieces = useMemo(() => piecesOf(start, end, dash, gap), [start, end, dash, gap]);
  const geometry = useMemo(() => new CylinderGeometry(0.5, 0.5, 1, 10, 1, false), []);
  const coreMaterial = useMemo(
    () => new MeshBasicMaterial({ color: core, depthTest: false, depthWrite: false, transparent: true, toneMapped: false }),
    [core],
  );
  const edgeMaterial = useMemo(
    () => new MeshBasicMaterial({ color: TAPE_EDGE, depthTest: false, depthWrite: false, transparent: true, toneMapped: false }),
    [],
  );
  useEffect(() => () => { geometry.dispose(); }, [geometry]);
  useEffect(() => () => { coreMaterial.dispose(); }, [coreMaterial]);
  useEffect(() => () => { edgeMaterial.dispose(); }, [edgeMaterial]);

  // Even entries are edges, odd entries cores, two per piece.
  const meshes = useRef<(Mesh | null)[]>([]);
  useFrame(({ camera, size }) => {
    meshes.current.forEach((mesh, index) => {
      if (mesh === null) return;
      const piece = pieces[Math.floor(index / 2)];
      if (piece === undefined) return;
      const pixels = index % 2 === 0 ? CORE_PX + 2 * EDGE_PX : CORE_PX;
      const width = pixels * worldPerPixel(camera, piece.at, size.height);
      mesh.scale.set(width, piece.length, width);
    });
  });

  return (
    <group name="zz-lab-tape-stroke">
      {pieces.flatMap((piece, index) => [
        <mesh
          key={`edge-${String(index)}`}
          ref={(mesh: Mesh | null) => { meshes.current[index * 2] = mesh; }}
          geometry={geometry}
          material={edgeMaterial}
          position={piece.at}
          quaternion={piece.turn}
          scale={[0.02, piece.length, 0.02]}
          renderOrder={1000}
          raycast={() => undefined}
        />,
        <mesh
          key={`core-${String(index)}`}
          ref={(mesh: Mesh | null) => { meshes.current[index * 2 + 1] = mesh; }}
          geometry={geometry}
          material={coreMaterial}
          position={piece.at}
          quaternion={piece.turn}
          scale={[0.01, piece.length, 0.01]}
          renderOrder={1001}
          raycast={() => undefined}
        />,
      ])}
    </group>
  );
}
