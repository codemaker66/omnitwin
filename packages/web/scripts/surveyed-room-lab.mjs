// Captures one surveyed room from the development lab (/dev/surveyed-room) on
// this machine's own GPU: a screenshot of each pose asked for, at a grade.
//
// Needs the dev server running and the room's survey folder under
// packages/web/public. Writes PNGs and summary-<profile>.json to the output
// folder; nothing in the repository. The summary says what drew the frames
// (the backend and GPU of the renderer the page made, read through the page's
// bridge after each capture), keeps the console's errors and warnings beside
// the page's uncaught errors, and names the commit of the checkout this
// script is in with the number of paths changed since it: the tree a dev
// server started from this checkout serves.
//   node scripts/surveyed-room-lab.mjs --room /rooms/saloon/survey-2026-07-11 [--r <n>] \
//     [--base http://127.0.0.1:5213] [--out <folder>] [--profile desktop|tablet|phone|office|off] \
//     [--poses overview,plan,eye,ceiling,floor,0,3] [--photos full|half] [--exposure 1] [--glow 1]
//
// A revision left out (`--r`) is left to the page: the registry's where the
// folder is a listed room's, else 1. The summary says which the page asked
// the record at (`recordAskedAt`).
//
// A pose is a wall's id, one of the lab's names (overview, plan, eye, ceiling,
// floor) or a wall's index in the record (0 is the first wall), tried in that
// order as the page tries them: a wall's exact id wins, digits included.
// "walls" stands for every wall in turn, which is how each strip of the atlas
// is checked for its place and its orientation.
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { roomCaptureName } from "./room-capture-name.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}

/**
 * The commit of the checkout this script is in, and how many of its paths differ from that commit:
 * what a dev server started from this checkout serves. A capture of a server started elsewhere
 * (`--base`) is not of this tree, and nothing here can tell. Nulls where git cannot say.
 */
function checkout() {
  const here = dirname(fileURLToPath(import.meta.url));
  const git = (args) => execFileSync("git", args, { cwd: here, encoding: "utf8" });
  try {
    return { commit: git(["rev-parse", "HEAD"]).trim(), uncommittedPaths: git(["status", "--porcelain"]).split("\n").filter((row) => row !== "").length };
  } catch {
    return { commit: null, uncommittedPaths: null };
  }
}

const BASE = option("base", "http://127.0.0.1:5213");
const ROOM = option("room", null);
const REVISION = option("r", "");
const OUT = option("out", join(tmpdir(), "surveyed-room-lab"));
const PROFILE = option("profile", "desktop");
const POSES = option("poses", "overview,plan,eye,ceiling,floor").split(",").filter((pose) => pose.length > 0);
const PHOTOS = option("photos", null);
const EXPOSURE = Number(option("exposure", "1"));
const GLOW = Number(option("glow", "1"));

const DEVICES = {
  desktop: { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, isMobile: false, hasTouch: false },
  office: { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  tablet: { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  phone: { viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  off: { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, isMobile: false, hasTouch: false },
};

if (ROOM === null) throw new Error("Give the survey's public folder: --room /rooms/<slug>/survey-<date>");
const device = DEVICES[PROFILE];
if (device === undefined) throw new Error(`Unknown profile ${PROFILE}`);
if (!Number.isFinite(EXPOSURE) || !Number.isFinite(GLOW)) throw new Error("--exposure and --glow take numbers");
mkdirSync(OUT, { recursive: true });

const query = new URLSearchParams({ base: ROOM, render: PROFILE });
if (REVISION !== "") query.set("r", REVISION);
if (PHOTOS !== null) query.set("photos", PHOTOS);

const browser = await chromium.launch({
  // "chrome" is the installed Google Chrome, for a machine without Playwright's own Chromium.
  channel: option("channel", "chromium"),
  headless: true,
  args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-gpu-rasterization"],
});
const summary = { base: BASE, ...checkout(), room: ROOM, revision: REVISION === "" ? null : REVISION, recordAskedAt: null, profile: PROFILE, exposure: EXPOSURE, glow: GLOW, drawnBy: null, status: null, captures: [], pageErrors: [], console: [] };
console.log(`checkout: ${summary.commit ?? "unknown (git could not say)"}${summary.uncommittedPaths > 0 ? `, with ${summary.uncommittedPaths} uncommitted paths` : ""}`);
let failed = false;
try {
  const context = await browser.newContext(device);
  const page = await context.newPage();
  page.on("pageerror", (error) => {
    summary.pageErrors.push(error.message);
    console.error(`page error: ${error.message}`);
  });
  // What the page logged as an error or a warning (a WebGPU validation message is one of these, not an uncaught error).
  page.on("console", (message) => {
    const type = message.type();
    if (type === "error" || type === "warning") summary.console.push({ type, text: message.text() });
  });
  // The revision the page asks the record at: the one given here, or its own choice where none was (the
  // registry's for a listed room's folder, else 1). Read from the request, so the summary says what was drawn.
  page.on("request", (request) => {
    const asked = new URL(request.url());
    if (asked.pathname.endsWith("/survey.json")) summary.recordAskedAt = asked.searchParams.get("r");
  });
  await page.goto(`${BASE}/dev/surveyed-room?${query.toString()}`, { waitUntil: "domcontentloaded" });
  // Ready, or failed: a room that cannot be loaded says so at once instead of timing out.
  await page.waitForFunction(() => {
    const lab = window.__roomLab;
    return lab !== undefined && (lab.ready() === true || lab.status().status === "failed" || lab.status().status === "idle");
  }, undefined, { timeout: 240000, polling: 500 });
  summary.status = await page.evaluate(() => window.__roomLab.status());
  // The backend and GPU of the renderer the page made, not of an adapter asked for here: that
  // would say only that WebGPU could be had, whatever drew the room.
  summary.drawnBy = summary.status.drawnBy ?? null;
  if (summary.status.status !== "ready") {
    failed = true;
    const failure = summary.status.failure;
    console.error(failure === null
      ? "The lab was given no room (check --room)."
      : `The surveyed room could not be loaded: ${failure.file} (${failure.reason}): ${failure.detail}`);
    await page.screenshot({ path: join(OUT, `${PROFILE}-not-loaded.png`), type: "png" });
  } else {
    const missing = summary.status.photos?.failed ?? [];
    if (missing.length > 0) console.error(`Photographs that could not be loaded (drawn in a plain tone): ${missing.join(", ")}`);
    await page.evaluate(({ exposure, glow }) => {
      window.__roomLab.setExposure(exposure);
      window.__roomLab.setGlow(glow);
    }, { exposure: EXPOSURE, glow: GLOW });
    // "walls" is every wall by its index, a number. A pose typed here goes to the page as typed, a
    // string, so the page's own rule decides it: a wall's exact id first, then a name, then digits
    // as an index. Turned into a number here, "3" would be the fourth wall even where a wall is named "3".
    const poses = POSES.flatMap((pose) => (pose === "walls" ? summary.status.walls.map((_, index) => index) : [pose]));
    for (const pose of poses) {
      const known = await page.evaluate((asked) => window.__roomLab.setPose(asked), pose);
      if (!known) {
        failed = true;
        console.error(`Unknown pose ${pose}: a name (overview, plan, eye, ceiling, floor), a wall's index or one of ${summary.status.walls.join(", ")}`);
        continue;
      }
      // A still view long enough for temporal anti-aliasing to settle.
      await page.waitForTimeout(1500);
      const file = join(OUT, roomCaptureName(PROFILE, pose));
      await page.screenshot({ path: file, type: "png" });
      // Read again for each capture: a renderer that replaced the first after a lost device may draw with another backend.
      const drawnBy = await page.evaluate(() => window.__roomLab.status().drawnBy);
      summary.captures.push({ pose, file, backend: drawnBy?.backend ?? null });
      console.log(`captured ${file} (${drawnBy?.backend ?? "backend unknown"})`);
    }
  }
} finally {
  await browser.close();
}
writeFileSync(join(OUT, `summary-${PROFILE}.json`), `${JSON.stringify(summary, null, 2)}\n`);
console.log(`drawn by: ${summary.drawnBy === null ? "unknown (no renderer was ready)" : `${summary.drawnBy.backend} on ${summary.drawnBy.gpu ?? "a GPU the browser does not name"}`}`);
const logged = (type) => summary.console.filter((entry) => entry.type === type).length;
console.log(`console: ${logged("error")} errors, ${logged("warning")} warnings; page errors: ${summary.pageErrors.length}`);
console.log(`summary: ${join(OUT, `summary-${PROFILE}.json`)}`);
if (failed || summary.pageErrors.length > 0) process.exitCode = 1;
