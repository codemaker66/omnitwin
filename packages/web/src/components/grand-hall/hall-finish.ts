// ---------------------------------------------------------------------------
// The hall's finish for the device this canvas runs on
//
// The rules (what a phone, a tablet, a computer or a software rasteriser
// carries) live in hall-device-finish.ts, free of three.js, so the planner's
// route start chooses the same photographs before the canvas exists (T-685).
// This reads the software test from the canvas's own context; no probe
// context is created.
// ---------------------------------------------------------------------------

import { useMemo } from "react";
import { useThree } from "@react-three/fiber";
import { currentDeviceContext, deviceFormFactor } from "../../lib/device-tier.js";
import { getNativeRenderer, nativeRendererGpuString } from "../../lib/native-renderer.js";
import { hallFinish, isSoftwareRenderer, type HallFinish } from "./hall-device-finish.js";

export { FULL_HALL_FINISH, HALL_DETAIL_SLOTS, hallFinish, isSoftwareRenderer, type HallFinish } from "./hall-device-finish.js";

/** The finish for the device this canvas runs on. */
export function useHallFinish(): HallFinish {
  const gl = useThree((state) => state.gl);
  return useMemo(() => {
    const renderer = getNativeRenderer(gl);
    const gpu = renderer === null ? null : nativeRendererGpuString(renderer);
    return hallFinish(deviceFormFactor(currentDeviceContext()), isSoftwareRenderer(gpu));
  }, [gl]);
}
