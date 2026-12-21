import { expect, type Page, type TestInfo } from "@playwright/test";
import type { Camera, Scene, WebGLRenderer } from "three";
import type { WebGPURenderer } from "three/webgpu";
import { captureLaunchOptions } from "./support/capture-launch.js";
import {
  API,
  settleCockpit,
  stubPlannerBootstrap,
} from "./support/plan-bootstrap.js";
import { attachStageEvidence, readStageTimeline, recordStageTimeline, stageMilestone } from "./support/stage-timeline.js";
import { test } from "./support/staged-reception.js";

// A failing first attempt keeps its trace (the config's on-first-retry traces only a retry, and
// the browser release gate rejects a case that needed one). Screenshots stay off: the screencast
// would read back the WebGL stage every frame. Note that a full re-run of a CI run deletes the
// first attempt's artifacts, this trace with them: download them first.
test.use({ launchOptions: captureLaunchOptions, trace: { mode: "retain-on-first-failure", screenshots: false } });

/** The existing local first-paint limit for CARD A2, from the start of the navigation. */
const FIRST_PAINT_LIMIT_MS = 15_000;

// ---------------------------------------------------------------------------
// E2E: CARD A2 (G1b) — Resolve-over-blueprint load ("the room resolves")
//
// First paint is the architecture linework/proxy (procedural, no network);
// the captured splat streams in over it coarse-to-fine with a quiet caption.
// Shared Activity feedback stays honest; chrome remains usable during streaming.
// The capture's transfer is held to 50 Mbps via CDP. The staged fixture serves real
// descriptor-verified Reception bytes over HTTP rather than bypassing transfer. The
// first case holds it from the capture's first chunk, so that the first paint it times
// is the planner's own over the development server (staged-reception.ts); the second
// holds the whole page to it from the navigation, and times no first paint.
//
// The stage exposes `data-resolve-phase` (ink | developing | resolved |
// fallback) as the choreography's honesty surface — assertions key off it.
// ---------------------------------------------------------------------------

// Streaming + decoding the approximately 40 MB staged set is GPU/CPU-heavy; running
// these cases concurrently with other WebGL specs starves the renderers
// (same policy as public-config-flow.spec.ts).
test.describe.configure({ mode: "default" });

declare global {
  interface Window {
    __venPerf?: { gl: WebGLRenderer | WebGPURenderer; scene: Scene; camera: Camera };
    __setWalkMode?: (value: boolean) => void;
    __walkDebug?: {
      walkMode: boolean;
      roomSlug: string | null;
      hasAsset: boolean;
      hasWalkData: boolean;
    };
    __roomCamera?: {
      position: [number, number, number];
      yaw: number;
      pitch: number;
      contained: boolean;
    };
  }
}

const FIFTY_MBPS_BYTES_PER_SECOND = (50 * 1000 * 1000) / 8;
/** The latency the emulation adds to a request that crosses the network: none is answered sooner. */
const EMULATED_LATENCY_MS = 20;

async function throttleTo50Mbps(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send("Network.enable");
  await session.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: EMULATED_LATENCY_MS,
    downloadThroughput: FIFTY_MBPS_BYTES_PER_SECOND,
    uploadThroughput: FIFTY_MBPS_BYTES_PER_SECOND / 5,
  });
}

async function attachStageScreenshot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(name);
  const readNativeCanvas = async (): Promise<Buffer> => {
    const captureFrame = () => {
      const canvas = document.querySelector(".cockpit-stage canvas");
      const runtime = window.__venPerf;
      const renderer = runtime?.gl;
      if (!(canvas instanceof HTMLCanvasElement) || !canvas.isConnected
        || canvas.width <= 0 || canvas.height <= 0 || canvas.dataset["renderer"] !== "three-native"
        || runtime === undefined || renderer === undefined || renderer.domElement !== canvas
        || renderer.getRenderTarget() !== null) {
        throw new Error("Stage evidence requires the live application-owned native canvas");
      }
      const rect = canvas.getBoundingClientRect();
      if (window.devicePixelRatio !== 1 || rect.width !== canvas.width || rect.height !== canvas.height
        || rect.x < 0 || rect.y < 0 || rect.right > window.innerWidth || rect.bottom > window.innerHeight) {
        throw new Error("Stage evidence requires the unchanged full-resolution DPR1 canvas");
      }
      const splatInstances: number[] = [];
      runtime.scene.traverseVisible((object) => {
        if (!("isGaussianSplat" in object) || object.isGaussianSplat !== true || !("geometry" in object)) return;
        const geometry = object.geometry;
        if (typeof geometry === "object" && geometry !== null && "instanceCount" in geometry
          && typeof geometry.instanceCount === "number") splatInstances.push(geometry.instanceCount);
      });
      return {
        x: rect.x + window.scrollX, y: rect.y + window.scrollY, width: canvas.width, height: canvas.height,
        backend: canvas.dataset["backend"], viewport: [window.innerWidth, window.innerHeight],
        camera: { position: runtime.camera.position.toArray(), quaternion: runtime.camera.quaternion.toArray() },
        splatInstances,
      };
    };
    // Capture the already-presented application canvas without another scene
    // draw or Playwright's stability/snapshot round trips. Keep the same full
    // host deadline, live-canvas guards, crop dimensions and PNG evidence.
    const started = performance.now();
    const details: Record<string, unknown> = { method: "CDP compositor crop", deadlineMs: 15_000 };
    const mark = (stage: string): void => { details[stage] = performance.now() - started; };
    const readback = (async (): Promise<string> => {
      const session = await page.context().newCDPSession(page);
      mark("sessionReadyMs");
      try {
        const response = await session.send("Runtime.evaluate", {
          expression: `(${captureFrame.toString()})()`,
          returnByValue: true,
        });
        mark("boundsReadMs");
        if (response.exceptionDetails !== undefined) {
          throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
        }
        const value: unknown = response.result.value;
        if (typeof value !== "object" || value === null
          || !("x" in value) || typeof value.x !== "number" || !Number.isFinite(value.x)
          || !("y" in value) || typeof value.y !== "number" || !Number.isFinite(value.y)
          || !("width" in value) || typeof value.width !== "number" || !Number.isSafeInteger(value.width) || value.width < 1
          || !("height" in value) || typeof value.height !== "number" || !Number.isSafeInteger(value.height) || value.height < 1) {
          throw new Error("Native canvas capture did not return valid bounds");
        }
        Object.assign(details, value);
        const screenshot = await session.send("Page.captureScreenshot", {
          format: "png", fromSurface: true, captureBeyondViewport: false,
          clip: { x: value.x, y: value.y, width: value.width, height: value.height, scale: 1 },
        });
        mark("pixelsReadMs");
        const png = Buffer.from(screenshot.data, "base64");
        details["pngBytes"] = png.byteLength;
        if (png.length < 24 || !png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          || png.toString("ascii", 12, 16) !== "IHDR"
          || png.readUInt32BE(16) !== value.width || png.readUInt32BE(20) !== value.height) {
          throw new Error("Native canvas capture changed the image dimensions");
        }
        return `data:image/png;base64,${screenshot.data}`;
      } finally {
        await session.detach();
        mark("sessionDetachedMs");
      }
    })();
    let readTimeout: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      readTimeout = setTimeout(() => { reject(new Error("Native canvas readback exceeded 15000 ms")); }, 15_000);
    });
    try {
      const dataUrl = await Promise.race([readback, deadline]).finally(() => { clearTimeout(readTimeout); });
      expect(dataUrl).toMatch(/^data:image\/png;base64,/);
      return Buffer.from(dataUrl.slice("data:image/png;base64,".length), "base64");
    } finally {
      mark("totalMs");
      await testInfo.attach(`${name}.capture.json`, { body: JSON.stringify(details, null, 2), contentType: "application/json" });
    }
  };
  // Preserve the existing pre-read wait and one blank-image recovery attempt.
  await page.waitForTimeout(400);
  let screenshot = await readNativeCanvas();
  const { writeFileSync } = await import("node:fs");
  writeFileSync(path, screenshot);
  if (screenshot.byteLength <= 15_000) {
    // Blank buffer may race a recovery remount; settle + reshoot once.
    // A persistently blank canvas still fails the existing evidence limit.
    await settleCockpit(page);
    await page.waitForTimeout(1_000);
    screenshot = await readNativeCanvas();
    writeFileSync(path, screenshot);
  }
  expect(screenshot.byteLength).toBeGreaterThan(15_000);
  await testInfo.attach(name, { body: screenshot, contentType: "image/png" });
}

/** How the page's own requests, the ones its development server answers, were answered, in ms. */
interface OwnRequests {
  /** Requests that crossed the network: a request the browser's cache answered is not one. */
  readonly count: number;
  readonly fastestMs: number;
  /** The slowest of the fastest tenth, and the median: where the bulk of the requests were answered. */
  readonly tenthMs: number;
  readonly medianMs: number;
}

/**
 * Reads, from the page's own resource timing, how fast its own requests were answered: every request to its own
 * origin that crossed the network, but the capture's chunks, which the emulated link is there for. Under that link
 * none is answered in less than its latency, so one answered sooner did not cross it.
 */
async function readOwnRequests(page: Page): Promise<OwnRequests> {
  return page.evaluate(() => {
    const durations = performance.getEntriesByType("resource")
      .filter((entry): entry is PerformanceResourceTiming => entry instanceof PerformanceResourceTiming)
      .filter((entry) => entry.name.startsWith(`${window.location.origin}/`) && !entry.name.includes("/splats/") && entry.transferSize > 0)
      .map((entry) => entry.duration)
      .sort((a, b) => a - b);
    const at = (fraction: number): number => Math.round((durations[Math.floor(fraction * (durations.length - 1))] ?? Number.NaN) * 10) / 10;
    return { count: durations.length, fastestMs: at(0), tenthMs: at(0.1), medianMs: at(0.5) };
  });
}

/**
 * Reads the live stage's resolve phase. The planner tree can remount once
 * (~15 s in on local preview: the Clerk-JS failure flip re-renders the
 * provider tree — pre-existing app behavior, tracked as a follow-up), which
 * transiently duplicates the stage and honestly re-develops from cache.
 * Reading the last stage + polling to the SETTLED state keeps the card's
 * assertions true without masking real regressions.
 */
async function readPhase(page: Page): Promise<string> {
  return page.evaluate(() => {
    const stages = document.querySelectorAll(".cockpit-stage");
    const last = stages[stages.length - 1];
    return last?.getAttribute("data-resolve-phase") ?? "absent";
  });
}

async function readCaptionVisible(page: Page): Promise<string> {
  return page.evaluate(() => {
    const captions = document.querySelectorAll('[data-testid="room-resolve-caption"]');
    const last = captions[captions.length - 1];
    return last?.getAttribute("data-visible") ?? "absent";
  });
}

async function assertCaptureStillLoading(page: Page, totalChunks: number): Promise<void> {
  const progress = await page.evaluate(() => {
    const stage = document.querySelector(".cockpit-stage");
    const caption = document.querySelector('[data-testid="room-resolve-caption"]');
    const counts = caption?.textContent?.match(/(\d+) of (\d+) chunks/);
    return {
      phase: stage?.getAttribute("data-resolve-phase"),
      loaded: counts === undefined || counts === null ? null : Number(counts[1]),
      total: counts === undefined || counts === null ? null : Number(counts[2]),
    };
  });
  expect(progress.phase).toBe("developing");
  expect(progress.total).toBe(totalChunks);
  expect(progress.loaded).not.toBeNull();
  expect(progress.loaded).toBeLessThan(totalChunks);
}

test.describe("CARD A2: the room resolves over the blueprint", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("linework first, accessible progress and controls work while capture chunks are pending", async ({ page, stagedReception, workerEventLoop }, testInfo) => {
    test.setTimeout(240_000);

    await recordStageTimeline(page);
    await stubPlannerBootstrap(page);
    // Not at the navigation: the emulation is the whole page's, and from there it also holds the planner's own
    // requests, some nine hundred modules, to its latency, which is no part of the capture's transfer the limit
    // is for. On master's runs the first paint timed below read about 9 s with it held from the navigation, and
    // the reduced-motion case's, on the same route with no emulation in the same shard, 2.6 to 3.9 s.
    const chunkLimit = stagedReception.limitFromFirstChunk({ latencyMs: EMULATED_LATENCY_MS, bytesPerSecond: FIFTY_MBPS_BYTES_PER_SECOND });

    const startedAt = Date.now();
    // Only the navigation's commit: the document's `load` is not part of first paint.
    await page.goto("/plan?capture=1&space=reception-room", { waitUntil: "commit" });

    // The stage's canvas and pending resolve state must appear inside the
    // existing 15 s local limit, on the page's own clock from the start of the
    // navigation (support/stage-timeline.ts), so the runner's scheduling and its
    // wait for `load` are not counted as the page's. The page's clock still
    // counts a stalled Playwright worker (every request goes through it), so the
    // worker's own loop delay is printed beside it: CI's one 166 s first paint
    // (11 Nov 2026) is instrumented here, its cause still unresolved. This does
    // not claim that no capture bytes have arrived or qualify the separate
    // reference-device first-paint target.
    const firstPaintMs = await stageMilestone(page, "firstPaint", FIRST_PAINT_LIMIT_MS);
    // eslint-disable-next-line no-console -- deliberate: CARD-A2 timing evidence in the runner output
    console.log(`[CARD-A2] first paint (stage canvas + resolve attribute) ${firstPaintMs === null ? "not recorded" : `at ${String(Math.round(firstPaintMs))}ms`} in the page; the runner waited ${String(Date.now() - startedAt)}ms`);
    await attachStageEvidence(page, testInfo, "card-a2-first-paint", workerEventLoop);
    expect(firstPaintMs, `no first paint recorded within ${String(FIRST_PAINT_LIMIT_MS)} ms of the navigation (or the page stopped answering)`).not.toBeNull();
    expect(firstPaintMs).toBeLessThan(FIRST_PAINT_LIMIT_MS);
    await expect(page.locator(".cockpit-stage canvas").last()).toBeVisible();

    // The first paint is the planner's own work and the development server's: the emulated link is for the
    // capture's chunks, so the page's own requests must not have crossed it. The emulation answers none of its
    // requests in less than its latency, so the quickest of them says which link they were on.
    const own = await readOwnRequests(page);
    // eslint-disable-next-line no-console -- deliberate: CARD-A2 timing evidence in the runner output
    console.log(`[CARD-A2] the page's own requests by its first paint: ${String(own.count)} crossed the network, answered in ${String(own.fastestMs)}ms at the quickest, ${String(own.tenthMs)}ms for the quickest tenth, ${String(own.medianMs)}ms at the median; the emulated link's latency is ${String(EMULATED_LATENCY_MS)}ms`);
    expect(own.count, "the page's resource timing recorded none of its own requests that crossed the network").toBeGreaterThan(0);
    expect(own.fastestMs, `the page's own requests were held to the emulated link: the quickest took ${String(own.fastestMs)} ms and that link answers none in less than ${String(EMULATED_LATENCY_MS)} ms`).toBeLessThan(EMULATED_LATENCY_MS);

    // The develop begins: caption appears with honest chunk progress.
    await expect
      .poll(() => readPhase(page), { timeout: 90_000, message: "waiting for developing" })
      .toBe("developing");
    // The chunks stream under the limit: it begins with the first one asked for, and a limit that never began
    // would leave them unthrottled and the pending-state checks below to pass or fail by chance.
    await expect
      .poll(() => chunkLimit.beganAt() !== null, { timeout: 30_000, message: "waiting for the capture's first chunk to be asked for under the 50 Mbps limit" })
      .toBe(true);
    const limitBeganAt = chunkLimit.beganAt();
    // eslint-disable-next-line no-console -- deliberate: CARD-A2 timing evidence in the runner output
    console.log(`[CARD-A2] the 50 Mbps limit began ${limitBeganAt === null ? "(not recorded)" : `${String(limitBeganAt - startedAt)}ms after the navigation`} on the runner's clock, with the capture's first chunk`);
    const caption = page.getByTestId("room-resolve-caption").last();
    await expect(caption).toBeVisible();
    await expect(caption).toContainText("Loading captured room · Reception Room ·");

    // Shared Activity motion accompanies the honest capture progress.
    await expect(caption).toHaveAttribute("role", "status");
    await expect(caption).toHaveAttribute("aria-live", "polite");

    // Interactive during the stream: chrome answers input while chunks land.
    // Check both sides of the input before any costly GPU screenshot readback.
    await assertCaptureStillLoading(page, stagedReception.files.length);
    const more = page.getByRole("button", { name: "More planner tools" });
    await more.click();
    await page.getByText("Scene overlays", { exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "Guest flow" })).toBeVisible();
    await assertCaptureStillLoading(page, stagedReception.files.length);
    await more.click();
    await expect(page.getByTestId("planner-toolbar")).not.toBeVisible();

    // Retain a visual receipt after interaction. Readback can be slow, so this
    // screenshot is not used to establish a particular streaming milestone.
    await attachStageScreenshot(page, testInfo, "card-a2-after-controls.png");

    // The room resolves: every chunk arrives, the caption exits, the phase
    // settles. The CDP transfer limit is configured, not independently measured.
    // A recovery remount may
    // honestly re-develop once from cache — poll to the SETTLED state where
    // the phase is resolved AND the caption has exited.
    await expect
      .poll(async () => `${await readPhase(page)}|${await readCaptionVisible(page)}`, {
        timeout: 180_000,
        message: "waiting for resolved phase with the caption exited",
      })
      .toBe("resolved|false");
    const settledMs = (await readStageTimeline(page))?.settled ?? null;
    // eslint-disable-next-line no-console -- deliberate: CARD-A2 timing evidence in the runner output
    console.log(`[CARD-A2] resolved ${String(stagedReception.files.length)} chunks ${settledMs === null ? "(not recorded)" : `at ${String(Math.round(settledMs))}ms`} in the page (runner ${String(Date.now() - startedAt)}ms); 50 Mbps configured`);

    expect([...stagedReception.requestedFiles].sort()).toEqual([...stagedReception.files].sort());

    // Settle window for the demand-driven paint, then final evidence.
    await page.waitForTimeout(6_000);
    await attachStageScreenshot(page, testInfo, "card-a2-resolve-complete.png");
  });

  test("staged: no package → the room STILL resolves, from the staged capture, under its label", async ({ page, stagedReception }, testInfo) => {
    // Stage S1 rewrote what a missing registry row means. Before, no package
    // was the fallback path (blueprint stays, nothing streams); that atelier
    // state is still unit-pinned for rooms with no capture at all
    // (use-room-runtime-splat.test.tsx). For a captured room, the staged tiles
    // now stream exactly like a registered package — the difference the user
    // must see is the chip: staged, never reviewed.
    test.setTimeout(240_000);
    await stubPlannerBootstrap(page);
    // Give the pending-state assertion an explicit streaming workload. Waiting
    // for the full page load on unthrottled local files can miss that state.
    await throttleTo50Mbps(page);
    await page.route(`${API}/assets/runtime-packages/latest*`, (route) => {
      void route.fulfill({ status: 404, json: { error: "runtime package not found" } });
    });

    await page.goto("/plan?capture=1&space=reception-room", { waitUntil: "domcontentloaded" });

    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 60_000});
    await expect
      .poll(() => readPhase(page), { timeout: 60_000, message: "waiting for the staged develop" })
      .toBe("developing");
    await expect
      .poll(() => readPhase(page), { timeout: 180_000, message: "waiting for the staged resolve" })
      .toBe("resolved");
    await expect(
      page.getByText("Captured layer staged from source — not yet registered or alignment-reviewed"),
    ).toBeVisible();
    expect([...stagedReception.requestedFiles].sort()).toEqual([...stagedReception.files].sort());
    await attachStageScreenshot(page, testInfo, "stage-s1-staged-resolve.png");
  });

  test("walk: stand in the captured room at eye level", async ({ page, stagedReception }) => {
    test.setTimeout(240_000);
    await stubPlannerBootstrap(page);
    await page.route(`${API}/assets/runtime-packages/latest*`, (route) => {
      void route.fulfill({ status: 404, json: { error: "runtime package not found" } });
    });

    await page.goto("/plan?space=reception-room");
    await page.waitForFunction(
      () => document.querySelector("[data-resolve-phase]")?.getAttribute("data-resolve-phase") === "resolved",
      undefined, { timeout: 180_000 },
    );
    await settleCockpit(page);

    // Walk entry goes through the dev store bridge, deliberately. The raw
    // click dispatches the identical store flip, but on some GPU/driver
    // combinations the FIRST frame rendered from inside the splat wedges the
    // GL thread for minutes (native hang, empty JS stack, starved evaluates),
    // non-deterministically. That is a driver-interaction investigation (see
    // docs/state/tasks.md T-560), not a behaviour this case can assert
    // through. The assertions below cover the resulting containment and eye
    // height; native entry and Escape exit remain separately unqualified.
    await page.evaluate(() => { window.__setWalkMode?.(true); });
    const walkToggle = page.getByTestId("planner-walk-toggle");
    await expect(walkToggle).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });

    let walkState = "";
    for (let sample = 0; sample < 20; sample += 1) {
      walkState = await page.evaluate(() => JSON.stringify({
        contained: window.__roomCamera?.contained ?? null,
        gates: window.__walkDebug ?? null,
      }));
      // eslint-disable-next-line no-console -- deliberate: walk-gate evidence in the runner output
      console.log(`[walk:${String(sample)}] ${walkState}`);
      if (walkState.includes('"contained":true')) break;
      await page.waitForTimeout(750);
    }
    expect(walkState).toContain('"contained":true');
    const eyeY = await page.evaluate(() => window.__roomCamera?.position[1] ?? 0);
    expect(eyeY).toBeGreaterThan(1);
    expect(eyeY).toBeLessThan(2.6);
    expect([...stagedReception.requestedFiles].sort()).toEqual([...stagedReception.files].sort());

  });

  // Quarantined under T-560: on this dev GPU class, ANY large camera teleport
  // across the full splat (walk entry by click) can wedge the GL thread
  // natively and non-deterministically — empty JS stack, starved evaluates,
  // minutes-long. Production hardware performs the same teleports fine (the
  // live /room spawns are the standing proof). Esc never leaves Walk (spec
  // 4.5, T-671 slice 5; unit-covered in CanvasLayerControls and the keymap);
  // this case re-arms when T-560 resolves.
  test.fixme("walk stays on Escape (T-560 GL teleport wedge on the walk entry)", async ({ page }) => {
    await stubPlannerBootstrap(page);
    await page.goto("/plan?space=reception-room");
    await page.evaluate(() => { window.__setWalkMode?.(true); });
    await page.keyboard.press("Escape");
    await expect
      .poll(() => page.evaluate(() => window.__walkDebug?.walkMode ?? null), { timeout: 15_000 })
      .toBe(true);
  });

});
