import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_NORMALIZED_PHOTO_BYTES,
  MAX_RAW_PHOTO_BYTES,
  PORTRAIT_PX,
  DEFAULT_PAN_Y,
  computeSquareCrop,
  isSupportedRasterHeader,
  matchPhotoFilenames,
  normalizeGuestPhoto,
} from "../photo-normalize.js";

function bytesOf(values: readonly number[]): Uint8Array {
  return new Uint8Array(values);
}

/** Build a synthetic JPEG byte sequence with an embedded APP1 Exif GPS payload. */
function fakeJpegWithExif(): Uint8Array {
  const exifText = new TextEncoder().encode("Exif\0\0GPS:55.8591,-4.2489,iPhone 16 Pro");
  const out = new Uint8Array(20 + exifText.length);
  out.set([0xff, 0xd8, 0xff, 0xe1, 0x00, exifText.length + 2], 0);
  out.set(exifText, 6);
  out.set([0xff, 0xd9], 6 + exifText.length);
  return out;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("isSupportedRasterHeader", () => {
  it("accepts JPEG, PNG, WebP, GIF and AVIF/HEIC headers and refuses SVG/HTML/PDF", () => {
    expect(isSupportedRasterHeader(bytesOf([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(true);
    expect(isSupportedRasterHeader(bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))).toBe(true);
    expect(isSupportedRasterHeader(new TextEncoder().encode("RIFF1234WEBP"))).toBe(true);
    expect(isSupportedRasterHeader(new TextEncoder().encode("GIF89a123456"))).toBe(true);
    expect(isSupportedRasterHeader(bytesOf([0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]))).toBe(true);

    expect(isSupportedRasterHeader(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>"))).toBe(false);
    expect(isSupportedRasterHeader(new TextEncoder().encode("<html><body>bad</body></html>"))).toBe(false);
    expect(isSupportedRasterHeader(new TextEncoder().encode("%PDF-1.7\n1 0 obj"))).toBe(false);
    expect(isSupportedRasterHeader(bytesOf([0xff, 0xd8]))).toBe(false);
  });
});

describe("computeSquareCrop", () => {
  it("biases portrait photos toward the upper third by default so faces stay framed", () => {
    const portrait = computeSquareCrop(800, 1200);
    expect(portrait.size).toBe(800);
    expect(portrait.sx).toBe(0);
    expect(portrait.sy).toBe(100); // 25% of 400px excess

    const landscape = computeSquareCrop(1200, 800);
    expect(landscape.size).toBe(800);
    expect(landscape.sx).toBe(200); // centred horizontally
    expect(landscape.sy).toBe(0);
  });

  it("starts the vertical framing slider where the default crop is, for tall and zoomed wide photos alike", () => {
    expect(computeSquareCrop(800, 1200, { panY: DEFAULT_PAN_Y })).toEqual(computeSquareCrop(800, 1200));
    const zoomedWide = computeSquareCrop(1200, 800, { zoom: 2 });
    expect(zoomedWide.sy).toBe(100); // a quarter of the 400 px spare height
    expect(computeSquareCrop(1200, 800, { zoom: 2, panY: DEFAULT_PAN_Y })).toEqual(zoomedWide);
  });

  it("supports zoomed pan adjustments clamped safely within source bounds", () => {
    const zoomed = computeSquareCrop(1000, 1000, { zoom: 2, panX: 1, panY: -1 });
    expect(zoomed.size).toBe(500);
    expect(zoomed.sx).toBe(500);
    expect(zoomed.sy).toBe(0);
  });
});

describe("normalizeGuestPhoto", () => {
  it("refuses empty, oversized and non-image blobs with fixed reasons", async () => {
    expect(await normalizeGuestPhoto(new Blob([]))).toEqual({ ok: false, reason: "not-an-image" });
    expect(await normalizeGuestPhoto(new Blob(["<svg><script>alert(1)</script></svg>"], { type: "image/svg+xml" }))).toEqual({
      ok: false,
      reason: "not-an-image",
    });

    const giant = new Blob([new Uint8Array(1)], { type: "image/jpeg" });
    Object.defineProperty(giant, "size", { value: MAX_RAW_PHOTO_BYTES + 1 });
    expect(await normalizeGuestPhoto(giant)).toEqual({ ok: false, reason: "too-large" });
  });

  it("re-encodes through a 256x256 canvas, stripping all EXIF and GPS metadata", async () => {
    const drawImage = vi.fn();
    const clearRect = vi.fn();
    const close = vi.fn();
    const cleanWebp = new TextEncoder().encode("RIFF____WEBPVP8_clean-pixels-only");

    class MockOffscreenCanvas {
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
      }
      getContext(): unknown {
        return { imageSmoothingEnabled: false, imageSmoothingQuality: "low", clearRect, drawImage };
      }
      convertToBlob(): Promise<Blob> {
        return Promise.resolve(new Blob([cleanWebp], { type: "image/webp" }));
      }
    }

    vi.stubGlobal("OffscreenCanvas", MockOffscreenCanvas);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({ width: 900, height: 1200, close }),
    );

    const input = new Blob([fakeJpegWithExif().buffer as ArrayBuffer], { type: "image/jpeg" });
    const result = await normalizeGuestPhoto(input);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.photo.width).toBe(PORTRAIT_PX);
      expect(result.photo.height).toBe(PORTRAIT_PX);
      expect(result.photo.contentType).toBe("image/webp");
      expect(result.photo.bytes.byteLength).toBeLessThanOrEqual(MAX_NORMALIZED_PHOTO_BYTES);
      const outputText = new TextDecoder().decode(result.photo.bytes);
      expect(outputText).not.toContain("Exif");
      expect(outputText).not.toContain("GPS");
      expect(outputText).not.toContain("iPhone");
    }
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe("matchPhotoFilenames", () => {
  const guests = [
    { id: "g1", name: "Sarah Taylor" },
    { id: "g2", name: "Élodie Łukasik" },
    { id: "g3", name: "Alex Smith" },
    { id: "g4", name: "Alex Smith" },
    { id: "g5", name: "Fraser, Ailsa Jean" },
  ];

  it("matches exact token sets in either word order and refuses ambiguous names", () => {
    const files = [
      { name: "Sarah_Taylor.jpg" },
      { name: "lukasik-elodie-02.webp" },
      { name: "Ailsa Jean Fraser.png" },
      { name: "Alex_Smith.jpg" },
      { name: "IMG_4921.jpg" },
    ];

    const res = matchPhotoFilenames(files, guests);
    expect(res.matched.map((m) => [m.file.name, m.guestId])).toEqual([
      ["Sarah_Taylor.jpg", "g1"],
      ["lukasik-elodie-02.webp", "g2"],
      ["Ailsa Jean Fraser.png", "g5"],
    ]);
    expect(res.ambiguous.map((f) => f.name)).toEqual(["Alex_Smith.jpg"]);
    expect(res.unmatched.map((f) => f.name)).toEqual(["IMG_4921.jpg"]);
  });

  it("folds every letter that NFD keeps whole, so a plain file name finds its guest", () => {
    const folded = [
      { id: "f1", name: "Michał Wróbel" },
      { id: "f2", name: "Søren Brøndum" },
      { id: "f3", name: "Đorđe Đukić" },
      { id: "f4", name: "Guðrún Eðvaldsdóttir" },
      { id: "f5", name: "Jörg Strauß" },
      { id: "f6", name: "Æsa Lærke" },
      { id: "f7", name: "Chloé Œuvray" },
      { id: "f8", name: "Þóra Þorsteinsdóttir" },
      { id: "f9", name: "Ayşe Yılmaz" },
    ];
    const files = [
      { name: "Michal_Wrobel.jpg" },
      { name: "soren-brondum.jpg" },
      { name: "dorde_dukic.png" },
      { name: "Gudrun_Edvaldsdottir.webp" },
      { name: "jorg-strauss.jpg" },
      { name: "Aesa Laerke.jpg" },
      { name: "chloe-oeuvray.jpg" },
      { name: "Thora_Thorsteinsdottir.jpg" },
      { name: "ayse-yilmaz.jpg" },
    ];

    const res = matchPhotoFilenames(files, folded);
    expect(res.matched.map((m) => [m.file.name, m.guestId])).toEqual(
      files.map((file, index) => [file.name, `f${String(index + 1)}`]),
    );
    expect(res.ambiguous).toEqual([]);
    expect(res.unmatched).toEqual([]);
  });
});
