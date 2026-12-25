import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Camera, Scene, WebGLRenderer } from "three";
import type { WebGPURenderer } from "three/webgpu";
import { API, CONFIG_ID, GRAND_HALL_SPACE, PLAN_CONFIG, VENUE, stubPlannerBootstrap, waitForCurtainGone } from "./support/plan-bootstrap.js";
import { grandHallDinner180 } from "../src/floor/assembly/fixture.js";

// ---------------------------------------------------------------------------
// E2E: the Grand Assembly (goal 03, S5 Layout Recall + S6), on for everyone.
//
// A saved Grand Hall layout assembles itself the first time it opens on a
// device (`?assembly=accio`: every time), comes to rest as placed and hands
// the camera back on its final framing; Escape snaps it to the true state; the
// visible Skip plays it on at speed to its end, then fades and is gone; once
// seen, it opens as placed and Present replays it. Where the device asks for
// reduced motion it plays only when asked for (Present, or a link that names
// it), and the Skip's first press ends it. Nothing is written back
// while it plays. The Skip's `data-playing` and `data-fast`, and whether it is
// mounted at all, are the honesty surface the assertions key off: only end
// states, never a frame of the show.
// ---------------------------------------------------------------------------

/** One change in an opening: ms from the page's navigation start, what changed, and what it became. */
type OpeningEvent = readonly [number, string, string | number | boolean | null];

/** The opening's change log (window.__assemblyOpening): each watched value, as it changed. */
interface OpeningLog {
  readonly events: OpeningEvent[];
  /** Notes a value; only a change from its last noted value is kept. */
  readonly note: (what: string, value: string | number | boolean | null) => void;
}

/** The slices of the app's stores the opening's log reads, imported by the URLs Vite serves them at. */
interface Watched<State> {
  readonly getState: () => State;
  readonly subscribe: (listener: () => void) => () => void;
}
interface RecallModule {
  readonly useAssemblyRecallStore: Watched<{ readonly request: { readonly nonce: number } | null; readonly active: boolean; readonly onStage: boolean }>;
}
interface EditorModule {
  readonly useEditorStore: Watched<{ readonly isLoading: boolean; readonly objects: readonly unknown[]; readonly space: { readonly name: string } | null }>;
}
interface CockpitModule {
  readonly useCockpitStore: Watched<{ readonly walkMode: boolean; readonly layerMode: string }>;
}
interface PlacementModule {
  readonly usePlacementStore: Watched<{ readonly placedItems: readonly unknown[] }>;
}
interface PresentationModule {
  /** What the room draws in place of the furniture as placed; null while it stands as placed. */
  readonly currentFurniturePresentation: () => unknown;
  readonly subscribeFurniturePresentation: (listener: (frame: unknown) => void) => () => void;
}

declare global {
  interface Window {
    __assemblyOpening?: OpeningLog;
    __venPerf?: { gl: WebGLRenderer | WebGPURenderer; scene: Scene; camera: Camera };
    /** Every state the Assembly's control has shown since the test began watching it. */
    __assemblyControl?: string[];
    /** Whether the Skip has appeared at all since the page loaded. */
    __assemblySkipSeen?: boolean;
    /** How many Skips the room has been given since the test began watching the first. */
    __assemblySkipsAdded?: number;
    /** Whether the room was ever shown anything but the furniture as placed; undefined until it is watched. */
    __assemblyRoomTaken?: boolean;
    /** The own time of every pointer press the page has seen (its event's timeStamp). */
    __assemblyPresses?: number[];
  }
}

// Three rounds of twelve from the 180-seat dinner, as saved objects.
const SEATED = new Set(["ga-group-01", "ga-group-02", "ga-group-03"]);
const OBJECTS = grandHallDinner180()
  .filter((item) => item.groupId !== null && SEATED.has(item.groupId))
  .map((item, index) => ({
    id: `00000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
    configurationId: CONFIG_ID,
    assetDefinitionId: item.catalogueItemId,
    positionX: item.x.toFixed(3),
    positionY: item.y.toFixed(3),
    positionZ: item.z.toFixed(3),
    rotationX: "0",
    rotationY: item.rotationY.toFixed(6),
    rotationZ: "0",
    scale: "1",
    sortOrder: index,
    metadata: { groupId: item.groupId, ...(item.label === undefined || item.label === "" ? {} : { displayLabel: item.label }) },
  }));

/** The Assembly's last framing on a landscape screen (floor/assembly/accio.ts). */
const FINAL_CAMERA = [-9.9, 3.3, 4.0] as const;

/**
 * Logs an opening from the page's first moment (window.__assemblyOpening): the canvas, its scene mounting (the
 * development PerfMonitor's handle), the Assembly's code fetched and run, and the Skip with what it says.
 */
async function watchOpenings(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const events: OpeningEvent[] = [];
    const last = new Map<string, string | number | boolean | null>();
    const note = (what: string, value: string | number | boolean | null): void => {
      if (last.has(what) && last.get(what) === value) return;
      last.set(what, value);
      if (events.length < 1000) events.push([Math.round(performance.now()), what, value]);
    };
    window.__assemblyOpening = { events, note };
    /** Long tasks have their own budget, so a slow renderer's cannot crowd the opening's steps out of the log. */
    let longTasks = 0;
    let perf: Window["__venPerf"];
    Object.defineProperty(window, "__venPerf", {
      configurable: true,
      get: () => perf,
      set: (value: Window["__venPerf"]) => { perf = value; note("scene", true); },
    });
    new MutationObserver(() => {
      note("canvas", document.querySelector("canvas") !== null);
      note("skip", document.querySelector(".assembly-replay")?.getAttribute("data-playing") ?? null);
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-playing"] });
    // The Assembly's code has run once its module, imported again by the same URL, resolves with the app's import.
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        // The development server's own address for it, or its chunk's in the built app.
        if (!/\/GrandAssembly(?:\.tsx|-[\w-]+\.js)(?:$|\?)/u.test(entry.name)) continue;
        note("code", "fetched");
        void import(/* @vite-ignore */ entry.name).then(() => { note("code", "run"); }, () => { note("code", "failed"); });
      }
    }).observe({ type: "resource", buffered: true });
    // The page's main thread held by one task for a quarter of a second or more (a shader compile, a long commit).
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.duration < 250 || longTasks >= 200) continue;
        longTasks += 1;
        events.push([Math.round(entry.startTime), "longtask", Math.round(entry.duration)]);
      }
    }).observe({ type: "longtask", buffered: true });
  });
}

/** Logs the Assembly's own steps from the app's stores, shared with these imports (one module per URL). */
async function watchAssemblyRecall(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const log = window.__assemblyOpening;
    if (log === undefined) return;
    const [recall, editor, cockpit, placement] = await Promise.all([
      import("/src/floor/assembly/recall.ts") as Promise<RecallModule>,
      import("/src/stores/editor-store.ts") as Promise<EditorModule>,
      import("/src/stores/cockpit-store.ts") as Promise<CockpitModule>,
      import("/src/stores/placement-store.ts") as Promise<PlacementModule>,
    ]);
    const read = (): void => {
      const assembly = recall.useAssemblyRecallStore.getState();
      log.note("request", assembly.request === null ? null : assembly.request.nonce);
      log.note("active", assembly.active);
      log.note("onStage", assembly.onStage);
      const layout = editor.useEditorStore.getState();
      log.note("layout", layout.isLoading ? "loading" : layout.objects.length);
      log.note("space", layout.space?.name ?? null);
      const view = cockpit.useCockpitStore.getState();
      log.note("walkMode", view.walkMode);
      log.note("layerMode", view.layerMode);
      log.note("placed", placement.usePlacementStore.getState().placedItems.length);
    };
    log.note("watched", true);
    read();
    for (const store of [recall.useAssemblyRecallStore, editor.useEditorStore, cockpit.useCockpitStore, placement.usePlacementStore]) {
      store.subscribe(read);
    }
  });
}

/** The opening's change log so far, one `ms what=value` per change. */
async function openingLog(page: Page): Promise<string> {
  const events = await page.evaluate(() => window.__assemblyOpening?.events ?? []);
  return events.map(([ms, what, value]) => `${ms.toString()} ${what}=${String(value)}`).join("\n");
}

/** Stubs the planner with a saved Grand Hall layout; returns the layout writes it saw. */
async function openSavedGrandHallLayout(page: Page, query: string): Promise<string[]> {
  const writes: string[] = [];
  await watchOpenings(page);
  await stubPlannerBootstrap(page);
  await page.route(`${API}/public/configurations/${CONFIG_ID}**`, (route) => {
    if (route.request().method() !== "GET") {
      writes.push(`${route.request().method()} ${route.request().url()}`);
      void route.fulfill({ status: 409, json: { error: "read-only in this test" } });
      return;
    }
    void route.fulfill({ json: { data: { ...PLAN_CONFIG, spaceId: GRAND_HALL_SPACE.id, name: "Dinner for 30", objects: OBJECTS } } });
  });
  await page.route(`${API}/venues/${VENUE.id}/spaces/${GRAND_HALL_SPACE.id}`, (route) => {
    void route.fulfill({ json: { data: GRAND_HALL_SPACE } });
  });
  await page.route(`${API}/venues/${VENUE.id}`, (route) => {
    void route.fulfill({ json: { data: { ...VENUE, spaces: [GRAND_HALL_SPACE] } } });
  });
  await page.goto(`/plan/${CONFIG_ID}${query}`);
  await watchAssemblyRecall(page);
  await page.waitForSelector("canvas", { timeout: 30_000 });
  return writes;
}

async function cameraPosition(page: Page): Promise<number[] | null> {
  return page.evaluate(() => {
    const camera = window.__venPerf?.camera;
    return camera === undefined ? null : [camera.position.x, camera.position.y, camera.position.z];
  });
}

/**
 * A double-click as a slow device lives it: two presses whose own times are 150 ms apart, the second handled only
 * once the page has done what `between` waits for. A press is judged by its own time (recall.ts), so however late
 * it is handled it is still the second click of that double-click. (Sent back to back, both presses reach the page
 * before the Assembly has taken the first one's request up, and the second meets no show at all.)
 */
async function doubleClick(page: Page, target: Locator, between: () => Promise<void>): Promise<void> {
  const box = await target.boundingBox();
  if (box === null) throw new Error("nothing on screen to double-click");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const session = await page.context().newCDPSession(page);
  // Seconds since the epoch, all a little in the past: none is ahead of the clock when it arrives.
  const at = Date.now() / 1000 - 0.5;
  await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, timestamp: at });
  await session.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1, timestamp: at + 0.01 });
  await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1, timestamp: at + 0.06 });
  await between();
  await session.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 2, timestamp: at + 0.16 });
  await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 2, timestamp: at + 0.21 });
  await session.detach();
}

function nearFinalFraming(position: readonly number[] | null): boolean {
  return position !== null && FINAL_CAMERA.every((value, index) => Math.abs((position[index] ?? Number.NaN) - value) < 0.01);
}

// The drawn hall and the show are GPU and CPU heavy: one at a time.
test.describe.configure({ mode: "default" });

// Since 26 Oct 2026 the Assembly is on for everyone: a layout plays the first time it opens on a device, and
// ?assembly=accio plays it on every open. The describe keeps its old title so the reviewed inventory's case
// identities stand.
test.describe("Grand Assembly behind ?assembly=accio", () => {
  // A cold first load also fetches the Assembly's code; the hold waits for it.
  test.setTimeout(210_000);

  // Every case says how its last opening went, step by step, passed or failed (T-742): a failure's report prints it.
  test.afterEach(async ({ page }, testInfo) => {
    const log = await openingLog(page).catch((error: unknown) => `unreadable: ${String(error)}`);
    testInfo.annotations.push({ type: "assembly-opening", description: log });
    await testInfo.attach("assembly-opening", { body: log, contentType: "text/plain" });
  });

  test("a saved layout that opens assembles itself, rests as placed and hands the camera back where it ended", async ({ page }) => {
    const writes = await openSavedGrandHallLayout(page, "?assembly=accio");
    const skip = page.locator(".assembly-replay");
    await expect(skip).toHaveAttribute("data-playing", "true", { timeout: 90_000 });
    // At rest the Skip is gone: Present replays the show.
    await expect(skip).toHaveCount(0, { timeout: 90_000 });
    // Handed back on its final framing, and it stays there.
    expect(nearFinalFraming(await cameraPosition(page))).toBe(true);
    await page.waitForTimeout(1_000);
    expect(nearFinalFraming(await cameraPosition(page))).toBe(true);
    // No frame of the show was ever saved.
    expect(writes).toEqual([]);
  });

  test("Escape snaps it to the true state at once", async ({ page }) => {
    await openSavedGrandHallLayout(page, "?assembly=accio");
    const skip = page.locator(".assembly-replay");
    await expect(skip).toHaveAttribute("data-playing", "true", { timeout: 60_000 });
    await page.keyboard.press("Escape");
    // The room is given back at once; the Skip fades out over its settle and is gone (on CI's renderer a frame or
    // two later).
    await expect(skip).toHaveCount(0, { timeout: 10_000 });
    expect(nearFinalFraming(await cameraPosition(page))).toBe(true);
  });

  test("with no flag a layout plays the first time it opens, the Skip hurries it to its end, and it then opens as placed", async ({ page }) => {
    await openSavedGrandHallLayout(page, "");
    const control = page.locator(".assembly-replay");
    await expect(control).toHaveAttribute("data-playing", "true", { timeout: 90_000 });
    // Every state the control shows from here, and every Skip the room is given after it, read once the show is
    // over. On CI's software renderer a frame takes longer than the Skip's settle, so only end states are asserted.
    // (The Skip's second press, a press as the show comes to rest and the settle itself are stepped frame by frame
    // in GrandAssembly.test.tsx and AssemblyReplay.test.tsx.)
    await control.evaluate((element) => {
      const shown: string[] = [];
      const note = (): void => {
        shown.push(`${element.getAttribute("data-playing") ?? ""} ${element.getAttribute("data-fast") ?? ""} ${element.textContent ?? ""}`);
      };
      note();
      new MutationObserver(note).observe(element, { attributes: true, childList: true, characterData: true, subtree: true });
      window.__assemblyControl = shown;
      // A Skip mounted again after this one would be the show starting over.
      window.__assemblySkipsAdded = 0;
      const host = element.parentElement;
      if (host !== null) {
        new MutationObserver((records) => {
          for (const record of records) {
            for (const node of record.addedNodes) {
              if (node instanceof Element && node.matches(".assembly-replay")) window.__assemblySkipsAdded = (window.__assemblySkipsAdded ?? 0) + 1;
            }
          }
        }).observe(host, { childList: true });
      }
    });
    // The visible Skip: the show plays on at speed to its end, comes to rest as placed, and the Skip is gone.
    await control.click();
    await expect(control).toHaveCount(0, { timeout: 90_000 });
    await page.waitForTimeout(2_000);
    const shown = await page.evaluate(() => window.__assemblyControl ?? []);
    expect(shown).toContain("true true Skip to the end");
    // It never started the show again: no Skip came back once this one had gone.
    expect(await page.evaluate(() => window.__assemblySkipsAdded)).toBe(0);
    await expect(control).toHaveCount(0);
    // Seen on this device now: the next open is the layout as placed, and nothing plays. The Skip is watched for
    // from the reloaded page's first moment.
    await page.addInitScript(() => {
      window.__assemblySkipSeen = false;
      new MutationObserver(() => {
        if (document.querySelector(".assembly-replay") !== null) window.__assemblySkipSeen = true;
      }).observe(document, { childList: true, subtree: true });
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    // The reloaded page keeps a log of its own opening.
    await watchAssemblyRecall(page);
    await page.waitForSelector("canvas", { timeout: 30_000 });
    // Present names the replay once the Assembly is on its stage over the layout: the planner is there to watch.
    const present = page.getByRole("button", { name: "Present: watch the room set itself" });
    await expect(present).toBeEnabled({ timeout: 60_000 });
    await page.waitForTimeout(3_000);
    expect(await page.evaluate(() => window.__assemblySkipSeen)).toBe(false);
    await expect(control).toHaveCount(0);
    // Present replays it, with the Skip for the show.
    await present.click();
    await expect(control).toHaveAttribute("data-playing", "true", { timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(control).toHaveCount(0, { timeout: 10_000 });
  });

  test("where the device asks for reduced motion a layout opens as placed, and plays for a press on Present or a link that names the show", async ({ page }) => {
    // The planner opens twice in this case, each time cold.
    test.setTimeout(300_000);
    // Windows with Animation effects off and a phone with Reduce Motion on both answer the planner like this.
    await page.emulateMedia({ reducedMotion: "reduce" });
    // The Skip is watched for from the page's first moment: on a plain link it must never appear.
    await page.addInitScript((built) => {
      window.__assemblySkipSeen = false;
      new MutationObserver(() => {
        if (document.querySelector(".assembly-replay") !== null) window.__assemblySkipSeen = true;
      }).observe(document, { childList: true, subtree: true });
      // Each pointer press's own time, as the page is given it.
      const presses: number[] = [];
      window.__assemblyPresses = presses;
      window.addEventListener("pointerdown", (event) => { presses.push(event.timeStamp); }, true);
      // So is the room: its furniture channel is watched on the app's own module (imported again by the URL the
      // page fetched it by) for anything shown in place of the furniture as placed, a hold's empty room included.
      const watch = (channelModule: Promise<PresentationModule>): void => {
        void channelModule.then((channel) => {
          window.__assemblyRoomTaken = channel.currentFurniturePresentation() !== null;
          channel.subscribeFurniturePresentation((frame) => {
            if (frame !== null) window.__assemblyRoomTaken = true;
          });
        }, () => undefined);
      };
      // The built app's chunk for it has a name of its own; the module's address stands beside it (case-modules.ts).
      if (built) {
        watch(import("/src/floor/presentation-channel.ts") as Promise<PresentationModule>);
        return;
      }
      let watching = false;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (watching || !entry.name.includes("/floor/presentation-channel.ts")) continue;
          watching = true;
          watch(import(/* @vite-ignore */ entry.name) as Promise<PresentationModule>);
        }
      }).observe({ type: "resource", buffered: true });
    }, process.env["E2E_WEB_SERVER"] === "built");
    const writes = await openSavedGrandHallLayout(page, "");
    const control = page.locator(".assembly-replay");
    // The layout is simply there: Present is offered over it, and nothing has played.
    const present = page.getByRole("button", { name: "Present: watch the room set itself" });
    await expect(present).toBeEnabled({ timeout: 90_000 });
    // Present is enabled under the arrival's curtain too, which would take the double-click below.
    await waitForCurtainGone(page);
    await page.waitForTimeout(3_000);
    expect(await page.evaluate(() => window.__assemblySkipSeen)).toBe(false);
    await expect(control).toHaveCount(0);
    // Nothing took the room at any moment, not even a hold: the furniture has stood as placed throughout.
    expect(await page.evaluate(() => window.__assemblyRoomTaken)).toBe(false);
    // A press on Present asks to see it: the show plays, with its Skip. A double-click is one such press: its
    // second click must not end the show it has just asked for.
    await doubleClick(page, present, async () => {
      // The show has the room by the time the second click is handled: taken as a new press, it would end it.
      await expect(control).toHaveAttribute("data-playing", "true", { timeout: 30_000 });
    });
    // Its two presses reached the page 150 ms apart by their own times, whatever the page took over the first.
    const presses = await page.evaluate(() => window.__assemblyPresses ?? []);
    const gap = (presses[presses.length - 1] ?? Number.NaN) - (presses[presses.length - 2] ?? Number.NaN);
    expect(gap).toBeGreaterThan(140);
    expect(gap).toBeLessThan(160);
    await expect(control).toHaveAttribute("data-playing", "true", { timeout: 30_000 });
    // The room is the show's now (so the watch above is on the app's own channel).
    expect(await page.evaluate(() => window.__assemblyRoomTaken)).toBe(true);
    // There the Skip is never a faster show: it says it ends the show, and its first press does. Every state it
    // shows from here is recorded, and read once it has gone.
    await expect(control).toHaveText("Skip to the end", { timeout: 30_000 });
    await expect(control).toHaveAttribute("data-fast", "false", { timeout: 30_000 });
    await control.evaluate((element) => {
      const shown: string[] = [];
      const note = (): void => {
        shown.push(`${element.getAttribute("data-playing") ?? ""} ${element.getAttribute("data-fast") ?? ""} ${element.textContent ?? ""}`);
      };
      note();
      new MutationObserver(note).observe(element, { attributes: true, childList: true, characterData: true, subtree: true });
      window.__assemblyControl = shown;
    });
    // Half a second after the press that asked, a press is its own again: this one waits a full second.
    await page.waitForTimeout(1_000);
    await control.click();
    await expect(control).toHaveCount(0, { timeout: 10_000 });
    const shown = await page.evaluate(() => window.__assemblyControl ?? []);
    expect(shown).toContain("true false Skip to the end");
    // It was never played on at speed.
    expect(shown.filter((state) => state.split(" ")[1] === "true")).toEqual([]);
    // A link that names the show asks too: it plays as the layout opens.
    await page.goto(`/plan/${CONFIG_ID}?assembly=accio`);
    await watchAssemblyRecall(page);
    await expect(control).toHaveAttribute("data-playing", "true", { timeout: 90_000 });
    await page.keyboard.press("Escape");
    await expect(control).toHaveCount(0, { timeout: 10_000 });
    // Nothing of any show was saved.
    expect(writes).toEqual([]);
  });
});
