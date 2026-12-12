// ---------------------------------------------------------------------------
// SurveyedRoomModel — a surveyed room as a real-time room
//
// Draws a room loaded by use-surveyed-room.ts: its walls' measured relief,
// its ceiling and its floor, each wearing the scan's photograph of it as
// taken (room-materials.ts). Three draws: the walls, the ceiling, the floor.
// Every face looks into the room and only front faces are drawn; a wall the
// camera is behind, and the ceiling from above, are not drawn at all, relief
// included (room-visibility.ts), so a camera outside the room sees in past
// the walls nearest it with nothing of them left floating.
//
// What stands in the room and stays in it (the record's `things`: the
// Saloon's piano, its counter) is one more draw each, a mesh cut from the
// scan wearing its own picture, both sides drawn. A thing is inside the room,
// so the camera's side takes none of it away: it is drawn from wherever the
// camera stands, and like the room it is never selected.
//
// The surfaces and the things are there from the first frame, in a plain
// tone; the photographs, the things' pictures among them, follow in the
// background and are swapped in as each arrives (room-photos.ts).
// `onPhotoProgress` says how many this device loads and how many have arrived
// or failed, by name and with the reason: a caller shows that through the
// shared Activity component, can say when a photograph did not load, and
// keeps why for whoever looks into it.
//
// Everything on the GPU is made here and freed here: the geometries, the
// materials and the photographs go when the room, the photograph quality or
// the component does. Frames are drawn on demand: one is asked for when a
// photograph arrives or the grade changes.
//
// Version 1 leaves out, on purpose, what the Grand Hall's own model has: the
// walls' 2 mm detail, relighting by baked light, the cutaway's wall bodies
// and section lines, light fittings, doors, the sun and sky, and the walk.
// ---------------------------------------------------------------------------

import { useEffect, useLayoutEffect, useMemo, useRef, type ReactElement } from "react";
import { addAfterEffect, useFrame, useThree } from "@react-three/fiber";
import type { Group, Mesh } from "three";
import { useHallFinish } from "../grand-hall/hall-finish.js";
import { nativeFramePrecompile } from "../../lib/native-frame-composer.js";
import { requestNativePrecompile } from "../../lib/native-precompile.js";
import { getNativeRenderer } from "../../lib/native-renderer.js";
import { SELECTION_PICK_IGNORED } from "../../lib/raycast-gate.js";
import { createRoomBuffers } from "./room-buffers.js";
import { createRoomMaterials, disposeRoomMaterials, RoomGradeUniforms, type RoomGrade } from "./room-materials.js";
import { RoomPhotos, roomPhotoSources } from "./room-photos.js";
import { RoomSight } from "./room-sight.js";
import { roomPlanes } from "./room-visibility.js";
import type { SurveyedRoom } from "./use-surveyed-room.js";

/** The room itself is never selected, so a press does not test its triangles (lib/raycast-gate.ts). */
const ROOM_USER_DATA = { [SELECTION_PICK_IGNORED]: true };

/** A photograph that could not be used: its file, and why in its loader's own words (photo-loader.ts). */
export interface SurveyedRoomPhotoFailure {
  readonly file: string;
  /** For a log or a developer: not words for a planner. */
  readonly detail: string;
}

/** How a room's photographs stand, its things' pictures among them: counted as files, never estimated. */
export interface SurveyedRoomPhotoProgress {
  /** The photographs this device loads for the room: its surfaces', and one a thing that stands in it. */
  readonly expected: number;
  /** Those that have arrived or failed. */
  readonly settled: number;
  /** The files that failed; their surfaces, or their things, stay in the plain tone. */
  readonly failed: readonly string[];
  /** The same files with why each failed, in the order they did. */
  readonly failures: readonly SurveyedRoomPhotoFailure[];
}

export interface SurveyedRoomModelProps {
  readonly room: SurveyedRoom;
  /**
   * Which size of each photograph to load: 1 the largest, 0.5 the next size
   * down. By default the device's own (grand-hall/hall-finish.ts).
   */
  readonly photoQuality?: number;
  /** The room's grade (room-materials.ts); as photographed where left out. */
  readonly grade?: RoomGrade;
  /** Told at once how many photographs are expected, then as each arrives or fails. */
  readonly onPhotoProgress?: (progress: SurveyedRoomPhotoProgress) => void;
}

/** White, as a number: the tint of a room shown as photographed. */
const NO_TINT = 0xffffff;

export function SurveyedRoomModel({ room, photoQuality, grade, onPhotoProgress }: SurveyedRoomModelProps): ReactElement {
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  const deviceFinish = useHallFinish();
  const quality = photoQuality ?? deviceFinish.photoQuality;

  const buffers = useMemo(() => createRoomBuffers(room.geometry, room.things), [room]);
  useEffect(() => () => { buffers.dispose(); }, [buffers]);

  // The photographs belong to the room and the device's quality; the materials sample them.
  const photos = useMemo(() => new RoomPhotos(), [quality, room]);
  useEffect(() => () => { photos.dispose(); }, [photos]);
  const uniforms = useMemo(() => new RoomGradeUniforms(), []);
  const materials = useMemo(() => createRoomMaterials(photos, uniforms, room.things.map((thing) => thing.id)), [photos, room, uniforms]);
  useEffect(() => () => { disposeRoomMaterials(materials); }, [materials]);
  // Each thing with the geometry and the material made for it. Both lists are made from the room's
  // own, one entry a thing and in its order, so neither is ever short of one.
  const things = room.things.flatMap((thing, index) => {
    const geometry = buffers.things[index];
    const material = materials.things[index];
    return geometry === undefined || material === undefined ? [] : [{ id: thing.id, geometry, material }];
  });

  // Before the first frame, and whenever a value changes.
  const exposure = grade?.exposure ?? 1;
  const tint = grade?.tint ?? NO_TINT;
  const glow = grade?.glow ?? 1;
  useLayoutEffect(() => {
    uniforms.set({ exposure, tint, glow });
    invalidate();
  }, [exposure, glow, invalidate, tint, uniforms]);

  // The latest callback, without a change of callback fetching the photographs again.
  const report = useRef(onPhotoProgress);
  useLayoutEffect(() => { report.current = onPhotoProgress; });

  useEffect(() => {
    let live = true;
    const sources = roomPhotoSources(room.record, room.entry, quality);
    const failures: SurveyedRoomPhotoFailure[] = [];
    let settled = 0;
    const tell = (): void => {
      report.current?.({ expected: sources.length, settled, failed: failures.map((failure) => failure.file), failures: [...failures] });
    };
    tell();
    photos.load(sources, (source, loaded, why) => {
      if (!live) return;
      settled += 1;
      if (!loaded) failures.push({ file: source.file, detail: why ?? "it could not be loaded" });
      tell();
      invalidate();
    });
    return () => { live = false; };
  }, [invalidate, photos, quality, room]);

  const group = useRef<Group | null>(null);
  const ceilingMesh = useRef<Mesh | null>(null);

  // A wall the camera is behind, and the ceiling from above, are not drawn
  // (room-visibility.ts): decided each frame before it is drawn, and written
  // to the buffers only when the camera has changed sides.
  const sight = useMemo(() => {
    const ceilingHeight = room.record.ceiling.relief?.reference ?? room.record.room.ceilingHeight;
    return new RoomSight(roomPlanes(room.frame, ceilingHeight), buffers);
  }, [buffers, room]);
  useFrame(({ camera }) => {
    if (group.current === null) return;
    sight.update(camera, group.current);
    // A ceiling taken away is not drawn at all. Its empty draw range alone still had every pass that
    // draws the room bind a pipeline and issue an indexed draw of nothing (three r186 skips a draw
    // only for a count below zero), which WebGPU warns of. The range stays as it is, since three
    // raycasts a mesh whether or not it is visible. Set each frame from what the sight draws, so a
    // room that takes another's place never inherits a ceiling left hidden.
    if (ceilingMesh.current !== null) ceilingMesh.current.visible = sight.ceilingDrawn;
  });
  // A camera moved after the room's turn in a frame was drawn as from where
  // it had been: one more frame puts that right, whoever moved it and when.
  const get = useThree((state) => state.get);
  useEffect(() => addAfterEffect(() => {
    if (group.current !== null && sight.stale(get().camera, group.current)) invalidate();
  }), [get, invalidate, sight]);

  // The room's pipelines for the planner's scene pass, compiled before it
  // first draws them, as the Grand Hall's are (lib/native-precompile.ts,
  // F-01). Where the view draws plainly there is no pass to compile for.
  useLayoutEffect(() => {
    const renderer = getNativeRenderer(gl);
    if (renderer === null || group.current === null) return undefined;
    let live = true;
    // Read after the job is queued: the effect may have been torn down meanwhile.
    const stillMounted = (): boolean => live;
    void requestNativePrecompile(renderer, async (signal) => {
      if (!stillMounted() || signal.aborted) return;
      const scenePass = nativeFramePrecompile(renderer);
      if (scenePass !== null) await scenePass(signal);
    });
    return () => { live = false; };
  }, [buffers, gl, materials]);

  return (
    // dispose={null}: what is drawn here is freed by the effects above, once, not by the reconciler too.
    <group ref={group} name="surveyed-room" userData={ROOM_USER_DATA} dispose={null}>
      <mesh name="surveyed-room-walls" geometry={buffers.walls} material={materials.walls} frustumCulled={false} userData={ROOM_USER_DATA} />
      <mesh ref={ceilingMesh} name="surveyed-room-ceiling" geometry={buffers.ceiling} material={materials.ceiling} frustumCulled={false} userData={ROOM_USER_DATA} />
      <mesh name="surveyed-room-floor" geometry={buffers.floor} material={materials.floor} frustumCulled={false} userData={ROOM_USER_DATA} />
      {/* What stands in the room: always drawn, whichever walls the camera's side has taken away. */}
      {things.map((thing) => (
        <mesh key={thing.id} name={`surveyed-room-thing-${thing.id}`} geometry={thing.geometry} material={thing.material} frustumCulled={false} userData={ROOM_USER_DATA} />
      ))}
    </group>
  );
}
