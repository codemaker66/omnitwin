// ---------------------------------------------------------------------------
// The hall's photographs: wall atlas, floor, ceiling and dome
//
// Made by projecting the scan's 8K station panoramas onto the measured
// surfaces (tools/grand-hall-survey). They load in the background; until
// they arrive each surface shows a single texel of its average colour, so the
// room reads correctly from the first frame and simply sharpens. Materials
// sample them through texture nodes this class owns, so a loaded image is
// swapped in everywhere at once without rebuilding a material.
// ---------------------------------------------------------------------------

import {
  ClampToEdgeWrapping,
  DataTexture,
  ImageBitmapLoader,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  Texture,
  UnsignedByteType,
} from "three";
import { texture as textureNode } from "three/tsl";
import { takeHallSurveyFile } from "./hall-survey-early.js";
import { HALL_LOADED_PHOTOS, hallPhotoFiles, type HallPhotoKind } from "./hall-survey-files.js";

// The survey's file names and sizes live in hall-survey-files.ts, free of
// three.js, so the planner can start these very files before the hall exists
// (T-685); the hall's own modules keep finding them here.
export {
  HALL_LOADED_PHOTOS, HALL_PHOTO_BASE, HALL_PHOTO_COUNT, HALL_SURVEY_REVISION, hallPhotoFiles, hallSurveyUrl, type HallPhotoKind,
} from "./hall-survey-files.js";

/** How the loader is asked to decode each photograph. */
const PHOTO_DECODE: ImageBitmapOptions = { imageOrientation: "flipY", premultiplyAlpha: "none" };

/**
 * What three's ImageBitmapLoader (r186) passes to createImageBitmap for those
 * options: colour-space conversion off as well. A photograph the planner
 * downloaded early (hall-survey-early.ts) is decoded with exactly this, so it
 * matches a loaded one.
 */
export const HALL_PHOTO_BITMAP_OPTIONS: ImageBitmapOptions = { ...PHOTO_DECODE, colorSpaceConversion: "none" };

/** Average colour of each image (sRGB), shown until it loads. */
const PLACEHOLDER: Readonly<Record<HallPhotoKind, readonly [number, number, number]>> = {
  walls: [134, 117, 100],
  floor: [158, 138, 115],
  ceiling: [144, 113, 76],
  dome: [133, 106, 76],
};

function placeholder(rgb: readonly [number, number, number]): DataTexture {
  const created = new DataTexture(new Uint8Array([rgb[0], rgb[1], rgb[2], 255]), 1, 1, RGBAFormat, UnsignedByteType);
  created.colorSpace = SRGBColorSpace;
  // A DataTexture defaults to nearest filtering, which WebGPU's node builder
  // treats as unfilterable and binds without a sampler; the wall material's
  // biased sample then fails to compile. Linear keeps it a sampled texture.
  created.magFilter = LinearFilter;
  created.minFilter = LinearFilter;
  created.needsUpdate = true;
  return created;
}

/** A texture node sampling one photograph (typed as a vec4 sample). */
function photoNode(image: Texture, uv: Parameters<typeof textureNode>[1]) {
  return textureNode(image, uv);
}

type PhotoNode = ReturnType<typeof photoNode>;

export class HallPhotos {
  private readonly current: Record<HallPhotoKind, Texture>;
  private readonly placeholders: Texture[];
  private readonly nodes: Record<HallPhotoKind, PhotoNode[]> = { walls: [], floor: [], ceiling: [], dome: [] };
  private readonly loaded: Texture[] = [];
  private readonly bitmaps: ImageBitmap[] = [];
  private disposed = false;

  constructor() {
    const walls = placeholder(PLACEHOLDER.walls);
    const floor = placeholder(PLACEHOLDER.floor);
    const ceiling = placeholder(PLACEHOLDER.ceiling);
    const dome = placeholder(PLACEHOLDER.dome);
    this.current = { walls, floor, ceiling, dome };
    this.placeholders = [walls, floor, ceiling, dome];
  }

  /** A sampling node for one photograph at the given texture coordinates. */
  sample(kind: HallPhotoKind, uv: Parameters<typeof textureNode>[1]): PhotoNode {
    const node = photoNode(this.current[kind], uv);
    this.nodes[kind].push(node);
    return node;
  }

  /** Loads every photograph; `onSettled` runs as each arrives or fails. */
  load(quality: number, onSettled: (kind: HallPhotoKind, loaded: boolean) => void): void {
    const files = hallPhotoFiles(quality);
    // Decoded off the main thread: an image element is decoded on it at its
    // first upload, hundreds of milliseconds for the 4096 px walls, a stall
    // on a phone. The bitmap is flipped as it decodes, so either backend
    // uploads it unflipped and sees the same orientation.
    const loader = new ImageBitmapLoader().setOptions(PHOTO_DECODE);
    for (const kind of HALL_LOADED_PHOTOS) {
      const url = files[kind];
      const arrived = (bitmap: ImageBitmap): void => {
        if (this.disposed) { bitmap.close(); return; }
        this.show(kind, bitmap);
        onSettled(kind, true);
      };
      const fetchItself = (): void => {
        if (this.disposed) return;
        loader.load(url, arrived, undefined, () => {
          // A missing photograph leaves its surfaces in their average colour.
          if (!this.disposed) onSettled(kind, false);
        });
      };
      // The planner may have started this very file as its route matched
      // (T-685); one that failed there is fetched here once more.
      const early = takeHallSurveyFile(url);
      if (early === null) fetchItself();
      else void early.then((blob) => createImageBitmap(blob, HALL_PHOTO_BITMAP_OPTIONS)).then(arrived, fetchItself);
    }
  }

  private show(kind: Exclude<HallPhotoKind, "floor">, bitmap: ImageBitmap): void {
    this.bitmaps.push(bitmap);
    const image = new Texture(bitmap);
    image.flipY = false;
    image.colorSpace = SRGBColorSpace;
    image.wrapS = kind === "dome" ? RepeatWrapping : ClampToEdgeWrapping;
    image.wrapT = ClampToEdgeWrapping;
    image.magFilter = LinearFilter;
    image.minFilter = LinearMipmapLinearFilter;
    image.generateMipmaps = true;
    image.anisotropy = 8;
    image.needsUpdate = true;
    this.loaded.push(image);
    this.current[kind] = image;
    for (const node of this.nodes[kind]) node.value = image;
  }

  dispose(): void {
    this.disposed = true;
    for (const texture of [...this.placeholders, ...this.loaded]) texture.dispose();
    for (const bitmap of this.bitmaps) bitmap.close();
  }
}
