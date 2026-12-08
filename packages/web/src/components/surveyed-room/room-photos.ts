// ---------------------------------------------------------------------------
// A surveyed room's photographs: wall atlas, ceiling and floor
//
// Loaded as the Grand Hall's are (grand-hall/hall-photos.ts), but named by the
// room's record instead of by constants. They arrive in the background; until
// one does, its surface shows a single texel of a plain mid-grey, so the
// room has its shape from the first frame and then takes its photographs.
// Materials sample them through texture nodes this class owns, so a loaded
// image is swapped in everywhere at once without rebuilding a material, and
// the placeholder is made the way the image will be (filtered, sRGB), so the
// swap compiles nothing.
//
// The record lists each photograph at several sizes, largest first. A
// computer or a tablet takes the first; a phone or a software rasteriser the
// next size down, a quarter of the download and of the texture memory
// (grand-hall/hall-finish.ts decides which a device is).
//
// The record carries no average colours, so every placeholder is the same
// tone; a photograph that fails to load leaves its surface in it, and the
// caller is told, with the reason in the loader's own words (SurveyedRoomModel
// counts it as failed, never as loaded, and keeps why).
// So does one that is not the size, or has not the SHA-256, its record lists
// (photo-loader.ts): it is not the picture that record was published with,
// and is never decoded.
//
// A thing that stands in the room (survey-record.ts `things`) wears one
// picture, published at one size. It is one more photograph here: named by
// the record, decoded and uploaded exactly as the others, on a placeholder of
// its own until it arrives, and loaded, counted and let go in the same load.
// So whatever waits for a room's photographs waits for its things' too.
// ---------------------------------------------------------------------------

import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  SRGBColorSpace,
  Texture,
  UnsignedByteType,
} from "three";
import { texture as textureNode } from "three/tsl";
import { PhotographLoader } from "./photo-loader.js";
import type { SurveyedRoomEntry } from "./room-registry.js";
import type { SurveyRecord } from "./survey-record.js";
import { surveyFileUrl } from "./use-surveyed-room.js";

export type RoomPhotoKind = "walls" | "ceiling" | "floor";

export const ROOM_PHOTO_KINDS: readonly RoomPhotoKind[] = ["walls", "ceiling", "floor"];

/** The photograph of one of the room's surfaces, at the size this device takes. */
export interface RoomSurfacePhotoSource {
  readonly kind: RoomPhotoKind;
  readonly file: string;
  readonly url: string;
  /** The size the record lists for the file, in bytes (null where it lists none): the image fetched is held to it. */
  readonly bytes: number | null;
  /** The SHA-256 the record lists for the file (null where it lists none): the image fetched is held to it too. */
  readonly sha256: string | null;
}

/** The picture a thing that stands in the room wears. */
export interface RoomThingPhotoSource {
  readonly kind: "thing";
  /** The thing's id in the record. */
  readonly thing: string;
  readonly file: string;
  readonly url: string;
  /** The size the record lists for the file, in bytes (null where it lists none): the image fetched is held to it. */
  readonly bytes: number | null;
  /** The SHA-256 the record lists for the file (null where it lists none): the image fetched is held to it too. */
  readonly sha256: string | null;
}

/** One photograph to load for a room on this device. */
export type RoomPhotoSource = RoomSurfacePhotoSource | RoomThingPhotoSource;

/** At or above this photograph quality a device takes the largest image. */
export const FULL_PHOTO_QUALITY = 0.75;

/**
 * The image of a list (largest first) for a device's photograph quality: the
 * largest at full quality, otherwise the next size down where there is one.
 * Null for a surface that publishes no photograph.
 */
export function roomPhotoFile(files: readonly string[], quality: number): string | null {
  const [largest, next] = files;
  if (largest === undefined) return null;
  return quality >= FULL_PHOTO_QUALITY ? largest : next ?? largest;
}

/**
 * The photographs a room loads on a device, each at the entry's revision and
 * with the size and the SHA-256 the record lists for it: its surfaces' at the
 * size the device takes, then the picture of each thing that stands in it,
 * which is published at one size.
 */
export function roomPhotoSources(
  record: Pick<SurveyRecord, "atlas" | "ceiling" | "floor" | "things" | "files">, entry: SurveyedRoomEntry, quality: number,
): RoomPhotoSource[] {
  const lists: Readonly<Record<RoomPhotoKind, readonly string[]>> = {
    walls: record.atlas.files, ceiling: record.ceiling.files, floor: record.floor.files,
  };
  const listed = (file: string): { readonly bytes: number | null; readonly sha256: string | null } => {
    const entry = record.files[file];
    return { bytes: entry?.bytes ?? null, sha256: entry?.sha256 ?? null };
  };
  const surfaces = ROOM_PHOTO_KINDS.flatMap((kind): RoomPhotoSource[] => {
    const file = roomPhotoFile(lists[kind], quality);
    return file === null ? [] : [{ kind, file, url: surveyFileUrl(entry, file), ...listed(file) }];
  });
  const things = (record.things ?? []).map((thing): RoomPhotoSource => (
    { kind: "thing", thing: thing.id, file: thing.picture, url: surveyFileUrl(entry, thing.picture), ...listed(thing.picture) }
  ));
  return [...surfaces, ...things];
}

/** What every surface shows until its photograph arrives: a plain, warm mid-grey (sRGB). */
export const ROOM_PLACEHOLDER_TONE: readonly [number, number, number] = [132, 123, 112];

function placeholder(): DataTexture {
  const [r, g, b] = ROOM_PLACEHOLDER_TONE;
  // Opaque: in the wall atlas a lower alpha would mark glass.
  const created = new DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, RGBAFormat, UnsignedByteType);
  created.colorSpace = SRGBColorSpace;
  // A DataTexture defaults to nearest filtering, which WebGPU's node builder
  // treats as unfilterable and binds without a sampler; a material's biased
  // sample then fails to compile (hall-photos.ts). Linear keeps it a sampled
  // texture, bound as the photograph that replaces it will be.
  created.magFilter = LinearFilter;
  created.minFilter = LinearFilter;
  created.needsUpdate = true;
  return created;
}

/** A texture node sampling one photograph (typed as a vec4 sample). */
function photoNode(image: Texture, uv: Parameters<typeof textureNode>[1]) {
  return textureNode(image, uv);
}

export type RoomPhotoNode = ReturnType<typeof photoNode>;

/** One photograph's place: the plain tone it rests on, what it shows now, and the nodes sampling it. */
interface PhotoPlace {
  /** Shown until the photograph arrives, and again once it is let go. */
  readonly resting: Texture;
  current: Texture;
  readonly nodes: RoomPhotoNode[];
}

/** Where a thing's picture is kept: under a mark no surface's kind holds, so a thing may have any id. */
function thingPlace(id: string): string {
  return `thing:${id}`;
}

/** Where the photograph a source names is kept. */
function placeOf(source: RoomPhotoSource): string {
  return source.kind === "thing" ? thingPlace(source.thing) : source.kind;
}

/** Why a photograph could not be used, as its loader says it; a failure that says nothing is told as that. */
function whyOf(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message;
  return typeof error === "string" && error.length > 0 ? error : "it could not be loaded, and its loader did not say why";
}

export class RoomPhotos {
  /** Each photograph's place: a surface's by its kind, a thing's by its id (thingPlace). */
  private readonly places = new Map<string, PhotoPlace>();
  private loaded: Texture[] = [];
  private bitmaps: ImageBitmap[] = [];
  /** The load under way; its requests are stopped when the photographs are let go. */
  private loader: PhotographLoader | null = null;
  /** Raised by each load and each dispose: an image that lands for an earlier one is closed, not shown. */
  private generation = 0;

  /** A photograph's place, made on its placeholder the first time anything asks for it: a material, or the image arriving. */
  private place(key: string): PhotoPlace {
    const known = this.places.get(key);
    if (known !== undefined) return known;
    const resting = placeholder();
    const made: PhotoPlace = { resting, current: resting, nodes: [] };
    this.places.set(key, made);
    return made;
  }

  private sampleAt(key: string, uv: Parameters<typeof textureNode>[1]): RoomPhotoNode {
    const place = this.place(key);
    const node = photoNode(place.current, uv);
    place.nodes.push(node);
    return node;
  }

  /** A sampling node for one surface's photograph at the given texture coordinates. */
  sample(kind: RoomPhotoKind, uv: Parameters<typeof textureNode>[1]): RoomPhotoNode {
    return this.sampleAt(kind, uv);
  }

  /** A sampling node for the picture of the thing with this id, at the given texture coordinates. */
  sampleThing(id: string, uv: Parameters<typeof textureNode>[1]): RoomPhotoNode {
    return this.sampleAt(thingPlace(id), uv);
  }

  /**
   * Loads each photograph; `onSettled` runs as each arrives or fails, never
   * after dispose, nor after a later load has replaced this one. For one that
   * failed it is given why, in the loader's own words (photo-loader.ts): for a
   * log or a developer, not words for a planner. Null for one that arrived.
   */
  load(sources: readonly RoomPhotoSource[], onSettled: (source: RoomPhotoSource, loaded: boolean, why: string | null) => void): void {
    this.release();
    const generation = this.generation;
    const wanted = (): boolean => this.generation === generation;
    // Held to the size and the SHA-256 its record lists, then decoded off the
    // main thread (photo-loader.ts): an image element is decoded on it at its first
    // upload, hundreds of milliseconds for a 4096 px atlas. The bitmap is
    // flipped as it decodes, so either backend uploads it unflipped and sees
    // the same orientation; its alpha is kept as stored, since the wall
    // atlas's alpha is a mask (glass), not a coverage to premultiply by.
    const loader = new PhotographLoader({ imageOrientation: "flipY", premultiplyAlpha: "none" });
    this.loader = loader;
    for (const source of sources) {
      loader.load(source, (bitmap) => {
        if (!wanted()) { bitmap.close(); return; }
        this.bitmaps.push(bitmap);
        const image = new Texture(bitmap);
        image.flipY = false;
        image.colorSpace = SRGBColorSpace;
        image.wrapS = ClampToEdgeWrapping;
        image.wrapT = ClampToEdgeWrapping;
        image.magFilter = LinearFilter;
        image.minFilter = LinearMipmapLinearFilter;
        image.generateMipmaps = true;
        image.anisotropy = 8;
        image.needsUpdate = true;
        this.loaded.push(image);
        const place = this.place(placeOf(source));
        place.current = image;
        for (const node of place.nodes) node.value = image;
        onSettled(source, true, null);
      }, (error) => {
        // A photograph that is missing, or is not the one its record lists, leaves its surface, or its thing, in
        // the placeholder's tone. (A request stopped by release() ends here too, and is no longer wanted.)
        if (wanted()) onSettled(source, false, whyOf(error));
      });
    }
  }

  /**
   * Lets go of what a load brought and of what it is still fetching: the
   * requests in flight are stopped (a change of room or of quality would
   * otherwise download and decode every image only to close it), every
   * surface and thing goes back to its placeholder, and the photographs'
   * textures and bitmaps are freed.
   */
  private release(): void {
    this.generation += 1;
    this.loader?.abort();
    this.loader = null;
    for (const place of this.places.values()) {
      place.current = place.resting;
      for (const node of place.nodes) node.value = place.resting;
    }
    for (const texture of this.loaded) texture.dispose();
    for (const bitmap of this.bitmaps) bitmap.close();
    this.loaded = [];
    this.bitmaps = [];
  }

  /**
   * Frees everything on the GPU and stops the load under way. Nothing is
   * latched: the photographs are left as they were made, on their
   * placeholders, so an instance whose owner's cleanup was only rehearsed
   * (React's StrictMode runs an effect's cleanup and then the effect again
   * with the same memoised values) loads again as if new.
   */
  dispose(): void {
    this.release();
    for (const place of this.places.values()) place.resting.dispose();
  }
}
