import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, render, waitFor, type RenderResult } from "@testing-library/react";
import { createElement, type ReactElement } from "react";
import type { SpaceDimensions } from "@omnitwin/types";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from "vitest";
import type { TradesHallVenueStatus } from "../../../hooks/use-trades-hall-venue.js";
import { useSurveyedRoomStore } from "../../../stores/surveyed-room-store.js";
import { surveyedRoomChosenOpening, surveyedRoomOpeningPose } from "../room-opening-view.js";
import type { SurveyedRoomEntry } from "../room-registry.js";
import { surveyedRoomCaption, surveyedRoomTrouble, surveyedRoomWorking, type SurveyedRoomStatus } from "../room-status.js";
import type { PlannerRoomSpace, PlannerSurveyedRoomDrawn, PlannerSurveyedRoomSeam } from "../use-planner-surveyed-room.js";
import { encodeReliefFile, flatCeilingEntry, flatWallEntry } from "./fixtures/relief-file.js";

// How a space's venue stands is read from the API; here it is set, and each asking is kept.
const venue = vi.hoisted(() => ({ status: "trades-hall" as TradesHallVenueStatus, asked: [] as (string | null)[] }));
vi.mock("../../../hooks/use-trades-hall-venue.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../hooks/use-trades-hall-venue.js")>()),
  useTradesHallVenueStatus: (venueId: string | null) => {
    venue.asked.push(venueId);
    return venue.status;
  },
}));

const { plannerSurveyedRoomAsk, plannerSurveyedRoomEntry, surveyedRoomCode, usePlannerSurveyedRoom } = await import("../use-planner-surveyed-room.js");
const { SURVEYED_ROOMS } = await import("../room-registry.js");
// The surveyed room's own code is read here, where no test's clock runs. It brings three's WebGPU build and the
// scene's renderer, and a first import takes seconds on a loaded runner: left to the first test that asks for the
// real code, it was awaited inside Testing Library's one-second `waitFor`, the likely cause of that test failing
// twice on 22 November 2026 beside a production build. Each asking still goes through `surveyedRoomCode.load`.
await import("../PlannerSurveyedRoom.js");

const FOLDER = "/rooms/saloon/survey-2026-07-11";
const STAGED = `?rooms=surveyed&roomsBase=${FOLDER}&roomsRev=1`;
const SALOON_SPACE: PlannerRoomSpace = { slug: "saloon", name: "Saloon", venueId: "00000000-0000-4000-8000-000000000099" };
/** The planner's own data for the Saloon, which is not the surveyed room's (room-opening-view.test.ts). */
const DIMENSIONS: SpaceDimensions = { width: 13.1, length: 6.9, height: 5.4 };
const FOV = 55;
const NOTHING: PlannerSurveyedRoomSeam = { model: null, opening: null, loader: null };
const FIXTURE_TEXT = readFileSync(path.resolve("src/components/surveyed-room/__tests__/fixtures/saloon-survey.fixture.json"), "utf-8");

interface RawSaloon {
  revision: number;
  walls: { reliefId: string; length: number; height: number }[];
  ceiling: { extent: { x: [number, number]; z: [number, number] } };
  files: Record<string, { bytes: number; sha256: string }>;
}

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * Serves the Saloon's survey from its folder; `missing` names a file the server does not have. The record is the
 * fixture's own revision, 1, as a staged folder is asked for here, unless `revision` gives another: the listed
 * room's is whatever the registry lists, and the load refuses a record of any other.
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

function openPlanner(search: string): void {
  window.history.replaceState(null, "", `/plan${search}`);
}

function status(): SurveyedRoomStatus | null {
  return useSurveyedRoomStore.getState().status;
}

interface PlannerProps {
  readonly space: PlannerRoomSpace | null;
  readonly eligible?: boolean;
  readonly dimensions?: SpaceDimensions;
}

/** What the seam last handed the planner, and what it handed at every render (the venue asked for, and whether a room was to be drawn). */
let seam: PlannerSurveyedRoomSeam = NOTHING;
const renders: { readonly venueId: string | null; readonly drawn: boolean }[] = [];

/** Stands where the planner's scene does: reads the seam, and mounts its loader beside the canvas. */
function Planner({ space, eligible = true, dimensions = DIMENSIONS }: PlannerProps): ReactElement | null {
  seam = usePlannerSurveyedRoom(space, eligible, dimensions, FOV);
  renders.push({ venueId: space?.venueId ?? null, drawn: seam.model !== null });
  return seam.loader;
}

function plan(props: PlannerProps): RenderResult {
  return render(createElement(Planner, props));
}

/** Lets promises already settled, and the effects they lead to, run. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

type SurveyedRoomCode = Awaited<ReturnType<typeof surveyedRoomCode.load>>;

/** A promise settled by hand: the code's download, held back or failed when a test says. */
function held<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (reason: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/** Each asking for the surveyed room's code. Left alone it is the real import. */
let load: MockInstance<(typeof surveyedRoomCode)["load"]>;

beforeEach(() => {
  load = vi.spyOn(surveyedRoomCode, "load");
});

afterEach(() => {
  cleanup();
  // A room's code rendered without the seam (below) publishes its own word and has no seam to take it back.
  useSurveyedRoomStore.getState().publish(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.history.replaceState(null, "", "/");
  window.localStorage.removeItem("venviewer.surveyed-rooms");
  venue.status = "trades-hall";
  venue.asked.length = 0;
  seam = NOTHING;
  renders.length = 0;
});

describe("what a device has asked for", () => {
  it("reads the switch, and in a development build a staged folder and its revision", () => {
    expect(plannerSurveyedRoomAsk("", true)).toEqual({ enabled: false, staged: null });
    expect(plannerSurveyedRoomAsk("?rooms=surveyed", true)).toEqual({ enabled: true, staged: null });
    expect(plannerSurveyedRoomAsk(`?rooms=surveyed&roomsBase=${FOLDER}/&roomsRev=3`, true)).toEqual({ enabled: true, staged: { base: FOLDER, revision: 3 } });
    // A revision left out is the registry's where the folder is a listed room's, and 1 for any other folder.
    const rooms: ReadonlyMap<string, SurveyedRoomEntry> = new Map([["saloon", { slug: "saloon", base: FOLDER, revision: 4 }]]);
    expect(plannerSurveyedRoomAsk(`?rooms=surveyed&roomsBase=${FOLDER}`, true, rooms).staged).toEqual({ base: FOLDER, revision: 4 });
    expect(plannerSurveyedRoomAsk(`?rooms=surveyed&roomsBase=${FOLDER}/`, true, rooms).staged).toEqual({ base: FOLDER, revision: 4 });
    expect(plannerSurveyedRoomAsk("?rooms=surveyed&roomsBase=/staging/try-3", true, rooms).staged).toEqual({ base: "/staging/try-3", revision: 1 });
    // ... and one that is given is taken as given
    expect(plannerSurveyedRoomAsk(`?rooms=surveyed&roomsBase=${FOLDER}&roomsRev=1`, true, rooms).staged).toEqual({ base: FOLDER, revision: 1 });
    // The planner's own table lists the Saloon's folder: its revision is the one taken.
    expect(plannerSurveyedRoomAsk(`?rooms=surveyed&roomsBase=${FOLDER}`, true).staged).toEqual({ base: FOLDER, revision: SURVEYED_ROOMS.get("saloon")?.revision });
  });

  it("ignores the staged folder in a production build, whatever the address says", () => {
    expect(plannerSurveyedRoomAsk(`?roomsBase=${FOLDER}&roomsRev=1`, false)).toEqual({ enabled: false, staged: null });
    // The switch itself is read (and remembered) as ever; only the folder is not.
    expect(plannerSurveyedRoomAsk(STAGED, false)).toEqual({ enabled: true, staged: null });
  });

  it.each([
    ["another site", "roomsBase=https://example.com/rooms/saloon"],
    ["a folder that climbs", "roomsBase=/rooms/../secrets"],
    ["a folder with a query", `roomsBase=${encodeURIComponent("/rooms/saloon?x=1")}`],
    ["no folder", "roomsRev=2"],
    ["revision 0", `roomsBase=${FOLDER}&roomsRev=0`],
    ["a revision that is not whole", `roomsBase=${FOLDER}&roomsRev=1.5`],
  ])("stages nothing for %s", (_name, query) => {
    expect(plannerSurveyedRoomAsk(`?rooms=surveyed&${query}`, true).staged).toBeNull();
  });
});

describe("the survey the planner's room has", () => {
  const LISTED: SurveyedRoomEntry = { slug: "saloon", base: "/rooms/saloon/survey-2026-09-01", revision: 4 };
  const ROOMS: ReadonlyMap<string, SurveyedRoomEntry> = new Map([["saloon", LISTED]]);
  const ON = { enabled: true, staged: null };

  it("is the registry's entry for the room's slug, where the switch is on", () => {
    expect(plannerSurveyedRoomEntry(ON, "saloon", ROOMS)).toBe(LISTED);
    expect(plannerSurveyedRoomEntry(ON, "reception-room", ROOMS)).toBeNull();
    expect(plannerSurveyedRoomEntry(ON, null, ROOMS)).toBeNull();
    // The planner's own table lists the Saloon, and no other room.
    expect(plannerSurveyedRoomEntry(ON, "saloon")?.base).toBe(FOLDER);
    expect(plannerSurveyedRoomEntry(ON, "reception-room")).toBeNull();
  });

  it("is nothing where the switch is off, listed or staged", () => {
    expect(plannerSurveyedRoomEntry({ enabled: false, staged: null }, "saloon", ROOMS)).toBeNull();
    expect(plannerSurveyedRoomEntry({ enabled: false, staged: { base: FOLDER, revision: 1 } }, "saloon", ROOMS)).toBeNull();
  });

  it("is the staged folder for whichever room is open, expected to hold that room's own survey", () => {
    const staged = { enabled: true, staged: { base: FOLDER, revision: 2 } };
    expect(plannerSurveyedRoomEntry(staged, "saloon", ROOMS)).toEqual({ slug: "saloon", base: FOLDER, revision: 2 });
    expect(plannerSurveyedRoomEntry(staged, "reception-room")).toEqual({ slug: "reception-room", base: FOLDER, revision: 2 });
  });
});

describe("usePlannerSurveyedRoom, where no survey is asked for", () => {
  /** Nothing of a surveyed room: none to draw, no loader to mount, no code asked for, no venue read, no file fetched, nothing said. */
  async function expectNothingAsked(fake: Mock<FetchFn>): Promise<void> {
    await settle();
    expect(seam).toEqual(NOTHING);
    expect(load).not.toHaveBeenCalled();
    expect(venue.asked).toEqual([]);
    expect(fake).not.toHaveBeenCalled();
    expect(status()).toBeNull();
  }

  it("asks nothing of anyone where the switch is off: no code, no venue read, no fetch, nothing published", async () => {
    const fake = serveSaloon();
    openPlanner(`?roomsBase=${FOLDER}&roomsRev=1`);
    plan({ space: SALOON_SPACE });
    await expectNothingAsked(fake);
  });

  it("asks nothing for a room without a survey, the switch on", async () => {
    const fake = serveSaloon();
    openPlanner("?rooms=surveyed");
    plan({ space: { ...SALOON_SPACE, slug: "reception-room", name: "Reception Room" } });
    await expectNothingAsked(fake);
  });

  it("ignores a staged folder in a production build", async () => {
    vi.stubEnv("DEV", false);
    const fake = serveSaloon();
    openPlanner(STAGED);
    // A room the registry does not list: the staged folder is all that could give it a survey.
    plan({ space: { ...SALOON_SPACE, slug: "reception-room", name: "Reception Room" } });
    await expectNothingAsked(fake);
  });

  it("is never asked about a room drawn by other code, or before the planner has a room", async () => {
    const fake = serveSaloon();
    openPlanner(STAGED);
    const view = plan({ space: { ...SALOON_SPACE, slug: "grand-hall", name: "Grand Hall" }, eligible: false });
    await expectNothingAsked(fake);
    view.rerender(createElement(Planner, { space: null }));
    await expectNothingAsked(fake);
  });
});

describe("usePlannerSurveyedRoom, where a survey is asked for", () => {
  it("says the room is arriving at once, then loads a staged survey for a Trades Hall room and hands it over with its opening pose", async () => {
    const fake = serveSaloon();
    openPlanner(STAGED);
    plan({ space: SALOON_SPACE });
    // In the pass that asks for the survey, before any of its code or files has come: nothing to draw, and
    // the planner is told one is arriving.
    expect(seam.model).toBeNull();
    expect(seam.opening).toBeNull();
    expect(status()).toMatchObject({ roomName: "Saloon", phase: "loading", files: { settled: 0, expected: null }, photos: null });
    expect(surveyedRoomCaption(status())).toBe("Loading the Saloon as surveyed");
    expect(surveyedRoomWorking(status())).toBe(true);
    expect(load).toHaveBeenCalled();
    await waitFor(() => { expect(seam.model).not.toBeNull(); });
    const room = seam.model?.props.room;
    if (room === undefined) throw new Error("no room was handed over");
    expect(room.record.slug).toBe("saloon");
    expect(room.entry).toEqual({ slug: "saloon", base: FOLDER, revision: 1 });
    expect(venue.asked).toContain(SALOON_SPACE.venueId);
    expect(fake.mock.calls.map((call) => call[0])).toEqual([`${FOLDER}/survey.json?r=1`, `${FOLDER}/walls-relief.bin?r=1`, `${FOLDER}/ceiling-relief.bin?r=1`]);
    expect(status()).toMatchObject({ roomName: "Saloon", phase: "ready", failure: null });
    // The planner's own view of the room's data, from as far back as holds the room as surveyed.
    expect(seam.opening).toEqual(surveyedRoomOpeningPose(room.geometry, DIMENSIONS, FOV));
    // The drawn room's photograph reports reach the caption.
    act(() => { seam.model?.props.onPhotoProgress?.({ expected: 3, settled: 1, failed: [], failures: [] }); });
    expect(surveyedRoomCaption(status())).toBe("Loading the Saloon's photographs · 1 of 3");
    // ... and why one failed is kept with it, in its loader's own words.
    const lost = { file: "floor-1463.webp", detail: "floor-1463.webp: HTTP 404" };
    act(() => { seam.model?.props.onPhotoProgress?.({ expected: 3, settled: 2, failed: [lost.file], failures: [lost] }); });
    expect(status()?.photos).toEqual({ expected: 3, settled: 2, failed: 1, failures: [lost] });
  });

  it("counts the code's own download as part of the room's arrival: nothing is read, fetched or drawn until it has come", async () => {
    const fake = serveSaloon();
    openPlanner(STAGED);
    const download = held<SurveyedRoomCode>();
    load.mockImplementation(() => download.promise);
    plan({ space: SALOON_SPACE });
    await settle();
    expect(load).toHaveBeenCalled();
    // Still arriving, with working motion: never settled, so nothing is photographed as a finished room.
    expect(status()).toMatchObject({ roomName: "Saloon", phase: "loading", files: { settled: 0, expected: null } });
    expect(surveyedRoomWorking(status())).toBe(true);
    expect(seam).toEqual(NOTHING);
    expect(venue.asked).toEqual([]);
    expect(fake).not.toHaveBeenCalled();
    // It arrives, late.
    const code = await import("../PlannerSurveyedRoom.js");
    await act(async () => {
      download.resolve(code);
      await download.promise;
    });
    await waitFor(() => { expect(seam.model).not.toBeNull(); });
    expect(status()).toMatchObject({ roomName: "Saloon", phase: "ready", failure: null });
    expect(fake).toHaveBeenCalledTimes(3);
  });

  it("ends as the survey's failure when its code cannot be had: the reason kept, the shell left standing, and the next room asks again", async () => {
    const fake = serveSaloon();
    openPlanner(STAGED);
    load.mockImplementation(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module: /assets/PlannerSurveyedRoom.js")));
    const view = plan({ space: SALOON_SPACE });
    await waitFor(() => { expect(status()?.phase).toBe("failed"); });
    expect(status()?.failure).toBe("the room's code (import): Failed to fetch dynamically imported module: /assets/PlannerSurveyedRoom.js");
    expect(surveyedRoomCaption(status())).toBe("The surveyed Saloon could not load, so the room is drawn plainly. Planning is unaffected.");
    expect(surveyedRoomWorking(status())).toBe(false);
    expect(surveyedRoomTrouble(status())).toBe(true);
    // Nothing of it is mounted, so nothing can suspend or throw; and nothing was read or fetched for it.
    expect(seam).toEqual(NOTHING);
    expect(venue.asked).toEqual([]);
    expect(fake).not.toHaveBeenCalled();
    // A failure is not kept: another room asks for the code afresh, and gets it.
    load.mockRestore();
    load = vi.spyOn(surveyedRoomCode, "load");
    view.rerender(createElement(Planner, { space: { ...SALOON_SPACE, venueId: "00000000-0000-4000-8000-000000000100" } }));
    expect(status()?.phase).toBe("loading");
    await waitFor(() => { expect(seam.model).not.toBeNull(); });
    expect(load).toHaveBeenCalled();
    expect(status()?.phase).toBe("ready");
  });

  it("treats a download that came back with nothing as a failure, never as code to mount", async () => {
    // No build answers this way now: a chunk that will not load rejects, and the page reloads only
    // once the app's own server has answered (route-error-boundary.tsx). The seam still refuses it.
    serveSaloon();
    openPlanner(STAGED);
    load.mockImplementation(() => Promise.resolve(undefined));
    plan({ space: SALOON_SPACE });
    await waitFor(() => { expect(status()?.phase).toBe("failed"); });
    expect(status()?.failure).toMatch(/^the room's code \(import\): /);
    expect(seam).toEqual(NOTHING);
  });

  it("hands over no room when the survey cannot be loaded, and says so with the reason kept", async () => {
    serveSaloon("walls-relief.bin");
    openPlanner(STAGED);
    plan({ space: SALOON_SPACE });
    await waitFor(() => { expect(status()?.phase).toBe("failed"); });
    expect(seam.model).toBeNull();
    expect(seam.opening).toBeNull();
    expect(status()?.failure).toMatch(/^walls-relief\.bin \(http\): HTTP 404/);
    expect(surveyedRoomCaption(status())).toBe("The surveyed Saloon could not load, so the room is drawn plainly. Planning is unaffected.");
  });

  it("refuses a staged folder that holds another room's survey", async () => {
    serveSaloon();
    openPlanner(STAGED);
    plan({ space: { ...SALOON_SPACE, slug: "reception-room", name: "Reception Room" } });
    await waitFor(() => { expect(status()?.phase).toBe("failed"); });
    expect(seam.model).toBeNull();
    expect(status()?.failure).toMatch(/^survey\.json \(room\): the record is of "saloon"/);
  });

  // By both ways a survey is asked for: a staged folder, and the planner's own table, the only way in a production build.
  it.each<[TradesHallVenueStatus, string, string, string]>([
    ["other", "another venue's", "a staged folder", STAGED],
    ["unknown", "a venue that could not be read", "a staged folder", STAGED],
    ["other", "another venue's", "the listed Saloon", "?rooms=surveyed"],
    ["unknown", "a venue that could not be read", "the listed Saloon", "?rooms=surveyed"],
  ])(
    "never loads Trades Hall's survey for a room of the same slug where the venue is %s (%s), asked for by %s, and stops saying one is arriving", async (venueStatus, _whose, _by, search) => {
      venue.status = venueStatus;
      const fake = serveSaloon();
      openPlanner(search);
      plan({ space: SALOON_SPACE });
      // A survey is asked for by the room's slug, so until its venue is read the room is said to be arriving.
      expect(status()?.phase).toBe("loading");
      await waitFor(() => { expect(status()).toBeNull(); });
      expect(venue.asked).toContain(SALOON_SPACE.venueId);
      expect(seam.model).toBeNull();
      expect(fake).not.toHaveBeenCalled();
    },
  );

  it("goes on saying the room is arriving while its venue is still being read, and fetches nothing yet", async () => {
    venue.status = "reading";
    const fake = serveSaloon();
    openPlanner(STAGED);
    plan({ space: SALOON_SPACE });
    await waitFor(() => { expect(venue.asked).toContain(SALOON_SPACE.venueId); });
    await settle();
    expect(status()).toMatchObject({ roomName: "Saloon", phase: "loading", files: { settled: 0, expected: null } });
    expect(seam.model).toBeNull();
    expect(fake).not.toHaveBeenCalled();
  });

  it("hands over one opening pose for as long as the room and its data's numbers stand, and a new one when they change (SM3)", async () => {
    const fake = serveSaloon();
    openPlanner(STAGED);
    const view = plan({ space: SALOON_SPACE });
    await waitFor(() => { expect(seam.model).not.toBeNull(); });
    const { opening, model } = seam;
    const room = model?.props.room;
    if (room === undefined || opening === null) throw new Error("no room was handed over");
    const fetched = fake.mock.calls.length;
    // The space read again and found equal: new objects, the same numbers. The rig opens the camera afresh for a
    // new pose object, so the pose, and the room, must be the ones already handed over.
    view.rerender(createElement(Planner, { space: { ...SALOON_SPACE }, dimensions: { ...DIMENSIONS } }));
    expect(seam.opening).toBe(opening);
    expect(seam.model).toBe(model);
    // The room's data grows taller: the planner's own view of it moves, and the opening with it. The survey does not load again.
    const taller: SpaceDimensions = { ...DIMENSIONS, height: 6.4 };
    view.rerender(createElement(Planner, { space: SALOON_SPACE, dimensions: taller }));
    expect(seam.opening).not.toBe(opening);
    expect(seam.opening).toEqual(surveyedRoomOpeningPose(room.geometry, taller, FOV));
    expect(seam.opening).not.toEqual(opening);
    expect(seam.model).toBe(model);
    expect(fake.mock.calls.length).toBe(fetched);
  });

  it("hands over the room's own chosen view, fitted to each window, where its entry names one", async () => {
    serveSaloon();
    const { PlannerSurveyedRoom } = await import("../PlannerSurveyedRoom.js");
    const chosen = { position: [0, 8.741, 10.317], target: [0, 1.1, -0.2] } as const;
    const request = { entry: { slug: "saloon", base: FOLDER, revision: 1, opening: chosen }, venueId: SALOON_SPACE.venueId };
    const drawn: { current: PlannerSurveyedRoomDrawn | null } = { current: null };
    const onDrawn = (handed: PlannerSurveyedRoomDrawn | null): void => { drawn.current = handed; };
    const view = render(createElement(PlannerSurveyedRoom, { request, roomName: "Saloon", dimensions: DIMENSIONS, fovDeg: FOV, onDrawn }));
    await waitFor(() => { expect(drawn.current).not.toBeNull(); });
    const opening = drawn.current?.opening;
    const room = drawn.current?.model.props.room;
    if (typeof opening !== "function" || room === undefined) throw new Error("a chosen view is handed over as a pose for each window");
    // The pose itself on the window it was chosen on; further back along its line on the narrowest the rig gives it.
    expect(opening(1536 / 704)).toEqual(chosen);
    expect(opening(1.2)).toEqual(surveyedRoomChosenOpening(room.geometry, chosen, DIMENSIONS, FOV)(1.2));
    expect(opening(1.2)).not.toEqual(chosen);
    // Rendered again with the same numbers in a new object: the fitted opening is the one already handed over. A
    // new one at each render would be a new opening to the rig at each, and the camera would never keep a hand's view.
    view.rerender(createElement(PlannerSurveyedRoom, { request, roomName: "Saloon", dimensions: { ...DIMENSIONS }, fovDeg: FOV, onDrawn }));
    expect(drawn.current?.opening).toBe(opening);
  });

  it("loads the listed Saloon where the switch is on, and hands over its own chosen view fitted to each window, the one opening for as long as the room stands", async () => {
    // The revision is the registry's own, read from its table and not from what is under test here. The folder holds
    // the record of that revision, as the published set does (room-registry-files.test.ts holds the two together):
    // the number goes up whenever a file of the set changes.
    const registered = SURVEYED_ROOMS.get("saloon");
    if (registered === undefined) throw new Error("the registry lists no Saloon");
    const listed = plannerSurveyedRoomEntry({ enabled: true, staged: null }, "saloon");
    const fake = serveSaloon(null, registered.revision);
    openPlanner("?rooms=surveyed");
    const view = plan({ space: SALOON_SPACE });
    await waitFor(() => { expect(seam.model).not.toBeNull(); });
    const room = seam.model?.props.room;
    // The load is asked for the entry's folder and revision; the opening view stays with the entry.
    expect(room?.entry).toEqual({ slug: "saloon", base: FOLDER, revision: registered.revision });
    expect(fake.mock.calls[0]?.[0]).toBe(`${FOLDER}/survey.json?r=${String(registered.revision)}`);
    const opening = seam.opening;
    const chosen = listed?.opening;
    if (typeof opening !== "function" || room === undefined || chosen === undefined) throw new Error("the listed Saloon's own view was not handed over");
    expect(opening(1536 / 704)).toEqual(chosen);
    expect(opening(1.2)).toEqual(surveyedRoomChosenOpening(room.geometry, chosen, DIMENSIONS, FOV)(1.2));
    // The space read again and found equal (SM3): the rig opens the camera afresh for a new opening, and a fitted
    // one made again at each render would take the view back from every hand. The one handed over stands.
    view.rerender(createElement(Planner, { space: { ...SALOON_SPACE }, dimensions: { ...DIMENSIONS } }));
    expect(seam.opening).toBe(opening);
    expect(seam.model?.props.room).toBe(room);
  });

  it("never draws a room handed over for an earlier request: another venue's room of the same slug has its shell from its first pass", async () => {
    serveSaloon();
    openPlanner(STAGED);
    const view = plan({ space: SALOON_SPACE });
    await waitFor(() => { expect(seam.model).not.toBeNull(); });
    const elsewhere = "00000000-0000-4000-8000-000000000100";
    venue.status = "other";
    view.rerender(createElement(Planner, { space: { ...SALOON_SPACE, venueId: elsewhere } }));
    // Not in any pass for that venue's room, the first included: the room in hand was Trades Hall's.
    const passes = renders.filter((pass) => pass.venueId === elsewhere);
    expect(passes.length).toBeGreaterThan(0);
    expect(passes.every((pass) => !pass.drawn)).toBe(true);
    expect(seam.model).toBeNull();
    expect(seam.opening).toBeNull();
    await waitFor(() => { expect(status()).toBeNull(); });
  });

  it("leaves nothing said when the scene goes", async () => {
    serveSaloon();
    openPlanner(STAGED);
    const view = plan({ space: SALOON_SPACE });
    await waitFor(() => { expect(status()?.phase).toBe("ready"); });
    view.unmount();
    expect(status()).toBeNull();
  });
});

describe("what the planner says of a surveyed room", () => {
  const loading: SurveyedRoomStatus = { roomName: "Saloon", phase: "loading", files: { settled: 0, expected: null }, photos: null, failure: null };
  const drawn: SurveyedRoomStatus = { roomName: "Saloon", phase: "ready", files: { settled: 0, expected: null }, photos: null, failure: null };

  it("counts the survey's files in, with working motion", () => {
    expect(surveyedRoomCaption(loading)).toBe("Loading the Saloon as surveyed");
    expect(surveyedRoomCaption({ ...loading, files: { settled: 2, expected: 3 } })).toBe("Loading the Saloon as surveyed · 2 of 3 files");
    expect(surveyedRoomWorking(loading)).toBe(true);
    expect(surveyedRoomTrouble(loading)).toBe(false);
  });

  it("counts the photographs in only once the drawn room has said how many, then falls quiet", () => {
    // Drawn, but its model has not reported: nothing is known to be loading, so nothing is claimed.
    expect(surveyedRoomCaption(drawn)).toBeNull();
    expect(surveyedRoomWorking(drawn)).toBe(false);
    const arriving = { ...drawn, photos: { expected: 3, settled: 1, failed: 0, failures: [] } };
    expect(surveyedRoomCaption(arriving)).toBe("Loading the Saloon's photographs · 1 of 3");
    expect(surveyedRoomWorking(arriving)).toBe(true);
    const whole = { ...drawn, photos: { expected: 3, settled: 3, failed: 0, failures: [] } };
    expect(surveyedRoomCaption(whole)).toBeNull();
    expect(surveyedRoomWorking(whole)).toBe(false);
    expect(surveyedRoomTrouble(whole)).toBe(false);
  });

  it("keeps a still note when a photograph, or the survey, could not load", () => {
    const patchy = { ...drawn, photos: { expected: 3, settled: 3, failed: 1, failures: [{ file: "floor-1463.webp", detail: "floor-1463.webp: HTTP 404" }] } };
    expect(surveyedRoomCaption(patchy)).toBe("Some of the Saloon's photographs could not load, so parts of the room are drawn in a plain tone. Planning is unaffected.");
    expect(surveyedRoomWorking(patchy)).toBe(false);
    expect(surveyedRoomTrouble(patchy)).toBe(true);
    const failed: SurveyedRoomStatus = { ...loading, phase: "failed", failure: "survey.json (http): HTTP 404" };
    expect(surveyedRoomCaption(failed)).toBe("The surveyed Saloon could not load, so the room is drawn plainly. Planning is unaffected.");
    expect(surveyedRoomWorking(failed)).toBe(false);
    expect(surveyedRoomTrouble(failed)).toBe(true);
  });

  it("says nothing where no surveyed room is asked for", () => {
    expect(surveyedRoomCaption(null)).toBeNull();
    expect(surveyedRoomWorking(null)).toBe(false);
    expect(surveyedRoomTrouble(null)).toBe(false);
  });

  it("keeps a drawn room's photographs through its own reports, and drops them when another load begins", () => {
    const store = useSurveyedRoomStore.getState();
    store.publish({ roomName: "Saloon", phase: "ready", files: { settled: 0, expected: null }, failure: null });
    store.reportPhotos({ expected: 3, settled: 2, failed: 0, failures: [] });
    expect(status()?.photos).toEqual({ expected: 3, settled: 2, failed: 0, failures: [] });
    // The scene's word again, the room still drawn: the photographs stand.
    store.publish({ roomName: "Saloon", phase: "ready", files: { settled: 0, expected: null }, failure: null });
    expect(status()?.photos).toEqual({ expected: 3, settled: 2, failed: 0, failures: [] });
    store.publish({ roomName: "Saloon", phase: "loading", files: { settled: 0, expected: null }, failure: null });
    expect(status()?.photos).toBeNull();
    store.publish(null);
    // With no surveyed room asked for, a late report is no one's.
    store.reportPhotos({ expected: 3, settled: 3, failed: 0, failures: [] });
    expect(status()).toBeNull();
  });
});
