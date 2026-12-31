import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import {
  BoxGeometry,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
} from "three";
import { MeasurementTool } from "../MeasurementTool.js";
import { TapeMeasure } from "../TapeMeasure.js";
import { useMeasurementStore } from "../../stores/measurement-store.js";
import { useGuidelineStore } from "../../stores/guideline-store.js";
import { PLANNER_INTERACTION_FLOOR_NAME } from "../../lib/planner-interaction-floor.js";
import { DRAWN_BY_STAND_IN } from "../../lib/raycast-gate.js";
import type { Point3 } from "../../lib/measurement.js";

// ---------------------------------------------------------------------------
// Where a click of the tape lands, through the tools' own canvas listeners.
// The camera looks straight at the point under test, so a click at the
// canvas's centre is a click on that point. Every scene has lines near the
// point on the camera's side (the floor grid, an earlier tape, a guideline),
// and hidden meshes in the ray's way: three picks a line anywhere within a
// metre of the ray, and hits meshes that are not drawn.
// ---------------------------------------------------------------------------

const graphics = vi.hoisted(() => ({ get: vi.fn<() => {
  scene: Scene;
  camera: PerspectiveCamera;
  gl: { domElement: HTMLCanvasElement };
  invalidate: () => void;
}>() }));
vi.mock("@react-three/fiber", () => ({ useThree: () => graphics.get() }));
vi.mock("@react-three/drei", () => ({ Html: () => null }));

let canvas: HTMLCanvasElement;
let scene: Scene;
let camera: PerspectiveCamera;

beforeEach(() => {
  canvas = document.createElement("canvas");
  document.body.appendChild(canvas);
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));
  scene = new Scene();
  camera = new PerspectiveCamera(50, 1, 0.1, 200);
  graphics.get.mockReturnValue({ scene, camera, gl: { domElement: canvas }, invalidate: vi.fn() });
  useMeasurementStore.setState({ active: true, measurements: [], pendingPoint: null });
  useGuidelineStore.setState({ active: false, guidelines: [], nextId: 1 });
});

afterEach(() => {
  cleanup();
  canvas.remove();
  useMeasurementStore.setState({ active: false, measurements: [], pendingPoint: null });
  useGuidelineStore.setState({ active: false, guidelines: [], nextId: 1 });
  vi.restoreAllMocks();
});

function floor(name: string, visible: boolean): Mesh {
  const mesh = new Mesh(new PlaneGeometry(40, 40), new MeshBasicMaterial({ side: DoubleSide }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.name = name;
  mesh.visible = visible;
  return mesh;
}

function lines(points: readonly number[]): LineSegments {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute([...points], 3));
  return new LineSegments(geometry, new LineBasicMaterial());
}

/** A 1 m floor grid 2 mm above the floor, unnamed, as rooms drawn from their outline have. */
function floorGrid(): LineSegments {
  const points: number[] = [];
  for (let i = -10; i <= 10; i += 1) points.push(-10, 0.002, i, 10, 0.002, i, i, 0.002, -10, i, 0.002, 10);
  return lines(points);
}

/** An earlier tape or a guideline: a named group holding an unnamed line. */
function namedLine(name: string, a: Point3, b: Point3): Group {
  const group = new Group();
  group.name = name;
  group.add(lines([...a, ...b]));
  return group;
}

/** Puts the camera `distance` from `target`, raised by `elevationDeg`, looking at it. */
function aimAt(target: Vector3, elevationDeg: number, azimuthDeg: number, distance = 6): void {
  const e = (elevationDeg * Math.PI) / 180;
  const a = (azimuthDeg * Math.PI) / 180;
  camera.position.set(
    target.x + distance * Math.cos(e) * Math.sin(a),
    target.y + distance * Math.sin(e),
    target.z + distance * Math.cos(e) * Math.cos(a),
  );
  camera.lookAt(target);
  camera.updateMatrixWorld(true);
}

function clickCentre(): void {
  scene.updateMatrixWorld(true);
  act(() => { fireEvent.click(canvas, { clientX: 50, clientY: 50, button: 0 }); });
}

function off(point: Point3 | null | undefined, target: Vector3): number {
  if (point === null || point === undefined) return Infinity;
  return Math.hypot(point[0] - target.x, point[1] - target.y, point[2] - target.z);
}

describe("Measure puts each end on the surface under the pointer", () => {
  it("in a room drawn with the floor grid, two points 3.15 m apart read 3.15 m, at every angle", () => {
    scene.add(floor("floor", true), floorGrid());
    const a = new Vector3(0.3, 0, 0.6);
    const b = new Vector3(3.45, 0, 0.6);
    render(<MeasurementTool />);
    for (const elevation of [30, 45, 60, 80]) {
      for (const azimuth of [0, 120, 240]) {
        act(() => { useMeasurementStore.setState({ measurements: [], pendingPoint: null }); });
        aimAt(a, elevation, azimuth);
        clickCentre();
        expect(off(useMeasurementStore.getState().pendingPoint, a), `first end at ${String(elevation)}°, ${String(azimuth)}°`).toBeLessThan(0.01);
        aimAt(b, elevation, azimuth);
        clickCentre();
        const tape = useMeasurementStore.getState().measurements[0];
        expect(off(tape?.pointB, b), `second end at ${String(elevation)}°, ${String(azimuth)}°`).toBeLessThan(0.01);
        expect(tape?.distance ?? 0).toBeCloseTo(3.15, 2);
      }
    }
  });

  it("in a captured room the hidden interaction floor is the floor, and a click plane, a faded wall and a pick box beside a drawn model are passed through", () => {
    const target = new Vector3(1.2, 0, -0.7);
    aimAt(target, 40, 30);
    scene.add(floor(PLANNER_INTERACTION_FLOOR_NAME, false));
    // A wall's click plane and a faded wall, both hidden, standing across the ray.
    const between = target.clone().lerp(camera.position, 0.3);
    for (const name of ["wall-front-click-plane", "wall-front"]) {
      const wall = new Mesh(new PlaneGeometry(20, 20), new MeshBasicMaterial({ side: DoubleSide }));
      wall.name = name;
      wall.visible = false;
      wall.position.copy(between);
      wall.lookAt(camera.position);
      scene.add(wall);
    }
    // A pick box beside its piece's own drawn model (a selected piece outside the batch): the model takes the tape, not the box.
    const pickBox = new Mesh(new BoxGeometry(2, 1.5, 2), new MeshBasicMaterial());
    pickBox.name = "item-pick-proxy";
    pickBox.visible = false;
    pickBox.position.set(target.x, 0.75, target.z);
    scene.add(pickBox);
    render(<MeasurementTool />);
    clickCentre();
    expect(off(useMeasurementStore.getState().pendingPoint, target)).toBeLessThan(0.01);
  });

  it("beside an earlier tape and a guideline, a new tape starts where it is clicked", () => {
    const target = new Vector3(-2.3, 0, 1.6);
    aimAt(target, 50, 10);
    scene.add(
      floor("floor", true),
      namedLine("measurement-1", [-6, 0.005, 2.1], [4, 0.005, 2.1]),
      namedLine("guideline-1", [-2.0, 0.005, -8], [-2.0, 0.005, 8]),
    );
    render(<MeasurementTool />);
    clickCentre();
    expect(off(useMeasurementStore.getState().pendingPoint, target)).toBeLessThan(0.01);
  });

  it("on a table top, the tape ends on the top, where it was clicked", () => {
    const top = new Vector3(0.25, 0.75, -0.2);
    aimAt(top, 55, 200);
    const table = new Mesh(new BoxGeometry(1.2, 0.75, 1.2), new MeshBasicMaterial());
    table.position.set(0, 0.375, 0);
    scene.add(floor("floor", true), floorGrid(), table);
    render(<MeasurementTool />);
    clickCentre();
    expect(off(useMeasurementStore.getState().pendingPoint, top)).toBeLessThan(0.01);
  });
});

describe("Measure on a placed piece the instanced layer draws", () => {
  // The layer's meshes take no raycast, so a click on such a piece meets only its hidden pick box, flagged as
  // drawn elsewhere (PlacedFurniture). The tape lands on the box's top, as a click there picks the piece; the box
  // is a little larger than the piece (2.5 cm each side and above).
  function instancedTable(parent: Scene | Group): Mesh {
    const box = new Mesh(new BoxGeometry(1.88, 0.785, 1.88), new MeshBasicMaterial());
    box.name = "item-pick-proxy";
    box.visible = false;
    box.userData[DRAWN_BY_STAND_IN] = true;
    box.position.set(0, 0.3925, 0);
    parent.add(box);
    return box;
  }

  it("lands on the table's top, as a click there picks the table, in a captured room", () => {
    const top = new Vector3(0.3, 0.785, 0.2);
    aimAt(top, 45, 20);
    scene.add(floor(PLANNER_INTERACTION_FLOOR_NAME, false));
    instancedTable(scene);
    render(<MeasurementTool />);
    clickCentre();
    expect(off(useMeasurementStore.getState().pendingPoint, top)).toBeLessThan(0.01);
  });

  it("passes through a table a group above hides, to the floor beyond", () => {
    const top = new Vector3(0.3, 0.785, 0.2);
    aimAt(top, 45, 20);
    scene.add(floor("floor", true));
    const hidden = new Group();
    hidden.visible = false;
    instancedTable(hidden);
    scene.add(hidden);
    render(<MeasurementTool />);
    clickCentre();
    const beyond = top.clone().add(top.clone().sub(camera.position).multiplyScalar(top.y / (camera.position.y - top.y)));
    expect(off(useMeasurementStore.getState().pendingPoint, beyond)).toBeLessThan(0.01);
  });
});

describe("the T tape starts at the wall under the pointer", () => {
  it("passes through a faded wall to the wall the pointer is on", () => {
    useMeasurementStore.setState({ active: false });
    useGuidelineStore.setState({ active: true });
    const wall = (name: string, z: number, visible: boolean): Mesh => {
      const mesh = new Mesh(new PlaneGeometry(20, 6), new MeshBasicMaterial({ side: DoubleSide }));
      mesh.name = name;
      mesh.visible = visible;
      mesh.position.set(0, 3, z);
      return mesh;
    };
    // The near wall has faded away from the camera; the far wall is drawn.
    scene.add(wall("wall-front", 5, false), wall("wall-back", -5, true));
    const target = new Vector3(-1, 2, -5);
    camera.position.set(2, 4, 9);
    camera.lookAt(target);
    camera.updateMatrixWorld(true);
    render(<TapeMeasure />);
    clickCentre();
    const guideline = useGuidelineStore.getState().guidelines[0];
    expect(guideline?.axis).toBe("z");
    expect(guideline?.fixedCoord ?? Infinity).toBeCloseTo(-1, 3);
  });
});
