import { useEffect } from "react";
import { useThree, useFrame } from "@react-three/fiber";
import { useVisibilityStore } from "../stores/visibility-store.js";

// ---------------------------------------------------------------------------
// R3F component — auto-wall selection based on camera angle
// ---------------------------------------------------------------------------

/**
 * Runs per-frame inside Canvas. Reads camera position and updates
 * the visibility store's wall opacity with smooth transitions.
 * Keeps rendering while opacity is still transitioning.
 */
export function AutoWallSelector(): null {
  const { invalidate } = useThree();
  const updateAutoWalls = useVisibilityStore((s) => s.updateAutoWalls);
  const wallOpacity = useVisibilityStore((s) => s.wallOpacity);

  useFrame(({ camera }, delta) => {
    const transitioning = updateAutoWalls(camera.position.x, camera.position.z, delta);
    if (transitioning) {
      invalidate(); // Keep rendering until opacity transition completes
    }
  });

  // Invalidate when wallOpacity changes (for demand mode — covers manual toggles)
  useEffect(() => {
    invalidate();
  }, [wallOpacity, invalidate]);

  return null;
}

/**
 * Invalidates the R3F frame when ceiling/dome toggles change.
 */
export function InvalidateOnToggle(): null {
  const { invalidate } = useThree();
  const ceiling = useVisibilityStore((s) => s.ceiling);
  const dome = useVisibilityStore((s) => s.dome);

  useEffect(() => {
    invalidate();
  }, [ceiling, dome, invalidate]);

  return null;
}
