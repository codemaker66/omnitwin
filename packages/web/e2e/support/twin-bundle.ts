import { expect, type Page } from "@playwright/test";
import type { TwinManifest, TwinScanNode } from "@omnitwin/types";
import { TWIN_FIXTURE_TILE_DATA_URI } from "../../src/twin/__fixtures__/twin-fixture.js";

// ---------------------------------------------------------------------------
// The tour's capture, as the browser tests give it to the page. Real bundles
// are not in the repository (packages/web/public/twin/), so each request for
// one is answered here: the manifest the test passes in, one 1×1 picture for
// every tile, and a mesh with nothing in it.
//
// twin-performance.spec.ts keeps a copy of its own: its bytes are pinned
// (.github/gpu/source_manifest.py).
// ---------------------------------------------------------------------------

export const MANIFEST_ROUTE = "**/twin/trades-hall/manifest.json";
const TILE_ROUTE = "**/twin/trades-hall/tiles/**";
export const MESH_ROUTE = "**/twin/trades-hall/mesh/dollhouse.glb";

const TILE_BYTES = Buffer.from(
  TWIN_FIXTURE_TILE_DATA_URI.slice(TWIN_FIXTURE_TILE_DATA_URI.indexOf(",") + 1),
  "base64",
);

/**
 * A valid GLB 2.0 scene with no geometry. Dollhouse and plan are offered only
 * for a bundle with a mesh, and with this one they mount their real loader
 * path without a real dollhouse in the repo. The orbit camera is framed
 * from the NODE extent (TwinViewer's nodeExtent), not from the mesh, so an
 * empty scene still produces a real vantage.
 */
function minimalGlbBytes(): Buffer {
  const json = Buffer.from(
    JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{}] }),
    "utf8",
  );
  const padding = (4 - (json.byteLength % 4)) % 4;
  const jsonChunk = Buffer.concat([json, Buffer.alloc(padding, 0x20)]);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(header.byteLength + jsonChunk.byteLength, 8);
  header.writeUInt32LE(jsonChunk.byteLength, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([header, jsonChunk]);
}

const MESH_BYTES = minimalGlbBytes();

/** Answers every request the page makes for the capture, with `manifest` as its manifest. */
export async function answerTwinBundle(page: Page, manifest: TwinManifest): Promise<void> {
  await page.route(MANIFEST_ROUTE, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(manifest),
    }),
  );
  await page.route(TILE_ROUTE, (route) =>
    route.fulfill({ status: 200, contentType: "image/webp", body: TILE_BYTES }),
  );
  await page.route(MESH_ROUTE, (route) =>
    route.fulfill({ status: 200, contentType: "model/gltf-binary", body: MESH_BYTES }),
  );
}

/** Level tripod, as in the shared fixture: an identity quaternion keeps the
 *  camera basis readable. */
const LEVEL: TwinScanNode["pose"]["q"] = [1, 0, 0, 0];

/** A viewpoint of a made-up scan graph, in synthetic metres. */
export function node(
  id: string,
  index: number,
  t: TwinScanNode["pose"]["t"],
  floor: number,
): TwinScanNode {
  return { id, index, pose: { q: LEVEL, t }, floor, roomSlug: null };
}

/**
 * Is this URL something the product serves, as opposed to somebody else's CDN?
 *
 * Chromium logs "Failed to load resource: the server responded with a status
 * of 404 ()" with no URL in the text, whosever server it was. A console
 * assertion that a third party can flip is not an assertion about this
 * product, so third-party failures are excluded BY ORIGIN and everything
 * first-party is kept, URL and all.
 *
 * Uncaught exceptions are never excluded: a thrown error is ours wherever the
 * script came from.
 */
function isFirstParty(url: string, pageUrl: string): boolean {
  try {
    return new URL(url).origin === new URL(pageUrl).origin;
  } catch {
    // Not a parseable absolute URL (about:blank, a data: line): treat it as
    // ours rather than quietly dropping it.
    return true;
  }
}

/** Runtime errors from the app itself, with any failed request NAMED. The walk
 *  and the picture tests count by other rules, each with its own collector. */
export function collectRuntimeErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const source = message.location().url;
    if (source !== "" && !isFirstParty(source, page.url())) return;
    errors.push(message.text());
  });
  page.on("response", (response) => {
    if (response.status() < 400) return;
    if (!isFirstParty(response.url(), page.url())) return;
    errors.push(`${String(response.status())} ${response.url()}`);
  });
  return errors;
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "the tour must never overflow horizontally").toBeLessThanOrEqual(1);
}
