vi.mock("../../scene/NativeCanvas.js", async () => ({ NativeCanvas: (await import("@react-three/fiber")).Canvas }));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFile } from "node:fs/promises";
import { CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE, SpaceSchema, TRADES_HALL_ROOMS, type FloorPlanPoint } from "@omnitwin/types";
import { Children, cloneElement, isValidElement, useLayoutEffect, type ReactElement, type ReactNode } from "react";
import { PerspectiveCamera, Scene, type Camera } from "three";
import { useChunkArrivals } from "../../../hooks/use-chunk-arrivals.js";

type CanvasMockProps = Readonly<{
  dpr?: unknown;
  frameloop?: unknown;
  children?: ReactNode;
  /** R3F hands the new root's state, as NativeCanvas does: the scene keeps its invalidate for the arrival. */
  onCreated?: (state: { readonly invalidate: () => void }) => void;
  onUnavailable?: () => void;
  /** A main draw whose GPU work completed: when its work began, and the renderer that drew it (NativeLiveFrame). */
  onLiveFrame?: (frame: { readonly createdAt: number; readonly renderer: object }) => boolean;
}>;
const canvasChildren = vi.hoisted(() => ({ current: null as ReactNode }));
const canvasCreated = vi.hoisted(() => ({ current: null as (() => void) | null }));
const canvasUnavailable = vi.hoisted(() => ({ current: null as (() => void) | null }));
// The frame callback the canvas holds now: the real NativeCanvas reads it through a ref on every render.
const canvasLiveFrame = vi.hoisted(() => ({
  current: null as ((frame: { readonly createdAt: number; readonly renderer: object }) => boolean) | null,
}));
/** The one renderer these tests' frames come from. */
const TEST_RENDERER = {};
/** A frame drawn now, its GPU work complete: what NativeCanvas reports to the scene. */
function liveFrameNow(): boolean | undefined {
  return canvasLiveFrame.current?.({ createdAt: performance.now(), renderer: TEST_RENDERER });
}
const precompiler = vi.hoisted(() => ({
  gl: { compileAsync: vi.fn((_scene: Scene, _camera: Camera) => Promise.resolve()) },
  scene: null as Scene | null,
  camera: null as PerspectiveCamera | null,
  invalidate: vi.fn(),
  frame: null as (() => void) | null,
  priority: undefined as number | undefined,
}));

// Mock the R3F Canvas to render an empty host div: the scene children are
// constructed as React elements but never mounted, so their useThree/useFrame
// hooks don't run outside a real Canvas. This keeps the test a structural
// smoke test that PlannerScene mounts its canvas host.
vi.mock("@react-three/fiber", async () => {
  const React = await import("react");
  // One caller per onCreated, so a test can still tell whether the scene handed the canvas a new callback.
  type Created = NonNullable<CanvasMockProps["onCreated"]>;
  const callers = new WeakMap<Created, () => void>();
  const callerFor = (onCreated: Created): (() => void) => {
    let caller = callers.get(onCreated);
    if (caller === undefined) {
      // The root's state is the one useThree reads here, so its invalidate is the same spy.
      caller = () => { onCreated({ invalidate: precompiler.invalidate }); };
      callers.set(onCreated, caller);
    }
    return caller;
  };
  return {
  useThree: (selector: (state: typeof precompiler) => unknown) => selector(precompiler),
  useFrame: (callback: () => void, priority?: number) => {
    const latest = React.useRef(callback);
    latest.current = callback;
    precompiler.priority = priority;
    React.useEffect(() => {
      precompiler.frame = () => { latest.current(); };
      return () => { precompiler.frame = null; };
    }, []);
  },
  Canvas: ({ dpr, frameloop, children, onCreated, onUnavailable, onLiveFrame }: CanvasMockProps) => {
    canvasChildren.current = children;
    canvasCreated.current = onCreated === undefined ? null : callerFor(onCreated);
    canvasUnavailable.current = onUnavailable ?? null;
    canvasLiveFrame.current = onLiveFrame ?? null;
    return (
    <div
      data-testid="r3f-canvas"
      data-dpr={JSON.stringify(dpr)}
      data-frameloop={typeof frameloop === "string" ? frameloop : ""}
    />
    );
  },
  };
});

// Keep the native GPU splat boundary out of this CPU composition test.
// It sits inside the mocked Canvas and never mounts here; chunk-arrival semantics are covered by
// use-chunk-arrivals.test.ts, and the real callback plumbing by the
// plan-room-resolve e2e, which streams actual chunks.
vi.mock("../CockpitSplatLayer.js", () => ({ CockpitSplatLayer: () => null }));

const splatHookMock = vi.hoisted(() => ({ useRoomRuntimeSplat: vi.fn() }));
vi.mock("../../../hooks/use-room-runtime-splat.js", () => splatHookMock);
const arrivals = vi.hoisted(() => ({
  urls: [] as readonly string[], loadedCount: 0, failedCount: 0,
  loadedOverride: null as ReadonlySet<string> | null, failedOverride: null as ReadonlySet<string> | null,
  get loadedUrls(): ReadonlySet<string> { return this.loadedOverride ?? new Set(this.urls.slice(0, this.loadedCount)); },
  get failedUrls(): ReadonlySet<string> { return this.failedOverride ?? new Set(this.urls.slice(this.loadedCount, this.loadedCount + this.failedCount)); },
  markLoaded: vi.fn(), markFailed: vi.fn(),
}));
vi.mock("../../../hooks/use-chunk-arrivals.js", () => ({ useChunkArrivals: vi.fn(() => arrivals) }));
// Whether the space's venue is Trades Hall is read from the API; here it is set.
const venue = vi.hoisted(() => ({ tradesHall: true as boolean | null }));
vi.mock("../../../hooks/use-trades-hall-venue.js", () => ({ useTradesHallVenue: () => venue.tradesHall }));

const IDENTITY_TRANSFORM = {
  position: [0, 0, 0] as const,
  rotation: [0, 0, 0] as const,
  scale: 1,
  note: "identity",
};

function mockSplat(overrides: {
  splatUrls?: readonly string[];
  environmentUrls?: readonly string[];
  hasAsset?: boolean;
  status?: "none" | "loading" | "loaded";
  roomSlug?: string;
  source?: "staged" | "package" | "none";
} = {}): void {
  arrivals.urls = overrides.splatUrls ?? [];
  splatHookMock.useRoomRuntimeSplat.mockReturnValue({
    splatUrls: overrides.splatUrls ?? [],
    environmentUrls: overrides.environmentUrls ?? [],
    transform: IDENTITY_TRANSFORM,
    hasAsset: overrides.hasAsset ?? false,
    status: overrides.status ?? "none",
    roomSlug: overrides.roomSlug ?? null,
    source: overrides.source ?? (overrides.hasAsset === true ? "staged" : "none"),
  });
}

const {
  PlannerScene,
  plannerCanvasGlOptions,
  shouldRenderPlannerSceneOverlays,
  shouldUseSmoothPlannerControls,
} = await import("../PlannerScene.js");
const { useCockpitStore } = await import("../../../stores/cockpit-store.js");
const { useEditorStore } = await import("../../../stores/editor-store.js");
const { useBookmarkStore } = await import("../../../stores/bookmark-store.js");
const { recordPlannerArrivalChoice } = await import("../../../lib/planner-room-arrival.js");
const { useLayoutTimelinePreviewStore } = await import("../../../stores/layout-timeline-preview-store.js");
const { usePlannerArrivalStore, THRESHOLD_SAFETY_CAP_MS } = await import("../../../stores/planner-arrival-store.js");
const { frozenLayoutRoomModel } = await import("../../../lib/frozen-layout-room.js");
const recall = await import("../../../floor/assembly/recall.js");
const { currentFurniturePresentation } = await import("../../../floor/presentation-channel.js");
const { probeGpu } = await import("../../../lib/gpu-class.js");
const { clearNativePrecompiles, requestNativePrecompile } = await import("../../../lib/native-precompile.js");
const { useSurveyedRoomStore } = await import("../../../stores/surveyed-room-store.js");
const { useHallViewStore } = await import("../../../stores/hall-view-store.js");
const { placedItemToEditor } = await import("../EditorBridge.js");
const { grandHallDinner180 } = await import("../../../floor/assembly/fixture.js");

function sceneElements(children: ReactNode = canvasChildren.current): ReactElement<Record<string, unknown>>[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return [];
    return [child, ...sceneElements((child.props.children ?? null) as ReactNode)];
  });
}
function sceneComponent(name: string): ReactElement<Record<string, unknown>> | undefined {
  return sceneElements().find((child) => typeof child.type === "function" && child.type.name === name);
}
function namedSceneNode(name: string): ReactElement<Record<string, unknown>> | undefined {
  return sceneElements().find((child) => child.props.name === name);
}

beforeEach(() => {
  precompiler.scene = new Scene();
  precompiler.camera = new PerspectiveCamera();
  precompiler.gl.compileAsync.mockReset().mockResolvedValue();
  precompiler.invalidate.mockReset();
  precompiler.frame = null;
  precompiler.priority = undefined;
  canvasCreated.current = null;
  canvasLiveFrame.current = null;
  vi.mocked(useChunkArrivals).mockImplementation(() => arrivals);
  // happy-dom does not implement native modal top-layer behavior.
  vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (this: HTMLDialogElement) { this.open = true; });
  vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(function (this: HTMLDialogElement) { this.open = false; });
  useCockpitStore.getState().reset();
  useEditorStore.setState({ space: null, configId: null, spaceLoadFailed: false });
  useBookmarkStore.setState({ pendingNavigationId: null, activeReferenceId: null, transition: null, tour: null });
  useLayoutTimelinePreviewStore.getState().clear();
  arrivals.loadedCount = 0;
  arrivals.failedCount = 0;
  arrivals.loadedOverride = null;
  arrivals.failedOverride = null;
  venue.tradesHall = true;
  mockSplat();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("PlannerScene", () => {
  function firstFrame(): () => void {
    const callback = sceneComponent("CockpitSplatLayer")?.props.onFirstFrame;
    if (typeof callback !== "function") throw new Error("Missing first-frame callback");
    return callback as () => void;
  }

  it("clears captured readiness when a replacement canvas starts with the same source URLs", async () => {
    const actual = await vi.importActual<typeof import("../../../hooks/use-chunk-arrivals.js")>("../../../hooks/use-chunk-arrivals.js");
    vi.mocked(useChunkArrivals).mockImplementation(actual.useChunkArrivals);
    mockSplat({ splatUrls: ["/a.sog"], hasAsset: true, status: "loaded" });
    render(<PlannerScene />);
    const created = canvasCreated.current;
    if (created === null) throw new Error("Missing canvas generation callback");
    act(() => { created(); });
    const loaded = sceneComponent("CockpitSplatLayer")?.props.onChunkLoaded;
    const failed = sceneComponent("CockpitSplatLayer")?.props.onChunkFailed;
    if (typeof loaded !== "function" || typeof failed !== "function") throw new Error("Missing chunk callbacks");
    const oldLoaded = loaded as (url: string) => void;
    const oldFailed = failed as (url: string) => void;
    act(() => { oldLoaded("/a.sog"); });
    expect(useCockpitStore.getState().roomResolve).toEqual({ phase: "resolved", loadedChunks: 1, totalChunks: 1 });
    expect(canvasCreated.current).toBe(created);
    act(() => { created(); });
    expect(useCockpitStore.getState().roomResolve).toEqual({ phase: "developing", loadedChunks: 0, totalChunks: 1 });
    act(() => { oldLoaded("/a.sog"); oldFailed("/a.sog"); });
    expect(useCockpitStore.getState().roomResolve.phase).toBe("developing");
    const newLoaded = sceneComponent("CockpitSplatLayer")?.props.onChunkLoaded;
    if (typeof newLoaded !== "function") throw new Error("Missing replacement chunk callback");
    act(() => { (newLoaded as (url: string) => void)("/a.sog"); });
    expect(useCockpitStore.getState().roomResolve.phase).toBe("resolved");
  });

  it("keeps arrival over decoded bytes until the captured room draws, without remounting Canvas", () => {
    chooseGrandHall(); readyGrandHall();
    const { rerender, getByTestId } = render(<PlannerScene />);
    const canvas = getByTestId("r3f-canvas");
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(sceneComponent("CockpitSplatLayer")?.props.onFirstFrame).toBeUndefined();
    arrivals.loadedCount = 1;
    rerender(<PlannerScene />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    act(() => { firstFrame()(); });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(getByTestId("r3f-canvas")).toBe(canvas);
    act(() => { useCockpitStore.getState().setLayerMode("mesh"); });
    act(() => { useCockpitStore.getState().setLayerMode("splat"); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the arrival off a 3D view that cannot draw, whatever layout it opens for, until a renderer starts", () => {
    chooseGrandHall(); readyGrandHall();
    const { rerender } = render(<PlannerScene />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    // NativeCanvas landed on its couldn't-start card: a modal "Opening…" over it would hide the way on.
    act(() => { canvasUnavailable.current?.(); });
    expect(screen.queryByRole("dialog")).toBeNull();
    // The layout gets an id (its first save) while the view still cannot draw: a new arrival key.
    act(() => { chooseGrandHall(); });
    rerender(<PlannerScene />);
    expect(screen.queryByRole("dialog")).toBeNull();
    // "Try 3D again" started a renderer: the room is opening again.
    act(() => { canvasCreated.current?.(); });
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("gives the stage floor the splat layer's own transform, and no room for a registered package", () => {
    chooseGrandHall(); readyGrandHall();
    const { rerender } = render(<PlannerScene />);
    expect(useCockpitStore.getState().layerMode).toBe("splat");
    const splatLayer = sceneComponent("CockpitSplatLayer");
    const stageFloor = sceneComponent("StageFloor");
    expect(stageFloor?.props.roomSlug).toBe("grand-hall");
    expect(stageFloor?.props.transform).toBe(splatLayer?.props.transform);
    expect(splatLayer?.props.active).toBe(true);
    expect(stageFloor?.props.active).toBe(true);

    // A registered package carries its own baked alignment; the floor-skin
    // manifest is built for the staged capture's own frame only, so a package
    // source must never hand StageFloor a room to load or draw (T-639 fix
    // round 1, item 1). mockSplat already supports this source value; no new
    // fixture was needed to cover it honestly.
    mockSplat({ roomSlug: "grand-hall", status: "loaded", hasAsset: true, source: "package", splatUrls: ["/a.sog"] });
    rerender(<PlannerScene />);
    expect(sceneComponent("StageFloor")?.props.roomSlug).toBeNull();
  });

  // Combined mode draws the model floor (y = 0) with the capture; the measured
  // floor (−10 to +3.9 cm, tilted 0.22°) would fight it. The stage floor and
  // its slab cut belong to Capture mode only (T-639 final review).
  it("shows the stage floor in Capture mode only, while the capture itself stays on in Combined mode", () => {
    // Combined belongs to the procedural room; the surveyed hall has no Combined view.
    venue.tradesHall = false;
    chooseGrandHall(); readyGrandHall();
    render(<PlannerScene />);

    act(() => { useCockpitStore.getState().setLayerMode("hybrid"); });
    expect(sceneComponent("CockpitSplatLayer")?.props.active).toBe(true);
    expect(sceneComponent("StageFloor")?.props.active).toBe(false);

    act(() => { useCockpitStore.getState().setLayerMode("splat"); });
    expect(sceneComponent("CockpitSplatLayer")?.props.active).toBe(true);
    expect(sceneComponent("StageFloor")?.props.active).toBe(true);

    act(() => { useCockpitStore.getState().setLayerMode("mesh"); });
    expect(sceneComponent("StageFloor")?.props.active).toBe(false);
  });

  it.each(["button", "escape"])("lets people enter immediately via %s while capture loading continues", (method) => {
    chooseGrandHall(); readyGrandHall();
    render(<PlannerScene />);
    if (method === "button") fireEvent.click(screen.getByRole("button", { name: /Open planner/ }));
    else fireEvent(screen.getByRole("dialog"), new Event("cancel", { bubbles: true, cancelable: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sceneComponent("CockpitSplatLayer")).toBeDefined();
    expect(arrivals.loadedCount).toBe(0);
  });

  it("isolates dialog keyboard events from window-level furniture shortcuts", () => {
    chooseGrandHall(); readyGrandHall();
    render(<PlannerScene />);
    const windowKey = vi.fn();
    window.addEventListener("keydown", windowKey);
    window.addEventListener("keyup", windowKey);
    try {
      const button = screen.getByRole("button", { name: /Open planner/ });
      for (const key of ["Delete", "Backspace", "r", "f", "Escape", "z"]) {
        fireEvent.keyDown(button, { key, ctrlKey: key === "z" });
        fireEvent.keyUp(button, { key });
      }
      expect(windowKey).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toBeTruthy();
    } finally {
      window.removeEventListener("keydown", windowKey);
      window.removeEventListener("keyup", windowKey);
    }
  });

  it("reveals the existing fallback when every capture chunk fails", () => {
    chooseGrandHall(); readyGrandHall();
    const { rerender } = render(<PlannerScene />);
    const capturedSignature = sceneComponent("PlannerScenePrecompiler")?.props.signature;
    arrivals.failedCount = 1;
    rerender(<PlannerScene />);
    expect(screen.queryByRole("dialog")).toBeNull();
    // The Grand Hall's fallback is the surveyed hall itself.
    expect(sceneComponent("GrandHallModel")).toBeDefined();
    expect(sceneComponent("PlannerScenePrecompiler")?.props.signature).not.toBe(capturedSignature);
  });

  it("warms the current camera once per scene change after the camera frame subscribers", async () => {
    render(<PlannerScene />);
    const child = sceneComponent("PlannerScenePrecompiler");
    if (child === undefined) throw new Error("Missing scene precompiler");
    const directChildren = Children.toArray(canvasChildren.current);
    expect(directChildren.at(-1)).toEqual(child);
    const view = render(child);
    expect(precompiler.gl.compileAsync).not.toHaveBeenCalled();
    expect(precompiler.priority).toBeUndefined(); // Demand rendering stays owned by R3F.
    precompiler.camera?.position.set(0.4, 1.6, 7.5);
    await act(async () => { precompiler.frame?.(); await Promise.resolve(); });
    expect(precompiler.gl.compileAsync).toHaveBeenCalledExactlyOnceWith(precompiler.scene, precompiler.camera);
    act(() => { precompiler.frame?.(); });
    expect(precompiler.gl.compileAsync).toHaveBeenCalledOnce();

    view.rerender(cloneElement(child, { signature: "fallback-shell-visible" }));
    expect(precompiler.gl.compileAsync).toHaveBeenCalledOnce();
    await act(async () => { precompiler.frame?.(); await Promise.resolve(); });
    expect(precompiler.gl.compileAsync).toHaveBeenCalledTimes(2);
  });

  it("does not wake an unmounted scene after its shader warmup settles", async () => {
    render(<PlannerScene />);
    const child = sceneComponent("PlannerScenePrecompiler");
    if (child === undefined) throw new Error("Missing scene precompiler");
    let finish = (): void => { throw new Error("Warmup did not start"); };
    precompiler.gl.compileAsync.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    const view = render(child);
    act(() => { precompiler.frame?.(); });
    expect(precompiler.gl.compileAsync).toHaveBeenCalledOnce();
    view.unmount();
    precompiler.invalidate.mockClear();
    await act(async () => { finish(); await Promise.resolve(); });
    expect(precompiler.invalidate).not.toHaveBeenCalled();
  });

  it.each([false, true])("falls back when every room tile fails even with an environment loaded=%s", (loaded) => {
    chooseGrandHall();
    const roomUrls = Array.from({ length: 11 }, (_, i) => `/room-${String(i)}.sog`);
    mockSplat({ roomSlug: "grand-hall", status: "loaded", hasAsset: true,
      splatUrls: [...roomUrls, "/environment.sog"], environmentUrls: ["/environment.sog"] });
    const { rerender } = render(<PlannerScene />);
    arrivals.loadedCount = loaded ? 1 : 0;
    arrivals.loadedOverride = new Set(loaded ? ["/environment.sog"] : []);
    arrivals.failedCount = 11;
    arrivals.failedOverride = new Set(roomUrls);
    rerender(<PlannerScene />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sceneComponent("GrandHallModel")).toBeDefined();
    expect(namedSceneNode("live-room-capture")?.props.visible).toBe(false);
    // The real Canvas child owns the store handoff. This structural Canvas
    // mock deliberately never mounts it: assert the command and removed owner.
    expect(useCockpitStore.getState().walkMode).toBe(true);
    expect(sceneComponent("InteriorCamera")).toBeUndefined();
    expect(sceneComponent("CameraRig")?.props.captureUnavailableKey).toEqual(expect.any(String));
    expect(useCockpitStore.getState().roomResolve.phase).toBe("unavailable");
    expect(useCockpitStore.getState().sceneSource?.captureSource).toBe("none");
  });

  it("retains partial room content with a settled degraded status", () => {
    chooseGrandHall();
    mockSplat({ roomSlug: "grand-hall", status: "loaded", hasAsset: true,
      splatUrls: ["/a.sog", "/b.sog", "/environment.sog"], environmentUrls: ["/environment.sog"] });
    arrivals.loadedCount = 2;
    arrivals.loadedOverride = new Set(["/a.sog", "/environment.sog"]);
    arrivals.failedCount = 1;
    arrivals.failedOverride = new Set(["/b.sog"]);
    render(<PlannerScene />);
    expect(namedSceneNode("live-room-capture")?.props.visible).toBe(true);
    expect(useCockpitStore.getState().roomResolve.phase).toBe("degraded");
    expect(useCockpitStore.getState().walkMode).toBe(true);
  });

  it("cannot let a late callback from an older plan admit the new plan", () => {
    chooseGrandHall(); readyGrandHall();
    arrivals.loadedCount = 1;
    render(<PlannerScene />);
    const stale = firstFrame();
    act(() => { useEditorStore.setState({ configId: "next-plan" }); });
    act(() => { stale(); });
    expect(screen.getByRole("dialog")).toBeTruthy();
    act(() => { firstFrame()(); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not cover mesh mode or a historical preview with a capture welcome", () => {
    chooseGrandHall(); readyGrandHall();
    render(<PlannerScene />);
    act(() => { useCockpitStore.getState().setLayerMode("mesh"); });
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => { useCockpitStore.getState().setLayerMode("splat"); });
    expect(screen.getByRole("dialog")).toBeTruthy();
    act(() => { useLayoutTimelinePreviewStore.getState().showScheduleGap("Room flip"); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("draws a 3x screen at the render profile's 2x cap on a compact viewport", () => {
    // Profiles cap density (lib/render-quality.ts): a phone's third device
    // pixel costs over twice the fill of 2x for detail its density hides.
    const oldDpr = window.devicePixelRatio;
    const oldWidth = window.innerWidth;
    Object.defineProperty(window, "devicePixelRatio", { value: 3, configurable: true });
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
    try {
      const { getByTestId } = render(<PlannerScene />);
      expect(getByTestId("r3f-canvas").getAttribute("data-dpr")).toBe("2");
    } finally {
      Object.defineProperty(window, "devicePixelRatio", { value: oldDpr, configurable: true });
      Object.defineProperty(window, "innerWidth", { value: oldWidth, configurable: true });
    }
  });

  it("mounts an R3F canvas host", () => {
    const { container, getByTestId } = render(<PlannerScene />);
    expect(container.querySelector(".planner-scene-canvas-host")).not.toBeNull();
    expect(getByTestId("r3f-canvas")).toBeTruthy();
  });

  it("enables planner canvas antialiasing independent of viewport width", () => {
    expect(plannerCanvasGlOptions()).toEqual({
      antialias: true,
      powerPreference: "high-performance",
    });
  });

  it("disables smooth planner camera controls on mobile and tablet viewports", () => {
    expect(shouldUseSmoothPlannerControls(390)).toBe(false);
    expect(shouldUseSmoothPlannerControls(768)).toBe(false);
    expect(shouldUseSmoothPlannerControls(1024)).toBe(false);
    expect(shouldUseSmoothPlannerControls(1440)).toBe(true);
  });

  it("omits animated cockpit scene overlays on mobile and tablet planner viewports", () => {
    expect(shouldRenderPlannerSceneOverlays(390)).toBe(false);
    expect(shouldRenderPlannerSceneOverlays(768)).toBe(false);
    expect(shouldRenderPlannerSceneOverlays(1024)).toBe(false);
    expect(shouldRenderPlannerSceneOverlays(1440)).toBe(true);
  });

  it.each([390, 960, 1440])("retains the annotation owner while moving at viewport %s", (width) => {
    const previousWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    try {
      const view = render(<PlannerScene />);
      const before = sceneComponent("CockpitSceneOverlays");
      expect(before).toBeDefined();
      expect(before?.props.renderGeometry).toBe(width > 1024);
      act(() => { useCockpitStore.getState().setCameraInteractionActive(true); });
      view.rerender(<PlannerScene />);
      expect(sceneComponent("CockpitSceneOverlays")?.type).toBe(before?.type);
      expect(sceneComponent("CockpitSceneOverlays")?.props.renderGeometry).toBe(width > 1024);
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: previousWidth });
    }
  });
  it("precompiles the planner scene so shader setup stays in the load window", async () => {
    const source = await readFile("src/components/editor/PlannerScene.tsx", "utf8");

    expect(source).toContain("function PlannerScenePrecompiler");
    expect(source).toContain("gl.compileAsync(scene, camera)");
    expect(source).not.toContain("gl.compile(scene, camera)");
    expect(source).toContain("signature={sceneWarmupSignature} />");
  });

});

// CARD A2: the resolve choreography — PlannerScene derives the phase from the
// runtime-splat state plus chunk arrivals and publishes it to the cockpit
// store for the caption and the stage's honesty attribute.
describe("PlannerScene resolve phase wiring", () => {
  it("keeps the planning floor available independently of captured or visible room layers", () => {
    chooseGrandHall(); readyGrandHall();
    render(<PlannerScene />);
    for (const mode of ["splat", "mesh", "hybrid"] as const) {
      act(() => { useCockpitStore.getState().setLayerMode(mode); });
      expect(sceneComponent("PlannerInteractionFloor"), mode).toBeDefined();
    }
    act(() => { useLayoutTimelinePreviewStore.getState().showScheduleGap("Room flip"); });
    expect(sceneComponent("PlannerInteractionFloor")).toBeUndefined();
    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
    expect(sceneComponent("PlannerInteractionFloor")).toBeDefined();
  });

  it("replaces current architecture with the frozen coordinate frame and restores the live scene on exit", () => {
    chooseGrandHall(); readyGrandHall();
    arrivals.loadedCount = 1;
    render(<PlannerScene />);
    const originalSpace = useEditorStore.getState().space;
    const runtime = CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.venueRuntime;
    const frame = { id: "frozen", eventId: "event", eventName: "Event", phaseId: "phase", phaseName: "Ceremony", startsAt: null, endsAt: null, venueRuntime: runtime };
    expect(namedSceneNode("live-room-capture")?.props.visible).toBe(true);
    act(() => { useLayoutTimelinePreviewStore.getState().settle(frame, []); });
    expect(sceneComponent("FrozenLayoutRoom")?.props.room).toEqual(frozenLayoutRoomModel(runtime));
    expect(namedSceneNode("planner-furniture-frame")?.props.position).toEqual([-10.5, 0, -5.25]);
    expect(namedSceneNode("live-room-capture")?.props.visible).toBe(false);
    expect(sceneComponent("CockpitSplatLayer")?.props.active).toBe(false);
    expect(sceneComponent("CameraRig")?.props.suspended).toBe(true);
    expect(sceneComponent("CockpitPlanningCamera")?.props.suspended).toBe(true);
    expect(sceneComponent("FrozenLayoutPreviewCamera")?.props).toMatchObject({ active: true, room: frozenLayoutRoomModel(runtime) });
    for (const name of ["RoomMesh", "GrandHallRoom", "InkArchitectureLayer", "SectionPlane", "SelectionSystem", "PlannerMotionOverlayLayers", "CockpitSceneOverlays", "PlacementGhost", "CockpitCameraFocus"]) {
      expect(sceneComponent(name), name).toBeUndefined();
    }
    expect(useCockpitStore.getState().sceneSource).toMatchObject({ captureSource: "none", loadedChunks: 0, totalChunks: 0, proceduralGeometryVisible: true });
    expect(useEditorStore.getState().space).toBe(originalSpace);
    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
    expect(sceneComponent("FrozenLayoutRoom")).toBeUndefined();
    expect(sceneComponent("CameraRig")?.props.suspended).toBe(false);
    expect(sceneComponent("CockpitPlanningCamera")?.props.suspended).toBe(false);
    expect(namedSceneNode("planner-furniture-frame")?.props.position).toEqual([0, 0, 0]);
    expect(namedSceneNode("live-room-capture")?.props.visible).toBe(true);
    expect(sceneComponent("SelectionSystem")).toBeDefined();
    expect(useCockpitStore.getState().sceneSource).toMatchObject({ captureSource: "staged", loadedChunks: 1 });
  });

  it.each(["schedule-gap", "unavailable"])("shows no current or frozen room for a %s", (mode) => {
    chooseGrandHall(); readyGrandHall();
    render(<PlannerScene />);
    act(() => {
      if (mode === "schedule-gap") useLayoutTimelinePreviewStore.getState().showScheduleGap("Room flip");
      else useLayoutTimelinePreviewStore.getState().showPending("Frozen layout unavailable");
    });
    expect(sceneComponent("FrozenLayoutRoom")).toBeUndefined();
    expect(sceneComponent("RoomMesh")).toBeUndefined();
    expect(sceneComponent("InkArchitectureLayer")).toBeUndefined();
    expect(namedSceneNode("live-room-capture")?.props.visible).toBe(false);
    expect(useCockpitStore.getState().sceneSource).toMatchObject({ captureSource: "none", loadedChunks: 0, totalChunks: 0, proceduralGeometryVisible: false });
  });

  it("publishes current capture visibility only after arrival, withdraws hidden/failed layers, and clears on canvas unmount", () => {
    mockSplat({ status: "loaded", hasAsset: true, splatUrls: ["/a.sog", "/b.sog"], source: "staged" });
    useEditorStore.setState({ configId: "demo-source" });
    useCockpitStore.getState().setLayerMode("splat");
    const { rerender, unmount } = render(<PlannerScene />);
    expect(useCockpitStore.getState().sceneSource?.loadedChunks).toBe(0);
    arrivals.loadedCount = 1;
    rerender(<PlannerScene />);
    expect(useCockpitStore.getState().sceneSource).toMatchObject({ configId: "demo-source", captureSource: "staged", loadedChunks: 1 });
    act(() => { useCockpitStore.getState().setLayerMode("mesh"); });
    expect(useCockpitStore.getState().sceneSource).toMatchObject({ captureSource: "none", proceduralGeometryVisible: true });
    act(() => { useCockpitStore.getState().setLayerMode("splat"); });
    arrivals.loadedCount = 0;
    arrivals.failedCount = 2;
    rerender(<PlannerScene />);
    expect(useCockpitStore.getState().sceneSource).toMatchObject({ captureSource: "none", loadedChunks: 0, proceduralGeometryVisible: true });
    unmount();
    expect(useCockpitStore.getState().sceneSource).toBeNull();
  });

  it("publishes 'ink' while the runtime package registry is resolving", async () => {
    mockSplat({ status: "loading" });
    render(<PlannerScene />);
    await waitFor(() => {
      expect(useCockpitStore.getState().roomResolve.phase).toBe("ink");
    });
  });

  it("publishes 'fallback' when resolution settles without a captured layer", async () => {
    mockSplat({ status: "none", hasAsset: false });
    render(<PlannerScene />);
    await waitFor(() => {
      expect(useCockpitStore.getState().roomResolve.phase).toBe("fallback");
    });
  });

  it("publishes 'developing' with honest chunk totals when a captured layer mounts", async () => {
    mockSplat({ status: "loaded", hasAsset: true, splatUrls: ["/a.sog", "/b.sog"] });
    render(<PlannerScene />);

    await waitFor(() => {
      expect(useCockpitStore.getState().roomResolve).toEqual({
        phase: "developing",
        loadedChunks: 0,
        totalChunks: 2,
      });
    });
  });
});

let arrivalFixtureId = 0;
/** The Grand Hall as production stores its row: the recorded hall, which alone is modelled (T-773 R3). */
function chooseGrandHall(): void {
  arrivalFixtureId += 1;
  const id = `00000000-0000-4000-8000-${String(arrivalFixtureId).padStart(12, "0")}`;
  useEditorStore.setState({ configId: id, space: SpaceSchema.parse({
    id, venueId: "00000000-0000-4000-8000-000000000099", name: "Grand Hall", slug: "grand-hall",
    description: null, widthM: "21.14", lengthM: "10.59", heightM: "7",
    floorPlanOutline: TRADES_HALL_ROOMS[0].floorPlanOutline,
    meshUrl: null, thumbnailUrl: null, sortOrder: 0,
    createdAt: "2026-09-06T00:00:00.000Z", updatedAt: "2026-09-06T00:00:00.000Z",
  }) });
}
function readyGrandHall(): void {
  mockSplat({ roomSlug: "grand-hall", status: "loaded", hasAsset: true, splatUrls: ["/a.sog"] });
}
/** A room of no plate, survey or modelled hall: only the room's being known can hold its arrival. */
function chooseRoom(slug: string, name: string): void {
  arrivalFixtureId += 1;
  const id = `00000000-0000-4000-8000-${String(arrivalFixtureId).padStart(12, "0")}`;
  useEditorStore.setState({ configId: id, space: SpaceSchema.parse({
    id, venueId: "00000000-0000-4000-8000-000000000099", name, slug,
    description: null, widthM: "12", lengthM: "18", heightM: "5",
    floorPlanOutline: [{ x: -6, y: -9 }, { x: 6, y: -9 }, { x: 6, y: 9 }, { x: -6, y: 9 }],
    meshUrl: null, thumbnailUrl: null, sortOrder: 0,
    createdAt: "2026-09-06T00:00:00.000Z", updatedAt: "2026-09-06T00:00:00.000Z",
  }) });
}

describe("PlannerScene interior arrival", () => {
  it("keeps native resolution across camera motion, layer changes, progress and remount", () => {
    const oldDpr = window.devicePixelRatio;
    Object.defineProperty(window, "devicePixelRatio", { value: 2, configurable: true });
    try {
      chooseGrandHall(); readyGrandHall();
      const mounted = render(<PlannerScene />);
      expect(mounted.getByTestId("r3f-canvas").getAttribute("data-dpr")).toBe("2");
      act(() => { useCockpitStore.getState().setWalkMode(false); });
      act(() => { useCockpitStore.getState().setCameraInteractionActive(true); });
      act(() => { useCockpitStore.getState().setLayerMode("hybrid"); });
      arrivals.loadedCount = 1;
      mounted.rerender(<PlannerScene />);
      expect(mounted.getByTestId("r3f-canvas").getAttribute("data-dpr")).toBe("2");
      mounted.unmount();
      const remounted = render(<PlannerScene />);
      expect(remounted.getByTestId("r3f-canvas").getAttribute("data-dpr")).toBe("2");
      // A display-density change is deliberate and is distinct from a camera transition.
      act(() => {
        Object.defineProperty(window, "devicePixelRatio", { value: 1.25, configurable: true });
        window.dispatchEvent(new Event("resize"));
      });
      expect(remounted.getByTestId("r3f-canvas").getAttribute("data-dpr")).toBe("1.25");
    } finally {
      Object.defineProperty(window, "devicePixelRatio", { value: oldDpr, configurable: true });
    }
  });

  it("enters captured interior once after capability, preserving explicit choice through progress/remount", () => {
    chooseGrandHall();
    mockSplat({ roomSlug: "grand-hall", status: "loading" });
    const { rerender, unmount } = render(<PlannerScene />);
    expect(useCockpitStore.getState().walkMode).toBe(false);
    readyGrandHall();
    rerender(<PlannerScene />);
    expect(useCockpitStore.getState().walkMode).toBe(true);
    expect(useCockpitStore.getState().layerMode).toBe("splat");
    act(() => { useCockpitStore.getState().setWalkMode(false); });
    arrivals.loadedCount = 1;
    rerender(<PlannerScene />);
    expect(useCockpitStore.getState().walkMode).toBe(false);
    unmount();
    render(<PlannerScene />);
    expect(useCockpitStore.getState().walkMode).toBe(false);
  });

  it("honours even a same-valued explicit Hybrid choice during loading", () => {
    chooseGrandHall();
    mockSplat({ roomSlug: "grand-hall", status: "loading" });
    const { rerender } = render(<PlannerScene />);
    recordPlannerArrivalChoice();
    readyGrandHall();
    rerender(<PlannerScene />);
    expect(useCockpitStore.getState().walkMode).toBe(false);
    expect(useCockpitStore.getState().layerMode).toBe("hybrid");
  });

  it("draws the hall alone when a combined view is carried in", () => {
    chooseGrandHall();
    mockSplat({ roomSlug: "grand-hall", status: "loading" });
    const { rerender } = render(<PlannerScene />);
    recordPlannerArrivalChoice();
    readyGrandHall();
    rerender(<PlannerScene />);
    expect(useCockpitStore.getState().layerMode).toBe("hybrid");
    expect(sceneComponent("GrandHallModel")).toBeDefined();
    expect(sceneComponent("CockpitSplatLayer")?.props.active).toBe(false);
    expect(sceneComponent("StageFloor")?.props.active).toBe(false);
    act(() => { useCockpitStore.getState().setLayerMode("splat"); });
    expect(sceneComponent("CockpitSplatLayer")?.props.active).toBe(true);
    expect(sceneComponent("StageFloor")?.props.active).toBe(true);
  });

  it("keeps walking the drawn hall when the capture behind it fails", () => {
    chooseGrandHall();
    mockSplat({ roomSlug: "grand-hall", status: "loading" });
    const { rerender } = render(<PlannerScene />);
    recordPlannerArrivalChoice();
    act(() => { useCockpitStore.setState({ layerMode: "mesh", walkMode: true }); });
    readyGrandHall();
    arrivals.failedCount = 1;
    rerender(<PlannerScene />);
    expect(useCockpitStore.getState().roomResolve.phase).toBe("unavailable");
    expect(sceneComponent("CameraRig")?.props.captureUnavailableKey).toBeNull();
    expect(useCockpitStore.getState().walkMode).toBe(true);
    expect(String(sceneComponent("InteriorCamera")?.key)).toMatch(/model$/);
  });

  it("never draws Trades Hall's surveyed room for another venue's Grand Hall", () => {
    venue.tradesHall = false;
    chooseGrandHall();
    render(<PlannerScene />);
    expect(sceneComponent("GrandHallModel")).toBeUndefined();
    expect(sceneComponent("HallLightRig")).toBeUndefined();
  });

  it("draws another venue's Grand Hall, stored 30 × 12 m, on its own row's walls", () => {
    venue.tradesHall = false;
    const id = "00000000-0000-4000-8000-0000000003c0";
    useEditorStore.setState({ configId: id, space: SpaceSchema.parse({
      id, venueId: "00000000-0000-4000-8000-000000000099", name: "Grand Hall", slug: "grand-hall",
      description: null, widthM: "30", lengthM: "12", heightM: "5",
      floorPlanOutline: [{ x: -15, y: -6 }, { x: 15, y: -6 }, { x: 15, y: 6 }, { x: -15, y: 6 }],
      meshUrl: null, thumbnailUrl: null, sortOrder: 0,
      createdAt: "2026-09-06T00:00:00.000Z", updatedAt: "2026-09-06T00:00:00.000Z",
    }) });
    render(<PlannerScene />);
    expect(sceneComponent("RoomMesh")?.props.geometry).toEqual({
      wallPolygon: [[-15, -6], [15, -6], [15, 6], [-15, 6]], ceilingHeight: 5, features: [], hasDome: false, domeRadius: 0,
    });
  });

  it("honours a requested planning focus before capture capability arrives", () => {
    chooseGrandHall();
    mockSplat({ roomSlug: "grand-hall", status: "loading" });
    const { rerender } = render(<PlannerScene />);
    act(() => { useCockpitStore.getState().requestFocus(2, 3); });
    readyGrandHall();
    rerender(<PlannerScene />);
    expect(useCockpitStore.getState().walkMode).toBe(false);
  });

  it("keeps missing capture in planning and returns to fallback when all chunks fail", () => {
    chooseGrandHall();
    mockSplat({ roomSlug: "grand-hall", status: "none" });
    const { rerender } = render(<PlannerScene />);
    expect(useCockpitStore.getState().walkMode).toBe(false);
    readyGrandHall();
    rerender(<PlannerScene />);
    expect(useCockpitStore.getState().walkMode).toBe(true);
    arrivals.failedCount = 1;
    rerender(<PlannerScene />);
    // The real Canvas child owns the store handoff. This structural Canvas
    // mock deliberately never mounts it: assert the command and removed owner.
    expect(useCockpitStore.getState().walkMode).toBe(true);
    expect(sceneComponent("InteriorCamera")).toBeUndefined();
    expect(sceneComponent("CameraRig")?.props.captureUnavailableKey).toEqual(expect.any(String));
    expect(useCockpitStore.getState().roomResolve.phase).toBe("unavailable");
  });

  it("hands interior ownership back before a regular bookmark starts", () => {
    chooseGrandHall(); readyGrandHall();
    render(<PlannerScene />);
    expect(useCockpitStore.getState().walkMode).toBe(true);
    act(() => { useBookmarkStore.setState({ pendingNavigationId: "regular-bookmark" }); });
    expect(useCockpitStore.getState().walkMode).toBe(false);
  });
});

// T-742: a saved Grand Hall layout is held empty until the Grand Assembly takes it over. The Assembly mounts inside
// the canvas only once the 3D view has built the hall; this harness never mounts the canvas's children, so here the
// Assembly is never on its stage, as on a device whose first build is still running.
describe("PlannerScene and the Grand Assembly's hold", () => {
  beforeEach(async () => {
    await probeGpu();
    recall.resetAssemblyRecallForTests();
    window.history.replaceState(null, "", "/plan/layout?assembly=accio");
    chooseGrandHall();
    useEditorStore.setState({
      objects: grandHallDinner180().slice(0, 11).map((item) => placedItemToEditor(item, undefined)), isLoading: false, error: null,
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
    recall.resetAssemblyRecallForTests();
    useEditorStore.setState({ objects: [] });
    window.history.replaceState(null, "", "/");
  });

  /** Renders the planner over the open layout, once the Assembly's code has run. */
  async function openWithAssemblyCode(): Promise<void> {
    render(<PlannerScene />);
    await act(async () => { await import("../../../floor/assembly/GrandAssembly.js"); });
  }

  it("marks an opening as asked for when its own link names the show, and not when the device only remembers it", async () => {
    const first = render(<PlannerScene />);
    await act(async () => { await import("../../../floor/assembly/GrandAssembly.js"); });
    expect(recall.useAssemblyRecallStore.getState().request).toMatchObject({ reason: "open", asked: true });
    first.unmount();
    // The same device later, on a plain link: it still plays every open (remembered), but nobody asked this time.
    // The layout counts as seen by now, so only the remembered choice can announce this opening.
    const opened = useEditorStore.getState().configId;
    if (opened === null) throw new Error("no layout is open");
    recall.markLayoutSeen(opened);
    window.history.replaceState(null, "", "/plan/layout");
    await openWithAssemblyCode();
    expect(recall.useAssemblyRecallStore.getState().request).toMatchObject({ reason: "open", asked: false });
  });

  it("holds the layout while the 3D view is still building the hall, past the hold's limit, and never for good", async () => {
    await openWithAssemblyCode();
    expect(recall.useAssemblyRecallStore.getState().request).toMatchObject({ reason: "open" });
    expect(currentFurniturePresentation()).toBe(recall.EMPTY_ROOM);
    act(() => { vi.advanceTimersByTime(recall.HOLD_LIMIT_MS * 3); });
    expect(recall.useAssemblyRecallStore.getState().request).toMatchObject({ reason: "open" });
    expect(currentFurniturePresentation()).toBe(recall.EMPTY_ROOM);
    act(() => { vi.advanceTimersByTime(recall.HOLD_CAP_MS); });
    expect(currentFurniturePresentation()).toBeNull();
    expect(recall.useAssemblyRecallStore.getState().request).toBeNull();
  });

  it("lets the layout go after the hold's limit where the 3D view could not start: there is no stage to wait for", async () => {
    await openWithAssemblyCode();
    expect(currentFurniturePresentation()).toBe(recall.EMPTY_ROOM);
    act(() => { canvasUnavailable.current?.(); });
    act(() => { vi.advanceTimersByTime(recall.HOLD_LIMIT_MS - 1); });
    expect(currentFurniturePresentation()).toBe(recall.EMPTY_ROOM);
    act(() => { vi.advanceTimersByTime(2); });
    expect(currentFurniturePresentation()).toBeNull();
    expect(recall.useAssemblyRecallStore.getState().request).toBeNull();
  });
});

describe("PlannerScene's camera bounds (T-724)", () => {
  it("gives the camera the room outline's own box, so an outline drawn off the origin stays within a pan's reach", () => {
    useEditorStore.setState({ configId: "outline-off-origin", space: SpaceSchema.parse({
      id: "00000000-0000-4000-8000-000000000724", venueId: "00000000-0000-4000-8000-000000000099",
      name: "Side Room", slug: "side-room", description: null, widthM: "20", lengthM: "12", heightM: "3",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }],
      meshUrl: null, thumbnailUrl: null, sortOrder: 0,
      createdAt: "2026-11-26T00:00:00.000Z", updatedAt: "2026-11-26T00:00:00.000Z",
    }) });
    render(<PlannerScene />);
    expect(sceneComponent("CameraRig")?.props.footprint).toEqual({ minX: 0, maxX: 20, minZ: 0, maxZ: 12 });
  });

  it("gives no box when no room is chosen: the camera bounds the hall drawn about its origin", () => {
    render(<PlannerScene />);
    expect(sceneComponent("CameraRig")?.props.footprint).toBeNull();
  });

  /** Another venue's room named "Grand Hall", stored with this outline; its venue read says another venue. */
  function chooseOtherVenuesHall(floorPlanOutline: readonly FloorPlanPoint[]): void {
    venue.tradesHall = false;
    useEditorStore.setState({ configId: "other-venues-hall", space: SpaceSchema.parse({
      id: "00000000-0000-4000-8000-000000000725", venueId: "00000000-0000-4000-8000-000000000099",
      name: "Grand Hall", slug: "grand-hall", description: null, widthM: "30", lengthM: "12", heightM: "5",
      floorPlanOutline, meshUrl: null, thumbnailUrl: null, sortOrder: 0,
      createdAt: "2026-12-08T00:00:00.000Z", updatedAt: "2026-12-08T00:00:00.000Z",
    }) });
  }

  it("gives another venue's Grand Hall its own outline's box", () => {
    chooseOtherVenuesHall([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 12 }, { x: 0, y: 12 }]);
    render(<PlannerScene />);
    expect(sceneComponent("CameraRig")?.props.footprint).toEqual({ minX: 0, maxX: 30, minZ: 0, maxZ: 12 });
  });

  it("gives another venue's Grand Hall stored at Trades Hall's recorded outline that row's box, not the scan's walls", () => {
    // Only the venue read tells this row from Trades Hall's hall: the scan's walls stand 2.5 mm inside it at each end.
    chooseOtherVenuesHall(TRADES_HALL_ROOMS[0].floorPlanOutline);
    render(<PlannerScene />);
    expect(sceneComponent("CameraRig")?.props.footprint).toEqual({ minX: -10.57, maxX: 10.57, minZ: -5.295, maxZ: 5.295 });
  });
});

// #595's re-cover: after a screen's lift (an access card, an event link's chooser) the room covers again when it
// mounts, in the layout phase, and its own 16 s cap lifts that arrival; the timeline preview keeps its dismissal.
describe("PlannerScene after a screen lifted the arrival curtain", () => {
  afterEach(() => {
    vi.useRealTimers();
    usePlannerArrivalStore.getState().reset();
  });

  it("covers its room before the first paint, and its cap lifts that arrival", () => {
    usePlannerArrivalStore.getState().reset();
    usePlannerArrivalStore.getState().beginArrival({ stage: "bootstrap", roomSlug: "grand-hall", roomName: "Grand Hall", isTradesHall: true });
    usePlannerArrivalStore.getState().liftForScreen();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const phases: string[] = [];
    // A sibling after the scene: its first layout effect runs after the scene's own, still before paint.
    function Probe(): null {
      useLayoutEffect(() => { phases.push(usePlannerArrivalStore.getState().phase); });
      return null;
    }
    render(<><PlannerScene /><Probe /></>);
    expect(phases[0]).toBe("covering");
    expect(usePlannerArrivalStore.getState()).toMatchObject({ phase: "covering", stage: "gpu", liftedForScreen: false });
    act(() => { vi.advanceTimersByTime(THRESHOLD_SAFETY_CAP_MS); });
    expect(usePlannerArrivalStore.getState()).toMatchObject({ phase: "revealing", liftCause: "ceiling" });
  });

  it("lets the room's own first frames lift that arrival, well before its cap", async () => {
    await probeGpu();
    usePlannerArrivalStore.getState().reset();
    usePlannerArrivalStore.getState().beginArrival({ stage: "bootstrap" });
    usePlannerArrivalStore.getState().liftForScreen();
    // The room is known (T-866's AL1: no frame of a room not yet read lifts the curtain).
    chooseRoom("north-gallery", "North Gallery");
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout", "Date"] });
    render(<PlannerScene />);
    const session = usePlannerArrivalStore.getState().sessionId;
    expect(usePlannerArrivalStore.getState().phase).toBe("covering");
    // The lifted first render handed the canvas no frame callback; the re-cover's re-render hands it the scene's own.
    expect(canvasLiveFrame.current).toBeTypeOf("function");
    act(() => { liveFrameNow(); liveFrameNow(); });
    // Two animation frames, 50 ms of fake time in all: the 16 s cap (THRESHOLD_SAFETY_CAP_MS) cannot have fired.
    act(() => { vi.advanceTimersByTime(50); });
    expect(usePlannerArrivalStore.getState()).toMatchObject({ phase: "revealing", sessionId: session, liftCause: "gate" });
  });

  it("holds the curtain while the room is still unknown, whatever frames draw, then lifts on the known room's own (AL1)", async () => {
    await probeGpu();
    usePlannerArrivalStore.getState().reset();
    usePlannerArrivalStore.getState().beginArrival({ stage: "layout" });
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout", "Date"] });
    render(<PlannerScene />);
    // A saved layout's room is read after the layout: these frames show the plain fallback scene.
    act(() => { liveFrameNow(); liveFrameNow(); });
    act(() => { vi.advanceTimersByTime(50); });
    expect(usePlannerArrivalStore.getState()).toMatchObject({ phase: "covering", stage: "gpu", roomName: null });
    // The room is read: the count starts again, and only the room's own frames lift the curtain.
    act(() => { chooseRoom("north-gallery", "North Gallery"); });
    act(() => { vi.advanceTimersByTime(50); });
    expect(usePlannerArrivalStore.getState().phase).toBe("covering");
    act(() => { liveFrameNow(); liveFrameNow(); });
    act(() => { vi.advanceTimersByTime(50); });
    expect(usePlannerArrivalStore.getState()).toMatchObject({ phase: "revealing", roomName: "North Gallery" });
  });

  it("does not hold the curtain on a room whose read failed: the fallback's frames lift it, and the planner shows its way on (AL1)", async () => {
    await probeGpu();
    usePlannerArrivalStore.getState().reset();
    usePlannerArrivalStore.getState().beginArrival({ stage: "layout" });
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout", "Date"] });
    render(<PlannerScene />);
    act(() => { useEditorStore.setState({ spaceLoadFailed: true }); });
    act(() => { liveFrameNow(); liveFrameNow(); });
    act(() => { vi.advanceTimersByTime(50); });
    expect(usePlannerArrivalStore.getState().phase).toBe("revealing");
  });

  it("leaves the timeline preview's dismissal in place, with no mark left behind", () => {
    usePlannerArrivalStore.getState().reset();
    usePlannerArrivalStore.getState().beginArrival({ stage: "bootstrap" });
    usePlannerArrivalStore.getState().liftForScreen();
    act(() => { useLayoutTimelinePreviewStore.getState().showScheduleGap("Room flip"); });
    render(<PlannerScene />);
    expect(usePlannerArrivalStore.getState()).toMatchObject({ phase: "revealed", liftedForScreen: false });
  });
});

// T-866: what counts toward the lift, as the scene feeds the gate (planner-arrival-gate.ts).
describe("PlannerScene's arrival lift: the frames that count", () => {
  afterEach(() => {
    vi.useRealTimers();
    clearNativePrecompiles(TEST_RENDERER);
    useSurveyedRoomStore.setState({ status: null });
    usePlannerArrivalStore.getState().reset();
  });

  /** A saved layout opening on a room of no plate, survey or modelled hall, under the curtain. */
  async function coverKnownRoom(): Promise<void> {
    await probeGpu();
    usePlannerArrivalStore.getState().reset();
    usePlannerArrivalStore.getState().beginArrival({ stage: "layout" });
    chooseRoom("north-gallery", "North Gallery");
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout", "Date"] });
    render(<PlannerScene />);
  }

  function phaseAfterFrames(frames: () => void): string {
    act(frames);
    act(() => { vi.advanceTimersByTime(50); });
    return usePlannerArrivalStore.getState().phase;
  }

  it("does not count a frame whose work began before the last change, however late its work completes (AL2)", async () => {
    await coverKnownRoom();
    const before = performance.now();
    // Another room: the epoch moves past those frames' start, whenever their GPU work is acknowledged.
    act(() => { chooseRoom("south-gallery", "South Gallery"); });
    expect(phaseAfterFrames(() => {
      canvasLiveFrame.current?.({ createdAt: before, renderer: TEST_RENDERER });
      canvasLiveFrame.current?.({ createdAt: before, renderer: TEST_RENDERER });
    })).toBe("covering");
    expect(phaseAfterFrames(() => { liveFrameNow(); liveFrameNow(); })).toBe("revealing");
  });

  it("does not lift while a precompile is pending, and lifts on the frames after it", async () => {
    await coverKnownRoom();
    // The scene learns its renderer from its first frame.
    act(() => { liveFrameNow(); });
    act(() => { void requestNativePrecompile(TEST_RENDERER, () => new Promise<void>(() => undefined)); });
    expect(phaseAfterFrames(() => { liveFrameNow(); liveFrameNow(); })).toBe("covering");
    act(() => { clearNativePrecompiles(TEST_RENDERER); });
    expect(phaseAfterFrames(() => { liveFrameNow(); liveFrameNow(); })).toBe("revealing");
  });

  it("starts the count again for a new renderer (a lost context's replacement never calls onCreated)", async () => {
    await coverKnownRoom();
    const replacement = {};
    expect(phaseAfterFrames(() => {
      liveFrameNow();
      canvasLiveFrame.current?.({ createdAt: performance.now(), renderer: replacement });
    })).toBe("covering");
    expect(phaseAfterFrames(() => {
      canvasLiveFrame.current?.({ createdAt: performance.now(), renderer: replacement });
    })).toBe("revealing");
  });

  it("waits for a surveyed room's model while it loads (AH8)", async () => {
    await coverKnownRoom();
    act(() => {
      useSurveyedRoomStore.setState({
        status: { roomName: "North Gallery", phase: "loading", files: { settled: 0, expected: null }, photos: null, failure: null },
      });
    });
    expect(phaseAfterFrames(() => { liveFrameNow(); liveFrameNow(); })).toBe("covering");
    act(() => {
      useSurveyedRoomStore.setState({
        status: { roomName: "North Gallery", phase: "ready", files: { settled: 3, expected: 3 }, photos: null, failure: null },
      });
    });
    expect(phaseAfterFrames(() => { liveFrameNow(); liveFrameNow(); })).toBe("revealing");
  });

  it("draws the fallback room under the curtain once the room's read has failed, so the frames that lift it show it", () => {
    usePlannerArrivalStore.getState().beginArrival({ stage: "layout" });
    render(<PlannerScene />);
    // Before the read is answered the curtain covers an empty scene.
    expect(sceneComponent("GrandHallRoom")).toBeUndefined();
    act(() => { useEditorStore.setState({ spaceLoadFailed: true }); });
    expect(sceneComponent("GrandHallRoom")).toBeDefined();
  });
});

// T-866, ledger item 5: the drawn Grand Hall's path through the scene, driven as the hall's view store reports it.
// No capture is in play here (the product path): the hall is drawn as modelled. The hall's own side is pinned at
// its narrowest seams: hall-view-store.test.ts (an arriving surface owes its capture in the same update that counts
// it) and hall-reflection-capture.test.ts (a capture, taken or failed, settles what is owed).
describe("PlannerScene's arrival lift on the drawn Grand Hall", () => {
  afterEach(() => {
    vi.useRealTimers();
    useHallViewStore.setState({ surfaces: null, reflection: "none" });
    usePlannerArrivalStore.getState().reset();
  });

  /** A saved layout opening on the Grand Hall, drawn with or without live light, with `surfaces` still to arrive. */
  async function coverGrandHall(liveLight: boolean, surfaces: number): Promise<void> {
    await probeGpu();
    usePlannerArrivalStore.getState().reset();
    usePlannerArrivalStore.getState().beginArrival({ stage: "layout" });
    chooseGrandHall();
    useHallViewStore.getState().planReflections(liveLight);
    useHallViewStore.getState().startSurfaces(surfaces);
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout", "Date"] });
    render(<PlannerScene />);
  }

  function phaseAfterFrames(): string {
    act(() => { liveFrameNow(); liveFrameNow(); });
    act(() => { vi.advanceTimersByTime(50); });
    return usePlannerArrivalStore.getState().phase;
  }

  it("holds while the hall's surfaces arrive, and lifts on the frames after the last one", async () => {
    await coverGrandHall(false, 2);
    expect(phaseAfterFrames()).toBe("covering");
    act(() => { useHallViewStore.getState().settleSurface(true); });
    expect(phaseAfterFrames()).toBe("covering");
    // A failed surface settles too: the hall goes on without it.
    act(() => { useHallViewStore.getState().settleSurface(false); });
    expect(phaseAfterFrames()).toBe("revealing");
  });

  it("holds while a capture is owed for the settled surfaces, and lifts only on the frames after it is taken", async () => {
    await coverGrandHall(true, 1);
    act(() => { useHallViewStore.getState().settleSurface(true); });
    expect(useHallViewStore.getState().reflection).toBe("owed");
    expect(phaseAfterFrames()).toBe("covering");
    act(() => { useHallViewStore.getState().takeReflection(); });
    expect(phaseAfterFrames()).toBe("revealing");
  });

  it("goes on after a 1.8 s grace when the capture stalls", async () => {
    await coverGrandHall(true, 1);
    act(() => { useHallViewStore.getState().settleSurface(true); });
    expect(phaseAfterFrames()).toBe("covering");
    act(() => { vi.advanceTimersByTime(1_700); });
    expect(phaseAfterFrames()).toBe("covering");
    act(() => { vi.advanceTimersByTime(100); });
    expect(phaseAfterFrames()).toBe("revealing");
  });

  it("waits for no capture where no light is live: the frames after the last surface lift it", async () => {
    await coverGrandHall(false, 1);
    act(() => { useHallViewStore.getState().settleSurface(true); });
    expect(useHallViewStore.getState().reflection).toBe("none");
    expect(phaseAfterFrames()).toBe("revealing");
  });

  it("moves the work line's stage forward only: gpu until the known room's own frames, then surfaces, never back", async () => {
    await probeGpu();
    usePlannerArrivalStore.getState().reset();
    usePlannerArrivalStore.getState().beginArrival({ stage: "layout" });
    useHallViewStore.getState().planReflections(false);
    useHallViewStore.getState().startSurfaces(2);
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout", "Date"] });
    const stages: string[] = [];
    const stop = usePlannerArrivalStore.subscribe((state, previous) => {
      if (state.stage !== previous.stage) stages.push(state.stage);
    });
    render(<PlannerScene />);
    // The layout's room is read after its first frames, as on /plan/:code (AL1).
    act(() => { liveFrameNow(); liveFrameNow(); });
    act(() => { vi.advanceTimersByTime(50); });
    act(() => { chooseGrandHall(); });
    act(() => { liveFrameNow(); });
    act(() => { useHallViewStore.getState().settleSurface(true); });
    act(() => { liveFrameNow(); });
    expect(usePlannerArrivalStore.getState().stage).toBe("surfaces");
    // The last surface settles after the room's own frames: the epoch bumps and the count is nought again, but the
    // room has drawn, so the line stays on its surfaces while the frames after it are asked for.
    act(() => { useHallViewStore.getState().settleSurface(true); });
    expect(usePlannerArrivalStore.getState().phase).toBe("covering");
    expect(usePlannerArrivalStore.getState().stage).toBe("surfaces");
    act(() => { liveFrameNow(); });
    stop();
    expect(stages[0]).toBe("gpu");
    expect(stages.at(-1)).toBe("surfaces");
    // Neither the room's arrival nor its last surface may send the line back: no "gpu" after the first "surfaces".
    expect(stages.slice(stages.indexOf("surfaces"))).not.toContain("gpu");
  });
});
