// The screens whose words this change makes true, before and after, at 1366 by 641 with a mouse and at 390 by 844 and
// 320 by 568 with a finger. The front door's form as it opens from a shared plan of the Robert Adam Room, and after a
// Send pressed from the keyboard: refused for the network's hour, as the enquiry route answers; refused for good; with
// the connection dropped before any answer; and answered 201 in a shape the page cannot read. The planner's Guests lens for a wedding of 600 at rounds, and for a standing reception of 200 with poseur tables and no
// chairs. A client's remembered allergy notes after a removal: done; met by the API's own failure; and answered that the
// note is no longer remembered. The venue's stock desk and its settings, each after a save that the API answered in a
// shape the page cannot read. On the older build the same screens are photographed as they are, and nothing is expected
// of their words.
import { join } from "node:path";
import { PEOPLE, photograph, PLAN, roundsOfTen, VENUE } from "./frames-lib.mjs";

// The shared library has one name in the lane and another beside this file.
const { API, DEVICES, FakeApi, Run } = await import("./planner-lib.mjs").catch(() => import("./qol-lib.mjs"));
DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };
DEVICES["desk-1366"] = { viewport: { width: 1366, height: 641 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false };
const SIZES = [["1366", "desk-1366"], ["390", "phone-390"], ["320", "phone-320"]];
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

/** A stand-in for the pages outside the planner: what each screen was told, and nothing from anywhere but this build. */
class PageStandIn extends FakeApi {
  refused = [];
  user = null;
  /** Routes this screen reads or changes: { "METHOD /path": answer }, an answer being { status, json } or { drop: true },
   *  or a function that gives one for each time it is asked. */
  routes = {};
  async attach(context) {
    await context.addInitScript((user) => {
      Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
      Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user, writable: false });
      if ("serviceWorker" in navigator) navigator.serviceWorker.register = () => Promise.reject(new Error("no worker here"));
    }, this.user);
    await context.routeWebSocket(() => true, (socket) => { this.refused.push(`SOCKET ${socket.url()}`); void socket.close(); });
    await context.route(() => true, (route) => this.any(route));
  }
  async any(route) {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.origin === new URL(API).origin) {
      if (method === "OPTIONS") return route.fulfill({ status: 204, headers: { ...CORS, "access-control-allow-headers": request.headers()["access-control-request-headers"] ?? "*" } });
      const one = this.routes[`${method} ${url.pathname}`];
      const told = typeof one === "function" ? one() : one;
      if (told !== undefined) {
        await new Promise((wake) => { setTimeout(wake, 600); });
        this.log.push({ at: Date.now() - this.startedAt, method, path: url.pathname, status: told.drop === true ? "dropped" : told.status });
        // The connection goes before any answer comes, as when a phone loses its signal.
        if (told.drop === true) return route.abort("connectionreset");
        return told.status === 204 ? route.fulfill({ status: 204, headers: CORS }) : route.fulfill({ status: told.status, headers: CORS, json: told.json });
      }
      return this.answer(route);
    }
    if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    if (url.hostname !== "127.0.0.1") { this.refused.push(`${method} ${url.origin}${url.pathname}`); return route.abort("blockedbyclient"); }
    return route.continue();
  }
}

/** Opens a page in a browser of its own, runs `work`, and reports it as the planner's screens are reported. */
async function openPage(session, { name, device, path, user = null, routes = {} }, work) {
  const api = new PageStandIn();
  Object.assign(api, { user, routes });
  const run = await Run.start({ build: session.build, device, out: session.out, label: `${session.label}-${name}`, video: false, api });
  let failed = null;
  const take = async (frame, facts, at) => {
    await run.page.evaluate(() => document.fonts.ready);
    if (at !== undefined) await at.evaluate((node) => { node.scrollIntoView({ block: "center" }); });
    await run.page.waitForTimeout(700);
    const sideways = await run.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    const file = `${session.label}-${frame}.png`;
    await run.page.screenshot({ path: join(session.out, file), animations: "disabled", timeout: 60000 });
    session.frames.push({ file, ...facts, sideways });
    session.say(`  ${file}: ${JSON.stringify({ ...facts, sideways })}`);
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
  session.screens.push({ name, as: user === null ? "visitor" : user.role, size: device, failed, refused: api.refused, unknown, errors });
  if (failed !== null) session.faults.push(`${name}: ${failed}`);
  for (const one of api.refused) session.faults.push(`${name}: asked another site: ${one}`);
  for (const one of errors) session.faults.push(`${name}: the page threw: ${one}`);
  for (const one of unknown) session.say(`    ${name}: the API was asked ${one}, answered 404 by the stand-in`);
  session.say(`${session.label} ${name} (${user === null ? "visitor" : user.role}, ${device}): ${failed === null && api.refused.length + errors.length === 0 ? "ok" : "NOT OK"}`);
}

/** Where the keyboard is: the element that has it, by its role and words, or "the page" when nothing does. */
const focusNow = (page) => page.evaluate(() => {
  const at = document.activeElement;
  if (at === null || at === document.body || at === document.documentElement) return "the page";
  return `${at.tagName.toLowerCase()} "${(at.getAttribute("aria-label") ?? at.textContent ?? "").replace(/\s+/gu, " ").trim().slice(0, 40)}"`;
});
const oneLine = (words) => words.replace(/\s+/gu, " ").trim();

/** Poseur tables for a standing reception: five rows of four down the hall, clear of its doors. */
function poseurs() {
  const POSEUR_WHITE = "55534f43-9515-5489-8963-f314712ae4db";
  return Array.from({ length: 20 }, (_unused, index) => ({
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, configurationId: PLAN, assetDefinitionId: POSEUR_WHITE,
    positionX: (-6 + (index % 5) * 3).toFixed(3), positionY: "0.000", positionZ: (-3 + Math.floor(index / 5) * 2).toFixed(3),
    rotationX: "0.00000", rotationY: "0.00000", rotationZ: "0.00000", scale: "1.000", sortOrder: index, metadata: { clothed: true, clothStyle: "white" },
  }));
}

const NOTE_ID = "00000000-0000-4000-8000-0000000000f1";
const NOTE = {
  id: NOTE_ID, venueId: VENUE.id, venueName: "Trades Hall Glasgow", otherAllergies: "Two guests: sesame, severe.",
  consentWording: "Remember this note for my next layout at this venue.", consentedAt: "2026-10-17T10:00:00.000Z", updatedAt: "2026-11-03T09:00:00.000Z",
  sourceLayout: { id: "00000000-0000-4000-8000-0000000000aa", name: "Annual dinner" },
};
const CHAIR = "00000000-0000-4000-8000-0000000000c1";
const STOCK = {
  venueId: VENUE.id, assetDefinitionId: CHAIR, revision: 3, ownedQuantity: 200, damagedQuantity: 20, unavailableQuantity: 0, hires: [],
  storageLocation: "East store", status: "active", effectiveAt: "2026-12-05T09:00:00.000Z",
};
/** A 2xx in a shape no page knows, as a page left open meets a newer API: the change was made. */
const UNREADABLE = { data: { done: true } };

/** The enquiry form, once for each way Send can end. */
const SENDS = {
  "hour": {
    answer: { status: 429, json: { error: "Many enquiries have been sent from this network in the last hour. You can send yours in 12 minutes.", code: "RATE_LIMITED", details: { limit: "network", max: 60, retryAfterSeconds: 720 } } },
    said: "This enquiry was not sent. Many enquiries have been sent from this network in the last hour. You can send it again in 12 minutes.",
  },
  "refused": { answer: { status: 404, json: { error: "Venue not found", code: "NOT_FOUND" } }, said: "Enquiry not sent. Please call the hall." },
  "no-answer": { answer: { drop: true }, said: "No answer came back to say whether this enquiry reached the hall. Please call before you send it again." },
  "unreadable": { answer: { status: 201, json: UNREADABLE }, said: "Enquiry sent" },
};
/** The remembered note, once for each way its removal can end. */
const REMOVALS = {
  "done": { answer: { status: 204 }, said: /^Removed from your account on .+\. Your next layout at Trades Hall Glasgow will not be filled in\.$/u },
  "failed": {
    answer: { status: 500, json: { error: "Internal server error.", code: "INTERNAL_ERROR" } },
    said: /^The note may not have been removed\. No clear answer came back \(error 500\)\. Try again, or ask the venue's events team to remove it\.$/u,
  },
  "already-gone": {
    answer: { status: 404, json: { error: "That note is not remembered with your account. It may already have been removed; reload to see what is kept.", code: "NOT_FOUND" } },
    said: /^No longer remembered with your account\. Your next layout at Trades Hall Glasgow will not be filled in\.$/u,
  },
};

async function openGuests(page, device) {
  if (device === "desk-1366") {
    await page.getByTestId("cockpit-rail").getByRole("button", { name: "Guests", exact: true }).click();
  } else {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByTestId("mobile-more-sheet").getByRole("button", { name: "Guests", exact: true }).click();
  }
  const panel = page.getByTestId("guests-lens-panel");
  await panel.waitFor({ state: "visible", timeout: 30000 });
  return panel;
}
async function typeCount(page, panel, guests) {
  const count = panel.getByTestId("guests-count");
  await count.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type(guests, { delay: 40 });
  await count.blur();
  return count;
}

await photograph(async (session) => {
  const after = session.label === "after";
  for (const [size, device] of SIZES) {
    await openPage(session, { name: `enquiry-from-plan-${size}`, device, path: "/?room=robert-adam-room#enquire" }, async (page, take) => {
      const letter = page.locator(".fr-enq-body");
      await letter.waitFor({ state: "visible", timeout: 60000 });
      await page.waitForTimeout(1500);
      const send = page.getByRole("button", { name: "Send enquiry" });
      const facts = {
        answer: oneLine(await page.locator(".fr-enq-fit").innerText()), letterNamesTheRoom: (await letter.innerText()).includes("a plan of the Robert Adam Room"),
        sendBorder: await send.evaluate((node) => getComputedStyle(node).borderTopWidth),
      };
      await take(`enquiry-from-plan-${size}-answer`, facts, page.locator(".fr-enq-fit"));
      await take(`enquiry-from-plan-${size}-send`, facts, send);
      if (after && (!facts.answer.includes("the Robert Adam Room is published for 60") || !facts.letterNamesTheRoom || facts.sendBorder !== "0px")) throw new Error(`from the plan: ${JSON.stringify(facts)}`);
    });
    for (const [name, { answer, said }] of Object.entries(SENDS)) {
      await openPage(session, { name: `enquiry-${name}-${size}`, device, path: "/#enquire", routes: { "POST /public/enquiries": answer } }, async (page, take) => {
        await page.locator(".fr-enq-body").waitFor({ state: "visible", timeout: 60000 });
        await page.waitForTimeout(1500);
        await page.getByLabel("Your email").fill("couple@example.test");
        const send = page.getByRole("button", { name: "Send enquiry" });
        await send.focus();
        await page.keyboard.press("Enter");
        const told = page.locator(".fr-enq-sent, .fr-enq-problem-send, .fr-enquire [role=alert]").first();
        await told.waitFor({ state: "visible", timeout: 20000 });
        await page.waitForTimeout(400);
        const facts = { said: oneLine(await told.innerText()), keyboard: await focusNow(page), sendCorner: (await send.count()) === 0 ? null : await send.evaluate((node) => getComputedStyle(node).borderTopLeftRadius) };
        await take(`enquiry-${name}-${size}`, facts, told);
        if (after && name !== "unreadable" && facts.sendCorner !== "999px") throw new Error(`Send's corner is ${String(facts.sendCorner)}`);
        if (after && (name === "unreadable" ? !facts.said.startsWith(said) : facts.said !== said)) throw new Error(`the guest is told: ${facts.said}`);
        if (after && name !== "unreadable" && !facts.keyboard.startsWith("button \"Send enquiry\"")) throw new Error(`the keyboard is on ${facts.keyboard}`);
      });
    }

    for (const [name, { answer, said }] of Object.entries(REMOVALS)) {
      await openPage(session, {
        name: `notes-${name}-${size}`, device, path: "/account/allergy-notes", user: PEOPLE.client,
        routes: { "GET /account/dietary-notes": { status: 200, json: { data: [NOTE] } }, [`DELETE /account/dietary-notes/${NOTE_ID}`]: answer },
      }, async (page, take) => {
        const remove = page.getByRole("button", { name: "Remove this note" });
        await remove.waitFor({ state: "visible", timeout: 60000 });
        await remove.focus();
        await page.keyboard.press("Enter");
        const told = page.locator(".rn-removed, .rn-problem").first();
        await told.waitFor({ state: "visible", timeout: 20000 });
        await page.waitForTimeout(400);
        const facts = { said: oneLine(await told.innerText()), keyboard: await focusNow(page), noteStillShown: (await page.getByText("Two guests: sesame, severe.").count()) > 0 };
        await take(`notes-${name}-${size}`, facts, told);
        if (after && (!said.test(facts.said) || facts.noteStillShown !== (name === "failed"))) throw new Error(`the notes page: ${JSON.stringify(facts)}`);
      });
    }

    // The stock desk: the count corrected and saved; the API took it, and its answer is in a shape this page cannot read.
    await openPage(session, {
      name: `stock-${size}`, device, path: "/dashboard?view=inventory", user: PEOPLE.admin,
      routes: {
        [`GET /venues/${VENUE.id}/inventory`]: { status: 200, json: { data: { items: [{ catalogue: { id: CHAIR, name: "Chiavari chair", category: "chair" }, stock: STOCK }], availability: { status: "requires_assessment", reason: "TIME_WINDOW_REQUIRED" } } } },
        [`GET /venues/${VENUE.id}/inventory/${CHAIR}/history`]: { status: 200, json: { data: [], total: 0, limit: 20, offset: 0 } },
        [`POST /venues/${VENUE.id}/inventory/${CHAIR}/adjustments`]: { status: 200, json: UNREADABLE },
        "GET /notifications/unread-count": { status: 200, json: { data: { unread: 0 } } },
      },
    }, async (page, take) => {
      const pane = page.locator("#inventory-correction");
      await pane.getByLabel("Owned").waitFor({ state: "visible", timeout: 60000 });
      await pane.getByLabel("Owned").fill("210");
      await pane.getByLabel("Reason").fill("Stocktake");
      await pane.getByRole("button", { name: "Save stock correction" }).click();
      const told = pane.getByRole("alert").first();
      await told.waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(400);
      const facts = { said: oneLine(await told.innerText()), keyboard: await focusNow(page), next: await pane.getByRole("button", { name: "Retry this save" }).count() };
      await take(`stock-${size}`, facts, told);
      if (after && (!facts.said.startsWith("The result is not confirmed. Retry this save before making another change.") || facts.next !== 1)) throw new Error(`the stock desk: ${JSON.stringify(facts)}`);
    });

    // The venue's settings: the address changed and saved; the API stored it, and its answer cannot be read. The page reads
    // the venue again, which has the new address.
    let stored = "85 Glassford Street";
    const venue = () => ({ status: 200, json: { data: { ...VENUE, address: stored, spaces: [] } } });
    const address = "85 Glassford Street, Glasgow G1 1UH";
    await openPage(session, {
      name: `settings-${size}`, device, path: "/dashboard?view=settings", user: PEOPLE.admin,
      routes: {
        [`GET /venues/${VENUE.id}`]: venue,
        [`PATCH /venues/${VENUE.id}`]: () => { stored = address; return { status: 200, json: UNREADABLE }; },
        "GET /notifications/unread-count": { status: 200, json: { data: { unread: 0 } } },
      },
    }, async (page, take) => {
      const field = page.locator("#venue-settings-address");
      await field.waitFor({ state: "visible", timeout: 60000 });
      await field.fill(address);
      await page.getByRole("button", { name: "Save changes" }).click();
      const status = page.locator(".venue-settings__status");
      await page.waitForFunction(() => /^Saved$/u.test(document.querySelector(".venue-settings__status")?.textContent?.trim() ?? "") || document.querySelector(".venue-settings__form [role=alert]") !== null, null, { timeout: 20000 });
      await page.waitForTimeout(400);
      const facts = { said: oneLine(await status.innerText()), alerts: (await page.locator(".venue-settings__form [role=alert]").allInnerTexts()).map(oneLine), address: await field.inputValue() };
      await take(`settings-${size}`, facts, status);
      if (after && (facts.said !== "Saved" || facts.alerts.length > 0 || facts.address !== address)) throw new Error(`the settings page: ${JSON.stringify(facts)}`);
    });

    // A wedding of 600 at rounds in the Guests lens, as venue staff see it: the count and the question to the venue.
    const planner = { as: "staff", device: device === "desk-1366" ? null : device, viewport: [1366, 641],
      answers: { "GET /configurations/*/review/history": { json: { data: { configurationId: PLAN, entries: [] } } } } };
    await session.open({ name: `guests-600-${size}`, ...planner, objects: roundsOfTen(18, PLAN) }, async (shot) => {
      const { page } = shot;
      const panel = await openGuests(page, device);
      const count = await typeCount(page, panel, "600");
      const ask = panel.getByTestId("guests-above-published-ask");
      const asked = (await ask.count()) > 0 ? decodeURIComponent((await ask.first().getAttribute("href")) ?? "") : null;
      const facts = { count: await count.inputValue(), planning: asked === null ? null : (/We are planning [\d,]+ guests[^.]*\./u.exec(asked)?.[0] ?? null) };
      await count.evaluate((node) => { node.scrollIntoView({ block: "center" }); });
      await shot.take(`guests-600-${size}`, { panel: device === "desk-1366" ? panel : page.getByTestId("lens-sheet"), facts });
      if (after && (facts.count !== "600" || !String(facts.planning).includes("600 guests"))) throw new Error(`the Guests lens: ${JSON.stringify(facts)}`);
    });

    // A standing reception of 200 in the Guests lens, as venue staff see it.
    await session.open({ name: `standing-${size}`, ...planner, objects: poseurs() }, async (shot) => {
      const { page } = shot;
      const panel = await openGuests(page, device);
      const count = await typeCount(page, panel, "200");
      const summary = panel.getByTestId("guests-seat-summary");
      const facts = {
        count: await count.inputValue(), chip: await panel.getByTestId("guests-seat-chip").innerText(), summary: await summary.innerText(),
        seatBalanceShown: (await panel.getByText("Seat balance", { exact: true }).count()) > 0, addSeating: (await panel.getByTestId("guests-seat-fix-action").count()) > 0,
      };
      await summary.evaluate((node) => { node.scrollIntoView({ block: "center" }); });
      await shot.take(`standing-${size}`, { panel: device === "desk-1366" ? panel : page.getByTestId("lens-sheet"), facts });
      if (after && (facts.count !== "200" || facts.seatBalanceShown || facts.addSeating)) throw new Error(`the Guests lens: ${JSON.stringify(facts)}`);
    });
  }
});
