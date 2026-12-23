import { toRealWorld } from "../constants/scale.js";

// ---------------------------------------------------------------------------
// Measurement tool — pure functions
//
// The tape states a length and nothing else. It holds no threshold and no
// colour that passes or fails a gap: the product records no fire risk
// assessment, so it cannot say what width an exit or a gangway needs here.
// ---------------------------------------------------------------------------

/** A 3D point as a tuple. */
export type Point3 = readonly [number, number, number];

/**
 * Computes the Euclidean distance between two 3D points in render space,
 * then converts to real-world metres.
 *
 * X and Z axes are scaled by RENDER_SCALE (floor area inflation).
 * Y axis is NOT scaled (wall height stays at real-world value).
 * We un-scale each axis separately before computing the distance.
 */
export function computeRealDistance(a: Point3, b: Point3): number {
  const dx = toRealWorld(b[0] - a[0]); // X scaled
  const dy = b[1] - a[1];              // Y not scaled
  const dz = toRealWorld(b[2] - a[2]); // Z scaled
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Computes the raw render-space distance between two 3D points.
 * Used for positioning the label midpoint (no scale conversion needed).
 */
export function computeRenderDistance(a: Point3, b: Point3): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Formats a distance in metres for display.
 * Shows 2 decimal places (centimetre precision).
 */
export function formatDistance(metres: number): string {
  return `${metres.toFixed(2)}m`;
}

/**
 * Computes the midpoint between two 3D points (for label positioning).
 */
export function computeMidpoint(a: Point3, b: Point3): Point3 {
  return [
    (a[0] + b[0]) / 2,
    (a[1] + b[1]) / 2,
    (a[2] + b[2]) / 2,
  ];
}
