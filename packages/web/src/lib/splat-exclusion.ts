import type { Matrix4 } from "three";

/** Hides captured splats a measured surface replaces (T-639: the floor slab
 * under the photographic floor). `matrix` maps a scene-frame splat centre to
 * (u, v, signed distance above the surface, 1); a splat is hidden when (u, v)
 * lies on the mask and the distance is within [-below, above]. */
export interface SplatExclusion {
  readonly matrix: Matrix4;
  readonly below: number;
  readonly above: number;
  readonly mask: { readonly width: number; readonly height: number; readonly data: Uint8Array };
}

/** The host's fixed mask grid; one R8 texture shared by every draw. */
export const EXCLUSION_MASK_WIDTH = 1024;
export const EXCLUSION_MASK_HEIGHT = 512;

export function resampleExclusionMask(mask: SplatExclusion["mask"], width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(mask.height - 1, Math.floor(((y + 0.5) * mask.height) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(mask.width - 1, Math.floor(((x + 0.5) * mask.width) / width));
      out[y * width + x] = mask.data[sy * mask.width + sx] ?? 0;
    }
  }
  return out;
}
