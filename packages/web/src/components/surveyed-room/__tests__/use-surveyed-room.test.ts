import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { SurveyedRoomEntry } from "../room-registry.js";
import {
  loadSurveyedRoom,
  SurveyedRoomLoadError,
  surveyFileUrl,
  useSurveyedRoom,
  type SurveyedRoomFailure,
  type SurveyedRoomProgress,
  type SurveyedRoomState,
} from "../use-surveyed-room.js";
import { grandHallFile, grandHallRecordJson } from "./fixtures/grand-hall-record.js";
import { encodeReliefFile, flatCeilingEntry, flatWallEntry, type ReliefEntrySource } from "./fixtures/relief-file.js";
import { addThings, boxThing, encodeThingFile, SALOON_COUNTER, SALOON_PIANO, type RawThing } from "./fixtures/thing-file.js";

// What a loader reports of a file it refuses (file-hash.ts) is caught here, not sent.
const reports = vi.hoisted(() => ({
  reportFailure: vi.fn<(kind: string, tags?: Readonly<Record<string, string | number | undefined>>, each?: string) => void>(),
}));
vi.mock("../../../observability/failure-reports.js", () => reports);

const SALOON: SurveyedRoomEntry = { slug: "saloon", base: "/rooms/saloon/survey-2026-07-11", revision: 1 };
const FIXTURE_TEXT = readFileSync(path.resolve("src/components/surveyed-room/__tests__/fixtures/saloon-survey.fixture.json"), "utf-8");

interface RawSaloon {
  schemaVersion: number;
  slug: string;
  revision: number;
  room: { venue: string; [key: string]: unknown };
  walls: { id: string; reliefId: string; length: number; height: number }[];
  ceiling: { extent: { x: [number, number]; z: [number, number] }; relief?: { file: string; id: string } };
  things?: RawThing[];
  files: Record<string, { bytes: number; sha256: string }>;
}

/** The Saloon's walls as flat reliefs, one entry a wall, as its relief file would hold them. */
function saloonWalls(record: RawSaloon): ReliefEntrySource[] {
  return record.walls.map((wall) => flatWallEntry(wall.reliefId, wall.length, wall.height));
}

/** A file's entry in a record's `files` as the survey tools write it: its real size and its real SHA-256. */
function listed(file: ArrayBuffer): { bytes: number; sha256: string } {
  return { bytes: file.byteLength, sha256: createHash("sha256").update(new Uint8Array(file)).digest("hex") };
}

interface SaloonFiles {
  readonly record: RawSaloon;
  readonly walls: ArrayBuffer;
  readonly ceiling: ArrayBuffer;
}

/** The Saloon's three data files, the record listing the reliefs at their real sizes and SHA-256. */
function saloonFiles(change: (record: RawSaloon) => void = () => undefined, walls?: ArrayBuffer): SaloonFiles {
  const record = JSON.parse(FIXTURE_TEXT) as RawSaloon;
  const wallsFile = walls ?? encodeReliefFile(saloonWalls(record));
  const ceilingFile = encodeReliefFile([flatCeilingEntry("ceiling", record.ceiling.extent.x, record.ceiling.extent.z)]);
  record.files["walls-relief.bin"] = listed(wallsFile);
  record.files["ceiling-relief.bin"] = listed(ceilingFile);
  change(record);
  return { record, walls: wallsFile, ceiling: ceilingFile };
}

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type Answer = (init: RequestInit | undefined) => Response | Promise<Response>;

/** Answers each survey file by name; a file left out is a 404, as a static host answers. */
function serve(answers: Readonly<Record<string, Answer>>): Mock<FetchFn> {
  const fake = vi.fn<FetchFn>((input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const name = url.split("?")[0]?.split("/").pop() ?? "";
    const answer = answers[name];
    return Promise.resolve(answer === undefined ? new Response("not found", { status: 404 }) : answer(init));
  });
  vi.stubGlobal("fetch", fake);
  return fake;
}

const json = (value: unknown): Answer => () => new Response(JSON.stringify(value), { status: 200 });
const bytes = (buffer: ArrayBuffer): Answer => () => new Response(buffer.slice(0), { status: 200 });

function serveSaloon(files: SaloonFiles, overrides: Readonly<Record<string, Answer>> = {}): Mock<FetchFn> {
  return serve({ "survey.json": json(files.record), "walls-relief.bin": bytes(files.walls), "ceiling-relief.bin": bytes(files.ceiling), ...overrides });
}

interface SaloonWithThings {
  readonly files: SaloonFiles;
  /** The things' mesh files by name, each the size the record lists for it. */
  readonly meshes: ReadonlyMap<string, ArrayBuffer>;
}

/** The Saloon's files with the fixture's two things (a piano, then a counter) written into the record, and their meshes. */
function saloonWithThings(change: (record: RawSaloon) => void = () => undefined): SaloonWithThings {
  let meshes = new Map<string, ArrayBuffer>();
  const files = saloonFiles((record) => {
    meshes = addThings(record);
    change(record);
  });
  return { files, meshes };
}

/** Serves the Saloon with its things' meshes beside its reliefs; a mesh left out of `meshes` is a 404. */
function serveThings(saloon: SaloonWithThings, overrides: Readonly<Record<string, Answer>> = {}): Mock<FetchFn> {
  const meshes = Object.fromEntries([...saloon.meshes].map(([name, buffer]) => [name, bytes(buffer)]));
  return serveSaloon(saloon.files, { ...meshes, ...overrides });
}

/** One of the fixture's mesh files, whole. */
function meshFile(name: string): ArrayBuffer {
  const file = saloonWithThings().meshes.get(name);
  if (file === undefined) throw new Error(`the fixture has no ${name}`);
  return file;
}

/** The walls' relief as built with its first byte changed: the size the record lists, and no relief at all. */
function noRelief(): ArrayBuffer {
  const file = saloonFiles().walls.slice(0);
  const view = new Uint8Array(file);
  view[0] = (view[0] ?? 0) ^ 0xff;
  return file;
}

/** The failure a load ends in. */
async function failureOf(promise: Promise<unknown>): Promise<SurveyedRoomFailure> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SurveyedRoomLoadError) return error.failure;
    throw error;
  }
  throw new Error("the room loaded");
}

/** A request that waits for the test, and stops as fetch does when its signal aborts. */
function held(): { readonly answer: Answer; readonly release: (response: Response) => void; readonly signal: () => AbortSignal | null } {
  let release: (response: Response) => void = () => undefined;
  let seen: AbortSignal | null = null;
  const answer: Answer = (init) => new Promise<Response>((resolve, reject) => {
    release = resolve;
    seen = init?.signal ?? null;
    init?.signal?.addEventListener("abort", () => { reject(init.signal?.reason as Error); });
  });
  return { answer, release: (response) => { release(response); }, signal: () => seen };
}

// As in production, which is served over https: the page can work a SHA-256 out (file-hash.ts).
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  reports.reportFailure.mockClear();
});

describe("loading a surveyed room", () => {
  it("builds a file's URL at the entry's revision", () => {
    const third: SurveyedRoomEntry = { ...SALOON, revision: 3 };
    expect(surveyFileUrl(third, "survey.json")).toBe("/rooms/saloon/survey-2026-07-11/survey.json?r=3");
    expect(surveyFileUrl(third, "walls-4096.webp")).toBe("/rooms/saloon/survey-2026-07-11/walls-4096.webp?r=3");
  });

  it("reads the record and both reliefs at the entry's revision, and builds the room's surfaces", async () => {
    const files = saloonFiles();
    const fake = serveSaloon(files);
    const progress: SurveyedRoomProgress[] = [];
    const room = await loadSurveyedRoom(SALOON, undefined, (step) => { progress.push(step); });
    expect(fake.mock.calls.map((call) => call[0])).toEqual([
      "/rooms/saloon/survey-2026-07-11/survey.json?r=1",
      "/rooms/saloon/survey-2026-07-11/walls-relief.bin?r=1",
      "/rooms/saloon/survey-2026-07-11/ceiling-relief.bin?r=1",
    ]);
    // The record says how many files there are; before it, nobody knows.
    expect(progress).toEqual([{ settled: 1, expected: 3 }, { settled: 2, expected: 3 }, { settled: 3, expected: 3 }]);
    expect(room.entry).toBe(SALOON);
    expect(room.record.slug).toBe("saloon");
    expect(room.frame.walls).toHaveLength(12);
    expect(room.reliefs.walls?.size).toBe(12);
    expect(room.reliefs.ceiling?.id).toBe("ceiling");
    expect(room.geometry.walls.runs.map((run) => run.measured)).toEqual(Array.from({ length: 12 }, () => true));
    expect(room.geometry.ceiling.measured).toBe(true);
    expect(room.geometry.floor.indices).toHaveLength(30);
    // The record lists nothing that stands in the room.
    expect(room.things).toEqual([]);
  });

  it("loads a room without a ceiling relief from two files", async () => {
    const files = saloonFiles((record) => {
      delete record.ceiling.relief;
      delete record.files["ceiling-relief.bin"];
    });
    const fake = serveSaloon(files);
    const progress: SurveyedRoomProgress[] = [];
    const room = await loadSurveyedRoom(SALOON, undefined, (step) => { progress.push(step); });
    expect(fake).toHaveBeenCalledTimes(2);
    expect(progress).toEqual([{ settled: 1, expected: 2 }, { settled: 2, expected: 2 }]);
    expect(room.reliefs.ceiling).toBeNull();
    expect(room.geometry.ceiling.measured).toBe(false);
  });

  it("loads the Grand Hall's shipped relief through a record that lists its real size", async () => {
    const hall: SurveyedRoomEntry = { slug: "grand-hall", base: "/rooms/grand-hall/survey-2026-07-11", revision: 7 };
    serve({ "survey.json": json(grandHallRecordJson()), "walls-relief.bin": bytes(grandHallFile("walls-relief.bin")) });
    const room = await loadSurveyedRoom(hall);
    expect(room.geometry.walls.indices.length / 3).toBe(35185);
    expect(room.geometry.walls.runs.every((run) => run.measured)).toBe(true);
    expect(room.geometry.ceiling.measured).toBe(false);
  });

  it.each<[string, Answer, Partial<SurveyedRoomFailure>]>([
    ["the server refuses the record", () => new Response("gone", { status: 404 }), { reason: "http", status: 404 }],
    ["the record's request never completes", () => Promise.reject(new TypeError("Failed to fetch")), { reason: "network", status: null }],
    ["the record is a page, not JSON", () => new Response("<!doctype html><title>Venviewer</title>", { status: 200 }), { reason: "json" }],
    ["the record is another schema version", json({ ...saloonFiles().record, schemaVersion: 1 }), { reason: "schema" }],
    ["the record is another revision than was asked for", json({ ...saloonFiles().record, revision: 2 }), { reason: "revision" }],
    ["the record is of another room", json({ ...saloonFiles().record, slug: "reception-room" }), { reason: "room" }],
    ["the record is of another venue's room", json({ ...saloonFiles().record, room: { ...saloonFiles().record.room, venue: "another-venue" } }), { reason: "room" }],
  ])("fails, naming survey.json, when %s", async (_name, answer, expected) => {
    const fake = serveSaloon(saloonFiles(), { "survey.json": answer });
    const failure = await failureOf(loadSurveyedRoom(SALOON));
    expect(failure).toMatchObject({ file: "survey.json", url: "/rooms/saloon/survey-2026-07-11/survey.json?r=1", ...expected });
    expect(failure.detail.length).toBeGreaterThan(0);
    // Nothing else is asked for once the record cannot be used.
    expect(fake).toHaveBeenCalledTimes(1);
  });

  it("says which revision it wanted and which it found", async () => {
    serveSaloon(saloonFiles((record) => { record.revision = 2; }));
    const failure = await failureOf(loadSurveyedRoom(SALOON));
    expect(failure.detail).toBe("the record is revision 2 but revision 1 was asked for");
  });

  const insideOut = (): ArrayBuffer => {
    const entries = saloonWalls(saloonFiles().record);
    const [front, ...rest] = entries;
    if (front === undefined) throw new Error("no wall");
    return encodeReliefFile([{ ...front, indices: [0, 2, 1, 0, 3, 2] }, ...rest]);
  };
  /** The front wall's relief half a metre longer than its wall. */
  const overlong = (): ArrayBuffer => {
    const record = saloonFiles().record;
    const [front, ...rest] = record.walls;
    if (front === undefined) throw new Error("no wall");
    return encodeReliefFile([flatWallEntry(front.reliefId, front.length + 0.5, front.height), ...rest.map((wall) => flatWallEntry(wall.reliefId, wall.length, wall.height))]);
  };
  const withoutAWall = (): ArrayBuffer => encodeReliefFile(saloonWalls(saloonFiles().record).slice(0, 11));
  /** What a site serves where it has no such file: its own page, fifteen bytes of it. */
  const page = (): ArrayBuffer => Uint8Array.from(new TextEncoder().encode("<!doctype html>")).buffer;
  /** A room without a ceiling relief, its walls' reliefs stopping 0.3 m short of the height its flat ceiling is given. */
  const shortOfAFlatCeiling = (): SaloonFiles => saloonFiles(
    (record) => {
      delete record.ceiling.relief;
      delete record.files["ceiling-relief.bin"];
    },
    encodeReliefFile(saloonFiles().record.walls.map((wall) => flatWallEntry(wall.reliefId, wall.length, wall.height - 0.3))),
  );

  it.each<[string, () => SaloonFiles, Answer | null, Partial<SurveyedRoomFailure>, RegExp]>([
    ["the server refuses it", saloonFiles, () => new Response("gone", { status: 503 }), { reason: "http", status: 503 }, /HTTP 503/],
    ["its request never completes", saloonFiles, () => Promise.reject(new TypeError("Failed to fetch")), { reason: "network" }, /could not be fetched/],
    // Held to the record before it is read: a page in the relief's place is not the size listed, whatever a parser would say of it.
    [
      "a page is served in its place", saloonFiles, () => new Response(page(), { status: 200 }),
      { reason: "integrity" }, /^is 15 bytes but the record lists \d+: it is not the file this record was published with$/,
    ],
    [
      // What the record lists, by size and by SHA-256, and no relief at all: the parser's to tell.
      "the file the record lists is a page, not a relief", () => saloonFiles((record) => { record.files["walls-relief.bin"] = listed(page()); }),
      () => new Response(page(), { status: 200 }), { reason: "format" }, /not a relief file/,
    ],
    ["it leaves a wall out", () => saloonFiles(undefined, withoutAWall()), null, { reason: "format" }, /missing "fire-f-end"/],
    ["it is not the size the record lists", () => saloonFiles((record) => { record.files["walls-relief.bin"] = { bytes: 12, sha256: "0".repeat(64) }; }), null, { reason: "integrity" }, /but the record lists 12/],
    [
      // A relief of another build: every entry the record names, the listed size, and other bytes (here, a wall wound the other way).
      "it is another relief of the size the record lists", saloonFiles, () => new Response(insideOut(), { status: 200 }),
      { reason: "integrity" }, /^has the SHA-256 [0-9a-f]{64} but the record lists [0-9a-f]{64}: it is not the file this record was published with$/,
    ],
    [
      // The size the record lists and no relief at all: told by its SHA-256 before any parser reads it, as a page is by its size.
      "it is no relief, of the size the record lists", saloonFiles, () => new Response(noRelief(), { status: 200 }),
      { reason: "integrity" }, /^has the SHA-256 [0-9a-f]{64} but the record lists [0-9a-f]{64}: it is not the file this record was published with$/,
    ],
    ["a wall in it is wound inside out", () => saloonFiles(undefined, insideOut()), null, { reason: "geometry" }, /wall "front"'s relief is wound clockwise/],
    ["a wall in it reaches past its wall's end", () => saloonFiles(undefined, overlong()), null, { reason: "geometry" }, /wall "front"'s relief runs from 0.000 m to 7.508 m along the wall/],
    ["its walls stop short of a flat ceiling", shortOfAFlatCeiling, null, { reason: "geometry" }, /the flat ceiling stands at 5\.515 m but the walls rise to 5\.215 m, more than 5 mm apart/],
  ])("fails, naming the walls' relief, when %s", async (_name, files, answer, expected, detail) => {
    serveSaloon(files(), answer === null ? {} : { "walls-relief.bin": answer });
    const failure = await failureOf(loadSurveyedRoom(SALOON));
    expect(failure).toMatchObject({ file: "walls-relief.bin", url: "/rooms/saloon/survey-2026-07-11/walls-relief.bin?r=1", ...expected });
    expect(failure.detail).toMatch(detail);
  });

  it("fails, naming the ceiling's relief, when that is the file missing", async () => {
    serve({ "survey.json": json(saloonFiles().record), "walls-relief.bin": bytes(saloonFiles().walls) });
    const failure = await failureOf(loadSurveyedRoom(SALOON));
    expect(failure).toMatchObject({ file: "ceiling-relief.bin", reason: "http", status: 404 });
  });

  it("never draws a room flat because its relief failed: the load fails whole", async () => {
    serveSaloon(saloonFiles(), { "walls-relief.bin": () => new Response("gone", { status: 404 }) });
    await expect(loadSurveyedRoom(SALOON)).rejects.toBeInstanceOf(SurveyedRoomLoadError);
  });

  it("stops the other relief's request when one fails", async () => {
    const ceiling = held();
    serveSaloon(saloonFiles(), { "walls-relief.bin": () => new Response("gone", { status: 500 }), "ceiling-relief.bin": ceiling.answer });
    const failure = await failureOf(loadSurveyedRoom(SALOON));
    expect(failure).toMatchObject({ file: "walls-relief.bin", reason: "http", status: 500 });
    expect(ceiling.signal()?.aborted).toBe(true);
  });

  it("does not fetch for a signal already aborted", async () => {
    const fake = serveSaloon(saloonFiles());
    const controller = new AbortController();
    controller.abort();
    await expect(loadSurveyedRoom(SALOON, controller.signal)).rejects.toBe(controller.signal.reason);
    expect(fake).not.toHaveBeenCalled();
  });

  it("passes an abort through untouched, and stops the requests under way", async () => {
    const walls = held();
    serveSaloon(saloonFiles(), { "walls-relief.bin": walls.answer });
    const controller = new AbortController();
    const progress: SurveyedRoomProgress[] = [];
    const pending = loadSurveyedRoom(SALOON, controller.signal, (step) => { progress.push(step); });
    await waitFor(() => { expect(walls.signal()).not.toBeNull(); });
    controller.abort();
    const outcome = await pending.then(() => "loaded", (error: unknown) => error);
    expect(outcome).toBe(controller.signal.reason);
    expect(outcome).not.toBeInstanceOf(SurveyedRoomLoadError);
    expect(walls.signal()?.aborted).toBe(true);
    // Nothing is reported after the abort.
    const reported = progress.length;
    await Promise.resolve();
    expect(progress).toHaveLength(reported);
  });
});

describe("loading a surveyed room's things", () => {
  const FOLDER = "/rooms/saloon/survey-2026-07-11";

  it("reads each thing's mesh after the reliefs, counts it in, and hands the things over in the record's order", async () => {
    const fake = serveThings(saloonWithThings());
    const progress: SurveyedRoomProgress[] = [];
    const room = await loadSurveyedRoom(SALOON, undefined, (step) => { progress.push(step); });
    expect(fake.mock.calls.map((call) => call[0])).toEqual([
      `${FOLDER}/survey.json?r=1`,
      `${FOLDER}/walls-relief.bin?r=1`,
      `${FOLDER}/ceiling-relief.bin?r=1`,
      `${FOLDER}/thing-piano.bin?r=1`,
      `${FOLDER}/thing-counter.bin?r=1`,
    ]);
    // The record, two reliefs and a mesh a thing. The things' pictures are the renderer's to load, with the photographs.
    expect(progress).toEqual([1, 2, 3, 4, 5].map((settled) => ({ settled, expected: 5 })));
    expect(room.things.map((thing) => [thing.id, thing.name, thing.picture])).toEqual([
      ["piano", "Grand piano", "thing-piano.webp"],
      ["counter", "Counter", "thing-counter.webp"],
    ]);
    const [piano, counter] = room.things;
    if (piano === undefined || counter === undefined) throw new Error("the room has no things");
    expect(Array.from(piano.positions)).toEqual(Array.from(Float32Array.from(SALOON_PIANO.mesh.positions)));
    expect(Array.from(piano.uvs)).toEqual(SALOON_PIANO.mesh.uvs);
    expect(Array.from(piano.indices)).toEqual(SALOON_PIANO.mesh.indices);
    expect(Array.from(counter.positions)).toEqual(Array.from(Float32Array.from(SALOON_COUNTER.mesh.positions)));
    expect(Array.from(counter.indices)).toEqual(SALOON_COUNTER.mesh.indices);
    // The room itself is built as it is without them.
    expect(room.record.things).toHaveLength(2);
    expect(room.geometry.walls.runs).toHaveLength(12);
    expect(room.geometry.floor.indices).toHaveLength(30);
  });

  it("asks for nothing more of a room whose record lists an empty set of things", async () => {
    const fake = serveSaloon(saloonFiles((record) => { record.things = []; }));
    const progress: SurveyedRoomProgress[] = [];
    const room = await loadSurveyedRoom(SALOON, undefined, (step) => { progress.push(step); });
    expect(fake).toHaveBeenCalledTimes(3);
    expect(progress.at(-1)).toEqual({ settled: 3, expected: 3 });
    expect(room.things).toEqual([]);
  });

  /** The piano's mesh with its first vertex's x no longer a number: the same size, another file. */
  const spoiled = (): ArrayBuffer => {
    const file = meshFile("thing-piano.bin").slice(0);
    new DataView(file).setFloat32(16, Number.NaN, true);
    return file;
  };
  const zero = "0".repeat(64);

  it.each<[string, () => SaloonWithThings, Answer | null, Partial<SurveyedRoomFailure>, RegExp]>([
    ["the server does not have it", saloonWithThings, () => new Response("not found", { status: 404 }), { reason: "http", status: 404 }, /HTTP 404/],
    ["its request never completes", saloonWithThings, () => Promise.reject(new TypeError("Failed to fetch")), { reason: "network" }, /could not be fetched/],
    [
      "it was cut short on its way", saloonWithThings, () => new Response(meshFile("thing-piano.bin").slice(0, 100), { status: 200 }),
      { reason: "integrity" }, /is 100 bytes but the record lists 248/,
    ],
    [
      "a page is served in its place", saloonWithThings, () => new Response("<!doctype html>", { status: 200 }),
      { reason: "integrity" }, /is 15 bytes but the record lists 248: it is not the file this record was published with/,
    ],
    [
      "the record lists another size for it", () => saloonWithThings((record) => { record.files["thing-piano.bin"] = { bytes: 252, sha256: zero }; }), null,
      { reason: "integrity" }, /is 248 bytes but the record lists 252/,
    ],
    [
      // The size is the listed one, so it is the SHA-256 that tells it apart: a mesh of another build of the set.
      "it is another file of the size the record lists", saloonWithThings, () => new Response(spoiled(), { status: 200 }),
      { reason: "integrity" }, /^has the SHA-256 [0-9a-f]{64} but the record lists [0-9a-f]{64}: it is not the file this record was published with$/,
    ],
    [
      "the record lists another SHA-256 for it", () => saloonWithThings((record) => { record.files["thing-piano.bin"] = { bytes: 248, sha256: zero }; }), null,
      { reason: "integrity" }, /^has the SHA-256 [0-9a-f]{64} but the record lists 0{64}: /,
    ],
    [
      // What the record lists, by size and by SHA-256, and no mesh at all: the parser's to tell.
      "the file the record lists is no mesh", () => saloonWithThings((record) => { record.files["thing-piano.bin"] = listed(new ArrayBuffer(248)); }),
      () => new Response(new ArrayBuffer(248), { status: 200 }), { reason: "format" }, /not a thing mesh file/,
    ],
    [
      "a vertex of the file the record lists is not a number", () => saloonWithThings((record) => { record.files["thing-piano.bin"] = listed(spoiled()); }),
      () => new Response(spoiled(), { status: 200 }), { reason: "format" }, /vertex 0 has a position that is not finite/,
    ],
    [
      "it holds other counts than the record says",
      () => saloonWithThings((record) => {
        const piano = record.things?.[0];
        if (piano !== undefined) piano.vertices = 9;
      }),
      null, { reason: "format" }, /has a vertex count of 8 and a triangle count of 12, but the record says 9 and 12/,
    ],
    [
      // The piano's lid is 1 m up; the record says its box ends at 1.005 m.
      "its own box is 5 mm from the record's bounds on one axis",
      () => saloonWithThings((record) => {
        const piano = record.things?.[0];
        if (piano !== undefined) piano.bounds.max[1] = 1.005;
      }),
      null, { reason: "geometry" },
      /^thing "piano"'s mesh ends at 1\.0000 m along y where the record's bounds end at 1\.0050 m, 5\.00 mm apart: a thing's bounds are its mesh's own box, to within 1 mm/,
    ],
    [
      // Just past the millimetre: with the load below, at nine tenths of one, this holds the tolerance where it is.
      "its own box is 1.1 mm from the record's bounds on one axis",
      () => saloonWithThings((record) => {
        const piano = record.things?.[0];
        if (piano !== undefined) piano.bounds.max[1] = 1.0011;
      }),
      null, { reason: "geometry" },
      /^thing "piano"'s mesh ends at 1\.0000 m along y where the record's bounds end at 1\.0011 m, 1\.10 mm apart: /,
    ],
    [
      // The low end of an axis is held as the high end is: the piano stands on the floor, and here the record says 5 mm under it.
      "its own box is 5 mm from the record's bounds at the low end of an axis",
      () => saloonWithThings((record) => {
        const piano = record.things?.[0];
        if (piano !== undefined) piano.bounds.min[1] = -0.005;
      }),
      null, { reason: "geometry" },
      /^thing "piano"'s mesh starts at 0\.0000 m along y where the record's bounds start at -0\.0050 m, 5\.00 mm apart: /,
    ],
    [
      // A box of the piano's counts and so of its size, standing somewhere else, and listed by the record as the
      // piano's file: every check before the bounds passes it.
      "it is another mesh of the same counts, standing elsewhere",
      () => saloonWithThings((record) => { record.files["thing-piano.bin"] = listed(encodeThingFile(boxThing([0, 0, 0], [1, 1, 1]))); }),
      () => new Response(encodeThingFile(boxThing([0, 0, 0], [1, 1, 1])), { status: 200 }),
      { reason: "geometry" },
      /mesh starts at 0\.0000 m along x where the record's bounds start at 1\.2000 m, 1200\.00 mm apart, and ends at 1\.0000 m along x .* along z .* along z /,
    ],
  ])("fails, naming the thing's mesh, when %s", async (_name, saloon, answer, expected, detail) => {
    serveThings(saloon(), answer === null ? {} : { "thing-piano.bin": answer });
    const failure = await failureOf(loadSurveyedRoom(SALOON));
    expect(failure).toMatchObject({ file: "thing-piano.bin", url: `${FOLDER}/thing-piano.bin?r=1`, ...expected });
    expect(failure.detail).toMatch(detail);
  });

  it("reports a mesh or a relief it refuses, by its size or by its SHA-256, and no failure of another kind", async () => {
    // Not found; never arrived; the file the record lists, and no mesh: none of them is a refusal.
    serveThings(saloonWithThings(), { "thing-piano.bin": () => new Response("not found", { status: 404 }) });
    expect((await failureOf(loadSurveyedRoom(SALOON))).reason).toBe("http");
    serveThings(saloonWithThings(), { "thing-piano.bin": () => Promise.reject(new TypeError("Failed to fetch")) });
    expect((await failureOf(loadSurveyedRoom(SALOON))).reason).toBe("network");
    serveThings(
      saloonWithThings((record) => { record.files["thing-piano.bin"] = listed(new ArrayBuffer(248)); }),
      { "thing-piano.bin": () => new Response(new ArrayBuffer(248), { status: 200 }) },
    );
    expect((await failureOf(loadSurveyedRoom(SALOON))).reason).toBe("format");
    expect(reports.reportFailure).not.toHaveBeenCalled();

    // The piano's mesh cut short: its size. The same mesh with one number changed: its SHA-256.
    serveThings(saloonWithThings(), { "thing-piano.bin": () => new Response(meshFile("thing-piano.bin").slice(0, 100), { status: 200 }) });
    expect((await failureOf(loadSurveyedRoom(SALOON))).reason).toBe("integrity");
    serveThings(saloonWithThings(), { "thing-piano.bin": () => new Response(spoiled(), { status: 200 }) });
    expect((await failureOf(loadSurveyedRoom(SALOON))).reason).toBe("integrity");
    // A page served in the walls' relief's place: its size, told before any parser reads it. Then the relief as
    // built, where the record lists another SHA-256 for it.
    const relief = saloonFiles().walls;
    serveSaloon(saloonFiles(), { "walls-relief.bin": () => new Response("<!doctype html>", { status: 200 }) });
    expect((await failureOf(loadSurveyedRoom(SALOON))).reason).toBe("integrity");
    serveSaloon(saloonFiles((record) => { record.files["walls-relief.bin"] = { bytes: relief.byteLength, sha256: zero }; }));
    expect((await failureOf(loadSurveyedRoom(SALOON))).reason).toBe("integrity");
    // A file of the relief's size that is no relief at all: its SHA-256, told before any parser reads it too.
    serveSaloon(saloonFiles(), { "walls-relief.bin": () => new Response(noRelief(), { status: 200 }) });
    expect((await failureOf(loadSurveyedRoom(SALOON))).reason).toBe("integrity");

    const piano = `${FOLDER}/thing-piano.bin?r=1`;
    const walls = `${FOLDER}/walls-relief.bin?r=1`;
    expect(reports.reportFailure.mock.calls).toEqual([
      ["survey-file-refused", { file: "thing-piano.bin", reason: "size", found: 100, listed: 248, asked: piano }, piano],
      [
        "survey-file-refused",
        { file: "thing-piano.bin", reason: "hash", found: listed(spoiled()).sha256, listed: listed(meshFile("thing-piano.bin")).sha256, asked: piano },
        piano,
      ],
      ["survey-file-refused", { file: "walls-relief.bin", reason: "size", found: 15, listed: relief.byteLength, asked: walls }, walls],
      ["survey-file-refused", { file: "walls-relief.bin", reason: "hash", found: listed(relief).sha256, listed: zero, asked: walls }, walls],
      ["survey-file-refused", { file: "walls-relief.bin", reason: "hash", found: listed(noRelief()).sha256, listed: listed(relief).sha256, asked: walls }, walls],
    ]);
  });

  it("holds a file to its size alone where the page cannot work a SHA-256 out, and says what the parser finds", async () => {
    // No SubtleCrypto, as on a development server reached by another name over plain http (file-hash.ts).
    vi.stubGlobal("crypto", {});
    serveThings(saloonWithThings(), { "thing-piano.bin": () => new Response(spoiled(), { status: 200 }) });
    const failure = await failureOf(loadSurveyedRoom(SALOON));
    expect(failure).toMatchObject({ file: "thing-piano.bin", reason: "format" });
    expect(failure.detail).toMatch(/vertex 0 has a position that is not finite/);
    expect(reports.reportFailure).not.toHaveBeenCalled();
    // The size is held there all the same: the mesh cut short is refused as that, and reported.
    serveThings(saloonWithThings(), { "thing-piano.bin": () => new Response(meshFile("thing-piano.bin").slice(0, 100), { status: 200 }) });
    const short = await failureOf(loadSurveyedRoom(SALOON));
    expect(short).toMatchObject({ file: "thing-piano.bin", reason: "integrity" });
    expect(short.detail).toMatch(/is 100 bytes but the record lists 248/);
    expect(reports.reportFailure).toHaveBeenCalledTimes(1);
    expect(reports.reportFailure.mock.calls[0]?.[1]).toMatchObject({ file: "thing-piano.bin", reason: "size", found: 100, listed: 248 });
  });

  it("loads the room there", async () => {
    vi.stubGlobal("crypto", {});
    serveThings(saloonWithThings());
    const room = await loadSurveyedRoom(SALOON);
    expect(room.things.map((thing) => thing.id)).toEqual(["piano", "counter"]);
  });

  it("ends in the abort, not in a failure, when the load is stopped while a file's SHA-256 is being worked out", async () => {
    let asked = 0;
    let finish: (digest: ArrayBuffer) => void = () => undefined;
    const digest = vi.fn(() => {
      asked += 1;
      return new Promise<ArrayBuffer>((resolve) => { finish = resolve; });
    });
    vi.stubGlobal("crypto", { subtle: { digest } });
    serveThings(saloonWithThings());
    const controller = new AbortController();
    const pending = loadSurveyedRoom(SALOON, controller.signal);
    await waitFor(() => { expect(asked).toBeGreaterThan(0); });
    controller.abort();
    finish(new ArrayBuffer(32));
    const outcome = await pending.then(() => "loaded", (error: unknown) => error);
    expect(outcome).toBe(controller.signal.reason);
    expect(outcome).not.toBeInstanceOf(SurveyedRoomLoadError);
    // The hash that came back (thirty-two zero bytes) is not the file's: had the stop not been looked at first,
    // the file would have been refused, and reported.
    expect(reports.reportFailure).not.toHaveBeenCalled();
  });

  // A tenth of a millimetre is far more than writing a float32 as text moves it; nine tenths is still inside the
  // millimetre the two may differ by (the failure at 1.1 mm, above, is its other side).
  it.each([1.0001, 1.0009])("loads a thing whose mesh ends at 1 m where the record's bounds end at %f m", async (recorded) => {
    const saloon = saloonWithThings((record) => {
      const piano = record.things?.[0];
      if (piano !== undefined) piano.bounds.max[1] = recorded;
    });
    serveThings(saloon);
    const room = await loadSurveyedRoom(SALOON);
    expect(room.things.map((thing) => thing.id)).toEqual(["piano", "counter"]);
    expect(room.record.things?.[0]?.bounds.max).toEqual([3.4, recorded, -1.1]);
  });

  it("never draws a room without a thing whose mesh is missing: the load fails whole, and stops the files still on their way", async () => {
    const saloon = saloonWithThings();
    const walls = held();
    // The last thing's mesh is not on the server, which answers as a static host does.
    const meshes = new Map(saloon.meshes);
    meshes.delete("thing-counter.bin");
    serveThings({ files: saloon.files, meshes }, { "walls-relief.bin": walls.answer });
    const failure = await failureOf(loadSurveyedRoom(SALOON));
    expect(failure).toMatchObject({ file: "thing-counter.bin", url: `${FOLDER}/thing-counter.bin?r=1`, reason: "http", status: 404 });
    expect(walls.signal()?.aborted).toBe(true);
  });

  it("counts the things' meshes in on the hook's way to ready, and holds the room back until the last has come", async () => {
    const saloon = saloonWithThings();
    const counter = held();
    serveThings(saloon, { "thing-counter.bin": counter.answer });
    const { result } = renderHook(() => useSurveyedRoom(SALOON));
    await waitFor(() => { expect(result.current).toEqual({ status: "loading", settled: 4, expected: 5 }); });
    act(() => { counter.release(new Response(meshFile("thing-counter.bin"), { status: 200 })); });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    const state: SurveyedRoomState = result.current;
    if (state.status !== "ready") throw new Error("not ready");
    expect(state.room.things.map((thing) => thing.id)).toEqual(["piano", "counter"]);
  });
});

describe("useSurveyedRoom", () => {
  it("asks for nothing without an entry", () => {
    const fake = serveSaloon(saloonFiles());
    const { result } = renderHook(() => useSurveyedRoom(null));
    expect(result.current).toEqual({ status: "idle" });
    expect(fake).not.toHaveBeenCalled();
  });

  it("goes from loading, counting the files in, to ready", async () => {
    const files = saloonFiles();
    const record = held();
    const walls = held();
    const ceiling = held();
    serve({ "survey.json": record.answer, "walls-relief.bin": walls.answer, "ceiling-relief.bin": ceiling.answer });
    const { result } = renderHook(() => useSurveyedRoom(SALOON));
    expect(result.current).toEqual({ status: "loading", settled: 0, expected: null });
    act(() => { record.release(new Response(JSON.stringify(files.record), { status: 200 })); });
    await waitFor(() => { expect(result.current).toEqual({ status: "loading", settled: 1, expected: 3 }); });
    act(() => { ceiling.release(new Response(files.ceiling, { status: 200 })); });
    await waitFor(() => { expect(result.current).toEqual({ status: "loading", settled: 2, expected: 3 }); });
    act(() => { walls.release(new Response(files.walls, { status: 200 })); });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    const state: SurveyedRoomState = result.current;
    if (state.status !== "ready") throw new Error("not ready");
    expect(state.room.record.room.name).toBe("Saloon");
    expect(state.room.geometry.walls.runs).toHaveLength(12);
  });

  it("ends in a failed state that says which file and why", async () => {
    serveSaloon(saloonFiles(), { "walls-relief.bin": () => new Response("gone", { status: 404 }) });
    const { result } = renderHook(() => useSurveyedRoom(SALOON));
    await waitFor(() => { expect(result.current.status).toBe("failed"); });
    expect(result.current).toMatchObject({ status: "failed", failure: { file: "walls-relief.bin", reason: "http", status: 404 } });
  });

  it("keeps the room it has when handed an equal entry, and fetches nothing again", async () => {
    const fake = serveSaloon(saloonFiles());
    const { result, rerender } = renderHook(({ entry }: { entry: SurveyedRoomEntry }) => useSurveyedRoom(entry), { initialProps: { entry: SALOON } });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    const first = result.current;
    rerender({ entry: { ...SALOON } });
    expect(result.current).toBe(first);
    expect(fake).toHaveBeenCalledTimes(3);
  });

  it("drops the room before at once for another entry, and stops its load", async () => {
    const files = saloonFiles();
    const slowWalls = held();
    const fake = serveSaloon(files, { "walls-relief.bin": slowWalls.answer });
    const { result, rerender } = renderHook(({ entry }: { entry: SurveyedRoomEntry }) => useSurveyedRoom(entry), { initialProps: { entry: SALOON } });
    await waitFor(() => { expect(slowWalls.signal()).not.toBeNull(); });
    const firstSignal = slowWalls.signal();

    // The same folder republished at revision 2: a different entry.
    const republished = saloonFiles((record) => { record.revision = 2; });
    fake.mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const name = url.split("?")[0]?.split("/").pop() ?? "";
      const body = name === "survey.json" ? JSON.stringify(republished.record) : name === "walls-relief.bin" ? republished.walls : republished.ceiling;
      return Promise.resolve(new Response(body, { status: 200 }));
    });
    rerender({ entry: { ...SALOON, revision: 2 } });
    // In the very render the entry changes, the state is the new entry's.
    expect(result.current).toEqual({ status: "loading", settled: 0, expected: null });
    expect(firstSignal?.aborted).toBe(true);
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    const state: SurveyedRoomState = result.current;
    if (state.status !== "ready") throw new Error("not ready");
    expect(state.room.record.revision).toBe(2);
    expect(state.room.entry).toEqual({ ...SALOON, revision: 2 });
  });

  /** The hook under an entry and attempt a test can change, with the status of every render kept. */
  function renderLoad(initial: SurveyedRoomEntry | null) {
    const seen: SurveyedRoomState["status"][] = [];
    const initialProps: { entry: SurveyedRoomEntry | null; attempt?: number } = { entry: initial };
    const hook = renderHook(({ entry, attempt }: { entry: SurveyedRoomEntry | null; attempt?: number }) => {
      const state = useSurveyedRoom(entry, attempt);
      seen.push(state.status);
      return state;
    }, { initialProps });
    return { ...hook, seen };
  }

  it("lets a room go when its entry leaves, and loads it afresh when the entry returns", async () => {
    const fake = serveSaloon(saloonFiles());
    const { result, rerender, seen } = renderLoad(SALOON);
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    const first = result.current;
    rerender({ entry: null });
    expect(result.current).toEqual({ status: "idle" });
    seen.length = 0;
    rerender({ entry: SALOON });
    // In the very render the entry returns it is loading: the room from before is never shown again.
    expect(result.current).toEqual({ status: "loading", settled: 0, expected: null });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(seen.slice(0, seen.indexOf("ready"))).toEqual(seen.slice(0, seen.indexOf("ready")).map(() => "loading"));
    expect(result.current).not.toBe(first);
    expect(fake).toHaveBeenCalledTimes(6);
  });

  it("forgets a failure when its entry leaves, so the entry can load when it returns", async () => {
    const files = saloonFiles();
    const fake = serveSaloon(files, { "walls-relief.bin": () => new Response("gone", { status: 404 }) });
    const { result, rerender, seen } = renderLoad(SALOON);
    await waitFor(() => { expect(result.current.status).toBe("failed"); });
    rerender({ entry: null });
    expect(result.current).toEqual({ status: "idle" });
    fake.mockRestore();
    serveSaloon(files);
    seen.length = 0;
    rerender({ entry: SALOON });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(seen).not.toContain("failed");
  });

  it("loads the same entry again for a new attempt, which is how a failure is retried", async () => {
    const files = saloonFiles();
    const fake = serveSaloon(files, { "survey.json": () => new Response("busy", { status: 503 }) });
    const { result, rerender } = renderLoad(SALOON);
    await waitFor(() => { expect(result.current.status).toBe("failed"); });
    // The same entry and attempt: the failure stands and nothing is asked for again.
    rerender({ entry: { ...SALOON }, attempt: 0 });
    expect(result.current.status).toBe("failed");
    expect(fake).toHaveBeenCalledTimes(1);
    fake.mockRestore();
    serveSaloon(files);
    rerender({ entry: SALOON, attempt: 1 });
    expect(result.current).toEqual({ status: "loading", settled: 0, expected: null });
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
  });

  it("stops its load when it unmounts", async () => {
    const walls = held();
    serveSaloon(saloonFiles(), { "walls-relief.bin": walls.answer });
    const { unmount } = renderHook(() => useSurveyedRoom(SALOON));
    await waitFor(() => { expect(walls.signal()).not.toBeNull(); });
    expect(walls.signal()?.aborted).toBe(false);
    unmount();
    expect(walls.signal()?.aborted).toBe(true);
  });
});
