// ---------------------------------------------------------------------------
// Loading a surveyed room: its record, its reliefs and its surfaces
//
// A room listed in the registry (room-registry.ts) is drawn from four kinds
// of file: survey.json, the walls' relief, where the record describes one the
// ceiling's, and a mesh for each thing the record says stands in the room
// (thing-mesh.ts). loadSurveyedRoom fetches them at the entry's revision,
// checks each against the record and builds the room's surfaces
// (room-geometry.ts); useSurveyedRoom does that for a component and holds the
// outcome as one state.
//
// Nothing here falls back. A room either loads whole or fails with the file
// and the reason, so a caller can say that the surveyed room could not be
// loaded and draw the room some other way knowingly:
//
//   network    the request never completed
//   http       the server refused it (the status is kept)
//   json       survey.json is not JSON (a dev server answers a missing file
//              with its page)
//   schema     survey.json is not a record this reader can use
//   room       the record is of another room than the entry names, or of a
//              venue that is not Trades Hall
//   revision   the record is another revision than the registry asks for, so
//              files kept by a browser could be paired with the wrong record
//   format     a relief file is not a GHR1 container, or holds other entries
//              than the record names; a thing's mesh is not a VTH1 file, or
//              not the mesh the record describes
//   integrity  a relief file, or a thing's mesh, is not the size the record
//              lists for it, or has not the SHA-256 it lists (held wherever
//              the page can work one out: file-hash.ts); the refusal is
//              also reported there, as no other failure here is
//   geometry   the surfaces cannot be built (a relief wound inside out, a flat
//              ceiling that does not stand at the walls' tops); or a thing's
//              mesh, read whole, does not stand where the record says: its
//              own box is not the record's `bounds`
//   unexpected anything else, kept with its message
//
// A thing is part of the room: a room whose piano cannot be read is not shown
// without its piano. Its mesh failing fails the load as a relief's does.
//
// A thing's `bounds` are the one thing the record says of where its mesh
// stands, so the mesh is held to them here (THING_BOUNDS_TOLERANCE). Nothing
// is drawn from them: a thing is drawn from its mesh alone.
//
// The photographs, and the things' pictures with them, are not loaded here:
// they belong to the renderer and its device (room-photos.ts), and a room is
// drawn in a plain tone until they arrive. An abort is passed through
// untouched and is never a failure.
// ---------------------------------------------------------------------------

import { useEffect, useState } from "react";
import { isTradesHallVenueSlug } from "../../hooks/use-trades-hall-venue.js";
import { reportRefusedFile, sha256Hex, type RefusedFile } from "./file-hash.js";
import { fetchSurveyRecord, SurveyLoadError, type SurveyLoadFailure } from "./load-survey.js";
import { assertReliefIds, parseReliefContainer, type ReliefMesh } from "./relief-container.js";
import { buildRoomFrame, type RoomFrame } from "./room-frame.js";
import {
  buildCeilingGeometry, buildFloorGeometry, buildWallsGeometry, holdCeilingToWalls, type RoomGeometry, type RoomReliefs,
} from "./room-geometry.js";
import type { SurveyedRoomEntry } from "./room-registry.js";
import type { SurveyRecord, SurveyThing } from "./survey-record.js";
import { parseThingMesh, type ThingMesh } from "./thing-mesh.js";

/** The record's file name in every survey folder. */
export const SURVEY_RECORD_FILE = "survey.json";

/** A survey file's URL, at the entry's revision. */
export function surveyFileUrl(entry: SurveyedRoomEntry, file: string): string {
  return `${entry.base}/${file}?r=${String(entry.revision)}`;
}

export type SurveyedRoomFailureReason = SurveyLoadFailure | "room" | "revision" | "format" | "integrity" | "geometry" | "unexpected";

/** Why a surveyed room could not be loaded. */
export interface SurveyedRoomFailure {
  /** The file that could not be used. */
  readonly file: string;
  readonly url: string;
  readonly reason: SurveyedRoomFailureReason;
  /** The HTTP status, for an "http" failure. */
  readonly status: number | null;
  /** What went wrong, for a log or a developer; not words for a planner. */
  readonly detail: string;
}

export class SurveyedRoomLoadError extends Error {
  readonly failure: SurveyedRoomFailure;

  constructor(failure: SurveyedRoomFailure, cause?: unknown) {
    super(`Surveyed room: ${failure.file} (${failure.reason}): ${failure.detail}`, cause === undefined ? undefined : { cause });
    this.name = "SurveyedRoomLoadError";
    this.failure = failure;
  }
}

/** A thing that stands in the room, its mesh read and checked: one more draw of SurveyedRoomModel's. */
export interface SurveyedRoomThing extends ThingMesh {
  /** The record's id for it, which no other thing of the room has. */
  readonly id: string;
  /** What a person calls it. */
  readonly name: string;
  /** The file of the room's folder that holds the picture its mesh wears. */
  readonly picture: string;
}

/** A surveyed room, loaded and checked: what SurveyedRoomModel draws. */
export interface SurveyedRoom {
  readonly entry: SurveyedRoomEntry;
  readonly record: SurveyRecord;
  readonly frame: RoomFrame;
  /** The measured reliefs as read from their files. */
  readonly reliefs: RoomReliefs;
  /** The room's surfaces as plain arrays, built from the record and the reliefs. */
  readonly geometry: RoomGeometry;
  /** What stands in the room, in the record's order; none for a room whose record lists nothing. */
  readonly things: readonly SurveyedRoomThing[];
}

/** How many of the room's data files have been read; `expected` is unknown until the record says. */
export interface SurveyedRoomProgress {
  readonly settled: number;
  readonly expected: number | null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function rethrowIfAborted(signal: AbortSignal, error: unknown): void {
  if (signal.aborted) throw error;
}

/** The bytes of one of the room's binary files (a relief, a thing's mesh), or a typed failure. */
async function fetchRoomFile(entry: SurveyedRoomEntry, file: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const url = surveyFileUrl(entry, file);
  const fail = (reason: SurveyedRoomFailureReason, detail: string, status: number | null, cause?: unknown): never => {
    throw new SurveyedRoomLoadError({ file, url, reason, status, detail }, cause);
  };
  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    rethrowIfAborted(signal, error);
    return fail("network", `could not be fetched from ${url}`, null, error);
  }
  if (!response.ok) return fail("http", `HTTP ${String(response.status)} from ${url}`, response.status);
  try {
    return await response.arrayBuffer();
  } catch (error) {
    rethrowIfAborted(signal, error);
    return fail("network", `could not be read from ${url}`, null, error);
  }
}

/**
 * Refuses a file that is not the one the record lists: an "integrity" failure
 * naming the file. Its size is held first, then its SHA-256 wherever this page
 * can work one out (file-hash.ts). A file of the listed size from another
 * build of the set (one a browser kept under the same revision) would
 * otherwise be read: a mesh of that build drawn in a picture of this one.
 * The refusal is reported as well as thrown (file-hash.ts): the served file
 * is not the recorded one, which is a deploy's fault or a cache's.
 */
async function holdToListed(entry: SurveyedRoomEntry, record: SurveyRecord, file: string, buffer: ArrayBuffer, signal: AbortSignal): Promise<void> {
  const listed = record.files[file];
  if (listed === undefined) return;
  const url = surveyFileUrl(entry, file);
  const refuse = (refused: Pick<RefusedFile, "reason" | "found" | "listed">, detail: string): never => {
    reportRefusedFile({ file, url, ...refused });
    throw new SurveyedRoomLoadError({ file, url, reason: "integrity", status: null, detail });
  };
  if (listed.bytes !== buffer.byteLength) {
    refuse(
      { reason: "size", found: buffer.byteLength, listed: listed.bytes },
      `is ${String(buffer.byteLength)} bytes but the record lists ${String(listed.bytes)}: it is not the file this record was published with`,
    );
  }
  const found = await sha256Hex(buffer);
  // Nothing stops a hash once it is being worked out: a load stopped meanwhile ends here.
  signal.throwIfAborted();
  if (found !== null && found !== listed.sha256) {
    refuse(
      { reason: "hash", found, listed: listed.sha256 },
      `has the SHA-256 ${found} but the record lists ${listed.sha256}: it is not the file this record was published with`,
    );
  }
}

/** A relief file read, held to what the record lists for it, and parsed. */
async function loadRelief(
  entry: SurveyedRoomEntry, record: SurveyRecord, file: string, ids: readonly string[], signal: AbortSignal,
): Promise<ReadonlyMap<string, ReliefMesh>> {
  const buffer = await fetchRoomFile(entry, file, signal);
  signal.throwIfAborted();
  // Held before it is read, as a thing's mesh is: a file that is not the published one is told as that, and
  // reported, whatever a parser would make of it (a relief of another build may well not parse).
  await holdToListed(entry, record, file, buffer, signal);
  let relief: Map<string, ReliefMesh>;
  try {
    relief = parseReliefContainer(buffer, { maxEntries: ids.length, label: file });
    assertReliefIds(relief, ids, file);
  } catch (error) {
    throw new SurveyedRoomLoadError({ file, url: surveyFileUrl(entry, file), reason: "format", status: null, detail: messageOf(error) }, error);
  }
  return relief;
}

/**
 * How far a thing's mesh's own box may stand from the record's `bounds`, at
 * either end of any axis, metres. The survey tools write `bounds` as the mesh
 * file's own box: the lowest and highest of the float32 positions this reader
 * reads back, as plain numbers. So the two are the same values and a sound
 * build needs no slack at all. A millimetre is far more than writing a number
 * as text can move one, and far less than a mesh that stands somewhere else
 * in the room differs by. It is a check of where the mesh stands and no more:
 * a mesh that fills the same box (the right one mirrored within it, another
 * of the same extent) passes it.
 */
export const THING_BOUNDS_TOLERANCE = 0.001;

const AXES = ["x", "y", "z"] as const;

/** The lowest and highest value of one axis (0 x, 1 y, 2 z) of a mesh's positions. */
function positionSpan(positions: Float32Array, axis: 0 | 1 | 2): readonly [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (let i = axis; i < positions.length; i += 3) {
    const value = positions[i] ?? 0;
    if (value < low) low = value;
    if (value > high) high = value;
  }
  return [low, high];
}

/**
 * Refuses a mesh whose own box is not the record's `bounds`: a "geometry"
 * failure naming the file, each axis the two differ on and by how much. Such
 * a mesh would be drawn somewhere the record does not say: it is in another
 * frame than the room's, or is not the mesh these bounds were taken from. The
 * mesh has parsed, so every position is finite and it has a vertex.
 */
function holdToRecordedBounds(entry: SurveyedRoomEntry, thing: SurveyThing, mesh: ThingMesh): void {
  const apart: string[] = [];
  for (const axis of [0, 1, 2] as const) {
    const [low, high] = positionSpan(mesh.positions, axis);
    const ends = [["starts", "start", low, thing.bounds.min[axis]], ["ends", "end", high, thing.bounds.max[axis]]] as const;
    for (const [meshVerb, boundsVerb, own, recorded] of ends) {
      const by = Math.abs(own - recorded);
      if (by <= THING_BOUNDS_TOLERANCE) continue;
      apart.push(`${meshVerb} at ${own.toFixed(4)} m along ${AXES[axis]} where the record's bounds ${boundsVerb} at ${recorded.toFixed(4)} m, ${(by * 1000).toFixed(2)} mm apart`);
    }
  }
  if (apart.length === 0) return;
  const file = thing.mesh;
  throw new SurveyedRoomLoadError({
    file, url: surveyFileUrl(entry, file), reason: "geometry", status: null,
    detail: `thing "${thing.id}"'s mesh ${apart.join(", and ")}: a thing's bounds are its mesh's own box, to within ${String(THING_BOUNDS_TOLERANCE * 1000)} mm, so this is not the mesh the record describes, or not in the room's frame`,
  });
}

/**
 * A thing's mesh read, held to the size and the SHA-256 the record lists,
 * parsed and held to the record's `bounds`. The size and the SHA-256 come
 * first: a file cut short on its way, a page served in a missing file's
 * place, or a mesh of another build of the set is told as not being the file
 * that was published, which is what is wrong with it, before anything is said
 * of what it holds. The bounds come last: they are asked of a mesh that is
 * whole and is the one the record counts.
 */
async function loadThing(entry: SurveyedRoomEntry, record: SurveyRecord, thing: SurveyThing, signal: AbortSignal): Promise<SurveyedRoomThing> {
  const file = thing.mesh;
  const buffer = await fetchRoomFile(entry, file, signal);
  signal.throwIfAborted();
  await holdToListed(entry, record, file, buffer, signal);
  let mesh: ThingMesh;
  try {
    mesh = parseThingMesh(buffer, { vertices: thing.vertices, triangles: thing.triangles, label: file });
  } catch (error) {
    throw new SurveyedRoomLoadError({ file, url: surveyFileUrl(entry, file), reason: "format", status: null, detail: messageOf(error) }, error);
  }
  holdToRecordedBounds(entry, thing, mesh);
  return { id: thing.id, name: thing.name, picture: thing.picture, positions: mesh.positions, uvs: mesh.uvs, indices: mesh.indices };
}

/** A failure nothing above foresaw, kept with its message so it is never silent. */
function unexpected(entry: SurveyedRoomEntry, error: unknown): SurveyedRoomFailure {
  return { file: SURVEY_RECORD_FILE, url: surveyFileUrl(entry, SURVEY_RECORD_FILE), reason: "unexpected", status: null, detail: messageOf(error) };
}

/** One surface built, or a "geometry" failure naming the file it was built from. */
function built<T>(entry: SurveyedRoomEntry, file: string, build: () => T): T {
  try {
    return build();
  } catch (error) {
    throw new SurveyedRoomLoadError({ file, url: surveyFileUrl(entry, file), reason: "geometry", status: null, detail: messageOf(error) }, error);
  }
}

async function load(entry: SurveyedRoomEntry, signal: AbortSignal, onProgress: (progress: SurveyedRoomProgress) => void): Promise<SurveyedRoom> {
  const recordUrl = surveyFileUrl(entry, SURVEY_RECORD_FILE);
  let record: SurveyRecord;
  try {
    record = await fetchSurveyRecord(recordUrl, signal);
  } catch (error) {
    if (!(error instanceof SurveyLoadError)) throw error;
    throw new SurveyedRoomLoadError({ file: SURVEY_RECORD_FILE, url: recordUrl, reason: error.reason, status: error.status, detail: error.message }, error);
  }
  // The folder must hold the room that was asked for, at Trades Hall: a registry entry pointed at
  // another room's survey would otherwise draw that room without complaint.
  if (record.slug !== entry.slug || !isTradesHallVenueSlug(record.room.venue)) {
    throw new SurveyedRoomLoadError({
      file: SURVEY_RECORD_FILE, url: recordUrl, reason: "room", status: null,
      detail: `the record is of "${record.slug}" at venue "${record.room.venue}", but Trades Hall's "${entry.slug}" was asked for`,
    });
  }
  if (record.revision !== entry.revision) {
    throw new SurveyedRoomLoadError({
      file: SURVEY_RECORD_FILE, url: recordUrl, reason: "revision", status: null,
      detail: `the record is revision ${String(record.revision)} but revision ${String(entry.revision)} was asked for`,
    });
  }
  const ceilingRelief = record.ceiling.relief;
  const listedThings = record.things ?? [];
  // The record itself, the walls' relief, the ceiling's where there is one, and a mesh a thing.
  const expected = (ceilingRelief === undefined ? 2 : 3) + listedThings.length;
  let settled = 1;
  onProgress({ settled, expected });
  const counted = async <T>(work: Promise<T>): Promise<T> => {
    const value = await work;
    settled += 1;
    if (!signal.aborted) onProgress({ settled, expected });
    return value;
  };
  const [walls, ceiling, things] = await Promise.all([
    counted(loadRelief(entry, record, record.relief.file, record.relief.order, signal)),
    ceilingRelief === undefined
      ? Promise.resolve(null)
      : counted(loadRelief(entry, record, ceilingRelief.file, [ceilingRelief.id], signal)).then((relief) => relief.get(ceilingRelief.id) ?? null),
    // In the record's order, whichever arrives first.
    Promise.all(listedThings.map((thing) => counted(loadThing(entry, record, thing, signal)))),
  ]);
  signal.throwIfAborted();
  const reliefs: RoomReliefs = { walls, ceiling };
  const frame = built(entry, SURVEY_RECORD_FILE, () => buildRoomFrame(record.room.outline));
  const geometry: RoomGeometry = {
    walls: built(entry, record.relief.file, () => buildWallsGeometry(record, frame, walls)),
    ceiling: built(entry, ceilingRelief?.file ?? SURVEY_RECORD_FILE, () => buildCeilingGeometry(record, frame, ceiling)),
    floor: built(entry, SURVEY_RECORD_FILE, () => buildFloorGeometry(record, frame)),
  };
  // A flat ceiling against the walls as measured. The record's own heights already agree
  // (survey-record.ts), so what disagrees here is the walls' relief.
  built(entry, record.relief.file, () => { holdCeilingToWalls(record, geometry.walls, geometry.ceiling); });
  return { entry, record, frame, reliefs, geometry, things };
}

/**
 * Loads a surveyed room. Rejects with a {@link SurveyedRoomLoadError} naming
 * the file and the reason, or with the abort's reason when `signal` aborts
 * (the requests still under way are then stopped). One file failing stops
 * the others.
 */
export async function loadSurveyedRoom(
  entry: SurveyedRoomEntry, signal?: AbortSignal, onProgress: (progress: SurveyedRoomProgress) => void = () => undefined,
): Promise<SurveyedRoom> {
  signal?.throwIfAborted();
  // The caller's abort, and this load's own on its first failure.
  const controller = new AbortController();
  const stop = (): void => { controller.abort(signal?.reason); };
  signal?.addEventListener("abort", stop, { once: true });
  try {
    return await load(entry, controller.signal, onProgress);
  } catch (error) {
    signal?.throwIfAborted();
    throw error instanceof SurveyedRoomLoadError ? error : new SurveyedRoomLoadError(unexpected(entry, error), error);
  } finally {
    signal?.removeEventListener("abort", stop);
    // Whatever is still being fetched (a sibling of the file that failed) is let go.
    controller.abort();
  }
}

export type SurveyedRoomState =
  /** No room was asked for. */
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly settled: number; readonly expected: number | null }
  | { readonly status: "ready"; readonly room: SurveyedRoom }
  /** The surveyed room could not be loaded; nothing of it is drawn. */
  | { readonly status: "failed"; readonly failure: SurveyedRoomFailure };

const IDLE: SurveyedRoomState = { status: "idle" };
const STARTING: SurveyedRoomState = { status: "loading", settled: 0, expected: null };

interface Held {
  /** The load the state belongs to: an entry and an attempt at it. */
  readonly key: string | null;
  readonly state: SurveyedRoomState;
}

const NOTHING_HELD: Held = { key: null, state: IDLE };

/**
 * The surveyed room for a registry entry (null: none asked for). A new entry,
 * by its folder and revision rather than its identity, stops the load under
 * way and starts its own; the state of the room before is never shown for it.
 *
 * Nothing is kept for an entry that has left: its room is let go, and should
 * the same entry come back it is loaded afresh, never shown first as it stood
 * before (a room mounted, unmounted and mounted again would fetch its
 * photographs and hold the frames to compile twice; a failure would flash).
 *
 * `attempt` loads the same entry again: a caller that offers another try
 * after a failure raises it by one.
 */
export function useSurveyedRoom(entry: SurveyedRoomEntry | null, attempt = 0): SurveyedRoomState {
  const slug = entry?.slug ?? null;
  const base = entry?.base ?? null;
  const revision = entry?.revision ?? null;
  const key = slug === null || base === null || revision === null ? null : `${slug}@${base}?r=${String(revision)}#${String(attempt)}`;
  const [held, setHeld] = useState<Held>(NOTHING_HELD);

  useEffect(() => {
    if (slug === null || base === null || revision === null || key === null) return undefined;
    const controller = new AbortController();
    const show = (state: SurveyedRoomState): void => {
      if (!controller.signal.aborted) setHeld({ key, state });
    };
    show(STARTING);
    const asked: SurveyedRoomEntry = { slug, base, revision };
    loadSurveyedRoom(asked, controller.signal, (progress) => { show({ status: "loading", ...progress }); }).then(
      (room) => { show({ status: "ready", room }); },
      // An abort is this effect's own, and `show` then keeps quiet; anything else is a failure to tell.
      (error: unknown) => { show({ status: "failed", failure: error instanceof SurveyedRoomLoadError ? error.failure : unexpected(asked, error) }); },
    );
    return () => {
      controller.abort();
      // The load has left (another entry, another attempt, or none): what was held for it goes with it.
      setHeld(NOTHING_HELD);
    };
  }, [base, key, revision, slug]);

  if (key === null) return IDLE;
  return held.key === key ? held.state : STARTING;
}
