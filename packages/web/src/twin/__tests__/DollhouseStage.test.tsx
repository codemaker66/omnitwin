import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { Matrix4 } from "three";
import type { TwinScanNode } from "@omnitwin/types";
import { E57_TO_THREE_QUAT, MESH_OFFSET_M, e57PointToThree } from "../twin-basis.js";

// -----------------------------------------------------------------------------
// DollhouseStage — render contract (Twin Phase 2, Task 4).
//
// happy-dom has no WebGL and no real GLB pipeline, so this is a structure
// test, not a loader test: drei's useGLTF is mocked wholesale (the CockpitScene
// Overlays pattern — three intrinsics render as inert custom elements whose
// array props serialise to attributes), and the meshopt decoder module is
// stubbed. What IS pinned here is the load-bearing contract:
//   - useGLTF is called (meshUrl, true, true, extendLoader) and the
//     extendLoader hands the meshopt decoder to the GLTFLoader;
//   - the mesh root group carries E57_TO_THREE_QUAT + MESH_OFFSET_M;
//   - node dots render OUTSIDE that rotated group at e57PointToThree(t);
//   - a clean click on a dot calls onDive(id); a drag (delta > 4 px) does not.
// The real loader path runs headless in the Task-8 e2e against a byte fixture.
// -----------------------------------------------------------------------------

const invalidate = vi.fn();
const frameCallbacks: ((state: unknown, delta: number) => void)[] = [];

vi.mock("@react-three/fiber", () => ({
  useThree: (selector: (state: { invalidate: () => void }) => unknown) =>
    selector({ invalidate }),
  useFrame: (callback: (state: unknown, delta: number) => void): void => {
    frameCallbacks.push(callback);
  },
}));

/** The loader surface the extendLoader contract touches. */
interface LoaderLike {
  setMeshoptDecoder: (decoder: unknown) => unknown;
}
type UseGLTFSignature = (
  path: string,
  useDraco?: boolean,
  useMeshopt?: boolean,
  extendLoader?: (loader: LoaderLike) => void,
) => { scene: { isFakeGltfScene: boolean } };

const useGLTFMock = vi.fn<UseGLTFSignature>(() => ({ scene: { isFakeGltfScene: true } }));
vi.mock("@react-three/drei", () => ({ useGLTF: useGLTFMock }));

const fakeDecoder = { ready: Promise.resolve(), supported: true };
vi.mock("three/examples/jsm/libs/meshopt_decoder.module.js", () => ({
  MeshoptDecoder: fakeDecoder,
}));

// Passthrough spy on the caps split — the fix for "large segments cut away as
// the camera angle changes" lives or dies on this call happening, on the CACHED
// scene, with the twin-basis world transform. The real function degrades to a
// zero report on the fake scene, so spying costs the test nothing.
const applyCapsSpy = vi.hoisted(() =>
  vi.fn<(root: unknown, rule: unknown, world: unknown) => void>(),
);
vi.mock("../dollhouse-peel.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../dollhouse-peel.js")>();
  const applyDollhouseCaps: typeof original.applyDollhouseCaps = (root, rule, world) => {
    applyCapsSpy(root, rule, world);
    return original.applyDollhouseCaps(root, rule, world);
  };
  return { ...original, applyDollhouseCaps };
});

const {
  DOLLHOUSE_DOT_PULSE_BASE,
  DOLLHOUSE_DOT_RADIUS_M,
  DollhouseStage,
  diveClickGuard,
} = await import("../DollhouseStage.js");

function node(id: string, index: number, x: number, y: number): TwinScanNode {
  return { id, index, pose: { q: [1, 0, 0, 0], t: [x, y, 1.5] }, floor: 0, roomSlug: null };
}

const NODES: readonly TwinScanNode[] = [
  node("scan_000", 0, 0, 0),
  node("scan_001", 1, 2.5, 0),
  node("scan_002", 2, 5, -2.5),
];

const MESH_URL = "/twin/trades-hall/mesh/dollhouse.glb";

function mount(onDive: (id: string) => void = vi.fn()) {
  return render(
    <DollhouseStage meshUrl={MESH_URL} nodes={NODES} currentId="scan_001" onDive={onDive} />,
  );
}

function stubReducedMotion(reduce: boolean): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduce && query === "(prefers-reduced-motion: reduce)",
    media: query,
    addEventListener: (): void => undefined,
    removeEventListener: (): void => undefined,
  }));
}

/**
 * The inert stand-ins for three's objects carry none of their properties.
 * Gives the dot groups the one the frame loop reads first (a three Object3D
 * starts visible), and returns a reading of the current dot's glow as the
 * frame loop writes it.
 */
function standInDots(container: HTMLElement): () => unknown {
  for (const group of container.querySelectorAll('group[name^="twin-dot-"]')) {
    Object.assign(group, { visible: true });
  }
  const material = container.querySelector('group[name="twin-dot-scan_001"] meshstandardmaterial');
  return () => {
    if (material === null) return undefined;
    const glow: unknown = Reflect.get(material, "emissiveIntensity");
    return glow;
  };
}

/** One painted frame at this clock time, for every dot. */
function runFrames(elapsedTime: number): void {
  for (const frame of frameCallbacks) frame({ clock: { elapsedTime } }, 1 / 60);
}

beforeEach(() => {
  invalidate.mockClear();
  useGLTFMock.mockClear();
  applyCapsSpy.mockClear();
  frameCallbacks.length = 0;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("DollhouseStage — mesh frame", () => {
  it("loads the GLB via useGLTF with draco+meshopt enabled and an extendLoader", () => {
    mount();
    expect(useGLTFMock).toHaveBeenCalledTimes(1);
    const [url, useDraco, useMeshopt, extendLoader] = useGLTFMock.mock.calls[0] ?? [];
    expect(url).toBe(MESH_URL);
    expect(useDraco).toBe(true);
    expect(useMeshopt).toBe(true);
    // The extendLoader pins the version-matched three decoder on the loader.
    const setMeshoptDecoder = vi.fn();
    expect(extendLoader).toBeDefined();
    extendLoader?.({ setMeshoptDecoder });
    expect(setMeshoptDecoder).toHaveBeenCalledWith(fakeDecoder);
  });

  it("runs the caps split on the cached scene, in the twin-basis world frame", () => {
    mount();
    expect(applyCapsSpy).toHaveBeenCalledTimes(1);
    const [root, rule, world] = applyCapsSpy.mock.calls[0] ?? [];
    // The CACHED scene — before the cutaway clone — so every clone inherits.
    expect(root).toEqual({ isFakeGltfScene: true });
    // Default rule (trades-hall calibration), explicit world transform: the
    // cached scene is not yet under the twin-basis group, so "down" does not
    // exist without it.
    expect(rule).toBeUndefined();
    expect(world).toBeInstanceOf(Matrix4);
  });

  it("wraps the GLB scene in a group carrying E57_TO_THREE_QUAT and MESH_OFFSET_M", () => {
    const { container } = mount();
    // Markers ride Object3D.name (a real three property) — data-* props are
    // pierced as nested paths by R3F and crash real nodes.
    const meshRoot = container.querySelector('group[name="twin-mesh-root"]');
    expect(meshRoot).not.toBeNull();
    expect(meshRoot?.getAttribute("quaternion")).toBe(E57_TO_THREE_QUAT.join(","));
    expect(meshRoot?.getAttribute("position")).toBe(MESH_OFFSET_M.join(","));
    // The useGLTF scene mounts inside the rotated group as a <primitive>.
    expect(meshRoot?.querySelector("primitive")).not.toBeNull();
  });
});

describe("DollhouseStage — node dots", () => {
  it("renders one dot per node at e57PointToThree(t), outside the mesh group", () => {
    const { container } = mount();
    const dots = [...container.querySelectorAll('group[name^="twin-dot-"]')];
    expect(dots).toHaveLength(NODES.length);
    for (const [index, twinNode] of NODES.entries()) {
      expect(dots[index]?.getAttribute("name")).toBe(`twin-dot-${twinNode.id}`);
      const expected = e57PointToThree(twinNode.pose.t);
      expect(dots[index]?.getAttribute("position")).toBe(expected.join(","));
    }
    // Dots share the pose frame directly — never the mesh's rotated group.
    const meshRoot = container.querySelector('group[name="twin-mesh-root"]');
    expect(meshRoot?.querySelector('group[name^="twin-dot-"]')).toBeNull();
  });

  it("renders gold spheres at the pinned dot radius", () => {
    const { container } = mount();
    const dot = container.querySelector('group[name^="twin-dot-"]');
    const sphere = dot?.querySelector("spheregeometry");
    expect(sphere?.getAttribute("args")?.startsWith(`${String(DOLLHOUSE_DOT_RADIUS_M)},`)).toBe(
      true,
    );
  });

  it("gives only the current node's dot the pulse-strength emissive", () => {
    const { container } = mount();
    // React lowercases unknown camelCase props when rendering them as DOM
    // attributes, so emissiveIntensity is queryable as emissiveintensity.
    const pulsing = [
      ...container.querySelectorAll(
        `meshstandardmaterial[emissiveintensity="${String(DOLLHOUSE_DOT_PULSE_BASE)}"]`,
      ),
    ];
    expect(pulsing).toHaveLength(1);
    expect(pulsing[0]?.closest('group[name^="twin-dot-"]')?.getAttribute("name")).toBe(
      "twin-dot-scan_001",
    );
  });

  it("calls onDive(id) on a clean click of a dot's hit sphere", () => {
    const onDive = vi.fn();
    const { container } = mount(onDive);
    const dot = container.querySelector('group[name="twin-dot-scan_002"]');
    const hit = dot?.querySelector('mesh[name="twin-dot-hit"]');
    expect(hit).not.toBeNull();
    if (hit !== null && hit !== undefined) {
      fireEvent.click(hit);
    }
    expect(onDive).toHaveBeenCalledExactlyOnceWith("scan_002");
  });

  it("lets the current dot breathe, and keeps asking for frames, for a visitor who has not asked for reduced motion", () => {
    stubReducedMotion(false);
    const { container } = mount();
    const glow = standInDots(container);

    runFrames(1);
    const first = glow();
    invalidate.mockClear();
    runFrames(2);
    // Unchanged from before: a swing of emissive light, a frame asked for each time.
    expect(first).toBeTypeOf("number");
    expect(glow()).not.toBe(first);
    expect(invalidate).toHaveBeenCalled();
  });

  it("holds the current dot still and lets the view come to rest for a visitor who asks for reduced motion", () => {
    stubReducedMotion(true);
    const { container } = mount();
    const glow = standInDots(container);

    runFrames(1);
    expect(glow()).toBe(DOLLHOUSE_DOT_PULSE_BASE);
    invalidate.mockClear();
    for (const elapsed of [2, 3, 4.5, 60]) runFrames(elapsed);
    // No pulse, and no frame asked for: the demand loop is left to sleep.
    expect(glow()).toBe(DOLLHOUSE_DOT_PULSE_BASE);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("settles a dot caught mid-breath when reduced motion is asked for, in one more frame", () => {
    stubReducedMotion(false);
    const { container } = mount();
    const glow = standInDots(container);
    runFrames(1);
    expect(glow()).not.toBe(DOLLHOUSE_DOT_PULSE_BASE);

    stubReducedMotion(true);
    invalidate.mockClear();
    runFrames(2);
    expect(glow()).toBe(DOLLHOUSE_DOT_PULSE_BASE);
    expect(invalidate).toHaveBeenCalledTimes(1);
    runFrames(3);
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("asks the page for the preference once, not in every frame, and still follows it when it changes", () => {
    const preference = { matches: false };
    const asked = vi.fn(() => preference);
    vi.stubGlobal("matchMedia", asked);
    const { container } = mount();
    const glow = standInDots(container);
    for (const elapsed of [1, 2, 3, 4]) runFrames(elapsed);
    expect(glow()).not.toBe(DOLLHOUSE_DOT_PULSE_BASE);
    expect(asked).toHaveBeenCalledTimes(1);

    // Turned on mid-session: the object that is held says so by itself.
    preference.matches = true;
    runFrames(5);
    expect(glow()).toBe(DOLLHOUSE_DOT_PULSE_BASE);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("swallows a look-drag that ends over a dot (delta > 4 px)", () => {
    // Same event.delta contract as NavMarkers, exported pure so the guard is
    // testable without synthesising a real R3F raycast event.
    const onDive = vi.fn();
    const stopPropagation = vi.fn();
    diveClickGuard({ delta: 12, stopPropagation }, () => {
      onDive("scan_002");
    });
    expect(onDive).not.toHaveBeenCalled();
    diveClickGuard({ delta: 2, stopPropagation }, () => {
      onDive("scan_002");
    });
    expect(onDive).toHaveBeenCalledExactlyOnceWith("scan_002");
    expect(stopPropagation).toHaveBeenCalledTimes(2);
  });
});
