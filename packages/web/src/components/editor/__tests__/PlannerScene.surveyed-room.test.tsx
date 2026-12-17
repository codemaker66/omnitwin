vi.mock("../../scene/NativeCanvas.js", async () => ({ NativeCanvas: (await import("@react-three/fiber")).Canvas }));
import { afterEach, beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { SpaceSchema, TRADES_HALL_ROOMS, type SpaceDimensions } from "@omnitwin/types";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { PerspectiveCamera, Scene } from "three";
import { encodeReliefFile, flatCeilingEntry, flatWallEntry } from "../../surveyed-room/__tests__/fixtures/relief-file.js";
import type { SurveyedRoom } from "../../surveyed-room/use-surveyed-room.js";

// The planner's scene with a surveyed room mounted in it (T-662), in the manner
// of PlannerScene.test.tsx: the Canvas is stood in for by a host that keeps the
// scene's elements unmounted, so what the scene chooses to draw can be read.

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
vi.mock("../../../hooks/use-room-runtime-splat.js", () => ({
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
  useTradesHallVenue: () => venue.tradesHall,
  // As the surveyed room's own code asks: read and Trades Hall's, read and another's, or still being read.
  useTradesHallVenueStatus: () => (venue.tradesHall === null ? "reading" : venue.tradesHall ? "trades-hall" : "other"),
  isTradesHallVenueSlug: (slug: string) => slug === "trades-hall" || slug === "trades-hall-glasgow",
}));

const { PlannerScene } = await import("../PlannerScene.js");
const { surveyedRoomCode } = await import("../../surveyed-room/use-planner-surveyed-room.js");
const { useCockpitStore } = await import("../../../stores/cockpit-store.js");
const { useEditorStore } = await import("../../../stores/editor-store.js");
const { useLayoutTimelinePreviewStore } = await import("../../../stores/layout-timeline-preview-store.js");
const { useSurveyedRoomStore } = await import("../../../stores/surveyed-room-store.js");
const { surveyedRoomCaption, surveyedRoomWorking } = await import("../../surveyed-room/room-status.js");
const { computeCameraTarget, computeDefaultCameraPosition } = await import("../../../lib/camera-rig.js");
const { surveyedRoomOpeningPose } = await import("../../surveyed-room/room-opening-view.js");
const { SURVEYED_ROOMS } = await import("../../surveyed-room/room-registry.js");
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
/** An intrinsic element of the scene by what it attaches as ("background", "fog"). */
function attached(what: string): ReactElement<Record<string, unknown>> | undefined {
  return sceneElements().find((child) => child.props.attach === what);
}

const FOLDER = "/rooms/saloon/survey-2026-07-11";
const STAGED = `?rooms=surveyed&roomsBase=${FOLDER}&roomsRev=1`;
const FIXTURE_TEXT = readFileSync(path.resolve("src/components/surveyed-room/__tests__/fixtures/saloon-survey.fixture.json"), "utf-8");

interface RawSaloon {
  revision: number;
  walls: { reliefId: string; length: number; height: number }[];
  ceiling: { extent: { x: [number, number]; z: [number, number] } };
  files: Record<string, { bytes: number; sha256: string }>;
}
type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** The revision the registry lists the Saloon at: a folder served for the LISTED room holds that revision's record. */
function listedSaloonRevision(): number {
  const listed = SURVEYED_ROOMS.get("saloon");
  if (listed === undefined) throw new Error("the registry lists no Saloon");
  return listed.revision;
}

/**
 * Serves the Saloon's survey from its folder; `missing` names a file the server does not have. The record is the
 * fixture's own revision, 1, as a staged folder is asked for here, unless `revision` gives another: the load refuses
 * a record of any revision but the one it asked for.
 */
function serveSaloon(missing: string | null = null, revision: number | null = null): Mock<FetchFn> {
  const record = JSON.parse(FIXTURE_TEXT) as RawSaloon;
  if (revision !== null) record.revision = revision;
  const walls = encodeReliefFile(record.walls.map((wall) => flatWallEntry(wall.reliefId, wall.length, wall.height)));
  const ceiling = encodeReliefFile([flatCeilingEntry("ceiling", record.ceiling.extent.x, record.ceiling.extent.z)]);
  // Listed as the survey tools list a file, by its real size and SHA-256: the load holds each relief to both.
  const listed = (file: ArrayBuffer): { bytes: number; sha256: string } => (
    { bytes: file.byteLength, sha256: createHash("sha256").update(new Uint8Array(file)).digest("hex") }
  );
  record.files["walls-relief.bin"] = listed(walls);
  record.files["ceiling-relief.bin"] = listed(ceiling);
  const bodies: Readonly<Record<string, () => BodyInit>> = {
    "survey.json": () => JSON.stringify(record), "walls-relief.bin": () => walls.slice(0), "ceiling-relief.bin": () => ceiling.slice(0),
  };
  const fake = vi.fn<FetchFn>((input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const name = url.split("?")[0]?.split("/").pop() ?? "";
    const body = name === missing ? undefined : bodies[name];
    return Promise.resolve(body === undefined ? new Response("not found", { status: 404 }) : new Response(body(), { status: 200 }));
  });
  vi.stubGlobal("fetch", fake);
  return fake;
}

/** Sets the planner's room: a new space object each time, as the editor's store sets one on every load. The Grand
 *  Hall is stored as production stores it, the recorded row, which alone is the modelled hall (T-773 R3). */
function chooseRoom(name: string, slug: string): void {
  const id = "00000000-0000-4000-8000-000000000662";
  const hall = name === "Grand Hall";
  useEditorStore.setState({ configId: id, space: SpaceSchema.parse({
    id, venueId: "00000000-0000-4000-8000-000000000099", name, slug,
    description: null, widthM: hall ? "21.14" : "12", lengthM: hall ? "10.59" : "7", heightM: "5.4",
    floorPlanOutline: hall ? TRADES_HALL_ROOMS[0].floorPlanOutline : [{ x: -6, y: -3.5 }, { x: 6, y: -3.5 }, { x: 6, y: 3.5 }, { x: -6, y: 3.5 }],
    meshUrl: null, thumbnailUrl: null, sortOrder: 3,
    createdAt: "2026-09-06T00:00:00.000Z", updatedAt: "2026-09-06T00:00:00.000Z",
  }) });
}

function openPlanner(search: string): void {
  window.history.replaceState(null, "", `/plan${search}`);
}

/** What of the scene a room's drawing may change, read together. */
function drawing(): Record<string, unknown> {
  return {
    shell: sceneComponent("RoomMesh") !== undefined,
    surveyed: sceneComponent("SurveyedRoomModel") !== undefined,
    hall: sceneComponent("GrandHallModel") !== undefined,
    ink: sceneComponent("InkArchitectureLayer") !== undefined,
    background: (attached("background")?.props.args as readonly string[] | undefined)?.[0],
    fog: attached("fog") !== undefined,
    photographedRoom: sceneComponent("CaptureToneMapping")?.props.photographedRoom,
    lighting: sceneComponent("RoomLighting")?.props.variant,
  };
}

/** The plain shell, as every room but the Grand Hall is drawn today. */
const PLAIN_SHELL = {
  shell: true, surveyed: false, hall: false, ink: true, background: "#eee9de", fog: true, photographedRoom: false, lighting: "polygon",
};

/** Each asking for the surveyed room's code (the one dynamic import). Left alone it is the real import. */
let codeAsked: MockInstance<(typeof surveyedRoomCode)["load"]>;

beforeEach(() => {
  three.scene = new Scene();
  three.camera = new PerspectiveCamera();
  useCockpitStore.getState().reset();
  useEditorStore.setState({ space: null, configId: null });
  useLayoutTimelinePreviewStore.getState().clear();
  venue.tradesHall = true;
  codeAsked = vi.spyOn(surveyedRoomCode, "load");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
  window.localStorage.removeItem("venviewer.surveyed-rooms");
});

/** Lets promises already settled, and the effects they lead to, run. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("PlannerScene with a surveyed room", () => {
  it("draws the plain shell exactly as today where the device has not turned the switch on, and asks for nothing", async () => {
    const fake = serveSaloon();
    openPlanner(`?roomsBase=${FOLDER}&roomsRev=1`);
    chooseRoom("Saloon", "saloon");
    render(<PlannerScene />);
    await settle();
    expect(drawing()).toEqual(PLAIN_SHELL);
    // The room as stored, drawn from its own outline (T-773's third release): the 12 × 7 m row, under the Saloon's 5.4 m ceiling.
    expect(sceneComponent("RoomMesh")?.props).toEqual({
      geometry: { wallPolygon: [[-6, -3.5], [6, -3.5], [6, 3.5], [-6, 3.5]], ceilingHeight: 5.4, features: [], hasDome: false, domeRadius: 0 },
      variant: "generic",
      includeLighting: false,
    });
    expect(String(sceneComponent("PlannerScenePrecompiler")?.props.signature)).toContain(":generic:");
    // And opens on the planner's own view of it: no pose of the room's own.
    expect(sceneComponent("CameraRig")?.props.defaultPose).toBeNull();
    // Nothing of a surveyed room is asked for: not its code, not a file.
    expect(codeAsked).not.toHaveBeenCalled();
    expect(fake).not.toHaveBeenCalled();
    expect(useSurveyedRoomStore.getState().status).toBeNull();
  });

  it("draws the plain shell where the switch is on and the room has no survey, and asks for no code", async () => {
    const fake = serveSaloon();
    openPlanner("?rooms=surveyed");
    chooseRoom("Reception Room", "reception-room");
    render(<PlannerScene />);
    await settle();
    expect(drawing()).toEqual(PLAIN_SHELL);
    expect(codeAsked).not.toHaveBeenCalled();
    expect(fake).not.toHaveBeenCalled();
    expect(useSurveyedRoomStore.getState().status).toBeNull();
  });

  it("keeps the shell, and says the room is arriving, for as long as the surveyed room's code is on its way", async () => {
    const fake = serveSaloon();
    openPlanner(STAGED);
    chooseRoom("Saloon", "saloon");
    let arrive: (code: Awaited<ReturnType<typeof surveyedRoomCode.load>>) => void = () => undefined;
    const download = new Promise<Awaited<ReturnType<typeof surveyedRoomCode.load>>>((resolve) => { arrive = resolve; });
    codeAsked.mockImplementation(() => download);
    render(<PlannerScene />);
    await settle();
    expect(codeAsked).toHaveBeenCalled();
    // The code's download is part of the room's arrival: the shell stands, the caption shows work under way,
    // and the status is not settled, so nothing takes this for the finished room. Nothing of the survey is fetched yet.
    expect(drawing()).toEqual(PLAIN_SHELL);
    expect(sceneComponent("CameraRig")?.props.defaultPose).toBeNull();
    expect(useSurveyedRoomStore.getState().status).toMatchObject({ roomName: "Saloon", phase: "loading", photos: null });
    expect(surveyedRoomCaption(useSurveyedRoomStore.getState().status)).toBe("Loading the Saloon as surveyed");
    expect(surveyedRoomWorking(useSurveyedRoomStore.getState().status)).toBe(true);
    expect(fake).not.toHaveBeenCalled();
    // It arrives, late: the survey loads and the room takes the shell's place.
    const code = await import("../../surveyed-room/PlannerSurveyedRoom.js");
    await act(async () => {
      arrive(code);
      await download;
    });
    await waitFor(() => { expect(sceneComponent("SurveyedRoomModel")).toBeDefined(); });
    expect(drawing()).toMatchObject({ shell: false, surveyed: true, background: "#120e0b", photographedRoom: true });
    expect(useSurveyedRoomStore.getState().status?.phase).toBe("ready");
  });

  it("keeps the shell and says so when the surveyed room's code cannot be fetched: no blank canvas, nothing left arriving", async () => {
    const fake = serveSaloon();
    openPlanner(STAGED);
    chooseRoom("Saloon", "saloon");
    codeAsked.mockImplementation(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module")));
    render(<PlannerScene />);
    await waitFor(() => { expect(useSurveyedRoomStore.getState().status?.phase).toBe("failed"); });
    // The plain room is drawn, with the planner's own opening, and the canvas is still the scene's.
    expect(drawing()).toEqual(PLAIN_SHELL);
    expect(sceneComponent("CameraRig")?.props.defaultPose).toBeNull();
    expect(screen.getByTestId("r3f-canvas")).toBeDefined();
    expect(surveyedRoomCaption(useSurveyedRoomStore.getState().status)).toBe("The surveyed Saloon could not load, so the room is drawn plainly. Planning is unaffected.");
    expect(surveyedRoomWorking(useSurveyedRoomStore.getState().status)).toBe(false);
    expect(useSurveyedRoomStore.getState().status?.failure).toBe("the room's code (import): Failed to fetch dynamically imported module");
    expect(fake).not.toHaveBeenCalled();
  });

  it("keeps the shell while the survey loads, then draws the surveyed room in its place", async () => {
    serveSaloon();
    openPlanner(STAGED);
    chooseRoom("Saloon", "saloon");
    render(<PlannerScene />);
    // The room resolves: it never blanks. The shell stands, on parchment, and the planner is told a survey is loading.
    expect(drawing()).toEqual(PLAIN_SHELL);
    expect(surveyedRoomCaption(useSurveyedRoomStore.getState().status)).toMatch(/^Loading the Saloon as surveyed/);
    const placement = sceneComponent("PlannerInteractionFloor")?.props;
    const rig = sceneComponent("CameraRig")?.props as { dimensions: SpaceDimensions; defaultPose: unknown } | undefined;
    // While the shell stands the camera opens as on any plain room.
    expect(rig?.defaultPose).toBeNull();

    await waitFor(() => { expect(sceneComponent("SurveyedRoomModel")).toBeDefined(); });
    // The photographs stand as the Grand Hall's do: a dark surround, no fog, their own camera response; no blueprint
    // ink over them. The furniture keeps the planner's rig.
    expect(drawing()).toEqual({
      shell: false, surveyed: true, hall: false, ink: false, background: "#120e0b", fog: false, photographedRoom: true, lighting: "polygon",
    });
    const model = sceneComponent("SurveyedRoomModel")?.props as { room: SurveyedRoom; onPhotoProgress: unknown } | undefined;
    expect(model?.room.record.slug).toBe("saloon");
    expect(model?.room.entry).toEqual({ slug: "saloon", base: FOLDER, revision: 1 });
    expect(String(sceneComponent("PlannerScenePrecompiler")?.props.signature)).toContain(":surveyed:");
    // Placement, bounds and the camera's limits come from the room's data, not from how it is drawn.
    expect(sceneComponent("PlannerInteractionFloor")?.props).toEqual(placement);
    expect(sceneComponent("CameraRig")?.props.dimensions).toBe(rig?.dimensions);
    // Its opening view alone follows the survey: the planner's own way of looking at the room, from as far back
    // as holds the room as surveyed (room-opening-view.ts), handed to the rig as the Grand Hall's own pose is.
    const drawn = model?.room.geometry;
    const data = rig?.dimensions;
    if (drawn === undefined || data === undefined) throw new Error("the scene has no surveyed room or no camera rig");
    const opening = sceneComponent("CameraRig")?.props.defaultPose as { position: readonly number[]; target: readonly number[] } | null | undefined;
    expect(opening).toEqual(surveyedRoomOpeningPose(drawn, data, 55));
    expect(opening?.target).toEqual(computeCameraTarget(data, 16 / 9));
    // From well above the planner's own 12 m, where the room's walls ran off the frame.
    expect(opening?.position[1]).toBeGreaterThan(computeDefaultCameraPosition(data, 16 / 9)[1] + 5);
    expect(useCockpitStore.getState().sceneSource?.proceduralGeometryVisible).toBe(true);

    // The drawn room's photograph reports reach the planner's caption.
    const report = model?.onPhotoProgress as (progress: { expected: number; settled: number; failed: string[]; failures: { file: string; detail: string }[] }) => void;
    act(() => { report({ expected: 3, settled: 1, failed: [], failures: [] }); });
    expect(surveyedRoomCaption(useSurveyedRoomStore.getState().status)).toBe("Loading the Saloon's photographs · 1 of 3");
    act(() => { report({ expected: 3, settled: 3, failed: [], failures: [] }); });
    expect(surveyedRoomCaption(useSurveyedRoomStore.getState().status)).toBeNull();
    // The pose is the same object through those renders: a new one would open the camera afresh (CameraRig).
    expect(sceneComponent("CameraRig")?.props.defaultPose).toBe(opening);
  });

  it("keeps the opening pose when the room's space is set again as an equal object: the camera is not opened afresh (SM3)", async () => {
    serveSaloon();
    openPlanner(STAGED);
    chooseRoom("Saloon", "saloon");
    render(<PlannerScene />);
    await waitFor(() => { expect(sceneComponent("SurveyedRoomModel")).toBeDefined(); });
    const opening: unknown = sceneComponent("CameraRig")?.props.defaultPose;
    expect(opening).not.toBeNull();
    const room: unknown = sceneComponent("SurveyedRoomModel")?.props.room;
    const fetched = vi.mocked(fetch).mock.calls.length;
    // Another layout of the same room, or a reload after a save conflict, sets the space again: a new object with
    // the same numbers (editor-store's loadSpace). The rig opens the camera afresh for a new pose object, so the
    // pose must follow the room's numbers, as the rig's own dimensions do, and not the object that carries them.
    const before = useEditorStore.getState().space;
    act(() => { chooseRoom("Saloon", "saloon"); });
    expect(useEditorStore.getState().space).not.toBe(before);
    expect(useEditorStore.getState().space).toEqual(before);
    expect(sceneComponent("CameraRig")?.props.defaultPose).toBe(opening);
    // And the room is the one already loaded: nothing is fetched again.
    expect(sceneComponent("SurveyedRoomModel")?.props.room).toBe(room);
    expect(vi.mocked(fetch).mock.calls.length).toBe(fetched);
  });

  it("keeps the shell and says so when the survey cannot be loaded", async () => {
    serveSaloon("ceiling-relief.bin");
    openPlanner(STAGED);
    chooseRoom("Saloon", "saloon");
    render(<PlannerScene />);
    await waitFor(() => { expect(useSurveyedRoomStore.getState().status?.phase).toBe("failed"); });
    expect(drawing()).toEqual(PLAIN_SHELL);
    expect(surveyedRoomCaption(useSurveyedRoomStore.getState().status)).toBe("The surveyed Saloon could not load, so the room is drawn plainly. Planning is unaffected.");
    expect(useSurveyedRoomStore.getState().status?.failure).toMatch(/^ceiling-relief\.bin \(http\)/);
    // The shell is what is drawn, so the camera opens as on any plain room.
    expect(sceneComponent("CameraRig")?.props.defaultPose).toBeNull();
  });

  // By both ways a survey is asked for: a staged folder, and the planner's own table, the only way in a production build.
  it.each([["a staged folder", STAGED], ["the listed Saloon", "?rooms=surveyed"]])("never draws Trades Hall's surveyed room for another venue's room of the same slug, asked for by %s", async (_by, search) => {
    venue.tradesHall = false;
    const fake = serveSaloon();
    openPlanner(search);
    chooseRoom("Saloon", "saloon");
    render(<PlannerScene />);
    // A survey is asked for by the room's slug, and its code reads the venue: until that is known the room is
    // said to be arriving. Once it is known to be another venue's, nothing is said and nothing was fetched.
    expect(useSurveyedRoomStore.getState().status?.phase).toBe("loading");
    await waitFor(() => { expect(useSurveyedRoomStore.getState().status).toBeNull(); });
    expect(codeAsked).toHaveBeenCalled();
    expect(drawing()).toEqual(PLAIN_SHELL);
    expect(sceneComponent("CameraRig")?.props.defaultPose).toBeNull();
    expect(fake).not.toHaveBeenCalled();
  });

  it("ignores a staged folder in a production build", async () => {
    vi.stubEnv("DEV", false);
    const fake = serveSaloon();
    openPlanner(STAGED);
    // A room the registry does not list: the staged folder is all that could give it a survey.
    chooseRoom("Reception Room", "reception-room");
    render(<PlannerScene />);
    await settle();
    expect(drawing()).toEqual(PLAIN_SHELL);
    expect(codeAsked).not.toHaveBeenCalled();
    expect(fake).not.toHaveBeenCalled();
    expect(useSurveyedRoomStore.getState().status).toBeNull();
  });

  it("opens the listed Saloon on its own chosen view, fitted to each window, where the switch is on", async () => {
    // The listed room's folder holds the record of the listed revision, as its published set does.
    serveSaloon(null, listedSaloonRevision());
    openPlanner("?rooms=surveyed");
    chooseRoom("Saloon", "saloon");
    render(<PlannerScene />);
    await waitFor(() => { expect(sceneComponent("SurveyedRoomModel")).toBeDefined(); });
    const opening = sceneComponent("CameraRig")?.props.defaultPose as ((aspect: number) => unknown) | { readonly position: unknown } | null | undefined;
    if (typeof opening !== "function") throw new Error("the rig was not handed the Saloon's own view as a pose for each window");
    // On the window it was chosen on, the pose itself; the rig asks again for each shape of window.
    expect(opening(1536 / 704)).toEqual({ position: [0, 8.741, 10.317], target: [0, 1.1, -0.2] });
    // The space set again as an equal object (SM3): the rig is handed the opening it already has. A fitted opening
    // made again would be a new one to the rig, which opens the camera afresh for it and so takes the view back.
    const before = useEditorStore.getState().space;
    act(() => { chooseRoom("Saloon", "saloon"); });
    expect(useEditorStore.getState().space).not.toBe(before);
    expect(sceneComponent("CameraRig")?.props.defaultPose).toBe(opening);
  });

  it("leaves the Grand Hall to its own model, whatever the switch and the address say", async () => {
    const fake = serveSaloon();
    openPlanner(STAGED);
    chooseRoom("Grand Hall", "grand-hall");
    render(<PlannerScene />);
    await settle();
    expect(drawing()).toMatchObject({ shell: false, surveyed: false, hall: true, ink: false, background: "#120e0b", fog: false, photographedRoom: true });
    expect(sceneComponent("CameraRig")?.props.defaultPose).toBe(HALL_VIEW_POSES.room);
    expect(codeAsked).not.toHaveBeenCalled();
    expect(fake).not.toHaveBeenCalled();
    expect(useSurveyedRoomStore.getState().status).toBeNull();
  });

  it("puts the surveyed room away with the model view: under a history preview nothing of it is drawn", async () => {
    serveSaloon();
    openPlanner(STAGED);
    chooseRoom("Saloon", "saloon");
    render(<PlannerScene />);
    await waitFor(() => { expect(sceneComponent("SurveyedRoomModel")).toBeDefined(); });
    act(() => { useLayoutTimelinePreviewStore.getState().showScheduleGap("Room flip"); });
    expect(drawing()).toMatchObject({ shell: false, surveyed: false, background: "#eee9de", photographedRoom: false });
    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
    expect(drawing()).toMatchObject({ surveyed: true, background: "#120e0b", photographedRoom: true });
  });
});
