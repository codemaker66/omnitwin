import { useEffect } from "react";
import { Plane, Vector3 } from "three";
import { useThree } from "@react-three/fiber";
import { useSectionStore } from "../stores/section-store.js";

/**
 * One clipping plane that cuts the room from the top down, letting users
 * peel back the ceiling to see inside. Materials that should be clipped
 * reference `sectionClipPlanes`; materials that should remain visible
 * (floor, grid) reference `noClipPlanes`.
 */
export const sectionClipPlanes: Plane[] = [
  new Plane(new Vector3(0, -1, 0), 7), // top — default to ceiling height
];

/** Empty array for materials that should never be clipped. */
export const noClipPlanes: Plane[] = [];

/**
 * Updates the shared clipping plane based on the section store's height.
 *
 * Clipping is per material (clippingPlanes), so floor, grid, and
 * guidelines are excluded from clipping.
 */
export function SectionPlane(): null {
  const { invalidate } = useThree();
  const height = useSectionStore((s) => s.height);

  useEffect(() => {
    const top = sectionClipPlanes[0];
    if (top === undefined) return;
    top.constant = height;
    invalidate();
  }, [height, invalidate]);

  return null;
}
