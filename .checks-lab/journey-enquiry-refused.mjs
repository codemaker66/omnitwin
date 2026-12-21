// A guest the public enquiry route refuses for its hourly limits (T-963), as the forms show it: the website's own form
// on /fresh and the pricing page's, on a phone and on a laptop, and the planner's form on a phone. The stand-in API
// answers the send with the route's own refusal (429, its words, Retry-After); each screen is photographed with what was
// typed still in its fields. The two public pages are opened here with a stand-in of this file's own, which answers only
// the enquiry and lets the page's other reads fail as missing: they are listed, never answered. The planner opens through
// frames-lib, whose stand-in refuses anything it was not told about.
import { appendFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";
import { API, DEVICES, FakeApi, Run } from "./planner-lib.mjs";

const NETWORK = "Many enquiries have been sent from this network in the last hour. You can send yours in 40 minutes.";
const EMAIL = "This email address has sent 10 enquiries in the last hour. You can send another in 37 minutes.";
const PLANNED = "This plan has been sent 10 times in the last hour. You can send it again in 37 minutes.";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "Retry-After" };

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };
DEVICES["desk-1366"] = { viewport: { width: 1366, height: 641 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false };

/** Answers the enquiry with a refusal; every other API read is left to the fake API, which answers it as missing. */
class RefusingApi extends FakeApi {
  constructor(build, words, retryAfter) { super(); this.build = build; this.words = words; this.retryAfter = retryAfter; this.sent = []; this.elsewhere = []; }

  async attach(context) {
    await context.addInitScript(() => {
      if ("serviceWorker" in navigator) navigator.serviceWorker.register = () => Promise.reject(new Error("no worker here"));
    });
    await context.routeWebSocket(() => true, (socket) => { this.elsewhere.push(`SOCKET ${socket.url()}`); void socket.close(); });
    await context.route(() => true, (route) => this.any(route));
  }

  async any(route) {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.origin === new URL(API).origin) {
      if (method === "POST" && url.pathname === "/public/enquiries") {
        this.sent.push(request.postDataJSON());
        this.log.push({ at: Date.now() - this.startedAt, method, path: url.pathname, status: 429 });
        return route.fulfill({ status: 429, headers: { ...CORS, "retry-after": String(this.retryAfter) }, json: { error: this.words, code: "RATE_LIMITED" } });
      }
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

/** One public page, refused at Send: opened, filled, sent, photographed whole and around its form. */
async function publicPage(session, { name, path, device, words, retryAfter, fill, send, alert }) {
  const api = new RefusingApi(session.build, words, retryAfter);
  const run = await Run.start({ build: session.build, device, out: session.out, label: `${session.label}-${name}`, video: false, gpu: false, api });
  let failed = null;
  try {
    await run.goto(path);
    const { page } = run;
    const typed = await fill(page);
    await send(page);
    const line = page.getByText(words, { exact: true });
    const before = await page.getByText(alert, { exact: false }).count();
    await line.waitFor({ state: "visible", timeout: 30000 }).catch(() => undefined);
    const shown = await line.count();
    await (shown > 0 ? line : page.getByRole("alert").first()).evaluate((node) => { node.scrollIntoView({ block: "center" }); }).catch(() => undefined);
    await page.waitForTimeout(700);
    const file = `${session.label}-${name}.png`;
    await page.screenshot({ path: join(session.out, file), animations: "disabled", timeout: 60000 });
    const kept = await typed.read();
    const facts = { shown: shown > 0, oldWords: before > 0 && shown === 0, kept, sent: api.sent.length };
    session.frames.push({ file, ...facts });
    session.say(`  ${file}: ${JSON.stringify(facts)}`);
    if (session.label === "after" && shown === 0) throw new Error(`the refusal's own words are not on the screen: "${words}"`);
    if (api.sent.length !== 1) throw new Error(`the form sent ${String(api.sent.length)} enquiries, not one`);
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
  session.say(`${session.label} ${name} (visitor, ${device}): ${failed === null && errors.length === 0 ? "ok" : "NOT OK"}`);
}

/** The website's own form: the composer at the foot of /fresh. */
const freshForm = {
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
  alert: "Enquiry not sent",
};

/** The pricing page's form. */
const pricingForm = {
  fill: async (page) => {
    const email = page.getByLabel("Your email");
    await email.scrollIntoViewIfNeeded({ timeout: 30000 });
    const note = page.getByLabel("Which rooms do you let? (optional)");
    const values = { email: "venue@example.test", note: "Two halls and a garden room." };
    await email.fill(values.email);
    await note.fill(values.note);
    return { values, read: async () => ({ email: await email.inputValue(), note: await note.inputValue() }) };
  },
  send: async (page) => { await page.getByRole("button", { name: "Send enquiry" }).click(); },
  alert: "did not send",
};

await photograph(async (session) => {
  mkdirSync(session.out, { recursive: true });
  for (const device of ["phone-390", "desk-1366"]) {
    await publicPage(session, { name: `fresh-${device}`, path: "/fresh", device, words: NETWORK, retryAfter: 2400, ...freshForm });
  }
  await publicPage(session, { name: "pricing-phone-390", path: "/pricing", device: "phone-390", words: EMAIL, retryAfter: 2220, ...pricingForm });

  // The planner's form on a phone, a visitor's own plan, refused for the plan's ten.
  await session.open({
    name: "planner-phone", as: "visitor", device: "phone", objects: roundsOfTen(6, PLAN),
    answers: { "POST /public/enquiries": { status: 429, json: { error: PLANNED, code: "RATE_LIMITED" } } },
  }, async (shot) => {
    const { page } = shot;
    await page.getByRole("button", { name: "Send to Events Team" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/email/iu).first().fill("guest@example.test");
    await dialog.getByRole("textbox", { name: "Anything else?" }).fill("Ceilidh after dinner.");
    await dialog.getByRole("button", { name: "Send to Events Team", exact: true }).click();
    const line = dialog.getByText(PLANNED, { exact: false });
    await line.first().waitFor({ state: "visible", timeout: 30000 });
    await line.first().evaluate((node) => { node.scrollIntoView({ block: "center" }); });
    const facts = {
      shown: await line.count() > 0,
      email: await dialog.getByLabel(/email/iu).first().inputValue(),
      message: await dialog.getByRole("textbox", { name: "Anything else?" }).inputValue(),
    };
    if (facts.email !== "guest@example.test" || facts.message !== "Ceilidh after dinner.") throw new Error(`what was typed is not kept: ${JSON.stringify(facts)}`);
    await shot.take("planner-phone-refused", { panel: dialog, facts });
  });
  if (process.env.FRAMES_RESULTS !== undefined) appendFileSync(process.env.FRAMES_RESULTS, "");
});
