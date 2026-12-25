import { createHash } from "node:crypto";
import { runInThisContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { imageSize, publicAsset } from "../test/image-header.js";

// ---------------------------------------------------------------------------
// The printable leaflet's pictures. It used to fetch the supplied originals,
// 8.0 MB on every screen, though a phone draws the sheets at 0.3 of their
// size. It now names two copies of each (scripts/build-image-ladders.mjs): a
// phone starts with the small ones and gets the large ones, all at once, when
// the last has arrived. A picture must never be missing meanwhile, because
// somebody may print then.
// ---------------------------------------------------------------------------

interface Copy {
  readonly path: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly psnrDb: number;
  readonly maxChannelError: number;
}

interface Provenance {
  readonly transformation: { readonly encoding: string };
  readonly images: readonly {
    readonly source: { readonly path: string; readonly width: number; readonly height: number; readonly sha256: string };
    readonly variants: readonly Copy[];
  }[];
}

const FOLDER = "/trades-house-media/";
const html = publicAsset(`${FOLDER}leaflet.html`).toString("utf8").replaceAll("\r\n", "\n");
const provenance = JSON.parse(publicAsset(`${FOLDER}assets/leaflet/provenance.json`).toString("utf8")) as Provenance;
const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");
const matches = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].map((match) => match[1] ?? "");

/** The custom properties that one rule of the picture style sets, by name. */
function pictureRule(selector: string): ReadonlyMap<string, string> {
  const body = html.split(`\n${selector}{\n`)[1]?.split("\n}")[0];
  if (body === undefined) throw new Error(`The leaflet has no rule ${selector}.`);
  return new Map([...body.matchAll(/--([a-z-]+):url\(([^)]+)\);/gu)].map((match) => [match[1] ?? "", match[2] ?? ""]));
}

const large = pictureRule(":root");
const small = pictureRule(":root.small-pictures");
const smallCrests = matches(html, /<source media="\(max-width:500px\)" srcset="([^"]+)">/gu);
const largeCrests = matches(html, /<\/?source[^>]*><img src="([^"]+)"/gu);
const smallSet = [...small.values(), ...smallCrests];
const largeSet = [...large.values(), ...largeCrests];
const weight = (set: readonly string[]): number => set.reduce((sum, path) => sum + publicAsset(FOLDER + path).length, 0);

describe("the leaflet's pictures", () => {
  it("are two copies of each of the 24, and never an original", () => {
    expect(small.size).toBe(10);
    expect([...small.keys()]).toEqual([...large.keys()]);
    expect(smallCrests).toHaveLength(14);
    expect(largeCrests).toHaveLength(14);
    const named = matches(html, /(assets\/[\w./-]+)/gu);
    expect([...new Set(named)].sort()).toEqual([...new Set([...smallSet, ...largeSet, "assets/qr-trades-hall.svg"])].sort());

    // Each background and each crest names the small and the large copy of the same source.
    const pairs = provenance.images.map(({ variants }) => variants.map(({ path }) => path.slice(FOLDER.length)));
    const used = [...small].map(([name, path]) => [path, large.get(name)]).concat(smallCrests.map((path, index) => [path, largeCrests[index]]));
    expect(used.sort()).toEqual(pairs.sort());
    // Every background is drawn, and nothing is drawn that has no picture.
    expect(new Set(matches(html, /background:var\(--([a-z-]+)\)/gu))).toEqual(new Set(large.keys()));
  });

  it("weigh little: a phone's first set under 420 kB, the large set under 2 MB", () => {
    expect(weight(smallSet)).toBeLessThan(420_000);
    expect(weight(largeSet)).toBeLessThan(2_000_000);
    for (const path of smallSet) expect(publicAsset(FOLDER + path).length, path).toBeLessThan(140_000);
    for (const path of largeSet) expect(publicAsset(FOLDER + path).length, path).toBeLessThan(400_000);
  });

  it("are cut from the supplied pictures, without upscaling, and close to them", () => {
    expect(provenance.transformation.encoding).toMatch(/^WebP quality 86 /u);
    expect(provenance.images).toHaveLength(24);
    for (const { source, variants } of provenance.images) {
      const original = publicAsset(source.path);
      expect(sha256(original), source.path).toBe(source.sha256);
      expect(imageSize(original), source.path).toEqual({ width: source.width, height: source.height });
      expect(variants, source.path).toHaveLength(2);
      for (const copy of variants) {
        const bytes = publicAsset(copy.path);
        expect(sha256(bytes), copy.path).toBe(copy.sha256);
        expect(imageSize(bytes), copy.path).toEqual({ width: copy.width, height: copy.height });
        expect(copy.width, copy.path).toBeLessThanOrEqual(source.width);
        expect(Math.abs(copy.height - (copy.width * source.height) / source.width), copy.path).toBeLessThanOrEqual(0.5);
      }
      const [first, second] = variants;
      expect(first?.psnrDb, first?.path).toBeGreaterThanOrEqual(30);
      expect(second?.psnrDb, second?.path).toBeGreaterThanOrEqual(34.5);
    }
  });
});

describe("the leaflet's own script", () => {
  let asked: { readonly url: string; readonly arrive: () => void; readonly fail: () => void }[] = [];

  /** Opens the leaflet in a window that is as wide as a phone, or not, up to the end of its first pictures. */
  function open(isPhone: boolean): void {
    vi.stubGlobal("matchMedia", () => ({ matches: isPhone }));
    document.documentElement.className = "";
    document.documentElement.innerHTML = html
      .replace(/^[\s\S]*?<head>/u, "<head>")
      .replace(/<\/html>\s*$/u, "")
      .replace(/<link [^>]*>/gu, "");
    for (const script of matches(html, /<script>([\s\S]*?)<\/script>/gu)) runInThisContext(script);
    window.dispatchEvent(new Event("load"));
  }
  const settle = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0); }); };
  const drawnSmall = (): boolean => document.documentElement.classList.contains("small-pictures");

  beforeEach(() => {
    asked = [];
    vi.stubGlobal("Image", class {
      src = "";
      decode(): Promise<void> {
        return new Promise((arrive, reject) => { asked.push({ url: this.src, arrive, fail: () => { reject(new Error("no line")); } }); });
      }
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.className = "";
    document.documentElement.innerHTML = "<head></head><body></body>";
  });

  it("keeps a phone's small pictures until the last large one is there, so none is ever missing", async () => {
    open(true);
    expect(drawnSmall()).toBe(true);
    expect(asked.map(({ url }) => url).sort()).toEqual([...largeSet].sort());

    for (const picture of asked.slice(1)) picture.arrive();
    await settle();
    expect(drawnSmall()).toBe(true);
    expect(document.querySelectorAll("picture source")).toHaveLength(14);

    asked[0]?.arrive();
    await settle();
    expect(drawnSmall()).toBe(false);
    expect(document.querySelectorAll("picture source")).toHaveLength(0);
    expect(document.querySelectorAll("picture img")).toHaveLength(14);
  });

  it("stays with the small pictures when the line drops, and asks again when it is back", async () => {
    open(true);
    for (const picture of asked) picture.fail();
    await settle();
    expect(drawnSmall()).toBe(true);

    asked = [];
    window.dispatchEvent(new Event("online"));
    expect(asked).toHaveLength(24);
    for (const picture of asked) picture.arrive();
    await settle();
    expect(drawnSmall()).toBe(false);
  });

  it("starts with the large pictures on a wider window, and asks for nothing twice", () => {
    open(false);
    expect(drawnSmall()).toBe(false);
    expect(asked).toHaveLength(0);
  });
});
