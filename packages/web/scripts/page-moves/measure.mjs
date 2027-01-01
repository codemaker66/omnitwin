// ---------------------------------------------------------------------------
// How long from pressing a link to the next page being there to use?
//
// Presses each main link of a BUILT site the way a person does (the pointer
// comes over, rests, goes down, comes up; or a finger) and times it from the
// press to the frame in which the new page's own heading and main content are
// painted. The clock is in the page (recorder.js), never this script's. Three
// times for each run, in a new browser profile:
//   cold   nothing of the site loaded before but the page the press is on;
//   back   the browser's Back button, to that page again;
//   warm   the same press once more, with the code now in hand.
//
// Build once, from packages/web (the API's address is server.mjs's, and the
// staff pages open without signing in, as the browser tests' build does):
//
//   VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck VITE_ENABLE_E2E_AUTH_BYPASS=true \
//   VITE_API_URL=https://api.localhost:48444 pnpm exec vite build --outDir <folder>
//
//   node scripts/page-moves/measure.mjs --dist <folder>
//     --moves public     which: public, staff, 3d, all, or names (home>login,desk>diary)
//     --profile desktop  desktop       1440x900, an office line: 50 Mbit/s, 20 ms round trip
//                        desktop-slow  the same on a hall's shared Wi-Fi: 5 Mbit/s, 80 ms
//                        phone         390x844, touch, CPU slowed 4 times, good 4G: 9 Mbit/s, 60 ms
//                        phone-slow    the same phone on weak 4G: 1.6 Mbit/s, 150 ms
//     --runs 10          counted runs of each move, after one that is not
//     --rest 120         ms the pointer rests on the link before the press
//     --stay 0           ms it stands finished before anybody goes down it to what is pressed: a link at
//                        the foot of a page is seldom the first thing somebody comes to
//     --settle 1500      ms the start page stands finished, scrolled to what is pressed, before the
//                        first press. 0 is someone who presses at once, before anything can have
//                        been fetched ahead
//     --between 2500     ms each page after it stands before the next press or the Back button. A page
//                        that has just come back needs a second or two before it looks ahead again
//     --public <folder>  the pictures and media beside the build (default: this package's public/)
//     --out <folder>     every run's marks, files and long tasks as JSON (default: the temporary folder)
//     --pictures         a picture of each page as it counted as there
//     --plant 300        makes every API answer this much later. The moves that wait for an answer
//                        must come out later by as much: the check that this measures anything
//     --refuse <pattern> the API answers these addresses with 503
//     --part-way <moves> moves whose page this build opens part way down, its heading out of sight
//                        (as the about page once did): timed to when it is there at all
//     --narrowed         the line has been narrowed outside the browser already, as a real one is
//                        (narrow-line.sh, beside this file, does that), and is left as it is
//     --card             draws on the graphics card, for the 3D pages
//     --returning        a browser that has been to sign-in before, and is signed out
//   node scripts/page-moves/measure.mjs --live https://venviewer.com --moves home>signinform
//     the real site's public pages. Read only: no other host but its sign-in
//     service can be reached, its API included, so nothing can be written.
//   node scripts/page-moves/measure.mjs --dist <folder> --as https://venviewer.com --moves home>signinform
//     a build under the real site's name, for the sign-in form: the service that
//     draws it answers only there. The build needs the site's own publishable
//     key, which every visitor's browser is sent.
//
// The API's own time is 60 ms on top of the round trip: the live API answers
// 95 in 100 requests within 42 ms and the slowest within about 260 ms.
// It prints median / 90th percentile in milliseconds. It is no pass or fail,
// and belongs in no required check: a busy computer is slower. What must not
// slip back is held by tests of what is loaded ahead (lib/route-ahead.ts).
// ---------------------------------------------------------------------------

import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { MOVES, movesNamed, SEED_USER } from "./moves.mjs";
import { SITE, startServer } from "./server.mjs";

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });

const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = {
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36",
};
const PROFILES = {
  desktop: { page: DESKTOP, cpu: 1, rtt: 20, mbps: 50 },
  "desktop-slow": { page: DESKTOP, cpu: 1, rtt: 80, mbps: 5 },
  phone: { page: PHONE, cpu: 4, rtt: 60, mbps: 9 },
  "phone-slow": { page: PHONE, cpu: 4, rtt: 150, mbps: 1.6 },
};
const API_MS = 60;
/** From the press to the lift, for a mouse button and a finger alike. */
const HELD_MS = 60;
/** A press is work for the slowed phone, up to some 50 ms of it. Later than this, a timer has waited for the finger to lift. */
const HELD_BACK_MS = 100;
/** How long the start page stands finished before it is scrolled to what is pressed. */
const STAY_MS = Number(arg("stay", "0"));
/** How long it then stands before the first press. */
const SETTLE_MS = Number(arg("settle", "1500"));
/** And each page after it, before the next. */
const BETWEEN_MS = Number(arg("between", "2500"));

const profileName = arg("profile", "desktop");
const profile = PROFILES[profileName];
if (profile === undefined) throw new Error(`--profile is one of ${Object.keys(PROFILES).join(", ")}`);
const live = arg("live", null);
const dist = arg("dist", null);
if ((live === null) === (dist === null)) throw new Error("Name a built site with --dist, or the real one with --live");
const names = movesNamed(arg("moves", "public"));
const runs = Number(arg("runs", "10"));
const rest = Number(arg("rest", "120"));
const plantMs = Number(arg("plant", "0"));
const refuse = arg("refuse", null);
const partWay = arg("part-way", "").split(",");
const out = resolve(arg("out", join(tmpdir(), "page-moves")));
mkdirSync(out, { recursive: true });
const fileFor = (name, ending) => join(out, `${profileName}-${name.replace(/[^a-z0-9]+/giu, "-")}${ending}`);

const server = live === null
  ? await startServer({ dist: resolve(dist), publicDir: resolve(arg("public", join(import.meta.dirname, "../../public"))) }) : null;
/** The real site's name, when it is served here under it or visited itself. */
const named = live ?? arg("as", null);
const base = named === null ? SITE : new URL(named).origin;
const reachable = [
  ...(live === null ? ["*.localhost", "127.0.0.1"] : [new URL(live).hostname]),
  ...(named === null ? [] : [`clerk.${new URL(named).hostname}`]),
];
const here = live === null && named !== null ? `MAP ${new URL(named).hostname}:443 127.0.0.1:${new URL(SITE).port}, ` : "";
const browser = await chromium.launch({
  channel: "chromium",
  // Playwright switches off what every visitor's browser does: it keeps a page that is left for another document, and
  // gives it back as it was. Without that, the way back from the planner took two seconds here and 0.3 in a real
  // browser (28 Dec 2026).
  ignoreDefaultArgs: ["--disable-back-forward-cache"],
  args: [
    `--host-resolver-rules=${here}MAP * ~NOTFOUND, ${reachable.map((host) => `EXCLUDE ${host}`).join(", ")}`,
    ...(server === null ? [] : [`--ignore-certificate-errors-spki-list=${server.spki}`]),
    ...(flag("card") ? ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] : []),
  ],
});
const recorder = readFileSync(join(import.meta.dirname, "recorder.js"), "utf8");

/** Signs the made-up member of staff in before the app starts, as the browser tests do. */
function signIn(user) {
  Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true });
  Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user });
  localStorage.setItem(`venviewer:diary-welcome-seen:${user.id}`, "1");
}

/**
 * Asks the page until it says yes, and hands over what it says. Never with a locator or a wait of Playwright's: those
 * put listeners for touches on the page that the browser has to wait for, and while a finger is down Chrome then holds
 * the page's timers and the code it asks for until the finger lifts. No visitor has them, and every press on the phone
 * came out later by it (found 26 Dec 2026).
 */
async function until(page, ask, what, every) {
  for (const limit = Date.now() + 20_000; Date.now() < limit; await sleep(every)) {
    // A page that is just being left for another takes the question with it.
    const said = await page.evaluate(ask, what).catch(() => null);
    if (said !== null && said !== false) return said;
  }
  throw new Error("The page did not come to that within 20 s");
}
const thereToUse = (page, want) => until(
  page, ({ heading, main }) => window.pageMoves?.painted(heading) === true && window.pageMoves.painted(main), want, 16);
const timed = (page) => until(page, () => {
  const move = window.pageMoves?.read();
  return move?.total === undefined ? null : move;
}, undefined, 100);

/** Where it stands once it has come to rest inside the window: pictures that load as the page is scrolled to it
 *  can still push it away. Part of a pixel may stay outside: the browser calls that in sight and scrolls no further. */
async function atRest(page, want) {
  let last = null;
  for (let tries = 0; tries < 40; tries += 1) {
    const box = await page.evaluate((what) => window.pageMoves.bring(what), want);
    if (box !== null && last !== null && box.x === last.x && box.y === last.y && box.y > -1 && box.y + box.height < profile.page.viewport.height + 1) return box;
    last = box;
    await sleep(100);
  }
  throw new Error("What is pressed never came to rest in the window");
}

/** Nobody scrolls and presses in the same breath: what comes into sight on the way there has begun to load by
 *  the time of the press. A picture asked for in that very moment shared the line with the next page (26 Dec 2026). */
async function scrollThere(page, move) {
  await atRest(page, move.press.open ?? move.press);
}

async function pressAndTime(page, devtools, move) {
  if (move.press.open !== undefined) {
    await press(page, devtools, await atRest(page, move.press.open));
    await sleep(200);
  }
  const box = await atRest(page, move.press);
  await page.evaluate((dest) => { window.pageMoves.arm(dest); }, move.dest);
  await press(page, devtools, box);
  return timed(page);
}

/** As a person does it: a finger lands, stays a moment and lifts; a mouse comes over, rests, goes down and up. */
async function press(page, devtools, box) {
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  if (profile.page.hasTouch) {
    await devtools.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await sleep(HELD_MS);
    await devtools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else {
    await page.mouse.move(x - 160, y + 60);
    await page.mouse.move(x, y, { steps: 6 });
    await sleep(rest);
    await page.mouse.down();
    await sleep(HELD_MS);
    await page.mouse.up();
  }
}

/** The Back button has no press in the page to start the clock, so it starts as the page is told to go back. */
async function backAndTime(page, move) {
  await page.evaluate((dest) => {
    window.pageMoves.arm(dest);
    window.pageMoves.start(performance.now());
    history.back();
  }, { path: `^${move.start.replace(/[?.]/gu, "\\$&")}$`, ...(move.wayBack ?? move.ready) });
  return timed(page);
}

/** One new profile, three moves. `keep` is false for the rehearsal, which only fills the server's own file cache. */
async function run(name, move, got, { keep, picture }) {
  // The clock and the language of a device in Glasgow: anywhere else the staff pages also say whose clock theirs is.
  const context = await browser.newContext({ ...profile.page, reducedMotion: "no-preference", locale: "en-GB", timezoneId: "Europe/London" });
  const page = await context.newPage();
  if (keep) page.on("pageerror", (error) => got.faults.push(`the page threw: ${String(error).slice(0, 200)}`));
  await page.addInitScript({ content: recorder });
  if (move.group === "staff") await page.addInitScript(signIn, SEED_USER);
  // The mark that the sign-in service leaves in a browser that has signed out (lib/clerk-session-hint.ts).
  if (flag("returning")) await context.addCookies([{ name: "__client_uat", value: "0", url: base }]);
  const devtools = await context.newCDPSession(page);
  // The delay is the local server's. Where a real host answers too, the browser adds what a phone's line or a
  // slow one has over its own, to every request alike, and the local server keeps the rest.
  const added = named !== null && profile.rtt >= 60 ? profile.rtt - 20 : 0;
  const narrowed = flag("narrowed");
  try {
    server?.setNet({ rtt: narrowed ? 0 : profile.rtt - added, apiMs: API_MS, plantMs, refuse: refuse === null ? null : new RegExp(refuse, "u") });
    await devtools.send("Network.enable");
    if (!narrowed) await devtools.send("Network.emulateNetworkConditions", {
      offline: false, latency: added, downloadThroughput: profile.mbps * 125_000, uploadThroughput: profile.mbps * 62_500,
    });
    await devtools.send("Emulation.setCPUThrottlingRate", { rate: profile.cpu });
    await page.goto(base + move.start, { waitUntil: "commit", timeout: 20_000 });
    await thereToUse(page, move.ready);
    await sleep(STAY_MS);
    await scrollThere(page, move);
    await sleep(SETTLE_MS);
    const cold = await pressAndTime(page, devtools, move);
    if (picture) await page.screenshot({ path: fileFor(name, ".png") });
    await sleep(BETWEEN_MS);
    const back = await backAndTime(page, move);
    await sleep(BETWEEN_MS);
    const warm = await pressAndTime(page, devtools, move);
    if (keep) for (const [kind, result] of Object.entries({ cold, back, warm })) got[kind].push(result);
  } catch (error) {
    // Say what kept the page from counting: a wanted element that is covered, faded or not there; a file still
    // on its way; or a browser that has stopped drawing, which is no fault of the page's.
    const state = await page.evaluate(async ({ ready, dest }) => ({
      at: location.href, marks: window.pageMoves?.read()?.marks,
      drawing: await Promise.race([
        new Promise((done) => { requestAnimationFrame(() => { done("yes"); }); }), new Promise((done) => { setTimeout(() => { done("no"); }, 2_000); }),
      ]),
      lastFile: performance.getEntriesByType("resource").slice(-2).map((entry) => `${entry.name.split("/").at(-1) ?? ""} at ${String(Math.round(entry.responseEnd))} of ${String(Math.round(performance.now()))}`),
      start: [ready.heading, ready.main].map((want) => window.pageMoves?.why(want)), next: [dest.heading, dest.main].map((want) => window.pageMoves?.why(want)),
    }), move).catch(() => null);
    got.faults.push(`${String(error).split("\n")[0].slice(0, 160)} ${JSON.stringify(state)}`);
    await page.screenshot({ path: fileFor(name, "-fault.png"), timeout: 8_000 }).catch(() => undefined);
  }
  await context.close();
}

/** The value that this share of the runs came in at or under: nearest rank, so always a time that was measured. */
function percentile(times, share) {
  const sorted = [...times].sort((a, b) => a - b);
  return sorted.length === 0 ? Number.NaN : sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)];
}

const results = {};
const record = join(out, `${profileName}-${String(Date.now())}.json`);
/** After every move, so that a run cut short keeps what it has. */
function writeRecord() {
  writeFileSync(record, JSON.stringify({
    at: new Date().toISOString(), site: live ?? dist, as: named, returning: flag("returning"), profile: profileName, runs, rest, stay: STAY_MS, settle: SETTLE_MS, apiMs: API_MS, plantMs, results,
  }));
}
console.log(`${profileName}, ${String(runs)} runs, median / 90th percentile in ms${plantMs > 0 ? `, every API answer ${String(plantMs)} ms late` : ""}`);
const withoutPlace = (want) => ({ ...want, offscreen: true });
function moveNamed(name) {
  const move = MOVES[name];
  if (!partWay.includes(name)) return move;
  return { ...move, dest: { ...move.dest, heading: withoutPlace(move.dest.heading), main: withoutPlace(move.dest.main) } };
}
for (const name of names) {
  const move = moveNamed(name);
  const got = { cold: [], warm: [], back: [], faults: [] };
  if (server !== null) await run(name, move, got, { keep: false, picture: false });
  for (let n = 0; n < runs; n += 1) await run(name, move, got, { keep: true, picture: n === 0 && flag("pictures") });
  results[name] = got;
  writeRecord();
  const shown = ["cold", "warm", "back"].map((kind) => {
    const times = got[kind].map((result) => result.total);
    return `${kind} ${[0.5, 0.9].map((share) => String(Math.round(percentile(times, share))).padStart(5)).join(" /")}`;
  });
  console.log(`${name.padEnd(17)} ${shown.join("   ")}${got.faults.length > 0 ? `\n  ${String(got.faults.length)} went wrong: ${got.faults.join("\n  ")}` : ""}`);
  const kept = got.back.filter((result) => result.kept === true).length;
  if (kept > 0) console.log(`  On ${String(kept)} of ${String(got.back.length)} ways back the browser gave the page back as it had been left.`);
  const timer = percentile([...got.cold, ...got.warm].flatMap((result) => result.timer ?? []), 0.5);
  if (timer > HELD_BACK_MS) console.log(`  These are too slow: a timer set at the press ran only ${String(timer)} ms later. Something this script does has the browser hold the page back (see until).`);
}
if (server !== null && server.notAnswered.size > 0) console.log(`Asked of the API and not answered here: ${[...server.notAnswered].join(", ")}`);
console.log(`Every run: ${record}`);
await browser.close();
server?.stop();
if (Object.values(results).some((got) => got.cold.length < runs)) process.exitCode = 1;
