// ---------------------------------------------------------------------------
// HallViewHand — a hand on the hall's view, watched before the stage is drawn
//
// Handed to the scene by the HUD's room (planner-hud/HudRoom.tsx), whose code
// arrives before there is a canvas to touch, and mounted after the rig from
// the room's first frame while the screen asks for the stage (hall-view-store
// `stage`), whether or not the stage can be held yet, and however late the
// HUD's scene code (with the stage in it) arrives; absent during a frozen
// layout preview and the Grand Assembly, which have the camera. HallStage
// itself is mounted only once the modelled hall is drawn and that code is in
// (components/editor/PlannerScene.tsx): after a capture fails, that can be
// long after a hand took the camera (T-829). This watches the view for the
// stage:
//
//   - A person moving the camera ends the named view (hall-view-store
//     `activePreset`), as the stage's own hand does once it is there: the
//     camera moved while a hand was on the view (lib/view-hand.ts), or since
//     the last frame (a press that can move the camera, a wheel or the
//     camera's gesture between two frames, as while the canvas draws nothing),
//     or while an arrow key is held that went to the view as it went down
//     (`arrowHeldOnTheView`, lib/planner-keys.ts: not one a field, a slider or
//     a menu took, wherever focus is now). The rig pans on the arrows only in
//     its frames, so a held arrow is read at the frame. The first frame judges
//     against the camera as the watch found it, by a hand heard since then, so
//     a hand that moved the camera before any frame is judged too; one already
//     on as the watch mounted was never seen moving this camera, and what
//     moves it as the watch mounts (a frozen preview handing the live camera
//     back, the rig's opening) is no hand's. A move no hand made, such as the
//     rig's recovery from a failed capture, leaves the view named; so does a
//     move that lands exactly in the rig's Room view, where only the rig and
//     the views' director put the camera. A walk, a glide, a tour and the
//     stage (while it holds the camera) answer for their own moves, to the
//     frame in which they hand the camera back.
//   - A glide stopped short of where it was going (by a press, a tap or
//     Escape, which hand the camera back) ends the named view too.
//   - Whether a hand is on the view now (`hallViewHandOn`), for the stage to
//     ask as it is drawn: a press it never heard begin, or an arrow held. A
//     hand already on as a walk, a glide or a tour gave the camera back is
//     that owner's until it lifts (a look round in the walk), and counts
//     neither there nor for a move, as the rig's recovery counts none after a
//     walk: the orbit follows no gesture it did not see begin, and a move made
//     under that hand afterwards, such as the orbit drawing a tour's last pose
//     back within its limits, is no person's. An arrow held through the
//     hand-back still counts for a move: the rig pans on it, a person's move.
// ---------------------------------------------------------------------------

import { useLayoutEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Vector3, type Camera } from "three";
import { isCameraNavigationPointer } from "../../lib/camera-navigation-pointer.js";
import { arrowHeldOnTheView } from "../../lib/planner-keys.js";
import { watchViewHand } from "../../lib/view-hand.js";
import { useBookmarkStore } from "../../stores/bookmark-store.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { useHallViewStore } from "../../stores/hall-view-store.js";
import { HALL_VIEW_POSES } from "./HallViewDirector.js";

/** Square metres: a camera that moved less than this between frames has not moved. */
const STILL_M2 = 1e-8;
/** Metres within which a camera stands in the rig's Room view, on each axis of where it stands and what it looks at. */
const IN_ROOM_VIEW_M = 1e-3;

/** For each canvas a HallViewHand watches, whether a hand is on its view at a time, ms on the performance clock. */
const hands = new WeakMap<HTMLElement, (now: number) => boolean>();

/** Whether a hand is on the view of `canvas` at `now` (ms, performance clock): none is known where nothing watches it. */
export function hallViewHandOn(canvas: HTMLElement, now: number): boolean {
  return hands.get(canvas)?.(now) ?? false;
}

/** Whether the camera stands in the rig's Room view (HallViewDirector's `HALL_VIEW_POSES.room`), looking where it does. */
export function standsInRoomView(position: Vector3, target: Vector3): boolean {
  const [x, y, z] = HALL_VIEW_POSES.room.position;
  const [tx, ty, tz] = HALL_VIEW_POSES.room.target;
  return Math.abs(position.x - x) < IN_ROOM_VIEW_M && Math.abs(position.y - y) < IN_ROOM_VIEW_M
    && Math.abs(position.z - z) < IN_ROOM_VIEW_M && Math.abs(target.x - tx) < IN_ROOM_VIEW_M
    && Math.abs(target.y - ty) < IN_ROOM_VIEW_M && Math.abs(target.z - tz) < IN_ROOM_VIEW_M;
}

/** What the orbit looks at, where the scene's controls are an orbit. */
function aimOf(controls: unknown): Vector3 | null {
  if (typeof controls !== "object" || controls === null || !("target" in controls)) return null;
  return controls.target instanceof Vector3 ? controls.target : null;
}

/**
 * Where the camera stood when the watch last looked (a pan moves it with what it looks at, a turn or a zoom moves it
 * alone), whether something else had the camera then, and where a glide under way was taking it.
 */
interface Seen {
  readonly position: Vector3;
  owned: boolean;
  glideTo: Vector3 | null;
  /** Taken as the watch mounted, and not yet judged by a frame. */
  fresh: boolean;
}

/** Whether something other than a hand has the camera: the stage while it holds it, a walk, a glide or a tour. */
function ownerHasCamera(): boolean {
  const bookmarks = useBookmarkStore.getState();
  return useHallViewStore.getState().stagePhase !== "off" || useCockpitStore.getState().walkMode
    || bookmarks.transition !== null || bookmarks.tour !== null;
}

/** The camera as the watch finds it: `fresh` as it mounts. */
function seenNow(camera: Camera, fresh: boolean): Seen {
  const glide = useBookmarkStore.getState().transition;
  return { position: camera.position.clone(), owned: ownerHasCamera(), glideTo: glide === null ? null : new Vector3(...glide.toPosition), fresh };
}

export function HallViewHand(): null {
  const camera = useThree((state) => state.camera);
  const controls = useThree((state) => state.controls);
  const canvas = useThree((state) => state.gl.domElement);
  /** A hand was put on the view since the last frame: read and cleared by each frame. */
  const touched = useRef(false);
  /**
   * The hand on the view now was already on as a walk, a glide or a tour gave the camera back: it is that owner's
   * gesture (a look round in the walk), not a hand on the orbit's camera, as the rig's recovery counts a walk's (T-806).
   * Forgotten once the hand has gone.
   */
  const ownersHand = useRef(false);
  /** Whether any hand is on the view at a time, the owner's hand included. */
  const anyHand = useRef<(now: number) => boolean>(() => false);
  /** The camera at the last frame, or as the watch mounted. */
  const seen = useRef<Seen | null>(null);

  // The camera as the watch mounts, for its first frame to judge against: a hand put on and the camera moved under it
  // before that frame (none is drawn while the canvas compiles) are judged there, not taken as where the camera began.
  useLayoutEffect(() => { seen.current = seenNow(camera, true); }, [camera]);

  // Listening from the commit that mounts the watch with the canvas, in its layout phase: before the room's first
  // paint, so a press in the first frame the room shows is heard (a passive effect would run after that paint).
  useLayoutEffect(() => {
    const hand = watchViewHand(canvas, () => { if (!arrowHeldOnTheView()) ownersHand.current = false; });
    const any = (now: number): boolean => arrowHeldOnTheView() || hand.isOn(now);
    const on = (now: number): boolean => !ownersHand.current && any(now);
    anyHand.current = any;
    const touch = (): void => { touched.current = true; };
    // A press is kept for the next frame only where it can move the camera. One that selects is a hand on the view while
    // it is held; kept after it lifts, it would be blamed for a move no hand made, such as the rig's recovery.
    const press = (event: PointerEvent): void => { if (isCameraNavigationPointer(event)) touch(); };
    const ownerLeft = (): void => { if (any(performance.now())) ownersHand.current = true; };
    canvas.addEventListener("pointerdown", press);
    canvas.addEventListener("wheel", touch, { passive: true });
    const offCockpit = useCockpitStore.subscribe((state, previous) => {
      if (state.cameraInteractionActive && !previous.cameraInteractionActive) touch();
      if (previous.walkMode && !state.walkMode) ownerLeft();
    });
    const offBookmarks = useBookmarkStore.subscribe((state, previous) => {
      if ((previous.transition !== null && state.transition === null) || (previous.tour !== null && state.tour === null)) ownerLeft();
    });
    // A piece dragged in from the catalogue is a hand on the view while it is carried (lib/view-hand.ts), but moves no
    // camera: it is not kept for the next frame, as a press that selects is not.
    hands.set(canvas, on);
    return () => {
      if (hands.get(canvas) === on) hands.delete(canvas);
      canvas.removeEventListener("pointerdown", press);
      canvas.removeEventListener("wheel", touch);
      offCockpit();
      offBookmarks();
      hand.dispose();
      ownersHand.current = false;
    };
  }, [canvas]);

  useFrame(() => {
    const handSince = touched.current;
    touched.current = false;
    const now = performance.now();
    if (ownersHand.current && !anyHand.current(now)) ownersHand.current = false;
    const hall = useHallViewStore.getState();
    const glide = useBookmarkStore.getState().transition;
    const owned = ownerHasCamera();
    const last = seen.current;
    // Seen as the watch mounted; a frame before that (React runs the watch's layout work first) finds where it stands.
    if (last === null) {
      seen.current = seenNow(camera, false);
      return;
    }
    // The first frame since the mount counts only a hand heard since then (below).
    const fresh = last.fresh;
    last.fresh = false;
    const moved = last.position.distanceToSquared(camera.position) > STILL_M2;
    // What had the camera answers for its moves to the frame it hands it back in: a glide's last step, the place a
    // walk hands back, are taken in the frame that first sees neither under way.
    const ownedSince = last.owned || owned;
    last.position.copy(camera.position);
    last.owned = owned;
    const aim = aimOf(controls);
    // Only the rig (opening the room) and the views' director put the camera exactly in the Room view.
    const inRoomView = aim !== null && standsInRoomView(camera.position, aim);
    // A glide lands exactly where it was going. One that stopped short of it was stopped by a press, a tap or Escape,
    // which hand the camera to the person: what it was going to is no longer the view. The stage settles a glide that
    // lands on it; anything else that has the camera is waited out.
    if (glide !== null) {
      last.glideTo = (last.glideTo ?? new Vector3()).set(...glide.toPosition);
    } else if (hall.stagePhase === "held") {
      last.glideTo = null;
    } else if (last.glideTo !== null && !owned) {
      const cutShort = last.glideTo.distanceTo(camera.position) > IN_ROOM_VIEW_M && !inRoomView;
      last.glideTo = null;
      if (cutShort && hall.activePreset !== null) {
        hall.setActivePreset(null);
        return;
      }
    }
    if (!moved || ownedSince || hall.activePreset === null || inRoomView) return;
    // A hand that is no owner's, or an arrow held, an owner's too. Once the camera is handed back, an owner's pointer
    // moves nothing (the orbit follows no gesture it did not see begin), and what moves the camera under it, such as the
    // orbit drawing a tour's last pose back within its limits, is no person's; an arrow still held pans it. On the first
    // frame since the mount only a hand heard since then counts: one already on was never seen moving this camera.
    if (handSince || (!fresh && (hallViewHandOn(canvas, now) || arrowHeldOnTheView()))) hall.setActivePreset(null);
  });

  return null;
}
