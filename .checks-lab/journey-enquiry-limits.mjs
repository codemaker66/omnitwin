// An enquiry the public route refuses for one of its limits, or never answers, as three forms show it (T-963): the website's
// own form on /fresh, the planner's Send form, and the request for access on the sign-in card, each on a phone of 390 by 844
// and at 1366 by 768. The stand-in API answers the send with the route's own refusal (429, its sentence and its details: the
// limit met, how many it takes and the wait), or with the app's other limiter's body, which has no details, or with a server
// error, after which nobody can tell whether the enquiry arrived, or with that error and then, to a second press, a refusal,
// which must not say that nothing arrived. Every form's words are the page's own: the API's sentence must
// never be on the screen. What was typed must still be in the fields. On the older build the same screens are photographed as
// they are, and nothing is expected of their words. The privacy policy is photographed too, where it states the form's limits
// and where it gives its own date.
import { existsSync, mkdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";
import { API, DEVICES, FakeApi, Run } from "./planner-lib.mjs";

const refusal = (error, limit, max, retryAfterSeconds) => ({ error, code: "RATE_LIMITED", details: { limit, max, retryAfterSeconds } });
/** The route's refusals, as its PostgreSQL cases assert the bodies. */
const NETWORK = refusal("Many enquiries have been sent from this network in the last hour. You can send yours in 40 minutes.", "network", 60, 2400);
const PLAN_FULL = refusal("This plan has been sent 10 times in the last hour. You can send it again in 37 minutes.", "plan", 10, 2220);
const EMAIL = refusal("This email address has sent 10 enquiries in the last hour. You can send another in 37 minutes.", "email", 10, 2220);
/** The app's other limiter, as the error normaliser passes it on: no details, and words never meant for a guest. */
const LIMITER = { error: "Too many requests — please slow down.", code: "RATE_LIMITED" };
const SERVER_ERROR = { error: "Internal server error.", code: "INTERNAL_ERROR" };
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

const DESK = [1366, 768];
DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };
DEVICES["desk-1366"] = { viewport: { width: DESK[0], height: DESK[1] }, deviceScaleFactor: 1, isMobile: false, hasTouch: false };

/** Answers each enquiry with the next of `answers`, and the sign-in card's question who this is; every other API read is answered as missing. */
class PublicApi extends FakeApi {
  constructor(build, answers, signedIn) { super(); Object.assign(this, { build, answers, signedIn, sent: [], elsewhere: [] }); }

  async attach(context) {
    await context.addInitScript((email) => {
      if (email !== null) window.__LAB_SIGNED_IN__ = email;
      if ("serviceWorker" in navigator) navigator.serviceWorker.register = () => Promise.reject(new Error("no worker here"));
    }, this.signedIn);
    await context.routeWebSocket(() => true, (socket) => { this.elsewhere.push(`SOCKET ${socket.url()}`); void socket.close(); });
    await context.route(() => true, (route) => this.any(route));
  }

  async any(route) {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.origin === new URL(API).origin) {
      if (method === "OPTIONS") return route.fulfill({ status: 204, headers: { ...CORS, "access-control-allow-headers": request.headers()["access-control-request-headers"] ?? "*" } });
      if (method === "POST" && url.pathname === "/public/enquiries") {
        const { status, body } = this.answers[Math.min(this.sent.length, this.answers.length - 1)];
        this.sent.push(request.postDataJSON());
        return route.fulfill({ status, headers: CORS, json: body });
      }
      if (method === "GET" && url.pathname === "/auth/me") return route.fulfill({ status: 403, headers: CORS, json: { error: "This account has not been invited to a venue.", code: "INVITATION_REQUIRED" } });
      return this.answer(route);
    }
    if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    if (url.hostname !== "127.0.0.1") { this.elsewhere.push(`${method} ${url.origin}${url.pathname}`); return route.abort("blockedbyclient"); }
    if (method === "GET" && request.resourceType() === "document") return route.continue();
    const file = join(this.build, decodeURIComponent(url.pathname));
    if ((method === "GET" || method === "HEAD") && extname(url.pathname) !== "" && existsSync(file) && statSync(file).isFile()) return route.continue();
    this.elsewhere.push(`${method} (site) ${url.pathname}`);
    return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
  }
}

/** One page without the planner: opened, filled, sent, and photographed with what the form says in the middle of the window.
 *  `lostFirst`: the first send is answered with a server error, and Send is pressed again. */
async function publicPage(session, { name, path, device, status = 429, body, words, lostFirst = false, signedIn = null, fill, send, alert }) {
  const api = new PublicApi(session.build, [...(lostFirst ? [{ status: 500, body: SERVER_ERROR }] : []), { status, body }], signedIn);
  const run = await Run.start({ build: session.build, device, out: session.out, label: `${session.label}-${name}`, video: false, gpu: false, api });
  let failed = null;
  try {
    await run.goto(path);
    const { page } = run;
    const typed = await fill(page);
    await send(page);
    const line = alert(page);
    await line.waitFor({ state: "visible", timeout: 30000 });
    if (lostFirst) {
      await send(page);
      for (let tries = 0; api.sent.length < 2 && tries < 50; tries += 1) await page.waitForTimeout(100);
      await page.waitForTimeout(500);
      await line.waitFor({ state: "visible", timeout: 30000 });
    }
    await line.evaluate((node) => { node.scrollIntoView({ block: "center" }); });
    await page.waitForTimeout(700);
    const file = `${session.label}-${name}.png`;
    await page.screenshot({ path: join(session.out, file), animations: "disabled", timeout: 60000 });
    const said = (await line.innerText()).replace(/\s+/gu, " ").trim();
    const kept = await typed.read();
    const box = await line.boundingBox();
    const facts = { said, inTheWindow: box !== null && box.y >= 0 && box.y + box.height <= page.viewportSize().height && box.x >= 0 && box.x + box.width <= page.viewportSize().width, kept, sent: api.sent.length };
    session.frames.push({ file, ...facts });
    session.say(`  ${file}: ${JSON.stringify(facts)}`);
    if (session.label === "after") {
      if (said !== words) throw new Error(`the form says "${said}", not "${words}"`);
      if (await page.getByText(body.error, { exact: false }).count() > 0) throw new Error(`the API's own words are on the screen: "${body.error}"`);
      if (!facts.inTheWindow) throw new Error("the form's words are not whole in the window");
    }
    if (api.sent.length !== api.answers.length) throw new Error(`the form sent ${String(api.sent.length)} enquiries, not ${String(api.answers.length)}`);
    for (const [field, value] of Object.entries(kept)) if (value !== typed.values[field]) throw new Error(`${field} reads "${value}", not what was typed`);
  } catch (error) {
    failed = String(error?.message ?? error).slice(0, 600);
    await run.page.screenshot({ path: join(session.out, `FAILED-${session.label}-${name}.png`), timeout: 30000 }).catch(() => undefined);
  }
  const elsewhere = [...new Set([...api.elsewhere, ...api.unknown.map((one) => `${one.method} ${one.path} (answered as missing)`)])];
  const errors = [...run.pageErrors];
  await run.finish();
  session.screens.push({ name, as: "visitor", size: device, failed, refused: [], unused: [], errors, consoleErrors: [] });
  if (failed !== null) session.faults.push(`${name}: ${failed}`);
  for (const one of errors) session.faults.push(`${name}: the page threw: ${one}`);
  for (const one of elsewhere) session.say(`    read elsewhere, not answered: ${one}`);
  session.say(`${session.label} ${name} (${device}): ${failed === null && errors.length === 0 ? "ok" : "NOT OK"}`);
}

/** The website's own form: the composer at the foot of /fresh. */
const FRONT_DOOR = {
  path: "/fresh",
  fill: async (page) => {
    const email = page.getByLabel("Your email");
    await email.scrollIntoViewIfNeeded({ timeout: 30000 });
    const guests = page.getByLabel("Guests", { exact: true }).first();
    const values = { email: "guest@example.test", guests: "120" };
    await guests.fill(values.guests);
    await email.fill(values.email);
    return { values, read: async () => ({ email: await email.inputValue(), guests: await guests.inputValue() }) };
  },
  send: async (page) => { await page.getByRole("button", { name: "Send enquiry" }).click(); },
  alert: (page) => page.getByTestId("enquiry-composer").getByRole("alert").first(),
};
/** The request for access, on the card a person without an invitation meets at the staff pages. */
const ACCESS = {
  path: "/dashboard", signedIn: "guest@example.test",
  fill: async (page) => {
    await page.getByRole("button", { name: "Request access" }).click({ timeout: 60000 });
    const note = page.locator("#workspace-access-note");
    const values = { note: "I look after weddings at the hall from January." };
    await note.fill(values.note);
    return { values, read: async () => ({ note: await note.inputValue() }) };
  },
  send: async (page) => { await page.getByRole("button", { name: "Send request" }).click(); },
  alert: (page) => page.locator(".workspace-access__request").getByRole("alert").first(),
};

/** The privacy policy: the sentence about the form's limits, and the date the policy gives itself. */
async function policy(session, device) {
  const name = `policy-limits-${device}`;
  const api = new PublicApi(session.build, [], null);
  const run = await Run.start({ build: session.build, device, out: session.out, label: `${session.label}-${name}`, video: false, gpu: false, api });
  let failed = null;
  try {
    await run.goto("/privacy");
    const { page } = run;
    const line = page.getByRole("listitem").filter({ hasText: "The public enquiry form is rate-limited" });
    await line.waitFor({ state: "visible", timeout: 30000 });
    const dated = page.locator("time").first();
    const shots = [["", line], ["-date", dated]];
    const facts = { said: (await line.innerText()).replace(/\s+/gu, " ").trim(), date: (await dated.innerText()).trim(), iso: await dated.getAttribute("datetime"), sideways: await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth) };
    for (const [suffix, part] of shots) {
      // The page scrolls smoothly by its own style, so it is moved at once and photographed only when it stands still.
      await part.evaluate((node) => { node.scrollIntoView({ block: "center", behavior: "instant" }); });
      let was = null;
      let still = 0;
      for (let tries = 0; still < 3 && tries < 40; tries += 1) {
        await page.waitForTimeout(200);
        const top = await part.evaluate((node) => node.getBoundingClientRect().top);
        still = top === was ? still + 1 : 0;
        was = top;
      }
      const file = `${session.label}-${name}${suffix}.png`;
      await page.screenshot({ path: join(session.out, file), animations: "disabled", timeout: 60000 });
      const box = await part.boundingBox();
      const window = page.viewportSize();
      const inTheWindow = box !== null && box.y >= 0 && box.y + box.height <= window.height && box.x >= 0 && box.x + box.width <= window.width;
      session.frames.push({ file, ...facts, inTheWindow });
      session.say(`  ${file}: ${JSON.stringify({ ...facts, inTheWindow })}`);
      if (still < 3) throw new Error("the page never stood still");
      if (!inTheWindow) throw new Error(`the ${suffix === "" ? "sentence" : "date"} is not whole in the window`);
    }
    if (facts.sideways) throw new Error("the page scrolls sideways");
    if (session.label === "after") {
      const words = "The public enquiry form is rate-limited to ten enquiries an hour from one sender and sixty an hour from one internet address, which limits both abuse and bulk harvesting.";
      if (facts.said !== words) throw new Error(`the policy says "${facts.said}", not "${words}"`);
      if (facts.date !== "23 December 2026" || facts.iso !== "2026-12-23") throw new Error(`the policy is dated ${facts.date} (${String(facts.iso)})`);
    }
  } catch (error) {
    failed = String(error?.message ?? error).slice(0, 600);
    await run.page.screenshot({ path: join(session.out, `FAILED-${session.label}-${name}.png`), timeout: 30000 }).catch(() => undefined);
  }
  const elsewhere = [...new Set([...api.elsewhere, ...api.unknown.map((one) => `${one.method} ${one.path} (answered as missing)`)])];
  const errors = [...run.pageErrors];
  await run.finish();
  session.screens.push({ name, as: "visitor", size: device, failed, refused: [], unused: [], errors, consoleErrors: [] });
  if (failed !== null) session.faults.push(`${name}: ${failed}`);
  for (const one of errors) session.faults.push(`${name}: the page threw: ${one}`);
  for (const one of elsewhere) session.say(`    read elsewhere, not answered: ${one}`);
  session.say(`${session.label} ${name} (${device}): ${failed === null && errors.length === 0 ? "ok" : "NOT OK"}`);
}

/** The planner's form: opened from the planner's own button, filled and sent. */
async function sendFromPlanner(page) {
  await page.getByRole("button", { name: "Send to Events Team" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/email/iu).first().fill("guest@example.test");
  await dialog.getByRole("textbox", { name: "Anything else?" }).fill("Ceilidh after dinner.");
  await dialog.getByRole("button", { name: "Send to Events Team", exact: true }).click();
  return dialog;
}

async function planner(session, { name, device, body, words, delayMs = 0, later = false }) {
  await session.open({
    name, as: "visitor", ...(device === "desk-1366" ? { viewport: DESK } : { device }), objects: roundsOfTen(6, PLAN),
    answers: { "POST /public/enquiries": { status: 429, json: body, delayMs } },
  }, async (shot) => {
    const { page } = shot;
    let dialog = await sendFromPlanner(page);
    if (later) {
      // Put away while the enquiry is still on its way (the form lets go after 35 seconds), and opened again once it was refused.
      await dialog.getByText("We have not heard back", { exact: false }).first().waitFor({ state: "visible", timeout: 60000 });
      await dialog.getByRole("button", { name: "Close" }).first().click();
      await page.waitForTimeout(Math.max(0, delayMs - 35000) + 3000);
      await page.getByRole("button", { name: "Send to Events Team" }).first().click();
      dialog = page.getByRole("dialog");
    }
    const line = dialog.getByText("Nothing you typed is lost.", { exact: false }).first();
    await line.waitFor({ state: "visible", timeout: 30000 });
    await line.evaluate((node) => { node.scrollIntoView({ block: "center" }); });
    const said = (await line.innerText()).replace(/\s+/gu, " ").trim();
    const facts = {
      said,
      kept: { email: await dialog.getByLabel(/email/iu).first().inputValue(), message: await dialog.getByRole("textbox", { name: "Anything else?" }).inputValue() },
    };
    await shot.take(name, { panel: dialog, facts });
    if (session.label === "after" && !said.startsWith(words)) throw new Error(`the form says "${said}", not "${words}"`);
    if (await dialog.getByText(body.error, { exact: false }).count() > 0) throw new Error("the API's own words are on the screen");
    if (facts.kept.email !== "guest@example.test" || facts.kept.message !== "Ceilidh after dinner.") throw new Error(`what was typed is not kept: ${JSON.stringify(facts.kept)}`);
  });
}

await photograph(async (session) => {
  mkdirSync(session.out, { recursive: true });
  for (const device of ["phone-390", "desk-1366"]) {
    await policy(session, device);
    if (process.env.POLICY_ONLY === "1") continue;
    await publicPage(session, { name: `front-door-limit-${device}`, device, ...FRONT_DOOR, body: NETWORK,
      words: "This enquiry was not sent. Many enquiries have been sent from this network in the last hour. You can send it again in 40 minutes." });
    await publicPage(session, { name: `front-door-no-details-${device}`, device, ...FRONT_DOOR, body: LIMITER, words: "Enquiry not sent. Try again, or call the hall." });
    await publicPage(session, { name: `front-door-lost-${device}`, device, ...FRONT_DOOR, status: 500, body: SERVER_ERROR,
      words: "No answer came back to say whether this enquiry reached the hall. Please call before you send it again." });
    await publicPage(session, { name: `front-door-lost-then-limit-${device}`, device, ...FRONT_DOOR, body: NETWORK, lostFirst: true,
      words: "This enquiry was not sent. Many enquiries have been sent from this network in the last hour. You can send it again in 40 minutes. An earlier one you sent may have arrived." });
    await publicPage(session, { name: `access-lost-then-limit-${device}`, device, ...ACCESS, body: EMAIL, lostFirst: true,
      words: "That request did not send. This email address has sent 10 enquiries in the last hour. You can send it again in 37 minutes. An earlier one you sent may have arrived." });
    await publicPage(session, { name: `access-limit-${device}`, device, ...ACCESS, body: EMAIL,
      words: "That request did not send. This email address has sent 10 enquiries in the last hour. You can send it again in 37 minutes." });
    await publicPage(session, { name: `access-no-details-${device}`, device, ...ACCESS, body: LIMITER, words: "That request did not send. Please try again." });
    await planner(session, { name: `planner-limit-${device}`, device, body: PLAN_FULL,
      words: "This enquiry was not sent. The team already has this plan: it has been sent 10 times in the last hour. Nothing you typed is lost. You can send it again in 37 minutes, or ring the venue" });
    await planner(session, { name: `planner-no-details-${device}`, device, body: LIMITER,
      words: "Your layout was not sent. A limit on enquiries was reached. Nothing you typed is lost. Send it again later, or ring the venue" });
    await planner(session, { name: `planner-limit-opened-again-${device}`, device, body: PLAN_FULL, delayMs: 38000, later: true,
      words: "The last enquiry you sent did not reach the venue. The team already has this plan: it had been sent 10 times in an hour. Nothing you typed is lost. You can send it again in 37 minutes, or ring the venue" });
  }
});
