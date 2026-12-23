// Stuck work (T-702) as a platform administrator reads it when Try again or Close does not end as done, on a phone of 390 by
// 844 and at 1366 by 768: an answer that never comes, after which the list still holds the job, no longer holds it, or cannot
// be read either; a second press after such an answer; the server's refusal for a job something else holds; the server too busy
// for a database connection; and the page while the server works. The words under a job must stand whole in the window however
// far the table is scrolled sideways, a note that was typed must still be there, and
// the words must stand clear of the buttons above them. On the older build the same screens are
// photographed as they are, and nothing is expected of their words.
import { existsSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { photograph, PEOPLE, VENUE } from "./frames-lib.mjs";
import { API, DEVICES, FakeApi, Run } from "./planner-lib.mjs";

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };
DEVICES["desk-1366"] = { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false };
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

const job = (n, kind, venue, reason, minute) => ({
  id: `00000000-0000-4000-8000-00000000c00${String(n)}`, kind, venueId: venue ? VENUE.id : null, venueName: venue ? VENUE.name : null, attempts: 5, lostClaims: 0,
  reason, dueAt: `2026-12-23T08:${minute}:00.000Z`, gaveUpAt: `2026-12-23T09:${minute}:00.000Z`,
});
const FIRST = job(1, "jobs.selftest", false, "A statement of the handler's failed (SQLSTATE 57014).", "42");
const SECOND = job(2, "jobs.daily", true, "A statement of the handler's failed without a code from the server.", "15");
const NOTE = "Sent by hand on Tuesday, with the venue's leave.";

/** The server's own answers, as the route's cases assert them. */
const JOB_BUSY = { status: 409, body: { error: "The server could not finish this in time, so nothing was changed. If the job is still listed in a moment, do it again.", code: "JOB_BUSY" } };
const CLOSED = { status: 409, body: { error: "This job has already been closed.", code: "JOB_NOT_STUCK" } };
const TOO_BUSY = { status: 503, body: { error: "Venviewer is too busy to do this just now. Try again in a moment.", code: "DB_POOL_FULL" } };
const LOST = "lost";

/** What the page says of an action nobody answered for. */
const UNTOLD_CLOSED = "The server did not say whether this job was closed.";
const UNTOLD_RETRIED = "The server did not say whether this job was put back on the list.";

/** The dashboard's own reads, the list as each read of it finds it, and the scripted answer to each press. */
class Desk extends FakeApi {
  constructor(build, lists, presses, delayMs) { super(); Object.assign(this, { build, lists, presses, delayMs, reads: 0, sent: [], elsewhere: [] }); }

  async attach(context) {
    await context.addInitScript((user) => {
      Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
      Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user, writable: false });
      if ("serviceWorker" in navigator) navigator.serviceWorker.register = () => Promise.reject(new Error("no worker here"));
    }, { ...PEOPLE.admin, platformRole: "admin" });
    await context.routeWebSocket(() => true, (socket) => { void socket.close(); });
    await context.route(() => true, (route) => this.any(route));
  }

  async any(route) {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.origin === new URL(API).origin) {
      if (method === "OPTIONS") return route.fulfill({ status: 204, headers: { ...CORS, "access-control-allow-headers": request.headers()["access-control-request-headers"] ?? "*" } });
      const reply = (status, json) => route.fulfill({ status, headers: CORS, json });
      if (method === "GET" && url.pathname === "/admin/jobs/stuck") {
        const jobs = this.lists[Math.min(this.reads, this.lists.length - 1)];
        this.reads += 1;
        if (jobs === LOST) return route.abort("connectionreset");
        return reply(200, { data: { jobs, counts: { queued: 1, running: 0, dead: jobs.length, oldPendingSends: 0 }, worker: { worker: "off" }, serverNowMs: Date.now() } });
      }
      if (method === "POST" && url.pathname.startsWith("/admin/jobs/")) {
        const answer = this.presses[Math.min(this.sent.length, this.presses.length - 1)];
        this.sent.push({ path: url.pathname.split("/").at(-1), body: request.postDataJSON() ?? null });
        if (this.delayMs > 0) await new Promise((wake) => setTimeout(wake, this.delayMs));
        return answer === LOST ? route.abort("connectionreset") : reply(answer.status, answer.body);
      }
      if (method === "GET" && url.pathname === "/notifications/unread-count") return reply(200, { data: { unread: 0 } });
      if (method === "GET" && url.pathname.startsWith("/notifications")) return reply(200, { data: [] });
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

/** The row of a job, by its kind. */
const row = (page, one) => page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: one.kind }) });
const retry = async (page, one) => { await row(page, one).getByRole("button", { name: "Try again" }).click(); };
const close = async (page, one) => {
  await row(page, one).getByRole("button", { name: "Close with a note" }).click();
  await page.getByRole("textbox", { name: /^Note/u }).fill(NOTE);
  await page.getByRole("button", { name: "Close the job" }).click();
};

/** Where `line` stands in the window and in the table, and what else is true of the page. The window is moved only up or down. */
async function look(page, line) {
  await line.evaluate((node) => {
    const table = node.closest(".admin-panel-table-wrap");
    const across = table?.scrollLeft ?? 0;
    node.scrollIntoView({ block: "center", inline: "nearest" });
    if (table !== null) table.scrollLeft = across;
  });
  await page.waitForTimeout(500);
  return line.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const table = node.closest(".admin-panel-table-wrap");
    const inside = table?.getBoundingClientRect() ?? { left: 0, right: innerWidth };
    // Under a note's form: how far below its buttons the words begin.
    const form = node.previousElementSibling?.tagName === "FORM" ? node.previousElementSibling.getBoundingClientRect() : null;
    return {
      said: node.innerText.replace(/\s+/gu, " ").trim(),
      across: { from: Math.round(box.left), to: Math.round(box.right), shows: [Math.round(Math.max(0, inside.left)), Math.round(Math.min(innerWidth, inside.right))] },
      whole: box.left >= Math.max(0, inside.left) - 0.5 && box.right <= Math.min(innerWidth, inside.right) + 0.5 && box.top >= 0 && box.bottom <= innerHeight,
      ...(form === null ? {} : { belowTheForm: Math.round(box.top - form.bottom) }),
      tableScrolledBy: Math.round(table?.scrollLeft ?? 0),
      pageSideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      focusOn: (document.activeElement?.textContent ?? "").trim().slice(0, 40) || document.activeElement?.tagName.toLowerCase() || "",
    };
  });
}

/** One visit: the page opened, pressed as `steps` say, and photographed after each step that says what should be read. */
async function visit(session, device, { name, lists, presses, delayMs = 0, steps }) {
  const label = `${name}-${device}`;
  const api = new Desk(session.build, lists, presses, delayMs);
  const run = await Run.start({ build: session.build, device, out: session.out, label: `${session.label}-${label}`, video: false, gpu: false, api });
  let failed = null;
  try {
    await run.goto("/dashboard?view=stuckWork");
    const { page } = run;
    await row(page, FIRST).waitFor({ state: "visible", timeout: 60000 });
    let nth = 0;
    for (const { act, words, during = null, note = false } of steps) {
      await act(page);
      nth += 1;
      const line = during === null ? page.getByRole("alert").last() : page.getByText(during).last();
      await line.waitFor({ state: "visible", timeout: 30000 });
      if (during === null) for (let tries = 0; await page.getByRole("button", { name: "Try again" }).first().isDisabled().catch(() => false) && tries < 50; tries += 1) await page.waitForTimeout(100);
      if (session.label === "after" && words !== null) await page.getByRole("alert").filter({ hasText: words }).waitFor({ state: "visible", timeout: 15000 });
      const facts = await look(page, line);
      const box = page.getByRole("textbox", { name: /^Note/u });
      if (note) facts.note = await box.count() > 0 ? await box.inputValue() : null;
      const file = `${session.label}-${label}${steps.length > 1 ? `-${String(nth)}` : ""}.png`;
      await page.screenshot({ path: join(session.out, file), animations: "disabled", timeout: 60000 });
      session.frames.push({ file, ...facts });
      session.say(`  ${file}: ${JSON.stringify(facts)}`);
      if (session.label === "after") {
        if (words !== null && facts.said !== words) throw new Error(`the page says "${facts.said}", not "${words}"`);
        if (!facts.whole) throw new Error(`the words are not whole in the window: ${JSON.stringify(facts.across)}`);
        if (facts.pageSideways) throw new Error("the page scrolls sideways");
        if (note && !(facts.belowTheForm >= 8)) throw new Error(`the words begin ${String(facts.belowTheForm)} px below the form's buttons`);
        if (note && facts.note !== NOTE) throw new Error(`the note reads "${String(facts.note)}", not what was typed`);
      }
    }
  } catch (error) {
    failed = String(error?.message ?? error).slice(0, 600);
    await run.page.screenshot({ path: join(session.out, `FAILED-${session.label}-${label}.png`), timeout: 30000 }).catch(() => undefined);
  }
  const elsewhere = [...new Set([...api.elsewhere, ...api.unknown.map((one) => `${one.method} ${one.path} (answered as missing)`)])];
  const errors = [...run.pageErrors];
  await run.finish();
  session.screens.push({ name: label, as: "platform administrator", size: device, failed, refused: [], unused: [], errors, consoleErrors: [], sent: api.sent, reads: api.reads });
  if (failed !== null) session.faults.push(`${label}: ${failed}`);
  for (const one of errors) session.faults.push(`${label}: the page threw: ${one}`);
  for (const one of elsewhere) session.say(`    read elsewhere, not answered: ${one}`);
  session.say(`${session.label} ${label}: ${failed === null && errors.length === 0 ? "ok" : "NOT OK"}, sent ${JSON.stringify(api.sent)}, the list read ${String(api.reads)} times`);
}

const BOTH = [FIRST, SECOND];
await photograph(async (session) => {
  for (const device of ["phone-390", "desk-1366"]) {
    await visit(session, device, {
      name: "close-lost", lists: [BOTH, BOTH, [SECOND]], presses: [LOST, CLOSED],
      steps: [
        { act: (page) => close(page, FIRST), note: true, words: `${UNTOLD_CLOSED} It was still stuck when the list was read, so you can do it again.` },
        // The first press had closed it after the list was read: the second is told so, and the job leaves the list.
        { act: (page) => page.getByRole("button", { name: "Close the job" }).click(), words: `${CLOSED.body.error} (${FIRST.kind})` },
      ],
    });
    await visit(session, device, {
      name: "retry-lost-gone", lists: [BOTH, [SECOND]], presses: [LOST],
      steps: [{ act: (page) => retry(page, FIRST), words: `${UNTOLD_RETRIED} It is no longer among the stuck jobs, so it may have been. (${FIRST.kind})` }],
    });
    await visit(session, device, {
      name: "retry-lost-unread", lists: [BOTH, LOST, BOTH], presses: [LOST],
      steps: [
        { act: (page) => retry(page, FIRST), words: `${UNTOLD_RETRIED} Read the list again to see.` },
        { act: (page) => page.getByRole("button", { name: "Read the list again" }).click(), words: `${UNTOLD_RETRIED} It was still stuck when the list was read, so you can do it again.` },
      ],
    });
    await visit(session, device, {
      name: "close-busy", lists: [BOTH], presses: [JOB_BUSY],
      steps: [{ act: (page) => close(page, SECOND), note: true, words: JOB_BUSY.body.error }],
    });
    await visit(session, device, {
      name: "retry-too-busy", lists: [BOTH], presses: [TOO_BUSY],
      steps: [{ act: (page) => retry(page, SECOND), words: "Venviewer is too busy to do this just now, so nothing was changed. If the job is still listed in a moment, do it again." }],
    });
    await visit(session, device, {
      name: "retry-working", lists: [BOTH], presses: [JOB_BUSY], delayMs: 6000,
      steps: [{ act: (page) => retry(page, FIRST), during: "Putting it back on the list", words: null }],
    });
  }
});
