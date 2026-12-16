vi.mock("../../scene/NativeCanvas.js", async () => ({ NativeCanvas: (await import("@react-three/fiber")).Canvas }));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { SpaceSchema, TRADES_HALL_ROOMS } from "@omnitwin/types";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { PerspectiveCamera, Scene } from "three";

// ---------------------------------------------------------------------------
// The Grand Assembly's code is a small file of its own, fetched where the show
// may play. On patchy venue Wi-Fi, offline after the planner has loaded, or for
// a file a release has replaced, that one download can fail. The 3D hall then
// carries on without the show: the layout stands as placed, nothing is held,
// the camera stays the planner's, and Present asks for no show. Inside the 3D
// view a failed download would stop the whole view, and trying it again would
// fail again, so nothing of the show is put there before its code is in hand.
//
// The scene is read as PlannerScene.test.tsx reads it: the Canvas is stood in
// for by a host that keeps the scene's elements unmounted.
// ---------------------------------------------------------------------------

type CanvasMockProps = Readonly<{ children?: ReactNode }>;
const canvasChildren = vi.hoisted(() => ({ current: null as ReactNode }));
const three = vi.hoisted(() => ({
  gl: { compileAsync: vi.fn(() => Promise.resolve()) },
  scene: null as Scene | null,
  camera: null as PerspectiveCamera | null,
  invalidate: vi.fn(),
}));

vi.mock("@react-three/fiber", () => ({
  useThree: (selector: (state: typeof three) => unknown) => selector(three),
  useFrame: () => undefined,
  addAfterEffect: () => () => undefined,
  Canvas: ({ children }: CanvasMockProps) => {
    canvasChildren.current = children;
    return <div data-testid="r3f-canvas" />;
  },
}));
vi.mock("../CockpitSplatLayer.js", () => ({ CockpitSplatLayer: () => null }));
// Whether the hall has its capture to walk into (a case below gives it one).
const capture = vi.hoisted(() => ({ ready: false }));
vi.mock("../../../hooks/use-room-runtime-splat.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../hooks/use-room-runtime-splat.js")>(),
  useRoomRuntimeSplat: () => (capture.ready
    ? {
      splatUrls: ["/a.sog"], environmentUrls: [], transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, note: "identity" },
      hasAsset: true, status: "loaded", roomSlug: "grand-hall", source: "staged",
    }
    : {
      splatUrls: [], environmentUrls: [], transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, note: "identity" },
      hasAsset: false, status: "none", roomSlug: null, source: "none",
    }),
}));
vi.mock("../../../hooks/use-chunk-arrivals.js", () => ({
  useChunkArrivals: () => ({ loadedCount: 0, failedCount: 0, loadedUrls: new Set<string>(), failedUrls: new Set<string>(), markLoaded: vi.fn(), markFailed: vi.fn() }),
}));
vi.mock("../../../hooks/use-trades-hall-venue.js", () => ({ useTradesHallVenue: () => true }));
// The show's own file does not arrive: asking for it fails, as a dropped download does.
vi.mock("../../../floor/assembly/GrandAssembly.js", () => Promise.reject(new Error("Failed to fetch dynamically imported module")));

const { PlannerScene } = await import("../PlannerScene.js");
const { useCockpitStore } = await import("../../../stores/cockpit-store.js");
const { useEditorStore } = await import("../../../stores/editor-store.js");
const { useLayoutTimelinePreviewStore } = await import("../../../stores/layout-timeline-preview-store.js");
const recall = await import("../../../floor/assembly/recall.js");
const { currentFurniturePresentation } = await import("../../../floor/presentation-channel.js");
const { probeGpu } = await import("../../../lib/gpu-class.js");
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

const HALL_ID = "00000000-0000-4000-8000-000000000701";
let layouts = 0;

/** A furnished layout finishes loading in the drawn Grand Hall: a round of twelve, unseen on this device. */
function openFurnishedLayout(): void {
  layouts += 1;
  useEditorStore.setState({
    configId: `00000000-0000-4000-8000-${String(800 + layouts).padStart(12, "0")}`,
    objects: grandHallDinner180().slice(0, 13).map((item) => placedItemToEditor(item, undefined)),
    isLoading: false,
    error: null,
  });
}

/** The request for the show's file has come back failed, and whatever waited on it has run. */
async function afterTheFileFails(): Promise<void> {
  await import("../../../floor/assembly/GrandAssembly.js").then(() => undefined, () => undefined);
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
}

beforeEach(async () => {
  await probeGpu();
  capture.ready = false;
  three.scene = new Scene();
  three.camera = new PerspectiveCamera();
  recall.resetAssemblyRecallForTests();
  useCockpitStore.getState().reset();
  useLayoutTimelinePreviewStore.getState().clear();
  window.history.replaceState(null, "", "/plan/layout");
  useEditorStore.setState({ space: SpaceSchema.parse({
    id: HALL_ID, venueId: "00000000-0000-4000-8000-000000000099", name: "Grand Hall", slug: "grand-hall",
    description: null, widthM: "21.14", lengthM: "10.59", heightM: "7",
    floorPlanOutline: TRADES_HALL_ROOMS[0].floorPlanOutline,
    meshUrl: null, thumbnailUrl: null, sortOrder: 0,
    createdAt: "2026-09-06T00:00:00.000Z", updatedAt: "2026-09-06T00:00:00.000Z",
  }) });
  openFurnishedLayout();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  recall.resetAssemblyRecallForTests();
  useEditorStore.setState({ space: null, configId: null, objects: [] });
  window.history.replaceState(null, "", "/");
});

describe("PlannerScene when the Grand Assembly's file cannot be had", () => {
  it("keeps the 3D hall, and the layout stands as placed with no show, nothing held and the camera the planner's", async () => {
    render(<PlannerScene />);
    await act(async () => { await afterTheFileFails(); });
    expect(screen.getByTestId("r3f-canvas")).toBeTruthy();
    // Nothing of the show is put into the 3D view: there is no code to put there, and a part that could not
    // arrive would stop the whole view.
    expect(sceneElements().filter((element) => "onCamera" in element.props)).toEqual([]);
    // The layout is let go as placed at once, not held empty for a show that cannot come.
    expect(currentFurniturePresentation()).toBeNull();
    expect(recall.useAssemblyRecallStore.getState()).toMatchObject({ request: null, active: false, onStage: false });
    expect(sceneComponent("CameraRig")?.props.suspended).toBe(false);
    // Present asks for no show that nothing would play.
    expect(recall.requestAssemblyReplay()).toBe(false);
    // Nor is the room held later: past the longest any hold may wait, it still stands as placed.
    act(() => { vi.advanceTimersByTime(recall.HOLD_CAP_MS); });
    expect(currentFurniturePresentation()).toBeNull();
  });

  it("arrives as a hall without the show arrives when the file failed before the layout had loaded: by the walk into its capture", async () => {
    capture.ready = true;
    act(() => { useEditorStore.setState({ isLoading: true }); });
    render(<PlannerScene />);
    await act(async () => { await afterTheFileFails(); });
    expect(useCockpitStore.getState().walkMode).toBe(false);
    act(() => { useEditorStore.setState({ isLoading: false }); });
    // An unseen, furnished layout in a hall with a capture: with no show to play, its arrival is the walk.
    expect(useCockpitStore.getState().walkMode).toBe(true);
    expect(currentFurniturePresentation()).toBeNull();
    expect(recall.useAssemblyRecallStore.getState().request).toBeNull();
  });

  it("shows a layout opened afterwards in the same hall as placed at once, never held for the show", async () => {
    render(<PlannerScene />);
    await act(async () => { await afterTheFileFails(); });
    act(() => { useEditorStore.setState({ isLoading: true }); });
    act(() => { openFurnishedLayout(); });
    expect(currentFurniturePresentation()).toBeNull();
    expect(recall.useAssemblyRecallStore.getState().request).toBeNull();
    act(() => { vi.advanceTimersByTime(recall.HOLD_LIMIT_MS); });
    expect(currentFurniturePresentation()).toBeNull();
  });
});
