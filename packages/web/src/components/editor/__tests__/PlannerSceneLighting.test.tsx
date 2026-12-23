vi.mock("../../scene/NativeCanvas.js", async () => ({ NativeCanvas: (await import("@react-three/fiber")).Canvas }));
import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpaceSchema, TRADES_HALL_ROOMS } from "@omnitwin/types";

const sceneState = vi.hoisted(() => ({ width: 1440, hasAsset: true, roomSlug: "grand-hall", source: "staged" }));
// The device's finish is read from the live renderer, which this harness lacks.
const finishState = vi.hoisted(() => ({ photoQuality: 1, liveLight: true }));

// Mount the real room and lighting components selected by PlannerScene. Other
// Canvas children need a WebGL renderer; filtering them keeps this a CPU-only
// integration test of ownership, including the actual room-owned light defaults.
function roomChildren(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (!isValidElement<{ children?: ReactNode }>(child)) return null;
    if (child.type === Fragment) return roomChildren(child.props.children);
    if (typeof child.type !== "function") return null;
    return ["RoomMesh", "GrandHallRoom", "RoomLighting", "HallLightRig", "GrandHallModel", "FurnitureLightingExperiment", "FurnitureReflectionExperiment"].includes(child.type.name)
      ? child
      : null;
  });
}

vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children, shadows }: { children?: ReactNode; shadows?: string | boolean }) => (
    <div data-testid="lighting-canvas" data-shadows={String(shadows)}>{roomChildren(children)}</div>
  ),
  useThree: (select?: (state: { size: { width: number; height: number }; invalidate: () => void }) => unknown) => {
    const state = { size: { width: sceneState.width, height: 900 }, invalidate: () => undefined };
    return select === undefined ? state : select(state);
  },
  useFrame: vi.fn(),
}));
vi.mock("../../BrickWall.js", () => ({ BrickWall: () => null }));
vi.mock("../../GrandHallOrnaments.js", () => ({ GrandHallOrnaments: () => null }));
vi.mock("../../GrandHallDome.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../GrandHallDome.js")>(),
  GrandHallDome: () => null,
}));
vi.mock("../CockpitSplatLayer.js", () => ({ CockpitSplatLayer: () => null }));
// The surveyed hall builds GPU resources; its presence is what matters here.
// Its light rig is the real one.
vi.mock("../../grand-hall/GrandHallModel.js", () => ({
  GrandHallModel: function GrandHallModel() { return <div data-room="grand-hall-model" />; },
}));
// Reflections need a native renderer; the rig's lights are what this checks.
vi.mock("../../grand-hall/HallEnvironment.js", () => ({ HallEnvironment: () => null }));
vi.mock("../../../hooks/use-trades-hall-venue.js", () => ({ useTradesHallVenue: () => true }));
vi.mock("../../grand-hall/hall-finish.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../grand-hall/hall-finish.js")>(),
  useHallFinish: () => finishState,
}));
vi.mock("../FurnitureReflectionExperiment.js", () => ({
  FurnitureReflectionExperiment: function FurnitureReflectionExperiment() { return <div data-testid="reflection-experiment" />; },
}));
vi.mock("../../../hooks/use-room-runtime-splat.js", () => ({
  useRoomRuntimeSplat: () => ({
    splatUrls: sceneState.hasAsset ? ["/lighting-regression.sog"] : [],
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, note: "identity" },
    hasAsset: sceneState.hasAsset,
    status: sceneState.hasAsset ? "loaded" : "none",
    roomSlug: sceneState.roomSlug,
    source: sceneState.source,
  }),
}));

const { PlannerScene } = await import("../PlannerScene.js");
const { RoomMesh } = await import("../RoomMesh.js");
const { GrandHallRoom } = await import("../../GrandHallRoom.js");
const { useCockpitStore } = await import("../../../stores/cockpit-store.js");
const { useEditorStore } = await import("../../../stores/editor-store.js");
const { useDeviceStore } = await import("../../../stores/device-store.js");
const { useLayoutTimelinePreviewStore } = await import("../../../stores/layout-timeline-preview-store.js");
const { resolveRoomGeometry } = await import("../../../data/room-geometries.js");
const { HALL_CHANDELIERS } = await import("../../grand-hall/hall-spec.js");

/** A room by this name; the Grand Hall stored as production stores it, the recorded row, which alone is modelled (T-773 R3). */
function spaceNamed(name: string) {
  const hall = name === "Grand Hall";
  return SpaceSchema.parse({
    id: "00000000-0000-4000-8000-000000000001",
    venueId: "00000000-0000-4000-8000-000000000002",
    name,
    slug: "lighting-test-room",
    description: null,
    widthM: hall ? "21.14" : "12", lengthM: hall ? "10.59" : "8", heightM: "4",
    floorPlanOutline: hall ? TRADES_HALL_ROOMS[0].floorPlanOutline : [{ x: -6, y: -4 }, { x: 6, y: -4 }, { x: 6, y: 4 }, { x: -6, y: 4 }],
    meshUrl: null, thumbnailUrl: null, sortOrder: 0,
    createdAt: "2026-09-06T00:00:00.000Z", updatedAt: "2026-09-06T00:00:00.000Z",
  });
}

function lightSignature(container: HTMLElement) {
  return Array.from(container.querySelectorAll("hemisphereLight, ambientLight, directionalLight, pointLight"))
    .map((light) => ({
      type: light.tagName.toLowerCase(),
      args: light.getAttribute("args"),
      intensity: light.getAttribute("intensity"),
      color: light.getAttribute("color"),
      position: light.getAttribute("position"),
    }));
}

/** The surveyed Grand Hall's own rig: a light in every chandelier and the windows' daylight. */
function expectHallRig(container: HTMLElement): void {
  expect(container.querySelectorAll('[name="grand-hall-lights"]')).toHaveLength(1);
  expect(container.querySelectorAll("pointLight")).toHaveLength(HALL_CHANDELIERS.length);
  expect(container.querySelectorAll("directionalLight")).toHaveLength(1);
  expect(container.querySelectorAll("hemisphereLight, ambientLight")).toHaveLength(0);
}

function expectLightCount(container: HTMLElement, directionalCount: number): void {
  expect(container.querySelectorAll("hemisphereLight")).toHaveLength(1);
  expect(container.querySelectorAll("ambientLight")).toHaveLength(1);
  expect(container.querySelectorAll("directionalLight")).toHaveLength(directionalCount);
}

beforeEach(() => {
  window.history.replaceState({}, "", "/");
  finishState.liveLight = true;
  useCockpitStore.getState().reset();
  useCockpitStore.getState().setLayerMode("mesh");
  useEditorStore.setState({ space: null });
  useDeviceStore.getState().override("low");
  sceneState.width = 1440;
  sceneState.hasAsset = true;
  sceneState.roomSlug = "grand-hall";
  sceneState.source = "staged";
  useLayoutTimelinePreviewStore.setState({ mode: "inactive", activeVenueRuntime: null });
  // R3F host nodes intentionally reach happy-dom in this test. Suppress only
  // React's DOM-only diagnostics for those nodes; preserve all other errors.
  // eslint-disable-next-line no-console -- forward unexpected diagnostics unchanged
  const originalError = console.error.bind(console);
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    const message = typeof args[0] === "string" ? args[0] : "";
    if (/incorrect casing|is unrecognized in this browser|does not recognize the|non-boolean attribute/.test(message)) return;
    originalError(...args);
  });
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ space: null });
  useCockpitStore.getState().reset();
  useLayoutTimelinePreviewStore.setState({ mode: "inactive", activeVenueRuntime: null });
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
});

describe("planner lighting ownership", () => {
  it("mounts the reflection experiment only inside the opted-in staged capture and removes it for every preview state", () => {
    useEditorStore.setState({ space: spaceNamed("Grand Hall") });
    useCockpitStore.getState().setLayerMode("splat");
    const { container, rerender } = render(<PlannerScene />);
    const baseline = lightSignature(container);
    expect(container.querySelector('[data-testid="reflection-experiment"]')).toBeNull();
    window.history.replaceState({}, "", "/?furniture-reflections=panorama");
    rerender(<PlannerScene />);
    expect(container.querySelector('[data-testid="reflection-experiment"]')).not.toBeNull();
    expect(lightSignature(container)).toEqual(baseline);
    for (const mode of ["hybrid", "mesh"] as const) {
      act(() => { useCockpitStore.getState().setLayerMode(mode); });
      expect(container.querySelector('[data-testid="reflection-experiment"]')).toBeNull();
    }
    act(() => { useCockpitStore.getState().setLayerMode("splat"); });
    for (const mode of ["keyframe", "transition", "schedule-gap", "unavailable"] as const) {
      act(() => { useLayoutTimelinePreviewStore.setState({ mode }); });
      expect(container.querySelector('[data-testid="reflection-experiment"]')).toBeNull();
    }
    act(() => { useLayoutTimelinePreviewStore.setState({ mode: "inactive" }); });
    expect(container.querySelector('[data-testid="reflection-experiment"]')).not.toBeNull();
    for (const source of ["package", "none"]) {
      sceneState.source = source;
      rerender(<PlannerScene />);
      expect(container.querySelector('[data-testid="reflection-experiment"]')).toBeNull();
    }
    sceneState.source = "staged";
    sceneState.roomSlug = "saloon";
    rerender(<PlannerScene />);
    expect(container.querySelector('[data-testid="reflection-experiment"]')).toBeNull();
    sceneState.roomSlug = "grand-hall";
    sceneState.hasAsset = false;
    rerender(<PlannerScene />);
    expect(container.querySelector('[data-testid="reflection-experiment"]')).toBeNull();
  });
  it.each(["panorama", "panorama-shadow"])("isolates local %s lighting to the captured room and restores baseline on mode changes", (choice) => {
    window.history.replaceState({}, "", `/?furniture-lighting=${choice}`);
    useEditorStore.setState({ space: spaceNamed("Grand Hall") });
    useCockpitStore.getState().setLayerMode("splat");
    const { container } = render(<PlannerScene />);
    expect(container.querySelectorAll('[name="furniture-lighting-panorama-experiment"]')).toHaveLength(1);
    expect(container.querySelectorAll("hemisphereLight, ambientLight")).toHaveLength(0);
    expect(container.querySelectorAll("directionalLight")).toHaveLength(1);
    expect(container.querySelector('[data-testid="lighting-canvas"]')?.getAttribute("data-shadows"))
      .toBe(choice === "panorama-shadow" ? "percentage" : "false");
    for (const mode of ["hybrid", "mesh"] as const) {
      act(() => { useCockpitStore.getState().setLayerMode(mode); });
      expect(container.querySelector('[name="furniture-lighting-panorama-experiment"]')).toBeNull();
      expectHallRig(container);
      expect(container.querySelector('[data-testid="lighting-canvas"]')?.getAttribute("data-shadows")).toBe("false");
    }
    act(() => { useCockpitStore.getState().setLayerMode("splat"); });
    expect(container.querySelectorAll('[name="furniture-lighting-panorama-experiment"]')).toHaveLength(1);
    sceneState.hasAsset = false;
    act(() => { useCockpitStore.getState().setLayerMode("mesh"); });
    expectHallRig(container);
    expect(container.querySelector('[name="furniture-lighting-panorama-experiment"]')).toBeNull();
  });
  for (const width of [768, 1440]) {
    for (const name of ["Grand Hall", "Custom room", null]) {
      it(`keeps one unchanged light rig through mode switches at ${String(width)}px for ${name ?? "fallback"}`, () => {
        sceneState.width = width;
        useEditorStore.setState({ space: name === null ? null : spaceNamed(name) });
        const { container } = render(<PlannerScene />);
        const roomSelector = name === null ? '[name="grand-hall-room"]'
          : name === "Grand Hall" ? '[data-room="grand-hall-model"]' : '[name="room-mesh"]';
        const expectRig = (): void => {
          if (name === "Grand Hall") expectHallRig(container);
          else expectLightCount(container, name === null ? 2 : 0);
        };
        expectRig();
        const initialLights = lightSignature(container);
        for (const mode of ["splat", "hybrid", "mesh", "splat"] as const) {
          act(() => { useCockpitStore.getState().setLayerMode(mode); });
          expect(container.querySelectorAll(roomSelector)).toHaveLength(mode === "splat" ? 0 : 1);
          expectRig();
          expect(lightSignature(container)).toEqual(initialLights);
        }
      });
    }
  }

  it("keeps lights when camera motion swaps the detailed polygon room to its lean shell", () => {
    useEditorStore.setState({ space: spaceNamed("Custom room") });
    const { container } = render(<PlannerScene />);
    const initialLights = lightSignature(container);
    for (const active of [true, false, true]) {
      act(() => { useCockpitStore.setState({ cameraInteractionActive: active }); });
      expectLightCount(container, 0);
      expect(lightSignature(container)).toEqual(initialLights);
    }
  });

  it("keeps the surveyed Grand Hall's rig unchanged through camera motion", () => {
    useEditorStore.setState({ space: spaceNamed("Grand Hall") });
    const { container } = render(<PlannerScene />);
    const initialLights = lightSignature(container);
    for (const active of [true, false, true]) {
      act(() => { useCockpitStore.setState({ cameraInteractionActive: active }); });
      expectHallRig(container);
      expect(lightSignature(container)).toEqual(initialLights);
    }
  });

  it("lights the furniture with a soft fill where the hall renders in software", () => {
    finishState.liveLight = false;
    useEditorStore.setState({ space: spaceNamed("Grand Hall") });
    const { container } = render(<PlannerScene />);
    expect(container.querySelectorAll('[name="grand-hall-lights"]')).toHaveLength(1);
    expect(container.querySelectorAll("pointLight")).toHaveLength(0);
    expect(container.querySelectorAll("hemisphereLight")).toHaveLength(1);
    expect(container.querySelectorAll("directionalLight")).toHaveLength(1);
  });

  it("keeps exactly one rig with the procedural fallback when no captured asset is available", () => {
    sceneState.hasAsset = false;
    useCockpitStore.getState().setLayerMode("splat");
    const { container } = render(<PlannerScene />);
    expect(container.querySelector('[name="grand-hall-room"]')).not.toBeNull();
    expectLightCount(container, 2);
  });

  it("retains the polygon room's standalone lighting preset", () => {
    const geometry = resolveRoomGeometry(spaceNamed("Custom room"), true);
    if (geometry === null) throw new Error("test room must have geometry");
    const { container } = render(<RoomMesh geometry={geometry} detail="detailed" />);
    expectLightCount(container, 0);
    expect(container.querySelector("hemisphereLight")?.getAttribute("args")).toBe("#f0f0ff,#d0c8c0,1.2");
    expect(container.querySelector("ambientLight")?.getAttribute("intensity")).toBe("0.3");
  });

  it("retains the fallback room's standalone lighting preset and device-tier update", () => {
    const { container } = render(<GrandHallRoom />);
    expectLightCount(container, 2);
    expect(container.querySelector("hemisphereLight")?.getAttribute("args")).toBe("#f0f0ff,#d0c8c0,1.5");
    expect(container.querySelector("ambientLight")?.getAttribute("intensity")).toBe("0.38");
    act(() => { useDeviceStore.getState().override("high"); });
    expectLightCount(container, 2);
    expect(container.querySelector("hemisphereLight")?.getAttribute("args")).toBe("#f0f0ff,#d0c8c0,2");
  });
});
