import { afterEach, describe, expect, it, vi } from "vitest";
import { uv } from "three/tsl";

// The photographs decode through createImageBitmap, off the main thread; a
// fake loader stands in for it here and records what it was asked to do.
const recorded = vi.hoisted(() => ({
  options: [] as unknown[],
  loads: [] as { url: string; onLoad: (bitmap: ImageBitmap) => void; onError: () => void }[],
}));

vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal<typeof import("three")>();
  class FakeImageBitmapLoader {
    setOptions(options: unknown): this {
      recorded.options.push(options);
      return this;
    }
    load(url: string, onLoad: (bitmap: ImageBitmap) => void, _onProgress: unknown, onError: () => void): void {
      recorded.loads.push({ url, onLoad, onError });
    }
  }
  return { ...actual, ImageBitmapLoader: FakeImageBitmapLoader };
});

// T-685: the planner may have started a photograph early; by default it has not.
vi.mock("../hall-survey-early.js", () => ({ takeHallSurveyFile: vi.fn(() => null) }));
const createImageBitmapMock = vi.fn<(image: ImageBitmapSource, options?: ImageBitmapOptions) => Promise<ImageBitmap>>();
vi.stubGlobal("createImageBitmap", createImageBitmapMock);

const { HallPhotos, HALL_SURVEY_REVISION, HALL_PHOTO_BITMAP_OPTIONS, hallPhotoFiles } = await import("../hall-photos.js");
const { takeHallSurveyFile } = vi.mocked(await import("../hall-survey-early.js"));

/** A decoded image, with its close() kept apart for assertions. */
function bitmap(): { readonly image: ImageBitmap; readonly close: ReturnType<typeof vi.fn> } {
  const close = vi.fn();
  return { image: { width: 4, height: 4, close }, close };
}

function loadFor(name: string): { onLoad: (bitmap: ImageBitmap) => void; onError: () => void } {
  const entry = recorded.loads.find((load) => load.url.includes(name));
  if (entry === undefined) throw new Error(`no load for ${name}`);
  return entry;
}

afterEach(() => {
  recorded.options.length = 0;
  recorded.loads.length = 0;
  takeHallSurveyFile.mockReset();
  takeHallSurveyFile.mockReturnValue(null);
  createImageBitmapMock.mockReset();
});

describe("HallPhotos", () => {
  it("decodes each photograph flipped, and uploads it unflipped, on either backend", () => {
    const photos = new HallPhotos();
    const walls = photos.sample("walls", uv());
    const settled: [string, boolean][] = [];
    photos.load(1, (kind, loaded) => { settled.push([kind, loaded]); });
    expect(recorded.options).toEqual([{ imageOrientation: "flipY", premultiplyAlpha: "none" }]);
    expect(recorded.loads.map((load) => load.url.split("?")[0])).toEqual([
      "/rooms/grand-hall/survey-2026-07-11/walls-4096.webp",
      "/rooms/grand-hall/survey-2026-07-11/ceiling-3072.webp",
      "/rooms/grand-hall/survey-2026-07-11/dome-4096.webp",
    ]);

    const decoded = bitmap();
    loadFor("walls").onLoad(decoded.image);
    expect(walls.value.image).toBe(decoded.image);
    expect(walls.value.flipY).toBe(false);
    expect(walls.value.generateMipmaps).toBe(true);
    expect(settled).toEqual([["walls", true]]);
    photos.dispose();
  });

  it("releases every decoded bitmap, including one that arrives after disposal", () => {
    const photos = new HallPhotos();
    photos.load(0.5, () => { /* settled */ });
    const kept = bitmap();
    loadFor("walls-2048").onLoad(kept.image);
    photos.dispose();
    expect(kept.close).toHaveBeenCalledTimes(1);

    const late = bitmap();
    loadFor("dome-2048").onLoad(late.image);
    expect(late.close).toHaveBeenCalledTimes(1);
  });

  it("fetches every photograph at the survey's revision, raised for the walls' detail tiles", () => {
    // Revision 5 published the walls' atlas rebuilt from each part's sharpest photograph (a browser
    // holding revision 4's blended atlas must fetch the new one); 6 the 2 mm detail tiles beside it; 7 the
    // two portraits' canvases without their varnish veil, in the atlas and in their tiles.
    expect(HALL_SURVEY_REVISION).toBeGreaterThanOrEqual(7);
    const desktop = new HallPhotos();
    desktop.load(1, () => { /* settled */ });
    const phone = new HallPhotos();
    phone.load(0.5, () => { /* settled */ });
    expect(recorded.loads).toHaveLength(6);
    for (const load of recorded.loads) expect(load.url).toMatch(new RegExp(`\\.webp\\?r=${String(HALL_SURVEY_REVISION)}$`));
    desktop.dispose();
    phone.dispose();
  });

  it("leaves a surface in its average colour when its photograph fails", () => {
    const photos = new HallPhotos();
    const ceiling = photos.sample("ceiling", uv());
    const placeholder = ceiling.value;
    const settled: [string, boolean][] = [];
    photos.load(1, (kind, loaded) => { settled.push([kind, loaded]); });
    loadFor("ceiling").onError();
    expect(ceiling.value).toBe(placeholder);
    expect(settled).toEqual([["ceiling", false]]);
    photos.dispose();
  });
});

// T-685: the planner may have started a photograph's download as its route
// matched; the hall takes it by its URL instead of fetching it again.
describe("HallPhotos and the planner's early downloads", () => {
  const settle = (): Promise<void> => new Promise((done) => { setTimeout(done, 0); });

  function early(urls: readonly string[], body: (url: string) => Promise<Blob>): void {
    takeHallSurveyFile.mockImplementation((url) => (urls.includes(url) ? body(url) : null));
  }

  it("decodes each early download as the loader would, and fetches none of them again", async () => {
    const files = hallPhotoFiles(0.5);
    early(Object.values(files), (url) => Promise.resolve(new Blob([url])));
    createImageBitmapMock.mockImplementation(() => Promise.resolve(bitmap().image));
    const settled: [string, boolean][] = [];
    const photos = new HallPhotos();
    photos.load(0.5, (kind, loaded) => { settled.push([kind, loaded]); });
    await settle();
    expect(recorded.loads).toEqual([]);
    expect(createImageBitmapMock).toHaveBeenCalledTimes(3);
    for (const [, options] of createImageBitmapMock.mock.calls) expect(options).toEqual(HALL_PHOTO_BITMAP_OPTIONS);
    // three r186's ImageBitmapLoader adds colour-space conversion "none" to the options it is given.
    expect(HALL_PHOTO_BITMAP_OPTIONS).toEqual({ imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" });
    expect([...settled].sort()).toEqual([["ceiling", true], ["dome", true], ["walls", true]]);
    photos.dispose();
  });

  it("fetches a photograph whose early download failed, once", async () => {
    const files = hallPhotoFiles(0.5);
    early(Object.values(files), (url) => (url === files.walls ? Promise.reject(new Error("offline")) : Promise.resolve(new Blob([url]))));
    createImageBitmapMock.mockImplementation(() => Promise.resolve(bitmap().image));
    const photos = new HallPhotos();
    photos.load(0.5, () => { /* settled */ });
    await settle();
    expect(recorded.loads.map((load) => load.url)).toEqual([files.walls]);
    photos.dispose();
  });

  it("never decodes another size's early download", async () => {
    early(Object.values(hallPhotoFiles(1)), (url) => Promise.resolve(new Blob([url])));
    const photos = new HallPhotos();
    photos.load(0.5, () => { /* settled */ });
    await settle();
    expect(createImageBitmapMock).not.toHaveBeenCalled();
    expect(recorded.loads.map((load) => load.url)).toEqual(Object.values(hallPhotoFiles(0.5)));
    photos.dispose();
  });

  it("closes an early photograph that arrives after disposal", async () => {
    const files = hallPhotoFiles(0.5);
    let arrive: (blob: Blob) => void = () => undefined;
    early([files.walls], () => new Promise<Blob>((done) => { arrive = done; }));
    const late = bitmap();
    createImageBitmapMock.mockResolvedValue(late.image);
    const settled: [string, boolean][] = [];
    const photos = new HallPhotos();
    photos.load(0.5, (kind, loaded) => { settled.push([kind, loaded]); });
    photos.dispose();
    arrive(new Blob(["walls"]));
    await settle();
    expect(late.close).toHaveBeenCalledTimes(1);
    expect(settled).toEqual([]);
  });
});
