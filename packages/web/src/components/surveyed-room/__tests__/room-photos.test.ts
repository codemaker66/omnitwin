import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClampToEdgeWrapping, LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace } from "three";
import { float, uv } from "three/tsl";
import { parseSurveyRecord } from "../survey-record.js";
import { recordWithThings } from "./fixtures/thing-file.js";

// The photographs are fetched, held to their record and decoded by the
// photograph loader (photo-loader.ts, which has its own tests); a fake one
// stands in for it here and records what it was asked to do.
const recorded = vi.hoisted(() => ({
  options: [] as unknown[],
  aborts: 0,
  loads: [] as { url: string; bytes: number | null; sha256: string | null; onLoad: (bitmap: ImageBitmap) => void; onError: (error?: unknown) => void }[],
}));

vi.mock("../photo-loader.js", () => {
  class FakePhotographLoader {
    constructor(options: unknown) {
      recorded.options.push(options);
    }
    load(request: { readonly url: string; readonly bytes: number | null; readonly sha256: string | null }, onLoad: (bitmap: ImageBitmap) => void, onError: (error?: unknown) => void): void {
      recorded.loads.push({ url: request.url, bytes: request.bytes, sha256: request.sha256, onLoad, onError });
    }
    abort(): void {
      recorded.aborts += 1;
    }
  }
  return { PhotographLoader: FakePhotographLoader };
});

const { RoomPhotos, roomPhotoFile, roomPhotoSources, ROOM_PLACEHOLDER_TONE } = await import("../room-photos.js");
type RoomPhotoSource = import("../room-photos.js").RoomPhotoSource;

const SALOON_TEXT = readFileSync(path.resolve("src/components/surveyed-room/__tests__/fixtures/saloon-survey.fixture.json"), "utf-8");
const SALOON = parseSurveyRecord(JSON.parse(SALOON_TEXT));
/** The Saloon with the fixture's two things standing in it: a piano, then a counter. */
const FURNISHED = parseSurveyRecord(recordWithThings(SALOON_TEXT));
const ENTRY = { slug: "saloon", base: "/rooms/saloon/survey-2026-07-11", revision: 3 };
const NO_HASH = "0".repeat(64);
/** The furnished Saloon with three of its pictures listed at a size and a SHA-256 of their own, as a published record lists them. */
const SIZED = {
  ...FURNISHED,
  files: {
    ...FURNISHED.files,
    "walls-4096.webp": { bytes: 941344, sha256: "a".repeat(64) },
    "walls-2048.webp": { bytes: 296508, sha256: "b".repeat(64) },
    "thing-counter.webp": { bytes: 40992, sha256: "c".repeat(64) },
  },
};

/** A decoded image, with its close() kept apart for assertions. */
function bitmap(): { readonly image: ImageBitmap; readonly close: ReturnType<typeof vi.fn> } {
  const close = vi.fn();
  return { image: { width: 4, height: 4, close }, close };
}

function loadFor(name: string): { onLoad: (bitmap: ImageBitmap) => void; onError: (error?: unknown) => void } {
  const entry = recorded.loads.find((load) => load.url.includes(name));
  if (entry === undefined) throw new Error(`no load for ${name}`);
  return entry;
}

afterEach(() => {
  recorded.options.length = 0;
  recorded.aborts = 0;
  recorded.loads.length = 0;
});

describe("which size of a photograph a device takes", () => {
  it("is the largest at full quality and the next size down below it", () => {
    const sizes = ["walls-4096.webp", "walls-2048.webp"];
    expect(roomPhotoFile(sizes, 1)).toBe("walls-4096.webp");
    expect(roomPhotoFile(sizes, 0.75)).toBe("walls-4096.webp");
    expect(roomPhotoFile(sizes, 0.5)).toBe("walls-2048.webp");
    // Three sizes published: a phone takes the second, not the smallest.
    expect(roomPhotoFile(["a-8192.webp", "a-4096.webp", "a-2048.webp"], 0.5)).toBe("a-4096.webp");
  });

  it("is the only size where one is published, and nothing where none is", () => {
    expect(roomPhotoFile(["floor-1463.webp"], 0.5)).toBe("floor-1463.webp");
    expect(roomPhotoFile([], 1)).toBeNull();
  });

  it("names the Saloon's three photographs at the entry's revision, per device", () => {
    expect(roomPhotoSources(SALOON, ENTRY, 1)).toEqual([
      { kind: "walls", file: "walls-4096.webp", url: "/rooms/saloon/survey-2026-07-11/walls-4096.webp?r=3", bytes: 0, sha256: NO_HASH },
      { kind: "ceiling", file: "ceiling-1829.webp", url: "/rooms/saloon/survey-2026-07-11/ceiling-1829.webp?r=3", bytes: 0, sha256: NO_HASH },
      { kind: "floor", file: "floor-1463.webp", url: "/rooms/saloon/survey-2026-07-11/floor-1463.webp?r=3", bytes: 0, sha256: NO_HASH },
    ]);
    expect(roomPhotoSources(SALOON, ENTRY, 0.5).map((source) => source.file)).toEqual(["walls-2048.webp", "ceiling-915.webp", "floor-732.webp"]);
  });

  it("leaves out a surface that publishes no photograph", () => {
    const bare = { ...SALOON, floor: { ...SALOON.floor, files: [] } };
    expect(roomPhotoSources(bare, ENTRY, 1).map((source) => source.kind)).toEqual(["walls", "ceiling"]);
  });

  it("adds the picture of each thing that stands in the room, after the surfaces' and at its one size", () => {
    const full = roomPhotoSources(FURNISHED, ENTRY, 1);
    expect(full.slice(0, 3)).toEqual(roomPhotoSources(SALOON, ENTRY, 1));
    expect(full.slice(3)).toEqual([
      { kind: "thing", thing: "piano", file: "thing-piano.webp", url: "/rooms/saloon/survey-2026-07-11/thing-piano.webp?r=3", bytes: 0, sha256: NO_HASH },
      { kind: "thing", thing: "counter", file: "thing-counter.webp", url: "/rooms/saloon/survey-2026-07-11/thing-counter.webp?r=3", bytes: 0, sha256: NO_HASH },
    ]);
    // A thing's picture is published once: a device that takes the smaller photographs takes the same picture.
    expect(roomPhotoSources(FURNISHED, ENTRY, 0.5).map((source) => source.file)).toEqual([
      "walls-2048.webp", "ceiling-915.webp", "floor-732.webp", "thing-piano.webp", "thing-counter.webp",
    ]);
  });

  it("gives each photograph the size and the SHA-256 its record lists for it, and neither where the record lists none", () => {
    // The fixture lists every file at 0 bytes and one hash; three are given their own here, as a published record has them.
    const sources = roomPhotoSources(SIZED, ENTRY, 1);
    expect(sources.map((source) => [source.file, source.bytes, source.sha256])).toEqual([
      ["walls-4096.webp", 941344, "a".repeat(64)], ["ceiling-1829.webp", 0, NO_HASH], ["floor-1463.webp", 0, NO_HASH],
      ["thing-piano.webp", 0, NO_HASH], ["thing-counter.webp", 40992, "c".repeat(64)],
    ]);
    // The smaller size of a photograph has its own entry: its own size and its own hash.
    const half = roomPhotoSources(SIZED, ENTRY, 0.5);
    expect(half.map((source) => source.bytes)).toEqual([296508, 0, 0, 0, 40992]);
    expect(half[0]?.sha256).toBe("b".repeat(64));
    // A parsed record lists every file it names; one handed over without an entry is held to no size and no hash.
    const unlisted = { ...SIZED, files: Object.fromEntries(Object.entries(SIZED.files).filter(([name]) => name !== "floor-1463.webp")) };
    expect(roomPhotoSources(unlisted, ENTRY, 1).map((source) => [source.bytes, source.sha256])).toEqual([
      [941344, "a".repeat(64)], [0, NO_HASH], [null, null], [0, NO_HASH], [40992, "c".repeat(64)],
    ]);
  });
});

describe("RoomPhotos", () => {
  it("shows each surface as one opaque, filtered texel of a plain tone until its photograph arrives", () => {
    const photos = new RoomPhotos();
    for (const kind of ["walls", "ceiling", "floor"] as const) {
      const texture = photos.sample(kind, uv()).value;
      const image = texture.image as { readonly data: Uint8Array; readonly width: number; readonly height: number };
      expect(Array.from(image.data)).toEqual([...ROOM_PLACEHOLDER_TONE, 255]);
      expect([image.width, image.height]).toEqual([1, 1]);
      // Nearest filtering would bind it without a sampler, and the walls' biased sample would not compile.
      expect(texture.magFilter).toBe(LinearFilter);
      expect(texture.minFilter).toBe(LinearFilter);
      expect(texture.colorSpace).toBe(SRGBColorSpace);
    }
    photos.dispose();
  });

  it("decodes each photograph flipped and with its alpha as stored, and uploads it unflipped", () => {
    const photos = new RoomPhotos();
    const walls = photos.sample("walls", uv());
    const ceiling = photos.sample("ceiling", uv());
    const before = ceiling.value;
    const settled: [RoomPhotoSource, boolean][] = [];
    const sources = roomPhotoSources(SALOON, ENTRY, 1);
    photos.load(sources, (source, loaded) => { settled.push([source, loaded]); });
    // The wall atlas's alpha marks glass: premultiplying by it would darken the windows.
    expect(recorded.options).toEqual([{ imageOrientation: "flipY", premultiplyAlpha: "none" }]);
    expect(recorded.loads.map((load) => load.url)).toEqual(sources.map((source) => source.url));

    const decoded = bitmap();
    loadFor("walls-4096").onLoad(decoded.image);
    expect(walls.value.image).toBe(decoded.image);
    expect(walls.value.flipY).toBe(false);
    expect(walls.value.colorSpace).toBe(SRGBColorSpace);
    expect(walls.value.generateMipmaps).toBe(true);
    expect(walls.value.minFilter).toBe(LinearMipmapLinearFilter);
    expect(walls.value.wrapS).toBe(ClampToEdgeWrapping);
    expect(walls.value.wrapT).toBe(ClampToEdgeWrapping);
    expect(walls.value.anisotropy).toBe(8);
    expect(settled).toEqual([[sources[0], true]]);
    // Only the walls changed.
    expect(ceiling.value).toBe(before);
    photos.dispose();
  });

  it("swaps a loaded photograph into every node sampling it, a biased sample and one made later included", () => {
    const photos = new RoomPhotos();
    const first = photos.sample("walls", uv());
    const coarse = first.bias(float(2.5));
    const second = photos.sample("walls", uv());
    photos.load(roomPhotoSources(SALOON, ENTRY, 0.5), () => { /* settled */ });
    const decoded = bitmap();
    loadFor("walls-2048").onLoad(decoded.image);
    expect(first.value.image).toBe(decoded.image);
    expect(second.value.image).toBe(decoded.image);
    expect(coarse.value.image).toBe(decoded.image);
    expect(photos.sample("walls", uv()).value.image).toBe(decoded.image);
    photos.dispose();
  });

  it("hands the loader each photograph with the size and the SHA-256 its record lists, for the loader to hold it to", () => {
    const photos = new RoomPhotos();
    photos.load(roomPhotoSources(SIZED, ENTRY, 1), () => undefined);
    expect(recorded.loads.map((load) => [load.url.split("/").pop(), load.bytes, load.sha256])).toEqual([
      ["walls-4096.webp?r=3", 941344, "a".repeat(64)], ["ceiling-1829.webp?r=3", 0, NO_HASH], ["floor-1463.webp?r=3", 0, NO_HASH],
      ["thing-piano.webp?r=3", 0, NO_HASH], ["thing-counter.webp?r=3", 40992, "c".repeat(64)],
    ]);
    photos.dispose();
  });

  it("leaves a surface in its plain tone when its photograph fails, and says so, with why", () => {
    const photos = new RoomPhotos();
    const floor = photos.sample("floor", uv());
    const placeholder = floor.value;
    const settled: [string, boolean, string | null][] = [];
    photos.load(roomPhotoSources(SALOON, ENTRY, 1), (source, loaded, why) => { settled.push([source.file, loaded, why]); });
    // Why, in the loader's own words: here a picture that is not the size its record lists.
    const refused = "floor-1463.webp is 12 bytes but the record lists 380000: it is not the picture this record was published with";
    loadFor("floor-1463").onError(new Error(refused));
    expect(floor.value).toBe(placeholder);
    expect(settled).toEqual([["floor-1463.webp", false, refused]]);
    // One that arrives has no why; one whose loader says nothing is told as that, and never as loaded.
    loadFor("walls-4096").onLoad(bitmap().image);
    loadFor("ceiling-1829").onError();
    expect(settled.slice(1)).toEqual([["walls-4096.webp", true, null], ["ceiling-1829.webp", false, "it could not be loaded, and its loader did not say why"]]);
    photos.dispose();
  });

  it("tells a failure that is plain words in those words, and an error that says nothing as that", () => {
    const photos = new RoomPhotos();
    const settled: [string, boolean, string | null][] = [];
    photos.load(roomPhotoSources(SALOON, ENTRY, 1), (source, loaded, why) => { settled.push([source.file, loaded, why]); });
    loadFor("floor-1463").onError("the decoder gave up");
    loadFor("ceiling-1829").onError(new Error(""));
    expect(settled).toEqual([
      ["floor-1463.webp", false, "the decoder gave up"],
      ["ceiling-1829.webp", false, "it could not be loaded, and its loader did not say why"],
    ]);
    photos.dispose();
  });

  it("frees every texture and decoded bitmap, including one that arrives after disposal, and reports nothing after it", () => {
    const photos = new RoomPhotos();
    const walls = photos.sample("walls", uv());
    const floor = photos.sample("floor", uv());
    const freed: string[] = [];
    walls.value.addEventListener("dispose", () => { freed.push("walls placeholder"); });
    floor.value.addEventListener("dispose", () => { freed.push("floor placeholder"); });
    const settled: string[] = [];
    photos.load(roomPhotoSources(SALOON, ENTRY, 1), (source) => { settled.push(source.file); });
    const kept = bitmap();
    loadFor("walls-4096").onLoad(kept.image);
    walls.value.addEventListener("dispose", () => { freed.push("walls photograph"); });
    expect(settled).toEqual(["walls-4096.webp"]);

    photos.dispose();
    expect(freed.sort()).toEqual(["floor placeholder", "walls photograph", "walls placeholder"]);
    expect(kept.close).toHaveBeenCalledTimes(1);

    const late = bitmap();
    loadFor("ceiling-1829").onLoad(late.image);
    expect(late.close).toHaveBeenCalledTimes(1);
    loadFor("floor-1463").onError();
    expect(settled).toEqual(["walls-4096.webp"]);
  });

  it("stops the requests still in flight when it is disposed, and when another load replaces them", () => {
    const photos = new RoomPhotos();
    photos.load(roomPhotoSources(SALOON, ENTRY, 1), () => undefined);
    expect(recorded.aborts).toBe(0);
    // The other size of the same photographs: the first size's requests are not left to finish.
    photos.load(roomPhotoSources(SALOON, ENTRY, 0.5), () => undefined);
    expect(recorded.aborts).toBe(1);
    photos.dispose();
    expect(recorded.aborts).toBe(2);
  });

  it("is not spent by dispose: it goes back to its placeholders and loads again as if new", () => {
    const photos = new RoomPhotos();
    const walls = photos.sample("walls", uv());
    const placeholder = walls.value;
    const first: string[] = [];
    photos.load(roomPhotoSources(SALOON, ENTRY, 1), (source) => { first.push(source.file); });
    const early = loadFor("walls-4096");
    const shown = bitmap();
    loadFor("floor-1463").onLoad(shown.image);
    // A cleanup that was only rehearsed: the same instance is used again.
    photos.dispose();
    expect(shown.close).toHaveBeenCalledTimes(1);
    expect(walls.value).toBe(placeholder);
    recorded.loads.length = 0;
    const second: [string, boolean][] = [];
    photos.load(roomPhotoSources(SALOON, ENTRY, 1), (source, loaded) => { second.push([source.file, loaded]); });
    // What the first load asked for is closed as it lands and told to nobody.
    const stale = bitmap();
    early.onLoad(stale.image);
    expect(stale.close).toHaveBeenCalledTimes(1);
    expect(walls.value).toBe(placeholder);
    const fresh = bitmap();
    loadFor("walls-4096").onLoad(fresh.image);
    expect(walls.value.image).toBe(fresh.image);
    expect(fresh.close).not.toHaveBeenCalled();
    expect(first).toEqual(["floor-1463.webp"]);
    expect(second).toEqual([["walls-4096.webp", true]]);
    photos.dispose();
    expect(fresh.close).toHaveBeenCalledTimes(1);
  });
});

describe("RoomPhotos, for the things that stand in a room", () => {
  it("keeps a thing's picture on a placeholder of its own, then shows it decoded and uploaded as the photographs are", () => {
    const photos = new RoomPhotos();
    const piano = photos.sampleThing("piano", uv());
    const counter = photos.sampleThing("counter", uv());
    const walls = photos.sample("walls", uv());
    const resting = { piano: piano.value, counter: counter.value, walls: walls.value };
    // Each its own, in the plain tone every surface starts in, and filtered as a surface's is.
    expect(new Set(Object.values(resting)).size).toBe(3);
    const tone = resting.piano.image as { readonly data: Uint8Array; readonly width: number; readonly height: number };
    expect(Array.from(tone.data)).toEqual([...ROOM_PLACEHOLDER_TONE, 255]);
    expect([tone.width, tone.height]).toEqual([1, 1]);
    expect(resting.piano.magFilter).toBe(LinearFilter);
    expect(resting.piano.minFilter).toBe(LinearFilter);
    expect(resting.piano.colorSpace).toBe(SRGBColorSpace);

    const settled: [string, boolean][] = [];
    const sources = roomPhotoSources(FURNISHED, ENTRY, 1);
    photos.load(sources, (source, loaded) => { settled.push([source.file, loaded]); });
    // One loader for the room's five images: a thing's picture is decoded with the photographs' own options.
    expect(recorded.options).toEqual([{ imageOrientation: "flipY", premultiplyAlpha: "none" }]);
    expect(recorded.loads.map((load) => load.url)).toEqual(sources.map((source) => source.url));
    expect(recorded.loads).toHaveLength(5);

    const decoded = bitmap();
    loadFor("thing-piano").onLoad(decoded.image);
    expect(piano.value.image).toBe(decoded.image);
    expect(piano.value.flipY).toBe(false);
    expect(piano.value.colorSpace).toBe(SRGBColorSpace);
    expect(piano.value.generateMipmaps).toBe(true);
    expect(piano.value.minFilter).toBe(LinearMipmapLinearFilter);
    expect(piano.value.magFilter).toBe(LinearFilter);
    expect(piano.value.wrapS).toBe(ClampToEdgeWrapping);
    expect(piano.value.wrapT).toBe(ClampToEdgeWrapping);
    expect(piano.value.anisotropy).toBe(8);
    expect(settled).toEqual([["thing-piano.webp", true]]);
    // Only the piano changed, and a node made later samples its picture too.
    expect(counter.value).toBe(resting.counter);
    expect(walls.value).toBe(resting.walls);
    expect(photos.sampleThing("piano", uv()).value.image).toBe(decoded.image);
    photos.dispose();
  });

  it("leaves a thing in its plain tone when its picture fails, and says so", () => {
    const photos = new RoomPhotos();
    const counter = photos.sampleThing("counter", uv());
    const placeholder = counter.value;
    const settled: [string, boolean][] = [];
    photos.load(roomPhotoSources(FURNISHED, ENTRY, 1), (source, loaded) => { settled.push([source.file, loaded]); });
    loadFor("thing-counter").onError();
    expect(counter.value).toBe(placeholder);
    expect(settled).toEqual([["thing-counter.webp", false]]);
    photos.dispose();
  });

  it("keeps a thing's picture apart from a surface's photograph, whatever the thing's id", () => {
    const photos = new RoomPhotos();
    const surface = photos.sample("walls", uv());
    // A thing may be called anything, a surface's own name included.
    const thing = photos.sampleThing("walls", uv());
    expect(thing.value).not.toBe(surface.value);
    const sources: RoomPhotoSource[] = [
      { kind: "walls", file: "walls-4096.webp", url: "/rooms/saloon/staged/walls-4096.webp?r=1", bytes: null, sha256: null },
      { kind: "thing", thing: "walls", file: "thing-walls.webp", url: "/rooms/saloon/staged/thing-walls.webp?r=1", bytes: null, sha256: null },
    ];
    photos.load(sources, () => undefined);
    const atlas = bitmap();
    loadFor("/walls-4096").onLoad(atlas.image);
    expect(surface.value.image).toBe(atlas.image);
    expect(thing.value.image).not.toBe(atlas.image);
    const picture = bitmap();
    loadFor("/thing-walls").onLoad(picture.image);
    expect(thing.value.image).toBe(picture.image);
    expect(surface.value.image).toBe(atlas.image);
    photos.dispose();
  });

  it("frees a thing's picture, its bitmap and its placeholder with the rest, and puts the thing back on its placeholder", () => {
    const photos = new RoomPhotos();
    const piano = photos.sampleThing("piano", uv());
    const placeholder = piano.value;
    const freed: string[] = [];
    placeholder.addEventListener("dispose", () => { freed.push("piano placeholder"); });
    photos.load(roomPhotoSources(FURNISHED, ENTRY, 1), () => undefined);
    const kept = bitmap();
    loadFor("thing-piano").onLoad(kept.image);
    piano.value.addEventListener("dispose", () => { freed.push("piano picture"); });
    photos.dispose();
    expect(freed.sort()).toEqual(["piano picture", "piano placeholder"]);
    expect(kept.close).toHaveBeenCalledTimes(1);
    expect(piano.value).toBe(placeholder);
    // One that lands after is closed, and shown to nobody.
    const late = bitmap();
    loadFor("thing-counter").onLoad(late.image);
    expect(late.close).toHaveBeenCalledTimes(1);
    expect(photos.sampleThing("counter", uv()).value.image).not.toBe(late.image);
  });
});
