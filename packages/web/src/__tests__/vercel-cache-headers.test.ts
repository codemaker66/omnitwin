import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------------------
// Static-file caching in vercel.json. Without a rule Vercel serves public files
// with `max-age=0, must-revalidate`, so every visit re-validated every image
// and furniture model before use. Immutable caching is only safe for content
// whose URL changes when its bytes do; the rest may be reused briefly and
// refreshed in the background. HTML must never be cached: it names the hashed
// bundles of the current deploy. Nor must a file that is not there: a rule goes
// by the address alone, so "no such file" would be kept for a year too, by a
// browser that asked while a release was switching over (T-1083).
// ---------------------------------------------------------------------------

interface VercelHeaderRule {
  readonly source: string;
  readonly headers: readonly { readonly key: string; readonly value: string }[];
}

const root = join(import.meta.dirname, "..", "..");
const vercel = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8")) as {
  readonly headers: readonly VercelHeaderRule[];
  readonly rewrites: readonly { readonly source: string; readonly destination: string; readonly has?: unknown; readonly missing?: unknown }[];
};

const IMMUTABLE = "public, max-age=31536000, immutable";
const REVALIDATING = "public, max-age=3600, stale-while-revalidate=604800";
/** The function that answers for a file that is not there. */
const MISSING_FILE = "/api/missing-file";

function readGroup(source: string, start: number): { readonly body: string; readonly end: number } {
  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    if (character === "\\") { index += 1; continue; }
    if (character === "(") depth += 1;
    if (character === ")") {
      depth -= 1;
      if (depth === 0) return { body: source.slice(start + 1, index), end: index + 1 };
    }
  }
  throw new Error(`Unbalanced group in ${source}`);
}

/** The subset of Vercel's path-to-regexp syntax these rules use. */
function sourcePattern(source: string): RegExp {
  let pattern = "";
  for (let index = 0; index < source.length;) {
    const named = /^:[A-Za-z_]\w*/u.exec(source.slice(index));
    if (named !== null) {
      index += named[0].length;
      if (source[index] === "(") {
        const group = readGroup(source, index);
        pattern += `(${group.body})`;
        index = group.end;
      } else {
        pattern += "([^/]+)";
      }
    } else if (source[index] === "(") {
      const group = readGroup(source, index);
      pattern += `(${group.body})`;
      index = group.end;
    } else {
      pattern += (source[index] ?? "").replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
      index += 1;
    }
  }
  return new RegExp(`^${pattern}$`, "u");
}

function cacheControl(path: string): string[] {
  return vercel.headers
    .filter((rule) => sourcePattern(rule.source).test(path))
    .flatMap((rule) => rule.headers.filter((header) => header.key.toLowerCase() === "cache-control"))
    .map((header) => header.value);
}

function publicFiles(directory = join(root, "public")): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => entry.isDirectory()
    ? publicFiles(join(directory, entry.name))
    : [`/${relative(join(root, "public"), join(directory, entry.name)).replace(/\\/gu, "/")}`]);
}

describe("vercel.json static caching", () => {
  it("caches versioned furniture models and hash-named voice clips immutably", () => {
    expect(cacheControl("/models/furniture/bar-counter/v1/model.glb")).toEqual([IMMUTABLE]);
    expect(cacheControl("/models/furniture/burgess-turini-18-3/v1/chair.glb")).toEqual([IMMUTABLE]);
    expect(cacheControl("/trades-house-media/voice/00189cf6e65dbab6.mp3")).toEqual([IMMUTABLE]);
    expect(cacheControl("/assets/index-CZlYaL3j.js")).toEqual([IMMUTABLE]);
  });

  it("only lets unhashed files be reused briefly", () => {
    for (const path of ["/trades-house-media/voice/manifest.json", "/images/rooms/supplied/grand-hall.jpeg",
      "/images/venue/ladder/grand-hall-room-1535.webp", "/images/arrival/grand-hall-start-1280.webp",
      "/images/arrival/grand-hall-start-2560.webp", "/media/arrival/grand-hall-awaken-4k.mp4",
      "/media/arrival/grand-hall-awaken-1080p.mp4", "/rooms/grand-hall.jpg", "/room-plans/grand-hall.png",
      "/demo/cover.webp", "/trades-house-media/assets/achievement.png", "/th-building.png", "/favicon.svg",
      "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", "/site.webmanifest"]) {
      expect(cacheControl(path), path).toEqual([REVALIDATING]);
    }
    expect(cacheControl("/models/furniture/README.md")).toEqual([]);
    expect(cacheControl("/trades-house-media/voice/not-a-hash.mp3")).toEqual([]);
  });

  it("never caches the app document or its routes", () => {
    // A folder of pictures asked for by its own address is no picture: /demo/ is a page of the app, and the rest have none.
    for (const path of ["/", "/index.html", "/plan", "/room/grand-hall", "/images", "/diary", "/demo", "/demo/", "/images/",
      "/media/", "/rooms/", "/room-plans/", "/amissing-book", "/amissing-book/", "/amissing-book/index.html"]) {
      expect(cacheControl(path), path).toEqual([]);
    }
  });

  it("gives every published file at most one policy, immutable only where its URL is versioned", () => {
    const files = publicFiles();
    expect(files.length).toBeGreaterThan(100);
    for (const path of files) {
      const values = cacheControl(path);
      expect(values.length, path).toBeLessThanOrEqual(1);
      if (values[0] === IMMUTABLE) {
        // Supplied models and their previews (v1), crafted previews (crafted-vN), setup cards' pictures (setup-vN).
        expect(path, path).toMatch(/^\/(?:models\/furniture\/[^/]+\/(?:crafted-|setup-)?v\d+\/|trades-house-media\/voice\/[0-9a-f]{16}\.mp3$)/u);
      }
    }
    const voiceClips = files.filter((path) => path.startsWith("/trades-house-media/voice/") && path.endsWith(".mp3"));
    expect(voiceClips.length).toBeGreaterThan(0);
    for (const clip of voiceClips) expect(cacheControl(clip), clip).toEqual([IMMUTABLE]);
  });

  // Vercel looks for the file first and for a rewrite only when there is none, so these answer for nothing that exists.
  it("sends every missing file under an immutable rule to an answer of its own", () => {
    const immutable = vercel.headers.filter((rule) => rule.headers.some((header) => header.value === IMMUTABLE)).map((rule) => rule.source);
    expect(immutable.length).toBeGreaterThan(0);
    const answered = vercel.rewrites.filter((rule) => rule.destination === MISSING_FILE);
    expect(answered).toEqual(immutable.map((source) => ({ source, destination: MISSING_FILE })));
    // The first rule that fits is taken: these stand after every address that has something to show.
    expect(vercel.rewrites.slice(-answered.length)).toEqual(answered);
  });

  // What a function says about keeping goes before the rules of vercel.json.
  it("answers for a missing file that there is none, and that nobody is to keep that", async () => {
    const module = await import(/* @vite-ignore */ pathToFileURL(join(root, `${MISSING_FILE}.js`)).href) as {
      readonly default: (request: unknown, response: unknown) => void;
    };
    const response = { statusCode: 200, setHeader: vi.fn(), end: vi.fn() };
    module.default({}, response);
    expect(response.statusCode).toBe(404);
    expect(response.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    expect(response.end).toHaveBeenCalledTimes(1);
  });
});
