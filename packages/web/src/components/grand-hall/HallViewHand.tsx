// ---------------------------------------------------------------------------
// HallViewHand — a hand on the hall's view, watched from the room's opening
//
// Mounted for a planner screen that asked for the stage (hall-view-store
// `stage`) from the Grand Hall's opening, whether or not the stage can be held
// yet. HallStage itself is mounted only once the modelled hall is drawn
// (components/editor/PlannerScene.tsx): after a capture fails, that can be long
// after a hand took the camera (T-829). This watches the view for the stage:
//
//   - A person moving the camera ends the named view (hall-view-store
//     `activePreset`), as the stage's own hand does once it is there: the
//     camera moved while a hand was on the view (lib/view-hand.ts) or an arrow
//     key the rig pans with was down. A move no hand made, such as the rig's
//     recovery from a failed capture, leaves the view named. A walk, a glide,
//     a tour and the stage (while it holds the camera) answer for their own
//     moves.
//   - Whether a hand is on the view now (`hallViewHandOn`), for the stage to
//     ask as it is drawn: a press it never heard begin. As the last of the
//     hand leaves, a frame is asked for, in which the stage takes a Room view
//     the hand kept it from.
// ---------------------------------------------------------------------------

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Vector3 } from "three";
import { PAN_KEYS } from "../../lib/camera-rig.js";
import { watchViewHand } from "../../lib/view-hand.js";
import { useBookmarkStore } from "../../stores/bookmark-store.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { useHallViewStore } from "../../stores/hall-view-store.js";

/** Square metres: a camera that moved less than this between frames has not moved. */
const STILL_M2 = 1e-8;

/** For each canvas a HallViewHand watches, whether a hand is on its view at a time, ms on the performance clock. */
const hands = new WeakMap<HTMLElement, (now: number) => boolean>();

/** Whether a hand is on the view of `canvas` at `now` (ms, performance clock): none is known where nothing watches it. */
export function hallViewHandOn(canvas: HTMLElement, now: number): boolean {
  return hands.get(canvas)?.(now) ?? false;
}

export function HallViewHand(): null {
  const camera = useThree((state) => state.camera);
  const canvas = useThree((state) => state.gl.domElement);
  const invalidate = useThree((state) => state.invalidate);

  useEffect(() => {
    // The arrow keys the rig pans the camera with, held down.
    const keys = new Set<string>();
    const hand = watchViewHand(canvas, () => { if (keys.size === 0) invalidate(); });
    const on = (now: number): boolean => keys.size > 0 || hand.isOn(now);
    const leave = (): void => { if (!on(performance.now())) invalidate(); };
    const down = (event: KeyboardEvent): void => { if (PAN_KEYS.has(event.code)) keys.add(event.code); };
    const up = (event: KeyboardEvent): void => { if (keys.delete(event.code)) leave(); };
    // A key let go in another window is never heard to come up.
    const lost = (): void => {
      if (keys.size === 0) return;
      keys.clear();
      leave();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", lost);
    hands.set(canvas, on);
    return () => {
      if (hands.get(canvas) === on) hands.delete(canvas);
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", lost);
      hand.dispose();
    };
  }, [canvas, invalidate]);

  // Where the camera stood at the last frame (a pan moves it with what it looks at, a turn or a zoom moves it alone),
  // and whether something else had the camera then.
  const seen = useRef<{ readonly position: Vector3; owned: boolean } | null>(null);
  useFrame(() => {
    const hall = useHallViewStore.getState();
    const bookmarks = useBookmarkStore.getState();
    const owned = hall.stagePhase !== "off" || useCockpitStore.getState().walkMode
      || bookmarks.transition !== null || bookmarks.tour !== null;
    const last = seen.current;
    if (last === null) {
      seen.current = { position: camera.position.clone(), owned };
      return;
    }
    const moved = last.position.distanceToSquared(camera.position) > STILL_M2;
    // What had the camera answers for its moves to the frame it hands it back in: a glide's last step, the place a
    // walk hands back, are taken in the frame that first sees neither under way.
    const ownedSince = last.owned || owned;
    last.position.copy(camera.position);
    last.owned = owned;
    if (!moved || ownedSince || hall.activePreset === null) return;
    if (hallViewHandOn(canvas, performance.now())) hall.setActivePreset(null);
  });

  return null;
}
