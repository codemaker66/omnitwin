import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type APIResponse, type BrowserContext, type Locator, type Page, type Request, type Route, type TestInfo } from "@playwright/test";
import { countsSaid, judgeHands, measuredRow, type Hands, type JobTarget, type Row } from "./scoreboard.js";

// ---------------------------------------------------------------------------
// Counting a person's hands on a journey.
//
// A journey does one everyday office job as a person would and is scored on
// what the job cost them: clicks, and the fields they typed into. The count is
// kept here, in Node, and reaches it from the page through one exposed
// binding, so a reload or a second tab loses nothing.
//
// A click is one of:
//   - one press of a pointer. A drag is one press, so it is one; pressing a
//     label is one though the browser also clicks the control it names;
//   - Enter, anywhere but a field that takes several lines; or Space on a
//     control. The click the browser raises from that key is not counted
//     again;
//   - a chord: a key pressed with Ctrl or Cmd;
//   - a bare key pressed outside any field (a shortcut such as G);
//   - an arrow key on a radio button, which chooses the next one (the change
//     it raises is not counted again);
//   - a choice in a select: one, however the list was opened.
// Presses, keys, typing and choices count only when the browser says a
// person's device made them, so a click, an input or a change a script
// raises is not a hand's.
//
// A typed field is one distinct field that took text, typed or pasted. The
// same field edited twice is one.
//
// Playwright sets two kinds of value by script, which the page cannot tell
// from a script of its own: a choice in a select (selectOption) and a date or
// a time (fill on such a field). A journey makes those through chooseOption
// and typeDateOrTime below, which count them here; done any other way they
// count nothing.
//
// Leaving the product is any attempt to open an address that is not the app's
// own origin (a mailto: or tel: address, another site, or another program on
// this machine) and any write to the clipboard. A journey that left has not
// finished the job inside the product, so it fails whatever its count.
//
// Apart from that, and whatever it counts as leaving, the browser is stopped
// from reaching anywhere but this machine and the app's own origin: every
// other request and socket is refused before it leaves, and so is every
// redirect that would lead there. The browser follows a
// redirect without asking Playwright's routing again, so a request this
// machine answers is fetched here without following its redirects, and a
// redirect is handed back to the browser only once every address it leads
// through has been checked.
// ---------------------------------------------------------------------------

export type { Hands, JobTarget, Target } from "./scoreboard.js";

const BINDING = "__journeyHands";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Where a run's rows are kept, beside Playwright's own JSON report. */
export const REPORT_DIRECTORY = join(import.meta.dirname, "..", "..", "..", "journeys-report");
export const REPORT_FILE = join(REPORT_DIRECTORY, "journeys.json");

interface Tally {
  clicks: number;
  readonly fields: Set<string>;
  readonly left: string[];
  /** Origins the browser was stopped from reaching for something other than opening a page. */
  readonly refused: Set<string>;
  /** The app's own origin: opening a page anywhere else is leaving the product. */
  readonly app: string;
}

const tallies = new WeakMap<BrowserContext, Tally>();

function tallyOf(context: BrowserContext): Tally {
  const tally = tallies.get(context);
  if (tally === undefined) throw new Error("countHands(context) must be called before the first page is opened");
  return tally;
}

/** Whether the browser may reach this address at all: this machine, or the app's own origin. Not whether it is inside the product. */
function reachable(url: URL, app: string): boolean {
  return LOOPBACK.has(url.hostname) || url.origin === app;
}

function noteLeft(tally: Tally, how: string): void {
  if (!tally.left.includes(how)) tally.left.push(how);
}

/** Whether a request is a page being opened: a top-level navigation, or a new tab's first address. */
function opensAPage(request: Request): boolean {
  if (!request.isNavigationRequest()) return false;
  try {
    return request.frame().parentFrame() === null;
  } catch {
    return true;
  }
}

/**
 * Notes an address the browser was stopped from reaching. A page being opened
 * there is the person leaving; anything else (a font, a beacon, a frame inside
 * a page) is only refused.
 */
function stopped(tally: Tally, url: URL, openingAPage: boolean): void {
  const where = url.protocol === "http:" || url.protocol === "https:" ? url.origin : url.protocol;
  if (openingAPage) noteLeft(tally, `opened ${where}`);
  else tally.refused.add(where);
}

/** Where a redirect answer points, or null when it is not one. */
function redirectOf(response: APIResponse, from: URL): URL | "unreadable" | null {
  const status = response.status();
  const location = response.headers()["location"];
  if (status < 300 || status >= 400 || location === undefined) return null;
  try {
    return new URL(location, from);
  } catch {
    return "unreadable";
  }
}

/** How many redirects one request may lead through before it is refused. */
const MOST_REDIRECTS = 20;

/** The headers of a fetched answer as the browser is handed them: its body is handed over as read, so no encoding or length is named for it. */
function handedOn(response: APIResponse): Record<string, string> {
  const headers = { ...response.headers() };
  for (const name of ["content-encoding", "content-length", "transfer-encoding"]) Reflect.deleteProperty(headers, name);
  return headers;
}

/**
 * Passes an allowed request on, checking every redirect before the browser
 * follows it. The request is fetched here without following redirects. A
 * redirect that leads anywhere but this machine or the app's own origin is
 * stopped. One that stays is walked here, hop by hop, to where it ends; only
 * when every hop stays is the redirect handed to the browser, which then
 * follows it. Anything else is handed to the browser as it was answered.
 */
async function passOn(context: BrowserContext, route: Route, url: URL, openingAPage: boolean, tally: Tally): Promise<void> {
  let response: APIResponse;
  try {
    // The answer is asked for unencoded, so the body handed to the browser is exactly the one fetched.
    const headers = { ...route.request().headers(), "accept-encoding": "identity" };
    response = await route.fetch({ headers, maxRedirects: 0, timeout: 0 });
  } catch {
    await route.abort("failed").catch(() => undefined);
    return;
  }
  try {
    let hop = redirectOf(response, url);
    if (hop !== null) {
      const app = tally.app;
      const walk = context.request;
      for (let hops = 1; hop !== null; hops += 1) {
        if (hop === "unreadable" || hops > MOST_REDIRECTS || (hop.protocol !== "http:" && hop.protocol !== "https:") || !reachable(hop, app)) {
          if (hop === "unreadable" || hops > MOST_REDIRECTS) tally.refused.add("a redirect that could not be followed safely");
          else stopped(tally, hop, openingAPage);
          await route.abort(openingAPage ? "aborted" : "blockedbyclient").catch(() => undefined);
          return;
        }
        // The browser goes there itself once handed the redirect, unseen by the route: a page opened away from the app is leaving.
        if (openingAPage && hop.origin !== app) noteLeft(tally, `opened ${hop.origin}`);
        const next = await walk.get(hop.href, { maxRedirects: 0, timeout: 0 }).catch(() => null);
        if (next === null) break;
        const after = redirectOf(next, hop);
        await next.dispose();
        hop = after;
      }
    }
    // A journey can end while an answer is on its way: its context closes, and the body can no longer be read. The page
    // is told that the request failed, as for an answer that never came, and the journey is not failed for it.
    let body: Buffer;
    try {
      body = await response.body();
    } catch {
      await route.abort("failed").catch(() => undefined);
      return;
    }
    await route.fulfill({ status: response.status(), headers: handedOn(response), body }).catch(() => undefined);
  } finally {
    await response.dispose().catch(() => undefined);
  }
}

interface WatchInput {
  readonly binding: string;
  /** The app's own origin. */
  readonly app: string;
}

/**
 * Runs in every document before the page's own code. It only listens: it
 * reports each press, key, typed field and attempt to leave, and changes
 * nothing the page does.
 */
function watchHands(input: WatchInput): void {
  if (Reflect.get(window, `${input.binding}Watching`) === true) return;
  Reflect.set(window, `${input.binding}Watching`, true);
  const tell = (kind: string, detail: string): void => {
    const send: unknown = Reflect.get(window, input.binding);
    if (typeof send === "function") void (send as (kind: string, detail: string) => Promise<void>)(kind, detail);
  };

  const TEXT_TYPES = new Set(["", "text", "search", "email", "url", "tel", "password", "number", "date", "time", "datetime-local", "month", "week"]);
  /** The field an event's target is, when it is one a person types words, numbers or a date into. */
  const textEntry = (target: EventTarget | null): Element | null => {
    if (!(target instanceof Element)) return null;
    if (target instanceof HTMLTextAreaElement) return target;
    if (target instanceof HTMLInputElement) return TEXT_TYPES.has(target.type.toLowerCase()) ? target : null;
    return target instanceof HTMLElement && target.isContentEditable ? target : null;
  };
  const inSelect = (target: EventTarget | null): boolean => target instanceof Element && target.closest("select") !== null;

  // Each field has a name of its own for as long as its document lives.
  const documentName = `${String(Date.now())}-${Math.random().toString(36).slice(2)}`;
  const fieldNames = new WeakMap<Element, string>();
  let fieldsNamed = 0;
  /** The field's name, when the target is a field a person types into; otherwise null. */
  const nameOf = (target: unknown): string | null => {
    const field = target instanceof EventTarget ? textEntry(target) : null;
    if (field === null) return null;
    let name = fieldNames.get(field);
    if (name === undefined) {
      fieldsNamed += 1;
      name = `${documentName}:${String(fieldsNamed)}`;
      fieldNames.set(field, name);
    }
    return name;
  };
  const typedInto = (target: EventTarget | null): void => {
    const name = nameOf(target);
    if (name !== null) tell("field", name);
  };
  // For typeDateOrTime, which counts a date Playwright set by script under the same name a person's typing would have.
  Reflect.set(window, `${input.binding}FieldName`, nameOf);

  /** What opening this address would be called, when the product does not serve it; otherwise null. */
  const leaving = (raw: string): string | null => {
    let url: URL;
    try {
      url = new URL(raw, document.baseURI);
    } catch {
      return null;
    }
    // Any origin but the app's own is leaving, another program on this machine among them.
    if (url.protocol === "http:" || url.protocol === "https:") return url.origin === input.app ? null : `opened ${url.origin}`;
    if (url.protocol === "blob:" || url.protocol === "data:" || url.protocol === "about:" || url.protocol === "javascript:") return null;
    // mailto:, tel:, sms: and any other address another program answers. Only its kind is kept: the address itself
    // (a guest's mail, a phone number) and its query (a subject, a body) stay out of the report.
    return `opened ${url.protocol}`;
  };

  window.addEventListener("pointerdown", (event) => {
    if (!event.isTrusted || !event.isPrimary || inSelect(event.target)) return;
    tell("click", "press");
  }, true);

  window.addEventListener("keydown", (event) => {
    if (!event.isTrusted || event.repeat) return;
    const key = event.key;
    if (key === "Control" || key === "Meta" || key === "Shift" || key === "Alt" || key === "AltGraph") return;
    if (event.ctrlKey || event.metaKey) {
      tell("click", "chord");
      return;
    }
    if (inSelect(event.target)) return;
    if (key.startsWith("Arrow") && event.target instanceof HTMLInputElement && event.target.type.toLowerCase() === "radio") {
      tell("click", "arrow");
      return;
    }
    const field = textEntry(event.target);
    if (key === "Enter") {
      const severalLines = field instanceof HTMLTextAreaElement || (field instanceof HTMLElement && field.isContentEditable);
      if (!severalLines) tell("click", "Enter");
      return;
    }
    if (field !== null) return;
    const onTheDocument = event.target === document.body || event.target === document.documentElement || !(event.target instanceof Element);
    if (key === " ") {
      if (!onTheDocument) tell("click", "Space");
      return;
    }
    if (key.length === 1 && !event.altKey) tell("click", "key");
  }, true);

  window.addEventListener("change", (event) => {
    if (event.isTrusted && event.target instanceof HTMLSelectElement) tell("click", "choice");
  }, true);

  window.addEventListener("input", (event) => { if (event.isTrusted) typedInto(event.target); }, true);
  window.addEventListener("paste", (event) => { if (event.isTrusted) typedInto(event.target); }, true);

  window.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("a[href], area[href]") : null;
    if (!(link instanceof HTMLAnchorElement) && !(link instanceof HTMLAreaElement)) return;
    const how = leaving(link.href);
    if (how !== null) tell("left", how);
  }, true);

  const open = window.open.bind(window);
  window.open = (url?: string | URL, target?: string, features?: string): WindowProxy | null => {
    if (url !== undefined) {
      const how = leaving(String(url));
      if (how !== null) tell("left", how);
    }
    return open(url, target, features);
  };

  // A script that sends the page itself to such an address (location.assign) is seen here, where the browser has this.
  const navigation: unknown = Reflect.get(window, "navigation");
  if (typeof navigation === "object" && navigation !== null && "addEventListener" in navigation && typeof navigation.addEventListener === "function") {
    (navigation.addEventListener as (type: string, listener: (event: unknown) => void) => void).call(navigation, "navigate", (event) => {
      const destination: unknown = typeof event === "object" && event !== null ? Reflect.get(event, "destination") : null;
      const address: unknown = typeof destination === "object" && destination !== null ? Reflect.get(destination, "url") : null;
      const how = typeof address === "string" ? leaving(address) : null;
      if (how !== null) tell("left", how);
    });
  }

  const wrote = (): void => { tell("left", "wrote to the clipboard"); };
  window.addEventListener("copy", wrote, true);
  window.addEventListener("cut", wrote, true);
  if (typeof Clipboard === "function") {
    const prototype: Clipboard = Clipboard.prototype;
    for (const name of ["writeText", "write"] as const) {
      const original: unknown = Reflect.get(prototype, name);
      if (typeof original !== "function") continue;
      Reflect.set(prototype, name, function (this: Clipboard, ...args: unknown[]): unknown {
        wrote();
        const result: unknown = Reflect.apply(original, this, args);
        return result;
      });
    }
  }
}

/**
 * Starts counting in this browser context. Call it before the first page is
 * opened. `app` is the app's own origin: opening a page anywhere else is
 * leaving the product, even another program on this machine, which the
 * browser may still reach.
 */
export async function countHands(context: BrowserContext, app: string): Promise<void> {
  if (tallies.has(context)) throw new Error("countHands(context) was already called for this context");
  if (context.pages().some((page) => page.url() !== "about:blank")) {
    throw new Error("countHands(context) must be called before the first page is opened");
  }
  const appOrigin = new URL(app).origin;
  const tally: Tally = { clicks: 0, fields: new Set(), left: [], refused: new Set(), app: appOrigin };
  tallies.set(context, tally);

  await context.exposeBinding(BINDING, (_source, kind: unknown, detail: unknown) => {
    if (kind === "click") tally.clicks += 1;
    else if (kind === "field" && typeof detail === "string") tally.fields.add(detail);
    else if (kind === "left" && typeof detail === "string") noteLeft(tally, detail);
  });

  // Nothing leaves for anywhere but this machine and the app's own origin, by a request or by a redirect.
  await context.route("**/*", async (route) => {
    const request = route.request();
    let url: URL;
    try {
      url = new URL(request.url());
    } catch {
      await route.abort("blockedbyclient");
      return;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      await route.fallback();
      return;
    }
    const openingAPage = opensAPage(request);
    if (reachable(url, appOrigin)) {
      // Allowed to travel, but a page opened away from the app's own origin is still the person leaving.
      if (openingAPage && url.origin !== appOrigin) noteLeft(tally, `opened ${url.origin}`);
      await passOn(context, route, url, openingAPage, tally);
      return;
    }
    stopped(tally, url, openingAPage);
    // A cancelled navigation leaves the person on the page they were on; a refused request fails as a blocked one does.
    await route.abort(openingAPage ? "aborted" : "blockedbyclient");
  });
  await context.routeWebSocket(/.*/u, (socket) => {
    let url: URL | null = null;
    try {
      url = new URL(socket.url().replace(/^ws/u, "http"));
    } catch {
      url = null;
    }
    if (url !== null && reachable(url, appOrigin)) {
      socket.connectToServer();
      return;
    }
    tally.refused.add(url === null ? "a socket to an address that could not be read" : `a socket to ${url.host}`);
    void socket.close();
  });

  await context.addInitScript(watchHands, { binding: BINDING, app: appOrigin });
}

/**
 * A choice in a select, made as a person makes one: one click. Playwright
 * sets a select's value by script, which the page cannot tell from a script of
 * its own, so a journey chooses through this and the choice is counted here.
 */
export async function chooseOption(context: BrowserContext, select: Locator, value: string): Promise<void> {
  const tally = tallyOf(context);
  await select.selectOption(value);
  tally.clicks += 1;
}

/**
 * A date or a time typed into its field: one typed field, however often the
 * same field is set. Playwright sets these fields by script, which the page
 * cannot tell from a script of its own, so a journey types them through this
 * and the field is counted here.
 */
export async function typeDateOrTime(context: BrowserContext, field: Locator, value: string): Promise<void> {
  const tally = tallyOf(context);
  await field.fill(value);
  const name = await field.evaluate((element, binding): string | null => {
    const nameOf: unknown = Reflect.get(window, `${binding}FieldName`);
    return typeof nameOf === "function" ? (nameOf as (target: unknown) => string | null)(element) : null;
  }, BINDING);
  if (name === null) throw new Error("typeDateOrTime is for a date or time field the hand counter is watching");
  tally.fields.add(name);
}

function snapshot(tally: Tally): Hands {
  return { clicks: tally.clicks, fields: tally.fields.size, left: [...tally.left] };
}

/** The count as Node holds it now. A press still on its way from the page is not in it: `settledHands` waits for those. */
export function hands(context: BrowserContext): Hands {
  return snapshot(tallyOf(context));
}

async function settle(page: Page): Promise<void> {
  if (page.isClosed()) return;
  // One more call through the same binding, awaited: the page's calls are answered in order, so every earlier one is in.
  await page.evaluate(async (binding) => {
    const send: unknown = Reflect.get(window, binding);
    if (typeof send === "function") await (send as (kind: string, detail: string) => Promise<void>)("settled", "");
  }, BINDING).catch(() => undefined);
}

/** The count once everything the open pages have reported is in. */
export async function settledHands(context: BrowserContext): Promise<Hands> {
  const tally = tallyOf(context);
  await Promise.all(context.pages().map(async (page) => { await settle(page); }));
  return snapshot(tally);
}

/** What the browser was stopped from reaching that was not a page being opened (a font, a beacon, a socket). */
export function refusedOrigins(context: BrowserContext): readonly string[] {
  return [...tallyOf(context).refused].sort();
}

/** The run a row belongs to: named by the workflow, or a local run. */
function runIdentity(): { readonly evidence: string; readonly commit: string } {
  return { evidence: process.env["JOURNEYS_EVIDENCE"] ?? "a local run", commit: process.env["JOURNEYS_COMMIT"] ?? "local" };
}

function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && "n" in value && typeof value.n === "number";
}

/** Adds one job's row to the report file, in place of any earlier row for that job. */
function appendRow(file: string, row: Row): void {
  mkdirSync(dirname(file), { recursive: true });
  const held: unknown = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  if (!Array.isArray(held) || !held.every(isRow)) throw new Error(`${file} does not hold a list of journey rows`);
  const rows = [...held.filter((one) => one.n !== row.n), row].sort((a, b) => a.n - b.n);
  writeFileSync(file, `${JSON.stringify(rows, null, 2)}\n`);
}

/**
 * The last line of every journey. Fails when the person had to leave the
 * product or the count is over the job's target (or off its pinned path);
 * attaches the count to the case; and writes the job's row to the report,
 * pass or fail. `reportFile` is for the instrument's own checks, which must
 * not write into a run's report.
 */
export async function expectInsideTarget(
  context: BrowserContext,
  testInfo: TestInfo,
  job: JobTarget,
  reportFile: string = REPORT_FILE,
): Promise<void> {
  const counted = await settledHands(context);
  const verdict = judgeHands(counted, job);
  await testInfo.attach("hands", {
    contentType: "application/json",
    body: JSON.stringify({ job: job.n, name: job.job, measured: counted, target: job.target, pin: job.pin, verdict, refused: refusedOrigins(context) }, null, 2),
  });
  appendRow(reportFile, measuredRow(job, counted, verdict, runIdentity()));
  expect(
    verdict.reasons,
    `Job ${String(job.n)}, ${job.job}: measured ${countsSaid(counted.clicks, counted.fields)} (clicks + typed fields) against a target of ${countsSaid(job.target.clicks, job.target.fields)}`,
  ).toEqual([]);
}
