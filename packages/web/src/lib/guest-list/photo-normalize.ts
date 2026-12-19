/**
 * Client-side guest portrait normalization and bulk filename matching.
 *
 * Every photo stays inside this browser:
 *  - Magic bytes are checked before decode (rejects SVG, HTML, scripts and PDFs).
 *  - Decoded through `createImageBitmap(..., { imageOrientation: "from-image" })`
 *    and re-encoded onto a 256x256 square canvas, stripping 100% of EXIF, GPS
 *    and device metadata while normalizing portrait orientation.
 *  - Output is compact WebP (fallback JPEG) under 40 KB (typically 8-18 KB).
 *  - No facial recognition, embeddings or automated face-to-name inference.
 *  - No error or refusal value ever carries a filename or a guest's text.
 */

import type { Guest } from "./model.js";

export const PORTRAIT_PX = 256;
export const MAX_RAW_PHOTO_BYTES = 15 * 1024 * 1024;
export const MAX_NORMALIZED_PHOTO_BYTES = 40 * 1024;

export type NormalizedPhotoType = "image/webp" | "image/jpeg";

export type PhotoRefusalReason = "too-large" | "not-an-image" | "decode-failed" | "encode-failed";

export interface NormalizedPhoto {
  readonly bytes: Uint8Array;
  readonly contentType: NormalizedPhotoType;
  readonly width: number;
  readonly height: number;
}

export type NormalizePhotoResult =
  | { readonly ok: true; readonly photo: NormalizedPhoto }
  | { readonly ok: false; readonly reason: PhotoRefusalReason };

export interface CropAdjust {
  /** Horizontal pan offset in [-1, 1]; 0 centres the crop. */
  readonly panX?: number;
  /** Vertical pan offset in [-1, 1]; 0 uses an upper-third portrait bias so foreheads stay framed. */
  readonly panY?: number;
  /** Zoom multiplier in [1, 2.5]; 1 fits the largest square. */
  readonly zoom?: number;
}

export interface CropRect {
  readonly sx: number;
  readonly sy: number;
  readonly size: number;
}

// ---------------------------------------------------------------------------
// Magic-byte sniffing (never trust filename extensions or MIME claims alone)
// ---------------------------------------------------------------------------

/** Recognised raster image magic signatures; SVG/HTML/PDF/unknown return false. */
export function isSupportedRasterHeader(header: Uint8Array): boolean {
  if (header.length < 12) return false;
  // JPEG: FF D8 FF
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    header[0] === 0x89
    && header[1] === 0x50
    && header[2] === 0x4e
    && header[3] === 0x47
    && header[4] === 0x0d
    && header[5] === 0x0a
    && header[6] === 0x1a
    && header[7] === 0x0a
  ) return true;
  // WebP: "RIFF" .... "WEBP"
  if (
    header[0] === 0x52 && header[1] === 0x49 && header[2] === 0x46 && header[3] === 0x46
    && header[8] === 0x57 && header[9] === 0x45 && header[10] === 0x42 && header[11] === 0x50
  ) return true;
  // GIF: "GIF87a" or "GIF89a"
  if (header[0] === 0x47 && header[1] === 0x49 && header[2] === 0x46 && header[3] === 0x38) return true;
  // AVIF / HEIC / HEIF ISO-BMFF container: .... "ftyp"
  if (header[4] === 0x66 && header[5] === 0x74 && header[6] === 0x79 && header[7] === 0x70) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Square portrait crop geometry
// ---------------------------------------------------------------------------

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Compute the source square crop for an image of `srcW x srcH`.
 * On portrait images (taller than wide), default vertical placement biases
 * toward the upper third (0.25 of excess height) so faces stay centred inside
 * circular medallions instead of clipping foreheads.
 */
/**
 * With no vertical framing chosen, a portrait keeps its upper part, where a face usually is: the
 * crop's anchor sits a quarter of the way down the spare height.
 */
const DEFAULT_ANCHOR_Y = 0.25;

/** The vertical framing slider's value for that default anchor (0.5 + panY * 0.5 = 0.25), so the slider starts where the crop is. */
export const DEFAULT_PAN_Y = -0.5;

export function computeSquareCrop(srcW: number, srcH: number, adjust: CropAdjust = {}): CropRect {
  const safeW = Math.max(1, srcW);
  const safeH = Math.max(1, srcH);
  const zoom = clamp(adjust.zoom ?? 1, 1, 2.5);
  const baseSide = Math.min(safeW, safeH);
  const size = Math.max(1, baseSide / zoom);

  const excessX = Math.max(0, safeW - size);
  const excessY = Math.max(0, safeH - size);

  const panX = clamp(adjust.panX ?? 0, -1, 1);
  const panY = clamp(adjust.panY ?? 0, -1, 1);

  const anchorX = 0.5 + panX * 0.5;
  const anchorY = adjust.panY === undefined ? DEFAULT_ANCHOR_Y : clamp(0.5 + panY * 0.5, 0, 1);

  return {
    sx: clamp(excessX * anchorX, 0, excessX),
    sy: clamp(excessY * anchorY, 0, excessY),
    size,
  };
}

// ---------------------------------------------------------------------------
// Canvas re-encoding (strips EXIF / GPS / camera metadata by pixel redraw)
// ---------------------------------------------------------------------------

async function encodeCanvas(
  canvas: OffscreenCanvas | HTMLCanvasElement,
  contentType: NormalizedPhotoType,
  quality: number,
): Promise<Blob | null> {
  try {
    if ("convertToBlob" in canvas) {
      return await canvas.convertToBlob({ type: contentType, quality });
    }
    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => { resolve(blob); }, contentType, quality);
    });
  } catch {
    return null;
  }
}

function makeSquareCanvas(size: number): OffscreenCanvas | HTMLCanvasElement | null {
  if (typeof OffscreenCanvas !== "undefined") {
    try {
      return new OffscreenCanvas(size, size);
    } catch {
      // Fall through to HTMLCanvasElement.
    }
  }
  if (typeof document !== "undefined") {
    const el = document.createElement("canvas");
    el.width = size;
    el.height = size;
    return el;
  }
  return null;
}

const QUALITY_LADDER = [0.82, 0.72, 0.6, 0.48] as const;

/**
 * Under every portrait: white, as the printed seat is. A picture with transparent parts is laid on
 * it, so the JPEG fallback (which has no alpha) never turns them black, and the monogram printed
 * under a portrait never shows through them.
 */
export const PORTRAIT_PAPER = "#ffffff";

async function encodeCompact(canvas: OffscreenCanvas | HTMLCanvasElement): Promise<NormalizedPhoto | null> {
  const types: readonly NormalizedPhotoType[] = ["image/webp", "image/jpeg"];
  for (const preferred of types) {
    for (const quality of QUALITY_LADDER) {
      const blob = await encodeCanvas(canvas, preferred, quality);
      if (blob === null || blob.size === 0) break;
      const actualType: NormalizedPhotoType = blob.type === "image/webp" ? "image/webp" : "image/jpeg";
      // If the browser fell back from webp to png (oversized) or unsupported type, try jpeg directly.
      if (preferred === "image/webp" && blob.type !== "image/webp") break;
      if (blob.size <= MAX_NORMALIZED_PHOTO_BYTES || quality === QUALITY_LADDER[QUALITY_LADDER.length - 1]) {
        const buffer = await blob.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        if (bytes.byteLength > 0 && bytes.byteLength <= MAX_NORMALIZED_PHOTO_BYTES) {
          return { bytes, contentType: actualType, width: PORTRAIT_PX, height: PORTRAIT_PX };
        }
      }
    }
  }
  return null;
}

/**
 * Decode, orient, square-crop and re-encode a raw image file to a compact
 * 256x256 portrait with all EXIF / GPS / camera metadata stripped.
 */
export async function normalizeGuestPhoto(
  input: Blob,
  adjust: CropAdjust = {},
): Promise<NormalizePhotoResult> {
  if (input.size <= 0) return { ok: false, reason: "not-an-image" };
  if (input.size > MAX_RAW_PHOTO_BYTES) return { ok: false, reason: "too-large" };

  let header: Uint8Array;
  try {
    header = new Uint8Array(await input.slice(0, 16).arrayBuffer());
  } catch {
    return { ok: false, reason: "decode-failed" };
  }
  if (!isSupportedRasterHeader(header)) return { ok: false, reason: "not-an-image" };

  if (typeof createImageBitmap !== "function") return { ok: false, reason: "decode-failed" };

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(input, { imageOrientation: "from-image" });
  } catch {
    return { ok: false, reason: "decode-failed" };
  }

  try {
    const canvas = makeSquareCanvas(PORTRAIT_PX);
    if (canvas === null) return { ok: false, reason: "encode-failed" };
    const ctx = "convertToBlob" in canvas ? canvas.getContext("2d") : canvas.getContext("2d");
    if (ctx === null) return { ok: false, reason: "encode-failed" };

    const crop = computeSquareCrop(bitmap.width, bitmap.height, adjust);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = PORTRAIT_PAPER;
    ctx.fillRect(0, 0, PORTRAIT_PX, PORTRAIT_PX);
    ctx.drawImage(bitmap, crop.sx, crop.sy, crop.size, crop.size, 0, 0, PORTRAIT_PX, PORTRAIT_PX);

    const encoded = await encodeCompact(canvas);
    if (encoded === null) return { ok: false, reason: "encode-failed" };
    return { ok: true, photo: encoded };
  } catch {
    return { ok: false, reason: "encode-failed" };
  } finally {
    bitmap.close();
  }
}

// ---------------------------------------------------------------------------
// Deterministic filename-to-guest matcher for bulk portrait drop
// ---------------------------------------------------------------------------

// Letters NFD does not split into a base letter and a mark. They are written as
// escapes because they are only matched in file names, never drawn, so they stay
// out of the slim site fonts (self-hosted-slim-fonts.test.ts).
const NON_DECOMPOSING_LATIN: Readonly<Record<string, string>> = {
  "\u0142": "l", // l with stroke
  "\u00f8": "o", // o with stroke
  "\u0111": "d", // d with stroke
  "\u00f0": "d", // eth
  "\u00df": "ss", // sharp s
  "\u00e6": "ae", // ae ligature
  "\u0153": "oe", // oe ligature
  "\u00fe": "th", // thorn
  "\u0131": "i", // dotless i
};

/** Fold accents, lowercase, strip file extension and punctuation into word tokens. */
function nameTokens(raw: string): readonly string[] {
  const folded = raw
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\u0142\u00f8\u0111\u00f0\u00df\u00e6\u0153\u00fe\u0131]/gu, (ch) => NON_DECOMPOSING_LATIN[ch] ?? ch);
  return folded
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 0 && !/^\d+$/.test(token));
}

function fileStemTokens(filename: string): readonly string[] {
  const withoutPath = filename.split(/[\\/]/).pop() ?? filename;
  const stem = withoutPath.replace(/\.[^.]+$/, "");
  return nameTokens(stem);
}

export interface BulkPhotoMatch<T extends { readonly name: string }> {
  readonly file: T;
  readonly guestId: string;
}

export interface BulkPhotoMatchResult<T extends { readonly name: string }> {
  readonly matched: readonly BulkPhotoMatch<T>[];
  readonly ambiguous: readonly T[];
  readonly unmatched: readonly T[];
}

/**
 * Deterministically match dropped portrait filenames against the guest list.
 * Matches only when a filename's word tokens uniquely identify one guest
 * (exact token set in either word order, e.g. "Sarah_Taylor.jpg" or
 * "Taylor-Sarah-2.webp" -> "Sarah Taylor"). Ambiguous files are never guessed.
 */
export function matchPhotoFilenames<T extends { readonly name: string }>(
  files: readonly T[],
  guests: readonly Pick<Guest, "id" | "name">[],
): BulkPhotoMatchResult<T> {
  const index = new Map<string, string[]>();
  for (const guest of guests) {
    const tokens = nameTokens(guest.name);
    if (tokens.length === 0) continue;
    const key = [...tokens].sort().join(" ");
    const list = index.get(key) ?? [];
    list.push(guest.id);
    index.set(key, list);
  }

  const matched: BulkPhotoMatch<T>[] = [];
  const ambiguous: T[] = [];
  const unmatched: T[] = [];
  const claimedGuests = new Set<string>();

  for (const file of files) {
    const tokens = fileStemTokens(file.name);
    if (tokens.length === 0) {
      unmatched.push(file);
      continue;
    }
    const key = [...tokens].sort().join(" ");
    const candidates = index.get(key);
    if (candidates === undefined || candidates.length === 0) {
      unmatched.push(file);
    } else if (candidates.length > 1 || claimedGuests.has(candidates[0] ?? "")) {
      ambiguous.push(file);
    } else {
      const guestId = candidates[0];
      if (guestId !== undefined) {
        claimedGuests.add(guestId);
        matched.push({ file, guestId });
      }
    }
  }

  return { matched, ambiguous, unmatched };
}
