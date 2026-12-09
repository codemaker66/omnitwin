import { createHash, webcrypto } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { SpaceDimensions } from "@omnitwin/types";
import { PerspectiveCamera, Vector3 } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { scaleForRendering } from "../../../constants/scale.js";
import { computeBoundingBox, resolveRoomGeometry } from "../../../data/room-geometries.js";
import type { Vec3 } from "../room-frame.js";
import { surfaceBounds } from "../room-geometry.js";
import { OPENING_FRAME_MARGIN, OPENING_POSE_MIN_ASPECT, surveyedRoomChosenOpening, type RoomOpeningPose } from "../room-opening-view.js";
import { publicSurveyFolder, SURVEYED_ROOMS, type SurveyedRoomEntry } from "../room-registry.js";
import { parseSurveyRecord, type SurveyRecord } from "../survey-record.js";
import { loadSurveyedRoom } from "../use-surveyed-room.js";

// ---------------------------------------------------------------------------
// Every listed room's files, as the web will serve them
//
// An entry in the registry points the planner at a folder of the web's public
// files at a revision. The load refuses a record of another room or revision,
// but only on a device that has asked for surveyed rooms, and it never looks
// at the photographs or the detail tiles. So each entry is held to its folder
// here, before it ships: the folder is there; its survey.json is read by the
// web's own reader and is that room's, at that revision; every file the
// record lists (its own files, the detail tiles' index, and the tiles that
// index lists) is there with the bytes and hash recorded; and nothing else
// is. An entry cannot point at a missing, partial or mismatched set.
// ---------------------------------------------------------------------------

const PUBLIC = path.resolve("public");

/** What the record says of one file it lists. */
interface Listed {
  readonly bytes: number;
  readonly sha256: string;
}

const ListedSchema = z.object({ bytes: z.number().int().nonnegative(), sha256: z.string().regex(/^[0-9a-f]{64}$/) });
/** The record's detail block, which the web's reader leaves out: where the tiles' index is, and how many tiles it lists. */
const DetailSchema = z.object({
  detail: z.object({ folder: z.string().min(1), tiles: z.number().int().nonnegative(), index: ListedSchema.extend({ file: z.string().min(1) }) }).nullable(),
});
/** The detail tiles' index: each wall's tiles by column and row. */
const DetailIndexSchema = z.object({
  walls: z.record(z.string(), z.object({ tiles: z.array(ListedSchema.extend({ column: z.number().int().nonnegative(), row: z.number().int().nonnegative() })) })),
});

/** A listed survey's folder on disk. */
function folderOf(entry: SurveyedRoomEntry): string {
  return path.join(PUBLIC, ...entry.base.split("/").filter((segment) => segment !== ""));
}

/** Every file under `folder`, by its path from there with forward slashes. */
function filesUnder(folder: string): Map<string, Uint8Array> {
  const found = new Map<string, Uint8Array>();
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else found.set(path.relative(folder, full).split(path.sep).join("/"), readFileSync(full));
    }
  };
  walk(folder);
  return found;
}

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString("utf-8");

/** The record in `files`, read by the web's own reader, and its detail block; or why it cannot be read. */
function readRecord(files: ReadonlyMap<string, Uint8Array>): { readonly record: SurveyRecord; readonly raw: unknown } | string {
  const bytes = files.get("survey.json");
  if (bytes === undefined) return "survey.json: missing";
  try {
    const raw: unknown = JSON.parse(text(bytes));
    return { record: parseSurveyRecord(raw), raw };
  } catch (error) {
    return `survey.json: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** Every file the record lists, by its path in the folder: its own files, the detail tiles' index and the tiles. */
function listedFiles(record: SurveyRecord, raw: unknown, files: ReadonlyMap<string, Uint8Array>, faults: string[]): Map<string, Listed> {
  const listed = new Map<string, Listed>(Object.entries(record.files));
  const { detail } = DetailSchema.parse(raw);
  if (detail === null) return listed;
  const indexName = `${detail.folder}/${detail.index.file}`;
  listed.set(indexName, detail.index);
  const index = files.get(indexName);
  if (index === undefined) return listed;
  let tiles = 0;
  for (const [wall, grid] of Object.entries(DetailIndexSchema.parse(JSON.parse(text(index))).walls)) {
    // Named as the Grand Hall's reader names a tile (grand-hall/hall-detail.ts).
    for (const tile of grid.tiles) listed.set(`${detail.folder}/${wall}/${String(tile.column)}_${String(tile.row)}.webp`, tile);
    tiles += grid.tiles.length;
  }
  if (tiles !== detail.tiles) faults.push(`${indexName}: lists ${String(tiles)} tiles, the record ${String(detail.tiles)}`);
  return listed;
}

/** What is wrong with the set `files` holds for `entry`: nothing, for a set the entry may point at. */
function setFaults(entry: SurveyedRoomEntry, files: ReadonlyMap<string, Uint8Array>): string[] {
  const read = readRecord(files);
  if (typeof read === "string") return [read];
  const { record, raw } = read;
  const faults: string[] = [];
  if (record.slug !== entry.slug) faults.push(`survey.json: the record is of ${record.slug}, the entry of ${entry.slug}`);
  if (record.revision !== entry.revision) faults.push(`survey.json: the record is revision ${String(record.revision)}, the entry ${String(entry.revision)}`);
  const listed = listedFiles(record, raw, files, faults);
  for (const [name, want] of listed) {
    const bytes = files.get(name);
    if (bytes === undefined) {
      faults.push(`${name}: missing`);
      continue;
    }
    // The bytes on disk, as they are: a published set is byte-exact in git (.gitattributes), so a file whose
    // line ends a tool or a checkout has changed is another file, and is refused like any other change.
    if (bytes.byteLength !== want.bytes) faults.push(`${name}: ${String(bytes.byteLength)} bytes, the record's ${String(want.bytes)}`);
    else if (sha256(bytes) !== want.sha256) faults.push(`${name}: not the file the record lists (its SHA-256 differs)`);
  }
  for (const name of files.keys()) if (name !== "survey.json" && !listed.has(name)) faults.push(`${name}: not listed by the record`);
  return faults;
}

function listedRoom(slug: string): SurveyedRoomEntry {
  const entry = SURVEYED_ROOMS.get(slug);
  if (entry === undefined) throw new Error(`the ${slug} is not listed`);
  return entry;
}

describe("every listed room's files", () => {
  const entries = [...SURVEYED_ROOMS.values()];

  it("lists the Saloon", () => {
    expect(entries.map((entry) => entry.slug)).toContain("saloon");
  });

  it.each(entries.map((entry) => [entry.slug, entry] as const))("holds the %s's entry to a whole set of its own", (_slug, entry) => {
    // A plain folder of this site, as a staged one must be.
    expect(publicSurveyFolder(entry.base)).toBe(entry.base);
    expect(existsSync(path.join(folderOf(entry), "survey.json")), `${entry.base}/survey.json`).toBe(true);
    expect(setFaults(entry, filesUnder(folderOf(entry)))).toEqual([]);
  });
});

describe("what holds an entry to its files", () => {
  const saloon = listedRoom("saloon");
  const files = filesUnder(folderOf(saloon));
  /** The Saloon's set with one thing changed, in memory. */
  function altered(change: (set: Map<string, Uint8Array>) => void): Map<string, Uint8Array> {
    const set = new Map(files);
    change(set);
    return set;
  }
  function bytesOf(name: string): Uint8Array {
    const bytes = files.get(name);
    if (bytes === undefined) throw new Error(`the Saloon's set has no ${name}`);
    return bytes;
  }

  it("counts the Saloon's whole set: its record, its eight files, its three things' six, the tiles' index and 288 tiles", () => {
    expect(files.size).toBe(304);
  });

  it("refuses a folder without its record, a file missing, and a file the record does not list", () => {
    expect(setFaults(saloon, altered((set) => set.delete("survey.json")))).toEqual(["survey.json: missing"]);
    expect(setFaults(saloon, altered((set) => set.delete("detail/front/0_0.webp")))).toEqual(["detail/front/0_0.webp: missing"]);
    // Without its index the tiles are listed by nothing, so each of them is named as well.
    const withoutIndex = setFaults(saloon, altered((set) => set.delete("detail/index.json")));
    expect(withoutIndex[0]).toBe("detail/index.json: missing");
    expect(withoutIndex.slice(1).filter((fault) => /^detail\/[a-z-]+\/\d+_\d+\.webp: not listed by the record$/.test(fault))).toHaveLength(288);
    expect(withoutIndex).toHaveLength(289);
    expect(setFaults(saloon, altered((set) => set.set("walls-8192.webp", new Uint8Array(8))))).toEqual(["walls-8192.webp: not listed by the record"]);
  });

  it("refuses a partial file, and a changed one of the same size", () => {
    const atlas = bytesOf("walls-4096.webp");
    expect(setFaults(saloon, altered((set) => set.set("walls-4096.webp", atlas.slice(0, 1000)))))
      .toEqual([`walls-4096.webp: 1000 bytes, the record's ${String(atlas.byteLength)}`]);
    const floor = Uint8Array.from(bytesOf("floor-732.webp"));
    floor[floor.byteLength - 1] = 255 - (floor[floor.byteLength - 1] ?? 0);
    expect(setFaults(saloon, altered((set) => set.set("floor-732.webp", floor))))
      .toEqual(["floor-732.webp: not the file the record lists (its SHA-256 differs)"]);
  });

  it("refuses an entry of another revision or another room", () => {
    expect(setFaults({ ...saloon, revision: saloon.revision + 1 }, files))
      .toEqual([`survey.json: the record is revision ${String(saloon.revision)}, the entry ${String(saloon.revision + 1)}`]);
    expect(setFaults({ ...saloon, slug: "reception-room" }, files)).toEqual(["survey.json: the record is of saloon, the entry of reception-room"]);
  });

  it("refuses a listed JSON file whose line ends have been changed", () => {
    // The folder is byte-exact in git, so the index on disk is as published on every checkout, Windows' too.
    // Given CRLF line ends it still reads as JSON, and it is no longer the file the record lists.
    const published = bytesOf("detail/index.json");
    const index = text(published);
    expect(index).not.toContain("\r\n");
    const changed = Buffer.from(index.replace(/\n/g, "\r\n"), "utf-8");
    expect(changed.byteLength).toBeGreaterThan(published.byteLength);
    expect(setFaults(saloon, altered((set) => set.set("detail/index.json", changed))))
      .toEqual([`detail/index.json: ${String(changed.byteLength)} bytes, the record's ${String(published.byteLength)}`]);
  });
});

/** The size the planner works from for a room, as PlannerScene's own hook reads it from the room's data. */
function plannerDimensions(name: string): SpaceDimensions {
  const geometry = resolveRoomGeometry({ name, heightM: "5.4", floorPlanOutline: [] });
  if (geometry === null) throw new Error(`the planner has no ${name}`);
  const bounds = computeBoundingBox(geometry.wallPolygon);
  return scaleForRendering({ width: bounds.width, length: bounds.depth, height: geometry.ceilingHeight });
}

/** How far the furthest corner of the box lies from the frame's centre, as a share of its half-width or half-height, by three's own camera. */
function reach(pose: RoomOpeningPose, min: Vec3, max: Vec3, aspect: number): number {
  const camera = new PerspectiveCamera(55, aspect, 0.1, 200);
  camera.position.set(...pose.position);
  camera.lookAt(...pose.target);
  camera.updateMatrixWorld(true);
  let furthest = 0;
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) {
    const seen = new Vector3(x, y, z).project(camera);
    expect(seen.z).toBeLessThan(1);
    furthest = Math.max(furthest, Math.abs(seen.x), Math.abs(seen.y));
  }
  return furthest;
}

describe("the Saloon as listed, through the planner's own load", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("loads whole from its folder, and its chosen view holds the room as built", async () => {
    const saloon = listedRoom("saloon");
    // As in production, which is served over https: the page can work a SHA-256 out (file-hash.ts), so the load
    // holds each relief and each thing's mesh of the published set to the one its record lists. Counted below.
    const digest = vi.spyOn(webcrypto.subtle, "digest");
    vi.stubGlobal("crypto", webcrypto);
    // The web's server, standing in: a file of the folder, or nothing.
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const file = path.join(PUBLIC, ...(url.split("?")[0] ?? "").split("/").filter((segment) => segment !== ""));
      if (!existsSync(file)) return Promise.resolve(new Response("not found", { status: 404 }));
      return Promise.resolve(new Response(Uint8Array.from(readFileSync(file)).buffer, { status: 200 }));
    }));
    const room = await loadSurveyedRoom(saloon);
    expect(room.record.slug).toBe(saloon.slug);
    expect(room.record.revision).toBe(saloon.revision);
    // A SHA-256 was worked out for each relief and for each thing's mesh: none was held to its size alone.
    expect(digest).toHaveBeenCalledTimes((room.record.ceiling.relief === undefined ? 1 : 2) + (room.record.things ?? []).length);

    // What stands in the room came with it. Each thing's mesh file, as the survey tools wrote it, was read by
    // the planner's own reader and held by the load to the counts and the bounds its record gives; here it is
    // held to the room as well: nothing of it under the floor, and its lowest corner within 2 cm of the floor.
    const listed = room.record.things ?? [];
    expect(listed.map((thing) => thing.id)).toEqual(["piano", "counter", "loudspeaker"]);
    expect(room.things.map((thing) => [thing.id, thing.positions.length / 3, thing.indices.length / 3, thing.picture]))
      .toEqual(listed.map((thing) => [thing.id, thing.vertices, thing.triangles, thing.picture]));
    for (const thing of room.things) {
      let lowest = Infinity;
      for (let i = 1; i < thing.positions.length; i += 3) lowest = Math.min(lowest, thing.positions[i] ?? Infinity);
      expect(lowest, thing.id).toBeGreaterThanOrEqual(0);
      expect(lowest, thing.id).toBeLessThan(0.02);
    }

    const chosen = saloon.opening;
    if (chosen === undefined) throw new Error("the Saloon's entry names no opening view");
    const opening = surveyedRoomChosenOpening(room.geometry, chosen, plannerDimensions("Saloon"), 55);
    const { min, max } = surfaceBounds(room.geometry.walls, room.geometry.floor);
    // On the window it was chosen on (1536 by 704), the pose itself, and the room as built, its reliefs
    // included, in frame from there.
    expect(opening(1536 / 704)).toEqual(chosen);
    expect(reach(chosen, min, max, 1536 / 704)).toBeLessThanOrEqual(1 - OPENING_FRAME_MARGIN);
    // On the narrowest window the rig gives it, further back along the same line, the room still in frame.
    const narrow = opening(OPENING_POSE_MIN_ASPECT);
    expect(narrow).not.toEqual(chosen);
    expect(reach(narrow, min, max, OPENING_POSE_MIN_ASPECT)).toBeCloseTo(1 - OPENING_FRAME_MARGIN, 6);
  });
});
