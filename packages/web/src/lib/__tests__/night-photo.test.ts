import { afterEach, describe, expect, it, vi } from "vitest";
import { drawnSize, makeNightPhoto, NIGHT_PHOTO_MAX_BYTES, NOT_A_PHOTOGRAPH, TOO_LARGE_A_PHOTOGRAPH, type PhotoTools } from "../night-photo.js";

const JPEG = [0xff, 0xd8, 0xff, 0xe1, 0, 0, 0, 0, 0, 0, 0, 0];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];

function picture(bytes: readonly number[], type = "", size = bytes.length): Blob {
  const whole = new Uint8Array(size);
  whole.set(bytes);
  return new Blob([whole], { type });
}

interface Drawing { readonly width: number; readonly height: number }

/** A browser that opens every picture at this size and draws what it is told to. */
function browser(width: number, height: number, drawn: Blob | null = new Blob(["small"], { type: "image/jpeg" })) {
  const drawings: Drawing[] = [];
  const closed = vi.fn(() => undefined);
  const tools: PhotoTools = {
    open: () => Promise.resolve({ width, height, source: document.createElement("canvas"), close: closed }),
    draw: (_picture, w, h) => {
      drawings.push({ width: w, height: h });
      return Promise.resolve(drawn);
    },
  };
  return { tools, drawings, closed };
}

const cannotOpen: PhotoTools = { open: () => Promise.reject(new Error("no")), draw: () => Promise.resolve(null) };

afterEach(() => { vi.unstubAllGlobals(); });

describe("a photograph of the night", () => {
  it.each<readonly [string, number, number, Drawing]>([
    ["wide", 4032, 3024, { width: 2048, height: 1536 }],
    ["tall", 3024, 4032, { width: 1536, height: 2048 }],
    ["small already", 800, 600, { width: 800, height: 600 }],
    ["a strip", 9000, 2, { width: 2048, height: 1 }],
  ])("is at most 2048 pixels on its longest side: %s", (_name, width, height, size) => {
    expect(drawnSize(width, height)).toEqual(size);
  });

  it("is drawn again also when it is small enough, which leaves out where it was taken and on whose phone", async () => {
    const { tools, drawings, closed } = browser(800, 600);
    const taken = picture(JPEG, "image/jpeg");
    const made = await makeNightPhoto(taken, tools);
    expect(made.ok && made.photo !== taken && made.photo.type === "image/jpeg").toBe(true);
    expect(drawings).toEqual([{ width: 800, height: 600 }]);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("goes as it is where the browser cannot draw it and the store takes its kind, whatever it was called", async () => {
    for (const [bytes, kind] of [[JPEG, "image/jpeg"], [PNG, "image/png"], [WEBP, "image/webp"]] as const) {
      const made = await makeNightPhoto(picture(bytes), cannotOpen);
      expect(made.ok ? [made.photo.type, made.photo.size] : made.words).toEqual([kind, 12]);
    }
    const right = picture(PNG, "image/png");
    expect(await makeNightPhoto(right, cannotOpen)).toEqual({ ok: true, photo: right });
  });

  it("goes as it is when the browser hands back nothing, or nothing it can use, and lets go of what it opened", async () => {
    const taken = picture(JPEG, "image/jpeg");
    for (const drawn of [null, new Blob([], { type: "image/jpeg" }), new Blob(["x"], { type: "image/png" })]) {
      const { tools, closed } = browser(4032, 3024, drawn);
      expect(await makeNightPhoto(taken, tools)).toEqual({ ok: true, photo: taken });
      expect(closed).toHaveBeenCalledTimes(1);
    }
    expect(await makeNightPhoto(taken, browser(0, 0).tools)).toEqual({ ok: true, photo: taken });
  });

  it("is refused in words when it is no picture the store takes, or too large to go as it is", async () => {
    expect(await makeNightPhoto(picture([0x25, 0x50, 0x44, 0x46], "image/jpeg"), cannotOpen)).toEqual({ ok: false, words: NOT_A_PHOTOGRAPH });
    expect(await makeNightPhoto(picture([]), cannotOpen)).toEqual({ ok: false, words: NOT_A_PHOTOGRAPH });
    expect(await makeNightPhoto(picture(JPEG, "image/jpeg", NIGHT_PHOTO_MAX_BYTES + 1), cannotOpen)).toEqual({ ok: false, words: TOO_LARGE_A_PHOTOGRAPH });
    expect((await makeNightPhoto(picture(JPEG, "image/jpeg", NIGHT_PHOTO_MAX_BYTES), cannotOpen)).ok).toBe(true);
  });

  it("asks the browser for the picture the right way up, and draws it on white", async () => {
    const drawn = new Blob(["small"], { type: "image/jpeg" });
    const open = vi.fn(() => Promise.resolve({ width: 3024, height: 4032, close: () => undefined }));
    vi.stubGlobal("createImageBitmap", open);
    const steps: string[] = [];
    const context = {
      fillStyle: "", imageSmoothingQuality: "low",
      fillRect: (...at: readonly number[]) => { steps.push(`${context.fillStyle} ${at.join(",")}`); },
      drawImage: (_source: unknown, ...at: readonly number[]) => { steps.push(`picture ${at.join(",")} ${context.imageSmoothingQuality}`); },
    };
    const canvas = { width: 0, height: 0, getContext: () => context, toBlob: (done: (blob: Blob) => void, type: string, quality: number) => { steps.push(`${type} ${String(quality)}`); done(drawn); } };
    vi.stubGlobal("document", { createElement: () => canvas });
    const taken = picture(JPEG, "image/jpeg");
    expect(await makeNightPhoto(taken)).toEqual({ ok: true, photo: drawn });
    expect(open).toHaveBeenCalledWith(taken, { imageOrientation: "from-image" });
    expect([canvas.width, canvas.height]).toEqual([1536, 2048]);
    expect(steps).toEqual(["#ffffff 0,0,1536,2048", "picture 0,0,1536,2048 high", "image/jpeg 0.85"]);
  });
});
