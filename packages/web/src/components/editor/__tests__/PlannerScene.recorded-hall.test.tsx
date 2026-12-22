vi.mock("../../scene/NativeCanvas.js", async () => ({ NativeCanvas: (await import("@react-three/fiber")).Canvas }));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { SpaceSchema, TRADES_HALL_ROOMS, type FloorPlanPoint } from "@omnitwin/types";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { PerspectiveCamera, Scene } from "three";

// ---------------------------------------------------------------------------
// The release lead's ruling A on #544 (T-773 R3): one predicate,
// isRecordedGrandHall, decides the recorded Grand Hall for its walls, its
// model and everything that is the hall's alone. A row named "Grand Hall" that
// is not the recorded hall (an admin's edit, a second space of that name,
// another venue's hall while its venue read is still out) is a room like any
// other: no GrandHallModel, no hall views, walk or hall captions, no recorded
// doors or capture; a RoomMesh of its own row, the planning floor on that row,
// and a placement judged on the floor that is shown. The recorded row, with the
// read true or still out, keeps the model, the scan's walls and the hall's UI.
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
// The scene is given no captured layer to mount; which capture a room may have is the real usePlannerCaptureRoom's.
vi.mock("../../../hooks/use-room-runtime-splat.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../hooks/use-room-runtime-splat.js")>(),
  useRoomRuntimeSplat: () => ({
    splatUrls: [], environmentUrls: [], transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, note: "identity" },
    hasAsset: false, status: "none", roomSlug: null, source: "none",
  }),
}));
vi.mock("../../../hooks/use-chunk-arrivals.js", () => ({
  useChunkArrivals: () => ({ loadedCount: 0, failedCount: 0, loadedUrls: new Set<string>(), failedUrls: new Set<string>(), markLoaded: vi.fn(), markFailed: vi.fn() }),
}));
// Whether the space's venue is Trades Hall is read from the API; here it is set.
const venue = vi.hoisted(() => ({ tradesHall: true as boolean | null }));
vi.mock("../../../hooks/use-trades-hall-venue.js", () => ({
  useTradesHallVenue: (venueId: string | null) => (venueId === null ? null : venue.tradesHall),
}));

const { PlannerScene } = await import("../PlannerScene.js");
const { CanvasLayerControls, HallViewSheetControls } = await import("../cockpit/CanvasLayerControls.js");
const { RoomResolveCaption } = await import("../cockpit/RoomResolveCaption.js");
const { usePlannerCaptureRoom } = await import("../../../hooks/use-room-runtime-splat.js");
const { usePlannerRoomDimensions } = await import("../../../hooks/use-planner-room-dimensions.js");
const { useCockpitStore } = await import("../../../stores/cockpit-store.js");
const { useEditorStore } = await import("../../../stores/editor-store.js");
const { useHallViewStore } = await import("../../../stores/hall-view-store.js");
const { useRoomDimensionsStore } = await import("../../../stores/room-dimensions-store.js");
const { useDoorClearSpaceStore } = await import("../../../stores/door-clear-space-store.js");
const { useLayoutTimelinePreviewStore } = await import("../../../stores/layout-timeline-preview-store.js");
const { GRAND_HALL_DOOR_CLEAR_SPACES } = await import("../../../lib/door-clear-spaces.js");
const { roomGeometries } = await import("../../../data/room-geometries.js");
const { toRealWorld, toRenderSpace } = await import("../../../constants/scale.js");
const { getCatalogueItemBySlug } = await import("../../../lib/catalogue.js");
const { UNASKED_PLANNER_CHAIR_SLUG } = await import("../../../lib/furniture-defaults.js");
const { computeRotatedFootprint, isWithinRoomBounds } = await import("../../../lib/placement.js");
const { HALL_VIEW_POSES } = await import("../../grand-hall/HallViewDirector.js");

function sceneElements(children: ReactNode = canvasChildren.current): ReactElement<Record<string, unknown>>[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return [];
    return [child, ...sceneElements((child.props.children ?? null) as ReactNode)];
  });
}
function sceneComponent(name: string): ReactElement<Record<string, unknown>> | undefined {
  return sceneElements().find((child) => typeof child.type === "function" && child.type.name === name);
}

const RECORDED = TRADES_HALL_ROOMS[0].floorPlanOutline;
const corner = (x: number, z: number): FloorPlanPoint => ({ x, y: z });

interface HallRow {
  readonly what: string;
  readonly venueRead: boolean | null;
  readonly venueId: string;
  readonly slug: string;
  readonly outline: readonly FloorPlanPoint[];
  /** A chair's centre on the row's floor but beyond the modelled hall's walls: where the model and the row part. */
  readonly onTheRow: readonly [number, number];
  /** A chair's centre off the row's floor. */
  readonly offTheRow: readonly [number, number];
}

const chair = getCatalogueItemBySlug(UNASKED_PLANNER_CHAIR_SLUG);
if (chair === undefined) throw new Error("planner chair missing from the catalogue");
const { halfW } = computeRotatedFootprint(chair, 0);

/** The three rows the ruling names, each named "Grand Hall" and none the recorded hall. */
const OTHER_ROWS: readonly HallRow[] = [
  {
    // An admin's edit: the recorded row's south-west corner moved 1 cm west, so the west wall leans out to 10.58 m.
    what: "an edited row, one corner moved 1 cm",
    venueRead: true, venueId: "00000000-0000-4000-8000-0000000000a1", slug: "grand-hall",
    outline: RECORDED.map((point, i) => (i === 3 ? corner(point.x - 0.01, point.y) : point)),
    // A chair whose west edge is 7.5 mm beyond the scan's west wall (-10.5675 m), still inside the edited row.
    onTheRow: [-10.575 + halfW, 4.5],
    offTheRow: [-10.585 + halfW, 4.5],
  },
  {
    what: "a second Trades Hall space named Grand Hall, with its own outline",
    venueRead: true, venueId: "00000000-0000-4000-8000-0000000000a1", slug: "grand-hall-annexe",
    outline: [corner(0, 0), corner(12, 0), corner(12, 8), corner(0, 8)],
    onTheRow: [11.5, 7.5],
    offTheRow: [12.5, 4],
  },
  {
    // The phone E2E's failure at 63727e2a: the model drawn about the origin, the row from its corner.
    what: "another venue's hall while its venue read is still out",
    venueRead: null, venueId: "00000000-0000-4000-8000-0000000000b2", slug: "grand-hall",
    outline: [corner(0, 0), corner(21, 0), corner(21, 10.5), corner(0, 10.5)],
    onTheRow: [18, 8],
    offTheRow: [-1, 5],
  },
];

let fixture = 0;
/** Opens a space named "Grand Hall" in the planner with this row, a new space object each time as the editor sets one. */
function openHall(row: Pick<HallRow, "venueRead" | "venueId" | "slug" | "outline">): void {
  fixture += 1;
  const id = `00000000-0000-4000-8000-${String(fixture).padStart(12, "0")}`;
  const xs = row.outline.map((point) => point.x);
  const zs = row.outline.map((point) => point.y);
  venue.tradesHall = row.venueRead;
  useEditorStore.setState({ configId: id, space: SpaceSchema.parse({
    id, venueId: row.venueId, name: "Grand Hall", slug: row.slug, description: null,
    widthM: (Math.max(...xs) - Math.min(...xs)).toFixed(2), lengthM: (Math.max(...zs) - Math.min(...zs)).toFixed(2), heightM: "6.70",
    floorPlanOutline: row.outline.map((point) => ({ x: point.x, y: point.y })),
    meshUrl: null, thumbnailUrl: null, sortOrder: 0,
    createdAt: "2026-12-08T00:00:00.000Z", updatedAt: "2026-12-08T00:00:00.000Z",
  }) });
}

/** The planner's room hook, as the editor runs it: the room store and the door store filled from the space. */
function openRoomHook(): void {
  renderHook(() => usePlannerRoomDimensions());
}

/** A row's corners as the scene's wall polygon gives them, metres. */
function wallsOf(outline: readonly FloorPlanPoint[]): (readonly [number, number])[] {
  return outline.map((point) => [point.x, point.y] as const);
}

beforeEach(() => {
  vi.stubEnv("DEV", true);
  three.scene = new Scene();
  three.camera = new PerspectiveCamera();
  useCockpitStore.getState().reset();
  useEditorStore.setState({ space: null, configId: null });
  useLayoutTimelinePreviewStore.getState().clear();
  useHallViewStore.getState().endSurfaces();
  useDoorClearSpaceStore.getState().setRoomSpaces(null);
  venue.tradesHall = true;
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  useEditorStore.setState({ space: null, configId: null });
});

describe.each(OTHER_ROWS)("$what: a room like any other", (row) => {
  it("draws no modelled hall, no hall views and no hall walk: the procedural shell on its own row", () => {
    openHall(row);
    act(() => { useCockpitStore.setState({ walkMode: true }); });
    render(<PlannerScene />);
    expect(sceneComponent("GrandHallModel")).toBeUndefined();
    expect(sceneComponent("HallLightRig")).toBeUndefined();
    expect(sceneComponent("HallViewDirector")).toBeUndefined();
    expect(sceneComponent("CameraRig")?.props.defaultPose).not.toBe(HALL_VIEW_POSES.room);
    // No walk: the hall's own walk is the recorded hall's, and this room has no capture to walk.
    expect(sceneComponent("InteriorCamera")).toBeUndefined();
    expect(useCockpitStore.getState().walkMode).toBe(false);
    // A RoomMesh of the row, and the planning floor on the same row.
    expect(sceneComponent("RoomMesh")?.props.geometry).toMatchObject({ wallPolygon: wallsOf(row.outline) });
    expect(sceneComponent("PlannerInteractionFloor")?.props.geometry).toBe(sceneComponent("RoomMesh")?.props.geometry);
  });

  it("draws that shell plain: the hall's parquet and ornaments are the recorded hall's alone (T-815)", () => {
    openHall(row);
    render(<PlannerScene />);
    const shell = sceneComponent("RoomMesh");
    expect(shell).toBeDefined();
    expect(shell?.props.variant ?? "generic").toBe("generic");
  });

  it("offers no hall views or walk among its controls, and says nothing of the hall's surfaces", () => {
    openHall(row);
    useHallViewStore.getState().startSurfaces(12);
    render(<><CanvasLayerControls embedded /><HallViewSheetControls onViewChosen={() => undefined} /><RoomResolveCaption /></>);
    expect(screen.queryByTestId("hall-view-sheet")).toBeNull();
    expect(screen.queryByTestId("hall-view-room")).toBeNull();
    expect(screen.queryByRole("group", { name: "Grand Hall view" })).toBeNull();
    expect(screen.getByTestId("planner-walk-toggle").hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("room-resolve-caption").textContent).not.toContain("Grand Hall's surfaces");
  });

  it("has no capture, and none of the hall's recorded doors, exits or walls' names", () => {
    openHall(row);
    expect(renderHook(() => usePlannerCaptureRoom()).result.current).toBeNull();
    openRoomHook();
    expect(useDoorClearSpaceStore.getState()).toMatchObject({ recorded: false, recordedRoom: null, spaces: [] });
  });

  it("judges a placement on the floor that is shown: the row's, not the modelled hall's", () => {
    openHall(row);
    openRoomHook();
    render(<PlannerScene />);
    const dims = useRoomDimensionsStore.getState().dimensions;
    // The room store's floor is the row the scene draws.
    const drawn = sceneComponent("RoomMesh")?.props.geometry as { readonly wallPolygon: readonly (readonly [number, number])[] } | undefined;
    expect(dims.floor?.outline.map(([x, z]) => [toRealWorld(x), toRealWorld(z)])).toEqual(drawn?.wallPolygon.map(([x, z]) => [x, z]));
    const [onX, onZ] = row.onTheRow;
    const [offX, offZ] = row.offTheRow;
    expect(isWithinRoomBounds(toRenderSpace(onX), toRenderSpace(onZ), chair, 0, dims)).toBe(true);
    expect(isWithinRoomBounds(toRenderSpace(offX), toRenderSpace(offZ), chair, 0, dims)).toBe(false);
  });
});

describe.each([true, null])("the recorded row with the venue read %s: the hall, unchanged", (venueRead) => {
  const recordedRow = { venueRead, venueId: "00000000-0000-4000-8000-0000000000a1", slug: "grand-hall", outline: RECORDED };

  it("draws the modelled hall on the scan's walls, with its views and its own walk", () => {
    openHall(recordedRow);
    act(() => { useCockpitStore.setState({ walkMode: true }); });
    render(<PlannerScene />);
    expect(sceneComponent("GrandHallModel")).toBeDefined();
    expect(sceneComponent("RoomMesh")).toBeUndefined();
    expect(sceneComponent("HallViewDirector")).toBeDefined();
    expect(sceneComponent("CameraRig")?.props.defaultPose).toBe(HALL_VIEW_POSES.room);
    expect(useCockpitStore.getState().walkMode).toBe(true);
    expect(String(sceneComponent("InteriorCamera")?.key)).toMatch(/model$/);
    expect(sceneComponent("PlannerInteractionFloor")?.props.geometry).toBe(roomGeometries["Grand Hall"]);
  });

  it("offers the hall's views and walk, and reports the hall's surfaces arriving", () => {
    openHall(recordedRow);
    useCockpitStore.setState({ layerMode: "mesh" });
    useHallViewStore.getState().startSurfaces(12);
    render(<><CanvasLayerControls embedded /><HallViewSheetControls onViewChosen={() => undefined} /><RoomResolveCaption /></>);
    expect(screen.getByTestId("hall-view-sheet")).toBeTruthy();
    expect(screen.getAllByTestId("hall-view-room").length).toBeGreaterThan(0);
    for (const walk of screen.getAllByTestId("planner-walk-toggle")) expect(walk.hasAttribute("disabled")).toBe(false);
    expect(screen.getByTestId("room-resolve-caption").textContent).toContain("Loading the Grand Hall's surfaces · 0 of 12");
  });

  it("keeps the hall's capture, its recorded doors and the scan's 21.135 × 10.59 m walls", () => {
    openHall(recordedRow);
    expect(renderHook(() => usePlannerCaptureRoom()).result.current).toBe("grand-hall");
    openRoomHook();
    expect(useDoorClearSpaceStore.getState()).toMatchObject({ recorded: true, recordedRoom: "grand-hall", spaces: GRAND_HALL_DOOR_CLEAR_SPACES });
    const dims = useRoomDimensionsStore.getState().dimensions;
    expect(dims).toStrictEqual({ width: toRenderSpace(21.135), length: toRenderSpace(10.59), height: 6.7 });
    // Judged on the scan's walls the model stands on: a chair at the middle stands; one through the east wall does not.
    expect(isWithinRoomBounds(0, 0, chair, 0, dims)).toBe(true);
    expect(isWithinRoomBounds(toRenderSpace(10.5675 - halfW + 0.001), 0, chair, 0, dims)).toBe(false);
  });
});
