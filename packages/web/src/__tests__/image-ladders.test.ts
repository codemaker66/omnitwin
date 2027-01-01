import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { imageSize, publicAsset } from "../test/image-header.js";

// ---------------------------------------------------------------------------
// Display copies written by scripts/build-image-ladders.mjs. Each directory's
// provenance.json names the exact source every copy was cut from and the
// error its encoding introduced; these checks hold the committed files to it.
// ---------------------------------------------------------------------------

interface LadderProvenance {
  readonly transformation: { readonly encoding: string };
  readonly images: readonly {
    readonly source: { readonly path: string; readonly width: number; readonly height: number; readonly bytes: number; readonly sha256: string };
    readonly crop?: { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
    readonly variants: readonly {
      readonly path: string;
      readonly width: number;
      readonly height: number;
      readonly bytes: number;
      readonly sha256: string;
      readonly psnrDb: number | null;
      readonly maxChannelError: number;
    }[];
  }[];
}

const NEAR_LOSSLESS = { encoding: /^WebP near-lossless /u, maxChannelError: 6, psnrDb: 45 };
// Colour is stored at half the size there, so a line's edge moves further in one channel than its brightness does.
const QUALITY_96 = { encoding: /^WebP quality 96, /u, maxChannelError: 17, psnrDb: 45 };
// A photograph seen across the whole screen: nearer to the resample than the WebP copies it stands in for, at two thirds of their weight.
const AVIF_65 = { encoding: /^AVIF quality 65, /u, maxChannelError: 72, psnrDb: 33 };

const LADDERS = [
  { path: "/trades-house-media/assets/crests/ladder/provenance.json", limits: NEAR_LOSSLESS },
  { path: "/trades-house-media/assets/ladder/provenance.json", limits: NEAR_LOSSLESS },
  { path: "/room-plans/cleaned/ladder/provenance.json", limits: QUALITY_96 },
  { path: "/images/venue/front-door/provenance.json", limits: AVIF_65 },
] as const;

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");
const ladder = (path: string): LadderProvenance => JSON.parse(publicAsset(path).toString("utf8")) as LadderProvenance;

describe("display-sized image copies", () => {
  it("are cut from the committed sources, at the recorded sizes, without upscaling", () => {
    for (const { path } of LADDERS) {
      for (const { source, crop, variants } of ladder(path).images) {
        const original = publicAsset(source.path);
        expect(sha256(original), source.path).toBe(source.sha256);
        expect(imageSize(original), source.path).toEqual({ width: source.width, height: source.height });
        const shown = crop ?? { left: 0, top: 0, width: source.width, height: source.height };
        expect(shown.left + shown.width, source.path).toBeLessThanOrEqual(source.width);
        expect(shown.top + shown.height, source.path).toBeLessThanOrEqual(source.height);
        for (const variant of variants) {
          const bytes = publicAsset(variant.path);
          expect(sha256(bytes), variant.path).toBe(variant.sha256);
          expect(bytes.length, variant.path).toBe(variant.bytes);
          expect(bytes.length, variant.path).toBeLessThan(original.length);
          expect(imageSize(bytes), variant.path).toEqual({ width: variant.width, height: variant.height });
          expect(variant.width, variant.path).toBeLessThanOrEqual(shown.width);
          expect(Math.abs(variant.height - (variant.width * shown.height) / shown.width), variant.path).toBeLessThanOrEqual(0.5);
        }
      }
    }
  });

  it("stay within their limits of the exact resample", () => {
    for (const { path, limits } of LADDERS) {
      const { transformation, images } = ladder(path);
      expect(transformation.encoding, path).toMatch(limits.encoding);
      for (const variant of images.flatMap((image) => image.variants)) {
        expect(variant.maxChannelError, variant.path).toBeLessThanOrEqual(limits.maxChannelError);
        expect(variant.psnrDb ?? Number.POSITIVE_INFINITY, variant.path).toBeGreaterThanOrEqual(limits.psnrDb);
      }
    }
  });
});
