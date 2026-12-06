import { afterEach, describe, expect, it, vi } from "vitest";
import { PhotographLoader, type PhotographRequest } from "../photo-loader.js";

// The loader's two doors to the browser are stood in for: the fetch that
// brings a picture's bytes, and the decode that makes an image of them.
type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type DecodeFn = (image: ImageBitmapSource, options?: ImageBitmapOptions) => Promise<ImageBitmap>;

const OPTIONS: ImageBitmapOptions = { imageOrientation: "flipY", premultiplyAlpha: "none" };
/** The Saloon counter's picture as a record lists it: five bytes here. */
const PICTURE: PhotographRequest = { file: "thing-counter.webp", url: "/rooms/saloon/survey-2026-07-11/thing-counter.webp?r=2", bytes: 5 };

function image(): ImageBitmap {
  return { width: 2, height: 2, close: vi.fn() };
}

function bytes(count: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array(count).fill(7);
}

/** A server that answers every request with this body. */
function serve(body: () => BodyInit, init?: ResponseInit): ReturnType<typeof vi.fn<FetchFn>> {
  const fake = vi.fn<FetchFn>(() => Promise.resolve(new Response(body(), init)));
  vi.stubGlobal("fetch", fake);
  return fake;
}

/** A decoder that makes this image of whatever it is handed. */
function decode(made: ImageBitmap = image()): ReturnType<typeof vi.fn<DecodeFn>> {
  const fake = vi.fn<DecodeFn>(() => Promise.resolve(made));
  vi.stubGlobal("createImageBitmap", fake);
  return fake;
}

/** What a load came to: the image handed on, or the error. */
function settled(loader: PhotographLoader, request: PhotographRequest): Promise<{ readonly image: ImageBitmap | null; readonly error: unknown }> {
  return new Promise((resolve) => {
    loader.load(request, (made) => { resolve({ image: made, error: null }); }, (error: unknown) => { resolve({ image: null, error }); });
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PhotographLoader", () => {
  it("fetches a picture from its own address, stoppably, and decodes its bytes with the caller's options and no colour conversion", async () => {
    const fetched = serve(() => bytes(5));
    const made = image();
    const decoder = decode(made);
    const result = await settled(new PhotographLoader(OPTIONS), PICTURE);
    expect(result).toEqual({ image: made, error: null });
    expect(fetched).toHaveBeenCalledTimes(1);
    const [url, init] = fetched.mock.calls[0] ?? [];
    expect(url).toBe(PICTURE.url);
    expect(init?.credentials).toBe("same-origin");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.signal?.aborted).toBe(false);
    expect(decoder).toHaveBeenCalledTimes(1);
    const [source, options] = decoder.mock.calls[0] ?? [];
    expect(source).toBeInstanceOf(Blob);
    expect(source instanceof Blob ? source.size : -1).toBe(5);
    // The wall atlas's alpha marks glass, and the photographs are sRGB as stored: neither is to be converted.
    expect(options).toEqual({ imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" });
  });

  it("refuses a picture that is not the size its record lists, larger or smaller, and never decodes it", async () => {
    const decoder = decode();
    for (const [served, said] of [[6, "thing-counter.webp is 6 bytes but the record lists 5"], [4, "thing-counter.webp is 4 bytes but the record lists 5"]] as const) {
      serve(() => bytes(served));
      const result = await settled(new PhotographLoader(OPTIONS), PICTURE);
      expect(result.image).toBeNull();
      expect(messageOf(result.error)).toContain(said);
      expect(messageOf(result.error)).toContain("it is not the picture this record was published with");
    }
    expect(decoder).not.toHaveBeenCalled();
  });

  it("refuses a newer picture sent to a page that holds an older record: the case the size is held for", async () => {
    // The Saloon counter's picture was 47,244 bytes at revision 1 and is 40,992 at revision 2, its legs rebuilt.
    const decoder = decode();
    serve(() => bytes(40_992));
    const older: PhotographRequest = { file: "thing-counter.webp", url: "/rooms/saloon/survey-2026-07-11/thing-counter.webp?r=1", bytes: 47_244 };
    const result = await settled(new PhotographLoader(OPTIONS), older);
    expect(messageOf(result.error)).toContain("thing-counter.webp is 40992 bytes but the record lists 47244");
    expect(decoder).not.toHaveBeenCalled();
  });

  it("holds a picture to no size where its record lists none", async () => {
    serve(() => bytes(9));
    const made = image();
    decode(made);
    expect(await settled(new PhotographLoader(OPTIONS), { ...PICTURE, bytes: null })).toEqual({ image: made, error: null });
  });

  it("takes a picture its record lists as empty only when it is empty", async () => {
    decode();
    serve(() => bytes(3));
    expect(messageOf((await settled(new PhotographLoader(OPTIONS), { ...PICTURE, bytes: 0 })).error)).toContain("is 3 bytes but the record lists 0");
  });

  it("refuses what a server sends in place of a picture it does not have, and never decodes it", async () => {
    const decoder = decode();
    // Not found, with a page of words where the picture would be.
    serve(() => "<!doctype html><title>Not found</title>", { status: 404 });
    const missing = await settled(new PhotographLoader(OPTIONS), PICTURE);
    expect(missing.image).toBeNull();
    expect(messageOf(missing.error)).toContain("thing-counter.webp: HTTP 404 from /rooms/saloon/survey-2026-07-11/thing-counter.webp?r=2");
    // The site's own page answered with 200, as a single-page site answers an address it does not know: not the size listed.
    serve(() => "<!doctype html><title>Venviewer</title>", { status: 200 });
    const page = await settled(new PhotographLoader(OPTIONS), PICTURE);
    expect(messageOf(page.error)).toContain("bytes but the record lists 5");
    expect(decoder).not.toHaveBeenCalled();
  });

  it("says so when a picture cannot be fetched, or cannot be decoded", async () => {
    decode();
    vi.stubGlobal("fetch", vi.fn<FetchFn>(() => Promise.reject(new TypeError("Failed to fetch"))));
    const unreachable = await settled(new PhotographLoader(OPTIONS), PICTURE);
    expect(unreachable.image).toBeNull();
    expect(messageOf(unreachable.error)).toBe("Failed to fetch");
    serve(() => bytes(5));
    vi.stubGlobal("createImageBitmap", vi.fn<DecodeFn>(() => Promise.reject(new Error("The source image could not be decoded."))));
    const broken = await settled(new PhotographLoader(OPTIONS), PICTURE);
    expect(broken.image).toBeNull();
    expect(messageOf(broken.error)).toBe("The source image could not be decoded.");
  });

  it("stops the requests still in flight when it is aborted, and takes a new one afterwards", async () => {
    decode();
    const signals: AbortSignal[] = [];
    // A server that never answers: a request ends only when it is stopped.
    vi.stubGlobal("fetch", vi.fn<FetchFn>((_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal === undefined || signal === null) throw new Error("the request cannot be stopped");
      signals.push(signal);
      signal.addEventListener("abort", () => { reject(new DOMException("The operation was aborted.", "AbortError")); });
    })));
    const loader = new PhotographLoader(OPTIONS);
    const first = settled(loader, PICTURE);
    const second = settled(loader, { ...PICTURE, file: "walls-4096.webp", url: "/rooms/saloon/survey-2026-07-11/walls-4096.webp?r=2" });
    expect(signals.map((signal) => signal.aborted)).toEqual([false, false]);
    loader.abort();
    for (const result of await Promise.all([first, second])) {
      expect(result.image).toBeNull();
      expect(result.error instanceof DOMException ? result.error.name : "").toBe("AbortError");
    }
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
    // The loader is not spent: what is asked for after the stop is fetched and decoded.
    const fetched = serve(() => bytes(5));
    const made = image();
    decode(made);
    expect(await settled(loader, PICTURE)).toEqual({ image: made, error: null });
    expect(fetched.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
  });
});
