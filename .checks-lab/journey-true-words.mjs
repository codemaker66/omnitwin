// The screens whose words this change makes true, before and after, at 1366 by 641 with a mouse and at 390 by 844 with a
// finger: a view-only plan someone was sent, with its "Ask about a date"; the front door's form that button opens; and
// the planner's Guests lens for a standing reception of 200, with poseur tables and no chairs. Then the front door's form
// arriving from a plan of the Robert Adam Room at its own 100 wedding guests, too many for that room, and the Guests lens
// for a wedding of 600 at rounds, more than the guest-flow simulation's 500.
import { join } from "node:path";
import { photograph, PLAN, roundsOfTen } from "./frames-lib.mjs";

// The shared library has one name in the lane and another beside this file.
const { API, DEVICES, FakeApi, Run } = await import("./planner-lib.mjs").catch(() => import("./qol-lib.mjs"));
DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };
DEVICES["desk-1366"] = { viewport: { width: 1366, height: 641 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false };
const SIZES = [["1366x641", "desk-1366"], ["390x844", "phone-390"]];

const TOKEN = "Qm9va2luZ3NBcmVOb3RUb2tlbnNCdXRUaGlzSXNPbmV";
const VIEW = {
  venueName: "Trades Hall Glasgow", venueAddress: "85 Glassford Street, Glasgow G1 1UH", timezone: "Europe/London",
  roomName: "Grand Hall", planName: "Morrison wedding", provenance: "Drawn by a visitor; not reviewed by the venue.",
  lastChangedAt: "2026-12-17T13:02:00.000Z", linkExpiresAt: "2027-01-16T13:02:00.000Z",
  outline: [{ x: -10.5, z: -5 }, { x: 10.5, z: -5 }, { x: 10.5, z: 5 }, { x: -10.5, z: 5 }],
  objects: [-6, -2, 2, 6].flatMap((x) => [-2.5, 2.5].map((z) => ({ name: "Round Table (White Cloth)", category: "table", x, z, rotationY: 0, scale: 1, widthM: 1.8, depthM: 1.8, collisionType: "cylinder" }))),
  items: [{ name: "Round Table (White Cloth)", category: "table", count: 8 }],
};

/** A stand-in for the two public pages: the plan the link shows, and nothing else from anywhere but this build. */
class PublicStandIn extends FakeApi {
  refused = [];
  async attach(context) {
    await context.addInitScript(() => {
      Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
      Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: null, writable: false });
      if ("serviceWorker" in navigator) navigator.serviceWorker.register = () => Promise.reject(new Error("no worker here"));
    });
    await context.routeWebSocket(() => true, (socket) => { this.refused.push(`SOCKET ${socket.url()}`); void socket.close(); });
    await context.route(() => true, (route) => this.any(route));
  }
  async any(route) {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === new URL(API).origin) {
      if (request.method() === "GET" && url.pathname === `/public/plan-views/${TOKEN}`) {
        this.log.push({ at: Date.now() - this.startedAt, method: "GET", path: url.pathname, status: 200 });
        return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, json: { data: VIEW } });
      }
      return this.answer(route);
    }
    if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    if (url.hostname !== "127.0.0.1") { this.refused.push(`${request.method()} ${url.origin}${url.pathname}`); return route.abort("blockedbyclient"); }
    return route.continue();
  }
}

/** Opens a public page in a browser of its own, runs `work`, and reports it as the planner's screens are reported. */
async function openPublic(session, { name, device, path }, work) {
  const api = new PublicStandIn();
  const run = await Run.start({ build: session.build, device, out: session.out, label: `${session.label}-${name}`, video: false, api });
  let failed = null;
  const take = async (frame, facts) => {
    await run.page.evaluate(() => document.fonts.ready);
    await run.page.waitForTimeout(600);
    const file = `${session.label}-${frame}.png`;
    await run.page.screenshot({ path: join(session.out, file), animations: "disabled", timeout: 60000 });
    session.frames.push({ file, ...facts });
    session.say(`  ${file}: ${JSON.stringify(facts)}`);
  };
  try {
    await run.goto(path);
    await work(run.page, take);
  } catch (error) {
    failed = String(error?.message ?? error).slice(0, 600);
    await run.page.screenshot({ path: join(session.out, `FAILED-${session.label}-${name}.png`), timeout: 30000 }).catch(() => undefined);
  }
  const unknown = [...new Set(api.unknown.map((one) => `${one.method} ${one.path}`))];
  const errors = [...run.pageErrors];
  await run.finish();
  session.screens.push({ name, as: "visitor", size: device, failed, refused: api.refused, unknown, errors });
  if (failed !== null) session.faults.push(`${name}: ${failed}`);
  for (const one of api.refused) session.faults.push(`${name}: asked another site: ${one}`);
  for (const one of errors) session.faults.push(`${name}: the page threw: ${one}`);
  for (const one of unknown) session.say(`    ${name}: the API was asked ${one}, answered 404 by the stand-in`);
  session.say(`${session.label} ${name} (visitor, ${device}): ${failed === null && api.refused.length + errors.length === 0 ? "ok" : "NOT OK"}`);
}

/** Poseur tables for a standing reception: five rows of four down the hall, clear of its doors. */
function poseurs() {
  const POSEUR_WHITE = "55534f43-9515-5489-8963-f314712ae4db";
  return Array.from({ length: 20 }, (_unused, index) => ({
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, configurationId: PLAN, assetDefinitionId: POSEUR_WHITE,
    positionX: (-6 + (index % 5) * 3).toFixed(3), positionY: "0.000", positionZ: (-3 + Math.floor(index / 5) * 2).toFixed(3),
    rotationX: "0.00000", rotationY: "0.00000", rotationZ: "0.00000", scale: "1.000", sortOrder: index, metadata: { clothed: true, clothStyle: "white" },
  }));
}

await photograph(async (session) => {
  for (const [size, device] of SIZES) {
    // The plan they were sent, and where its "Ask about a date" goes.
    await openPublic(session, { name: `shared-plan-${size}`, device, path: `/plan-view/${TOKEN}` }, async (page, take) => {
      await page.getByTestId("plan-view-ready").waitFor({ state: "visible", timeout: 60000 });
      const ask = page.getByRole("link", { name: "Ask about a date" });
      const facts = { heading: await page.getByRole("heading", { level: 1 }).innerText(), askGoesTo: await ask.getAttribute("href") };
      await take(`shared-plan-${size}-1-top`, facts);
      await ask.evaluate((node) => { node.scrollIntoView({ block: "center" }); });
      await take(`shared-plan-${size}-2-ask`, facts);
      await ask.click();
      const letter = page.locator(".fr-enq-body");
      await letter.waitFor({ state: "visible", timeout: 60000 });
      await page.waitForTimeout(1500);
      const body = await letter.innerText();
      const roomLine = body.split("\n").find((line) => /plan of|right scale|beyond a single room/u.test(line)) ?? null;
      const fitLine = await page.locator(".fr-enq-fit").innerText();
      await letter.evaluate((node) => { node.scrollIntoView({ block: "center" }); });
      await take(`front-door-${size}-letter`, { address: page.url().replace(/^https?:\/\/[^/]+/u, ""), fitLine, roomLine });
      await page.locator("#enquire").evaluate((node) => { node.scrollIntoView({ block: "start" }); });
      await take(`front-door-${size}-form`, { address: page.url().replace(/^https?:\/\/[^/]+/u, "") });
    });

    // The front door's form from a plan of the Robert Adam Room, at the form's own 100 wedding guests: the room is too small.
    await openPublic(session, { name: `front-door-room-${size}`, device, path: "/?room=robert-adam-room#enquire" }, async (page, take) => {
      const letter = page.locator(".fr-enq-body");
      await letter.waitFor({ state: "visible", timeout: 60000 });
      await page.waitForTimeout(1500);
      const body = await letter.innerText();
      const facts = {
        fitLine: await page.locator(".fr-enq-fit").innerText(),
        alsoLines: await page.locator(".fr-enq-also").allInnerTexts(),
        roomLine: body.split("\n").find((line) => /plan of|right scale|beyond a single room/u.test(line)) ?? null,
      };
      if (session.label === "after" && !facts.fitLine.includes("the Robert Adam Room is published for 60")) throw new Error(`the answer reads ${facts.fitLine}`);
      await page.locator(".fr-enq-answer").evaluate((node) => { node.scrollIntoView({ block: "start" }); });
      await take(`front-door-room-${size}-answer`, facts);
      await letter.evaluate((node) => { node.scrollIntoView({ block: "center" }); });
      await take(`front-door-room-${size}-letter`, { roomLine: facts.roomLine });
    });

    // A wedding of 600 at rounds in the Guests lens, as venue staff see it: the count and the question to the venue.
    await session.open({ name: `guests-600-${size}`, as: "staff", device: device === "desk-1366" ? null : device, viewport: [1366, 641], objects: roundsOfTen(18, PLAN) }, async (shot) => {
      const { page } = shot;
      if (device === "desk-1366") {
        await page.getByTestId("cockpit-rail").getByRole("button", { name: "Guests", exact: true }).click();
      } else {
        await page.getByRole("button", { name: "More", exact: true }).click();
        await page.getByTestId("mobile-more-sheet").getByRole("button", { name: "Guests", exact: true }).click();
      }
      const panel = page.getByTestId("guests-lens-panel");
      await panel.waitFor({ state: "visible", timeout: 30000 });
      const count = panel.getByTestId("guests-count");
      await count.click();
      await page.keyboard.press("Control+A");
      await page.keyboard.type("600", { delay: 40 });
      await count.blur();
      const ask = panel.getByTestId("guests-above-published-ask");
      const asked = (await ask.count()) > 0 ? decodeURIComponent((await ask.first().getAttribute("href")) ?? "") : null;
      const facts = { count: await count.inputValue(), planning: asked === null ? null : (/We are planning [\d,]+ guests[^.]*\./u.exec(asked)?.[0] ?? null) };
      if (session.label === "after" && (facts.count !== "600" || !String(facts.planning).includes("600 guests"))) throw new Error(`the Guests lens reads ${JSON.stringify(facts)}`);
      await count.evaluate((node) => { node.scrollIntoView({ block: "center" }); });
      const frame = device === "desk-1366" ? panel : page.getByTestId("lens-sheet");
      await shot.take(`guests-600-${size}-count`, { panel: frame, facts });
    });

    // A standing reception of 200 in the Guests lens, as venue staff see it.
    await session.open({ name: `standing-${size}`, as: "staff", device: device === "desk-1366" ? null : device, viewport: [1366, 641], objects: poseurs() }, async (shot) => {
      const { page } = shot;
      if (device === "desk-1366") {
        await page.getByTestId("cockpit-rail").getByRole("button", { name: "Guests", exact: true }).click();
      } else {
        await page.getByRole("button", { name: "More", exact: true }).click();
        await page.getByTestId("mobile-more-sheet").getByRole("button", { name: "Guests", exact: true }).click();
      }
      const panel = page.getByTestId("guests-lens-panel");
      await panel.waitFor({ state: "visible", timeout: 30000 });
      const count = panel.getByTestId("guests-count");
      await count.click();
      await page.keyboard.press("Control+A");
      await page.keyboard.type("200", { delay: 40 });
      if ((await count.inputValue()) !== "200") throw new Error(`the guest count reads ${await count.inputValue()}`);
      const summary = panel.getByTestId("guests-seat-summary");
      await summary.evaluate((node) => { node.scrollIntoView({ block: "center" }); });
      const facts = {
        chip: await panel.getByTestId("guests-seat-chip").innerText(),
        summary: await summary.innerText(),
        seatBalanceShown: (await panel.getByText("Seat balance", { exact: true }).count()) > 0,
        addSeating: (await panel.getByTestId("guests-seat-fix-action").count()) > 0,
      };
      const frame = device === "desk-1366" ? panel : page.getByTestId("lens-sheet");
      await shot.take(`standing-${size}-seats`, { panel: frame, facts });
      await frame.evaluate((node) => { for (const one of [node, ...node.querySelectorAll("*")]) if (one.scrollTop > 0) one.scrollTop = 0; });
      await shot.take(`standing-${size}-top`, { panel: frame, facts: {} });
    });
  }
});
