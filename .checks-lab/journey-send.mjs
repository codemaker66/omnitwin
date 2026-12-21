// A visitor sends a plan to the venue: every state of the form and of the screen after it, photographed in Chromium on a
// production build against the product's own API on this runner. The answer to a Send is held back here, in the browser,
// after the API has taken it, to show a slow answer and one that comes after the form has stopped waiting. Where the
// keyboard is, and what a screen reader is given, are read from Chromium's own accessibility tree.
//   node journey-send.mjs --build <built web folder> --label after|before|round1 --out <folder>
// "before" is the pull request's first commit; "round1" its second, which this run's code follows.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DEVICES, Run, roundsOfTen, serveBuild } from "./planner-lib.mjs";
import { API, startApi } from "./real-api.mjs";

const option = (name) => { const at = process.argv.indexOf(`--${name}`); if (at < 0) throw new Error(`--${name} is needed`); return process.argv[at + 1]; };
const [BUILD, LABEL, OUT] = [option("build"), option("label"), option("out")];
const AFTER = LABEL === "after";
/** The pull request's first commit kept an arrival's address; later code keeps only that it arrived. */
const FIRST = LABEL === "before";
mkdirSync(OUT, { recursive: true });
const faults = [];
const say = (line) => { console.log(line); if (process.env.FRAMES_RESULTS !== undefined) appendFileSync(process.env.FRAMES_RESULTS, `${line}\n`); };
const check = (ok, words) => { if (!ok) faults.push(words); say(`    ${ok ? "as expected" : "NOT AS EXPECTED"}: ${words}`); };
/** Read and said, never checked: what the code before the change does. */
const note = (words) => { say(`    read: ${words}`); };

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };
DEVICES["desk-1366"] = { viewport: { width: 1366, height: 641 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false };

const NUMBER = "+44 141 552 2418";
const LIMIT = "Enquiries from one internet connection are limited each hour, and this connection has reached the limit. Nothing you typed is lost. "
  + `You can send it again when the limit clears, at most an hour from now, or ring the venue on ${NUMBER}.`;
const WORDS = {
  limitNow: `Your layout was not sent. ${LIMIT}`,
  limitBefore: `The layout you sent before did not reach the venue. ${LIMIT}`,
  date: "Your layout was not sent. The venue's system could not take the event date. Check it and send again.",
  plan: `Your layout was not sent. The venue is not taking enquiries for this plan. Ring the venue on ${NUMBER}.`,
  changes: `The team opens your layout as last saved, so changes you make later reach them too, until it is with them for review. If you change something, mention it when they reply, or ring the venue on ${NUMBER}.`,
};

/**
 * The words a person can see in the dialog, each with its contrast. A word is read only where it is painted: the
 * point read must lie on the word's own element, never on an element that merely holds it (which is what shows there
 * when the word is clipped away, scrolled out of its box or drawn 1 pixel wide), and clearing the word's ink must change
 * pixels in its box. The ink is the word's colour at its opacity, laid over the pixel behind it, read from the same
 * screen with every word made clear.
 */
async function contrasts(page) {
  const words = await page.evaluate(() => {
    const dialog = document.querySelector("[role=dialog]");
    if (dialog === null) return [];
    const found = [];
    const add = (element, text, box, colour) => {
      if (text === "" || box.width < 3 || box.height < 3) return;
      const [x, y] = [box.left + Math.min(box.width / 2, 40), box.top + box.height / 2];
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return;
      const top = document.elementFromPoint(x, y);
      if (top === null || !(top === element || element.contains(top))) {
        found.push({ text: text.slice(0, 70), skipped: `not on top there: ${top === null ? "nothing" : top.tagName.toLowerCase()}` });
        return;
      }
      let opacity = 1;
      for (let up = element; up !== null; up = up.parentElement) opacity *= Number(getComputedStyle(up).opacity);
      const inside = { left: Math.max(0, Math.floor(box.left)), top: Math.max(0, Math.floor(box.top)), right: Math.min(innerWidth - 1, Math.ceil(box.right)), bottom: Math.min(innerHeight - 1, Math.ceil(box.bottom)) };
      found.push({ text: text.slice(0, 70), x, y, box: inside, colour, opacity, size: getComputedStyle(element).fontSize, held: element.matches(":disabled, :disabled *, [readonly], [aria-disabled=true]") });
    };
    const walker = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const owner = node.parentElement;
      if (owner.closest("option, style, [aria-hidden=true]") !== null) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const line = range.getClientRects()[0];
      if (line !== undefined) add(owner, node.textContent.trim(), line, getComputedStyle(owner).color);
    }
    for (const field of dialog.querySelectorAll("input, textarea, select")) {
      if (field.closest("[aria-hidden=true]") !== null) continue;
      const empty = field.tagName !== "SELECT" && field.type !== "date" && field.value === "";
      const style = getComputedStyle(field, empty ? "::placeholder" : null);
      const box = field.getBoundingClientRect();
      const inner = { left: box.left + 14, top: box.top + 8, width: 60, height: Math.min(box.height - 16, 20) };
      add(field, empty ? `(placeholder) ${field.placeholder}` : `(value) ${field.value}`, { ...inner, right: inner.left + inner.width, bottom: inner.top + inner.height }, style.color);
    }
    return found;
  });
  const placed = words.filter((one) => one.skipped === undefined);
  const skipped = words.filter((one) => one.skipped !== undefined);
  if (placed.length === 0) return { read: [], skipped };
  const inked = (await page.screenshot({ scale: "css", timeout: 60000 })).toString("base64");
  // The same screen with every word made clear, so that the pixel under a word is what stands behind it.
  const clear = await page.addStyleTag({ content: "[role=dialog] *, [role=dialog] *::placeholder { color: transparent !important; -webkit-text-fill-color: transparent !important; caret-color: transparent !important; text-decoration-color: transparent !important; } [role=dialog] * { animation: none !important; transition: none !important; }" });
  const bare = (await page.screenshot({ scale: "css", timeout: 60000 })).toString("base64");
  await clear.evaluate((node) => { node.remove(); });
  const measured = await page.evaluate(async ({ list, inkedData, bareData }) => {
    const pixels = async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [image.width, image.height];
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      return context;
    };
    const [withInk, without] = [await pixels(inkedData), await pixels(bareData)];
    const channel = (value) => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const light = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    return list.map((one) => {
      const { left, top, right, bottom } = one.box;
      const [w, h] = [Math.max(1, right - left + 1), Math.max(1, bottom - top + 1)];
      const a = withInk.getImageData(left, top, w, h).data;
      const b = without.getImageData(left, top, w, h).data;
      let inkedPixels = 0;
      for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 6) inkedPixels += 1;
      if (inkedPixels === 0) return { text: one.text, skipped: "no ink in its box" };
      const behind = [...without.getImageData(Math.round(one.x), Math.round(one.y), 1, 1).data].slice(0, 3);
      const parts = one.colour.match(/[\d.]+/gu).map(Number);
      const alpha = (parts[3] ?? 1) * one.opacity;
      const ink = parts.slice(0, 3).map((value, index) => value * alpha + behind[index] * (1 - alpha));
      const [la, lb] = [light(ink), light(behind)];
      return { text: one.text, size: one.size, held: one.held, ratio: Math.round(100 * (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)) / 100 };
    });
  }, { list: placed, inkedData: inked, bareData: bare });
  return { read: measured.filter((one) => one.skipped === undefined), skipped: [...skipped, ...measured.filter((one) => one.skipped !== undefined)] };
}

/** What is wrong with how the words are laid out: past an edge, or longer than their own box. */
const CUT = () => {
  const dialog = document.querySelector("[role=dialog]");
  if (dialog === null) return [];
  const found = [];
  for (const node of dialog.querySelectorAll("*")) {
    const style = getComputedStyle(node);
    if (node.closest("[aria-hidden=true]") !== null || style.position === "absolute" && node.offsetWidth <= 1) continue;
    if (node.scrollWidth > node.clientWidth + 1 && style.overflowX !== "visible" && node.clientWidth > 1) found.push(`cut sideways: ${(node.value ?? node.textContent).trim().slice(0, 60)}`);
    if (style.webkitLineClamp !== "none" && node.scrollHeight > node.clientHeight + 1) found.push(`cut at its last line: ${node.textContent.trim().slice(0, 60)}`);
  }
  for (const control of dialog.querySelectorAll("button, input, select, textarea, a[href]")) {
    const box = control.getBoundingClientRect();
    if (control.closest("[aria-hidden=true]") === null && box.height > 0 && (box.height < 43.5 || box.width < 43.5)) found.push(`under 44 px: ${(control.getAttribute("aria-label") ?? control.id) || control.textContent.trim().slice(0, 30)} ${String(Math.round(box.width))}x${String(Math.round(box.height))}`);
  }
  return found;
};

/** One element as Chromium's accessibility tree gives it to a screen reader: its role, name, description and states. */
async function axOf(page, expression) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Accessibility.enable");
    const { result } = await cdp.send("Runtime.evaluate", { expression });
    if (result.objectId === undefined) return null;
    const { nodes } = await cdp.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false });
    const node = nodes.find((one) => !one.ignored) ?? nodes[0];
    if (node === undefined) return null;
    // Chromium gives busy as 1, disabled and readonly as true, and invalid as a token ("true", "false", "spelling").
    const states = (node.properties ?? []).filter((one) => ["busy", "disabled", "readonly", "invalid"].includes(one.name) && ![false, "false", 0, "0", undefined, null].includes(one.value.value))
      .map((one) => one.name);
    return { role: node.role?.value ?? "", name: node.name?.value ?? "", description: node.description?.value ?? "", states };
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

class Visit {
  constructor(run, size, api) { this.run = run; this.page = run.page; this.size = size; this.api = api; }
  dialog() { return this.page.getByRole("dialog"); }

  /** The open dialog, as it stands in the window, with its faintest words and anything cut. */
  async take(name, facts = {}) {
    await this.page.waitForTimeout(900);
    const file = `${LABEL}-${this.size}-${name}.png`;
    await this.page.screenshot({ path: join(OUT, file), timeout: 60000, animations: "disabled" });
    // Kept still from here: the reading below takes away its own style tag, and an entrance that started again would be
    // measured part way through its scale.
    await this.page.addStyleTag({ content: "[role=dialog] *, [role=dialog] *::before, [role=dialog] *::after { animation: none !important; transition: none !important; }" });
    const { read, skipped } = await contrasts(this.page);
    const faint = read.filter((one) => one.ratio < 4.5).sort((a, b) => a.ratio - b.ratio);
    const lowest = [...read].sort((a, b) => a.ratio - b.ratio)[0];
    say(`  ${file}: ${JSON.stringify(facts)}`);
    say(`    contrast: ${String(read.length)} painted words read, lowest ${lowest === undefined ? "none" : `${String(lowest.ratio)} "${lowest.text}"`}; under 4.5: ${faint.map((one) => `${String(one.ratio)} "${one.text}" (${one.size}${one.held ? ", held" : ""})`).join("; ") || "none"}`);
    if (skipped.length > 0) say(`    not painted there, so not read: ${skipped.map((one) => `"${one.text}" (${one.skipped})`).join("; ")}`);
    for (const one of read.filter((word) => /^Sending your layout/u.test(word.text))) say(`    read: "${one.text}" at ${String(one.ratio)}:1`);
    const cut = await this.page.evaluate(CUT);
    if (cut.length > 0) say(`    laid out: ${cut.join("; ")}`);
  }

  /** The dialog's scrolling part, moved so that `selector` can be seen whole. */
  async show(selector) { await this.page.locator(selector).first().evaluate((node) => { node.scrollIntoView({ block: "center" }); }); await this.page.waitForTimeout(150); }
  async foot() { await this.page.evaluate(() => { for (const node of document.querySelectorAll("[role=dialog] *")) if (node.scrollHeight > node.clientHeight + 4 && getComputedStyle(node).overflowY === "auto") node.scrollTop = node.scrollHeight; }); await this.page.waitForTimeout(150); }

  async openPlan(id) {
    await this.run.goto(`/plan/${id}`);
    await this.page.getByTestId(this.run.touch ? "mobile-planner-topbar" : "cockpit-shell").waitFor({ state: "visible", timeout: 120000 });
    await this.page.waitForFunction(() => document.querySelector("[data-testid=planner-threshold]") === null
      && !(document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false), null, { timeout: 120000, polling: 250 });
    await this.page.getByRole("button", { name: "Send to Events Team" }).first().waitFor({ state: "visible", timeout: 60000 });
    await this.run.settle(800, 45000);
  }

  /** The planner's own Send, which saves, takes the plan's picture and opens the form. */
  async pressSend() {
    await this.hit(this.page.getByRole("button", { name: "Send to Events Team" }).first());
    await this.dialog().waitFor({ state: "visible", timeout: 60000 });
    await this.page.getByText(/shared only with the Trades Hall/u).waitFor({ state: "attached", timeout: 20000 });
    await this.page.waitForTimeout(600);
  }
  /** A tap on a phone, a click at the desk. */
  async hit(locator) {
    await locator.scrollIntoViewIfNeeded();
    if (this.run.touch) await locator.tap(); else await locator.click();
  }
  /** The form's own Send, by the words on it. */
  press(words) { return this.hit(this.dialog().locator("button[type=submit]").filter({ hasText: words })); }
  async type(selector, words) {
    await this.page.locator(selector).click();
    await this.page.keyboard.press("Control+A");
    await this.page.keyboard.type(words, { delay: 12 });
  }
  value(selector) { return this.page.locator(selector).inputValue(); }
  /** Whether the whole of what the locator finds is in the window, inside every part that scrolls round it, and drawn on
   *  top there. Sampled inside its rounded corners, which a browser does not count as part of it. */
  inView(locator) {
    return locator.first().evaluate((node) => {
      const box = node.getBoundingClientRect();
      if (box.width === 0 || box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth) return false;
      for (let up = node.parentElement; up !== null; up = up.parentElement) {
        if (getComputedStyle(up).overflowY !== "auto") continue;
        const clip = up.getBoundingClientRect();
        if (box.top < clip.top - 0.5 || box.bottom > clip.bottom + 0.5) return false;
      }
      const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
      return [[box.left + box.width * 0.2, y], [box.right - box.width * 0.2, y], [x, box.top + box.height * 0.2], [x, box.bottom - box.height * 0.2]]
        .every(([px, py]) => { const top = document.elementFromPoint(px, py); return top !== null && (top === node || node.contains(top)); });
    }).catch(() => false);
  }
  /** Where the keyboard is: "page" when it is on nothing, or the element, by its id or tag, role and words. */
  focus() {
    return this.page.evaluate(() => {
      const at = document.activeElement;
      if (at === null || at === document.body || at === document.documentElement) return "page";
      const words = (at.getAttribute("aria-label") ?? at.textContent ?? "").trim().slice(0, 40);
      return at.id || `${at.tagName.toLowerCase()}${at.getAttribute("role") === null ? "" : ` role=${at.getAttribute("role")}`}${words === "" ? "" : ` "${words}"`}`;
    });
  }
  /** What a screen reader is given now: the alerts and the statuses with words in the dialog, where the keyboard is with
   *  the role, name, description and states Chromium gives it, what describes the dialog (heard as focus enters it),
   *  and Send as Chromium gives it. */
  async heard() {
    const page = this.page;
    const markup = await page.evaluate(() => {
      const words = (ids) => (ids ?? "").split(" ").filter((id) => id !== "").map((id) => document.getElementById(id)?.textContent.trim() ?? "").join(" ");
      const dialog = document.querySelector("[role=dialog]");
      const send = dialog?.querySelector("button[type=submit]") ?? null;
      return {
        alerts: [...document.querySelectorAll("[role=dialog] [role=alert]")].map((node) => node.textContent.replace(/\s+/gu, " ").trim()),
        statuses: [...document.querySelectorAll("[role=dialog] [role=status]")].map((node) => node.textContent.trim()).filter((text) => text !== ""),
        dialogDescribed: words(dialog?.getAttribute("aria-describedby")),
        send: send === null ? null : send.textContent.trim(),
        sendDescribed: words(send?.getAttribute("aria-describedby")),
      };
    });
    const focus = await this.focus();
    const at = focus === "page" ? null : await axOf(page, "document.activeElement");
    const send = await axOf(page, "document.querySelector('[role=dialog] button[type=submit]')");
    return { ...markup, focus, focusAx: at, sendAx: send, focusNamed: at?.name ?? "" };
  }
  /** How many times the given words reach a screen reader at this moment: in an alert, or as what names where focus is. */
  static times(heard, pattern) { return heard.alerts.filter((one) => pattern.test(one)).length + (pattern.test(heard.focusNamed) ? 1 : 0); }
  /** What this tab keeps of a plan's Sends. */
  record(plan) { return this.page.evaluate((id) => sessionStorage.getItem(`venviewer.enquiry-sends.${id}`), plan); }
  /** Everything this tab keeps for the enquiry form, by key. */
  kept() { return this.page.evaluate(() => Object.fromEntries(Array.from({ length: sessionStorage.length }, (_u, i) => sessionStorage.key(i)).filter((key) => key !== null && key.startsWith("venviewer.enquiry")).map((key) => [key, sessionStorage.getItem(key)]))); }
}

/** The API's answers to a Send are held back from the page until let go, though the API has already taken the enquiry.
 *  `rewrite` changes what the next Send carries, so the route refuses a field the form cannot get wrong. Every answer
 *  the API gave is kept as it came: its status, its body, and the headers a page from another site may read. */
async function holdAnswers(page, from) {
  const gate = { open: true, waiting: [], taken: 0, rewrite: null, answers: [] };
  await page.route(`${API}/public/enquiries`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const rewrite = gate.rewrite;
    gate.rewrite = null;
    const postData = rewrite === null ? undefined : JSON.stringify(rewrite(JSON.parse(route.request().postData() ?? "{}")));
    const answer = await route.fetch({ headers: { ...route.request().headers(), "x-forwarded-for": from }, ...(postData === undefined ? {} : { postData }) });
    const headers = answer.headers();
    gate.answers.push({ status: answer.status(), body: await answer.text().catch(() => ""), exposed: headers["access-control-expose-headers"] ?? "", retryAfter: headers["retry-after"] ?? "" });
    gate.taken += 1;
    if (!gate.open) await new Promise((wake) => { gate.waiting.push(wake); });
    return route.fulfill({ response: answer }).catch(() => undefined);
  });
  gate.hold = () => { gate.open = false; };
  gate.letGo = () => { gate.open = true; for (const wake of gate.waiting.splice(0)) wake(); };
  /** Lets the answers go, and waits until the page has taken them. */
  gate.letGoAndWait = async (until) => { gate.letGo(); await page.waitForFunction(until.check, until.arg, { timeout: 20000, polling: 200 }); };
  gate.last = () => gate.answers.at(-1) ?? null;
  return gate;
}

const site = await serveBuild(BUILD);
let api = null;
try {
  api = await startApi(site.base, process.env.LAB_OUT ?? OUT);
  for (const [size, device, from] of [["1366x641", "desk-1366", "10.88.0.1"], ["390x844", "phone-390", "10.88.0.2"]]) {
    const desk = size === "1366x641";
    const twelve = (id) => roundsOfTen(12, id);
    const eight = (id) => roundsOfTen(8, id);
    const [first, second, third, fourth, fifth] = [await api.newPlan("Dinner for 120", twelve), await api.newPlan("Another person's plan", eight), await api.newPlan("A count typed oddly", eight), await api.newPlan("Sent while the form was away", eight), await api.newPlan("Changed after it was sent", eight)];
    const address = `morag.${size}@example.test`;
    const run = await Run.start({
      base: site.base, build: BUILD, device, out: OUT, label: `${LABEL}-${size}`, video: false,
      storage: [
        // The question "What are you planning?" was answered with Wedding for the first plan, and is not asked again.
        { name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [{ configId: first, kind: "wedding" }], quiet: true }) },
        { name: "venviewer.assembly", value: "off" },
      ],
      api: {
        unknown: [], log: [], saves: [], enquiries: [],
        attach: async (context) => {
          await context.addInitScript(() => {
            Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
            Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: null, writable: false });
            if ("serviceWorker" in navigator) navigator.serviceWorker.register = () => Promise.reject(new Error("no worker here"));
          });
          await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: site.base });
          // Nothing but this runner's own site and API is reached.
          const outside = new Set();
          await context.route((url) => url.hostname !== "127.0.0.1" && url.hostname !== "localhost" && url.protocol.startsWith("http"), (route) => {
            const { origin } = new URL(route.request().url());
            if (!outside.has(origin)) { outside.add(origin); say(`    refused: ${origin}`); }
            return route.abort("blockedbyclient");
          });
        },
      },
    });
    const visit = new Visit(run, size, api);
    const { page } = run;
    const unanswered = page.getByText(/We have not heard back/u);
    const sent = page.getByRole("heading", { name: "Layout sent" });
    const flat = (text) => text.replace(/\s+/gu, " ").trim();
    /** At the desk the pointer gives Send the keyboard; a tap on a phone may leave it where it was. Either way it is never
     *  dropped to the page, and it is never somewhere that says it is switched off. */
    const keptAt = (heard, before) => (desk ? heard.focusAx?.role === "button" && heard.focus.startsWith("button") : heard.focus !== "page" && (heard.focus === before || heard.focus.startsWith("button")));
    say(`${LABEL} ${size}`);
    try {
      const gate = await holdAnswers(page, from);
      await visit.openPlan(first);
      await visit.pressSend();
      const sentRegion = page.getByTestId("enquiry-sent-status");
      await visit.take("01-form", { eventType: await visit.value("#ge-type"), focus: await visit.focus(), sentStatusInPage: await sentRegion.count() });
      check(await visit.value("#ge-type") === "wedding", `the event type opens as "${await visit.value("#ge-type")}"`);
      check(await visit.inView(visit.dialog().getByRole("button", { name: "Send to Events Team", exact: true })), "Send is wholly in the window as the form opens");
      if (AFTER) check(await sentRegion.count() === 1 && await sentRegion.innerText() === "", "the thank-you's status is in the page, empty, as the form opens");
      else note(`the thank-you's status in the page as the form opens: ${String(await sentRegion.count())}`);
      await visit.foot();
      await visit.take("02-form-foot");

      // A count typed with a word round it.
      await visit.type("#ge-email", address);
      await visit.type("#ge-name", "Morag Anderson");
      await visit.type("#ge-phone", "0141 496 0000");
      await visit.type("#ge-guests", "about 120");
      await visit.press("Send to Events Team");
      await page.waitForTimeout(300);
      const heard3 = await visit.heard();
      const shown3 = await visit.inView(page.locator("#ge-guests-problem"));
      await visit.take("03-guests-held", { heard: heard3, sentenceInView: shown3, taken: gate.taken });
      check(gate.taken === 0 && heard3.focus === "ge-guests", "a count that is not a number is held, with the place taken to it");
      check(shown3, "the sentence under the count is wholly in the window");
      check(heard3.focusAx?.description === "Enter a whole number, such as 120." && heard3.alerts.length === 0, `the sentence is heard once, as the field's description where focus lands: ${JSON.stringify(heard3.focusAx)}`);
      await visit.type("#ge-guests", "120");
      await page.locator("#ge-date").fill("2027-05-14");

      // A message over the limit, with Enter pressed in the email field: the place is taken to the message.
      await page.locator("#ge-message").fill("b".repeat(2001));
      await page.locator("#ge-email").focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(300);
      const heard3b = await visit.heard();
      await visit.take("03b-message-held", { heard: heard3b, taken: gate.taken });
      const lengthWords = /^Messages can be up to 2,000 characters\. Yours is 2,001\.$/u;
      const lengthTimes = heard3b.alerts.filter((one) => lengthWords.test(one)).length + (lengthWords.test(heard3b.focusAx?.description ?? "") ? 1 : 0);
      check(gate.taken === 0 && heard3b.focus === "ge-message", "a message over the limit is held, with the place taken to it");
      if (AFTER) check(lengthTimes === 1 && heard3b.alerts.length === 0, `its length is heard once, as the message's description where focus lands (${String(lengthTimes)})`);
      else note(`its length reaches a screen reader ${String(lengthTimes)} times: alerts ${JSON.stringify(heard3b.alerts)}, focus ${JSON.stringify(heard3b.focusAx)}`);
      await page.locator("#ge-message").fill("We would like the top table under the windows, and a space for a small band.");
      await visit.foot();
      await visit.take("04-form-filled");

      // Send, with the answer held back: where the keyboard is, and where Tab takes it.
      gate.hold();
      const focusBefore = await visit.focus();
      const pressedAt = Date.now();
      await visit.press("Send to Events Team");
      await page.waitForTimeout(1200);
      const heard5 = await visit.heard();
      const editable = await page.locator("#ge-email").isEditable();
      await visit.take("05-sending", { heard: heard5, focusBeforeThePress: focusBefore, emailCanBeChanged: editable });
      if (AFTER) {
        check(!editable, "while sending the email cannot be changed");
        check(keptAt(heard5, focusBefore), `the keyboard is not dropped to the page: it is on ${heard5.focus} ${JSON.stringify(heard5.focusAx)}`);
        check(heard5.sendAx?.name === "Send to Events Team" && heard5.sendAx.states.includes("busy") && heard5.sendAx.states.includes("disabled"), `Send keeps its name and says it is busy and takes no press: ${JSON.stringify(heard5.sendAx)}`);
        check(heard5.statuses.filter((one) => one === "Sending your layout…").length === 1 && Visit.times(heard5, /Sending your layout/u) === 0, `the work is said once, by the status beside Send: ${JSON.stringify(heard5.statuses)}`);
      } else {
        note(`while sending the keyboard is on ${heard5.focus} (before the press: ${focusBefore}); Send reads ${JSON.stringify(heard5.sendAx)}`);
      }
      await page.keyboard.press("Tab");
      const tabbed = await visit.focus();
      const tabbedAx = tabbed === "page" ? null : await axOf(page, "document.activeElement");
      await visit.take("05b-sending-tab", { focus: tabbed, focusAx: tabbedAx });
      if (AFTER) {
        check(tabbed !== "page", `Tab moves the keyboard on inside the form: ${tabbed} ${JSON.stringify(tabbedAx)}`);
        if (desk) check(tabbedAx?.name === "Close" && tabbedAx.description === "Please wait, 35 seconds at most." && tabbedAx.states.includes("disabled"), `from Send it goes round to Close, held, which says for how long: ${JSON.stringify(tabbedAx)}`);
      } else {
        note(`Tab while sending leaves the keyboard on ${tabbed} ${JSON.stringify(tabbedAx)}`);
      }
      await page.keyboard.press("Shift+Tab");
      say(`    after Shift+Tab the keyboard is on ${await visit.focus()}`);
      let saidAt = null;
      while (Date.now() - pressedAt < 50000) {
        if (await unanswered.count() > 0) { saidAt = Date.now(); break; }
        await page.waitForTimeout(250);
      }
      const waited = saidAt === null ? null : Math.round((saidAt - pressedAt) / 100) / 10;
      const heard6 = await visit.heard();
      await visit.take("06-no-answer", { heard: heard6, emailCanBeChanged: await page.locator("#ge-email").isEditable(), enquiriesTaken: gate.taken, saidAfterSeconds: waited });
      check(saidAt !== null, `after the wait the form ${saidAt !== null ? "says it has not heard back" : "still says it is sending"}`);
      if (AFTER) {
        check(waited !== null && waited >= 35, `it waits past the API's own 30 s: said after ${String(waited)} s`);
        check(Visit.times(heard6, /We have not heard back/u) === 1 && heard6.alerts.length === 1, `what became of the Send reaches a screen reader once (${String(Visit.times(heard6, /We have not heard back/u))})`);
        check(heard6.focus !== "page" && (!desk || (heard6.focusAx?.name === "Send it again" && /heard back/u.test(heard6.focusAx.description))), `the keyboard is where it was${desk ? ", on Send, now \"Send it again\", described by what became of it" : ""}: ${heard6.focus} ${JSON.stringify(heard6.focusAx)}`);
        const ring = visit.dialog().getByRole("link", { name: NUMBER });
        check(await ring.getAttribute("href").catch(() => null) === "tel:+441415522418" && await visit.inView(ring), "the venue's published number is there to ring, in the window");
        const both = [await visit.inView(visit.dialog().getByTestId("enquiry-unanswered")), await visit.inView(visit.dialog().getByRole("button", { name: "Send it again", exact: true }))];
        check(both.every(Boolean), `what became of the Send and the button to send again are both in the window: ${JSON.stringify(both)}`);
      } else {
        note(`said after ${String(waited)} s (polled from ${String(Math.round((Date.now() - pressedAt) / 1000))} s at most); the keyboard on ${heard6.focus} ${JSON.stringify(heard6.focusAx)}; alerts ${JSON.stringify(heard6.alerts)}`);
      }
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
      check(await visit.dialog().count() === 0, "the form can then be closed");
      await visit.pressSend();
      const heard7 = await visit.heard();
      const shown7 = await visit.inView(visit.dialog().getByTestId("enquiry-before"));
      await visit.take("07-opened-again", { heard: heard7, noticeInView: shown7, email: await visit.value("#ge-email"), guests: await visit.value("#ge-guests") });
      check(shown7, "opened again, the notice that the Send may have arrived is wholly in the window");
      check(/heard back/u.test(heard7.dialogDescribed) && /heard back/u.test(heard7.sendDescribed) && heard7.send === "Send it again", "it describes the dialog, heard as the form opens, and Send, which reads \"Send it again\"");
      await visit.foot();
      await visit.take("07b-opened-again-foot");

      // The answer comes at last, long after the Send it belongs to.
      gate.letGo();
      const shown8 = await sent.waitFor({ state: "visible", timeout: 20000 }).then(() => true, () => false);
      await page.waitForTimeout(900);
      const receipt = await visit.dialog().innerText().catch(() => "");
      const changes = flat(await visit.dialog().getByTestId("enquiry-changes").innerText().catch(() => ""));
      const heard8 = await visit.heard();
      await visit.take("08-sent", { shown: shown8, names: receipt.match(/\S+@\S+/gu), heard: heard8, changes, enquiriesTaken: gate.taken });
      check(shown8, "the late answer shows the sent screen");
      const held8 = await api.enquiries(first);
      say(`    the venue holds: ${JSON.stringify(held8)}`);
      check(held8.length === 1 && held8[0].email === address && held8[0].guests === 120, "the venue holds one enquiry, with the address and the count as sent");
      check((receipt.match(/\S+@\S+/gu) ?? []).includes(address), "the sent screen names the address that was sent");
      if (AFTER) {
        check(changes === WORDS.changes, `the sent screen says the team opens the layout as last saved: "${changes}"`);
        check(!/send it again and say what is different/iu.test(receipt), "and no longer says to send it again");
        check(heard8.statuses.some((one) => one.startsWith("Layout sent. ") && one.endsWith(` will reply to ${address}.`)), `the thank-you's status, there from the start, says it: ${JSON.stringify(heard8.statuses)}`);
      } else {
        note(`the sent screen's advice: "${flat(receipt).match(/To change anything[^.]*\./u)?.[0] ?? ""}"`);
      }
      await visit.foot();
      await visit.take("09-sent-foot");

      // The links: one made, then the limit of five.
      const make = visit.dialog().getByRole("button", { name: "Copy a view-only link" });
      await visit.hit(make);
      await visit.dialog().getByText(/Works until/u).first().waitFor({ state: "visible", timeout: 20000 });
      await visit.take("10-link-made");
      await visit.foot();
      await visit.take("11-link-made-foot");
      await visit.hit(visit.dialog().getByRole("button", { name: "Back to layout" }));
      await page.waitForTimeout(400);
      const kept = await visit.kept();
      say(`    the tab keeps for the enquiry form: ${JSON.stringify(kept)}`);
      if (AFTER) check(!JSON.stringify(kept).includes(address) && !JSON.stringify(kept).includes("Morag") && !JSON.stringify(kept).includes("496 0000"), "once the thank-you is closed the tab keeps nothing of the sender");
      else note(`the tab keeps the sender's details: ${String(JSON.stringify(kept).includes(address))}`);
      for (let n = 0; n < 4; n += 1) await api.makeLink(first);

      // The same plan again: nothing of the sent enquiry is there.
      await visit.pressSend();
      const again = [await visit.value("#ge-email"), await visit.value("#ge-name"), await visit.value("#ge-phone"), await visit.value("#ge-guests")];
      await visit.take("12-same-plan-again", { fields: again });
      if (AFTER) check(again.every((one) => one === ""), `the same plan's form opens empty: ${JSON.stringify(again)}`);
      else note(`the same plan's form opens with ${JSON.stringify(again)}`);
      await visit.type("#ge-email", address);
      await visit.type("#ge-guests", "90");
      // Enter in the count, with the answer held for 25 s: past the old 15 s, inside the API's own 30.
      gate.hold();
      await page.locator("#ge-guests").focus();
      const enteredAt = Date.now();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(1000);
      const heard12 = await visit.heard();
      await visit.take("12b-sending-from-the-count", { heard: heard12 });
      if (AFTER) check(heard12.focus === "ge-guests" && heard12.focusAx?.states.includes("readonly") === true, `Enter leaves the keyboard in the count, held read-only: ${JSON.stringify(heard12.focusAx)}`);
      else note(`after Enter in the count the keyboard is on ${heard12.focus}`);
      await page.waitForTimeout(Math.max(0, 25000 - (Date.now() - enteredAt)));
      const offeredAgain = await unanswered.count() > 0;
      gate.letGo();
      await sent.waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(800);
      await visit.take("12c-sent-at-25s", { offeredAgain });
      if (AFTER) check(!offeredAgain, "an answer at 25 s shows it sent, and the form had not offered to send it again");
      else note(`by 25 s the form ${offeredAgain ? "had offered to send it again" : "was still sending"}`);
      await visit.hit(make);
      await visit.dialog().getByText(/already has five working links/u).waitFor({ state: "visible", timeout: 20000 });
      const stops = await visit.dialog().getByRole("button", { name: /^Stop the link made/u }).count();
      await visit.take("13-five-links", { stops });
      check(stops === 5, `at the limit the screen lists ${String(stops)} links to stop`);
      await visit.foot();
      await visit.take("14-five-links-foot");
      await visit.hit(visit.dialog().getByRole("button", { name: /^Stop the link made/u }).last());
      await visit.dialog().getByText(/^Stopped\./u).first().waitFor({ state: "visible", timeout: 20000 });
      await visit.foot();
      await visit.take("15-one-stopped", { left: await visit.dialog().getByRole("button", { name: /^Stop the link made/u }).count() });

      // The next person's plan, in the same tab.
      await visit.openPlan(second);
      await visit.pressSend();
      const carried = [await visit.value("#ge-email"), await visit.value("#ge-name"), await visit.value("#ge-phone")];
      await visit.take("16-next-plan", { carried, eventType: await visit.value("#ge-type") });
      check(carried.every((one) => one === ""), `the next plan's form opens with ${JSON.stringify(carried)}`);

      // 1e2 in the count.
      await visit.openPlan(third);
      await visit.pressSend();
      await visit.type("#ge-email", `count.${size}@example.test`);
      await visit.type("#ge-guests", "1e2");
      await visit.press("Send to Events Team");
      const gone = await sent.waitFor({ state: "visible", timeout: 6000 }).then(() => true, () => false);
      const counted = await api.enquiries(third);
      say(`    "1e2" typed: ${gone ? "sent" : "held"}; the venue holds ${JSON.stringify(counted)}`);
      check(!gone && counted.length === 0, "1e2 is held");

      // A field the route cannot take: the form never sends one, so this Send's body is changed on its way.
      await visit.type("#ge-guests", "120");
      gate.rewrite = (body) => ({ ...body, eventDate: "2027-02-30" });
      const focusBefore20 = await visit.focus();
      await visit.press("Send to Events Team");
      await page.waitForFunction(() => document.querySelector("#enquiry-refusal") !== null, null, { timeout: 20000, polling: 200 });
      await page.waitForTimeout(400);
      const answer20 = gate.last();
      const heard20 = await visit.heard();
      await visit.take("20-refused-a-field", { heard: heard20 });
      say(`    the API answered ${String(answer20?.status)} ${String(answer20?.body).slice(0, 400)}`);
      check(answer20?.status === 400 && /"code":"VALIDATION_ERROR"/u.test(answer20.body) && /"path":\["eventDate"\]/u.test(answer20.body), "the API refused the event date, naming it");
      if (AFTER) check(heard20.alerts.length === 1 && heard20.alerts[0] === WORDS.date && keptAt(heard20, focusBefore20), `said in the form's own words, once, with the keyboard where it was: ${JSON.stringify(heard20.alerts)} ${heard20.focus}`);
      else note(`said: ${JSON.stringify(heard20.alerts)}; the keyboard on ${heard20.focus}`);

      // A plan the route takes no enquiries for: taken out of the database while the form is open.
      await api.rows("UPDATE configurations SET deleted_at = now() WHERE id = $1", [third]);
      // What the field's refusal said, read before this Send, so the wait below ends only on a refusal of its own.
      const earlier20 = await page.locator("#enquiry-refusal").innerText().catch(() => "");
      await visit.press("Send to Events Team");
      await page.waitForFunction((earlier) => { const said = document.querySelector("#enquiry-refusal"); return said !== null && said.textContent.replace(/\s+/gu, " ").trim() !== earlier.replace(/\s+/gu, " ").trim(); }, earlier20, { timeout: 20000, polling: 200 });
      await page.waitForTimeout(400);
      const answer21 = gate.last();
      const heard21 = await visit.heard();
      await visit.take("21-refused-the-plan", { heard: heard21 });
      say(`    the API answered ${String(answer21?.status)} ${String(answer21?.body).slice(0, 200)}`);
      check(answer21?.status === 404 && answer21.body === '{"error":"Configuration not found","code":"NOT_FOUND"}', "the API answered that it has no such plan");
      if (AFTER) check(heard21.alerts.length === 1 && heard21.alerts[0] === WORDS.plan, `said in the form's own words, with the venue's number: ${JSON.stringify(heard21.alerts)}`);
      else note(`said: ${JSON.stringify(heard21.alerts)}`);
      await api.rows("UPDATE configurations SET deleted_at = NULL WHERE id = $1", [third]);
      check((await api.enquiries(third)).length === 0, "the venue holds nothing from the refused Sends");

      const recordHas = (pattern) => ({ check: ({ id, source }) => new RegExp(source, "u").test(sessionStorage.getItem(`venviewer.enquiry-sends.${id}`) ?? ""), arg: { id: fourth, source: pattern } });
      const sendUnanswered = async (words) => {
        gate.hold();
        await visit.press(words);
        await unanswered.waitFor({ state: "visible", timeout: 50000 });
        await page.keyboard.press("Escape");
        await visit.dialog().waitFor({ state: "detached", timeout: 10000 });
      };

      // An answer that comes after the form said it had not heard back, and after the person changed the form: the sent
      // screen names what went, and the tab keeps nothing typed for the plan.
      await visit.openPlan(fifth);
      await visit.pressSend();
      const late = `late.${size}@example.test`;
      const changed = `late.changed.${size}@example.test`;
      await visit.type("#ge-email", late);
      await visit.type("#ge-name", "Morag Anderson");
      await visit.type("#ge-phone", "0141 496 0007");
      await visit.type("#ge-guests", "80");
      await page.waitForTimeout(3200);
      gate.hold();
      await visit.press("Send to Events Team");
      await unanswered.waitFor({ state: "visible", timeout: 50000 });
      await visit.type("#ge-email", changed);
      await visit.type("#ge-guests", "85");
      const heard23 = await visit.heard();
      await visit.take("23-changed-after-no-answer", { heard: heard23, fields: [await visit.value("#ge-email"), await visit.value("#ge-guests")] });
      gate.letGo();
      const shown24 = await sent.waitFor({ state: "visible", timeout: 20000 }).then(() => true, () => false);
      await page.waitForTimeout(900);
      const receipt24 = await visit.dialog().innerText().catch(() => "");
      const heard24 = await visit.heard();
      const kept24 = await visit.kept();
      await visit.take("24-late-answer-after-a-change", { shown: shown24, names: receipt24.match(/\S+@\S+/gu), heard: heard24, kept: kept24 });
      const held24 = await api.enquiries(fifth);
      say(`    the venue holds: ${JSON.stringify(held24)}`);
      check(shown24 && held24.length === 1 && held24[0].email === late && held24[0].guests === 80, "the late answer shows the sent screen, and the venue holds one enquiry, as sent");
      check((receipt24.match(/\S+@\S+/gu) ?? []).includes(late) && !receipt24.includes(changed), "the sent screen names the address that went, not the one typed after");
      const anyOf24 = (text) => text.includes(late) || text.includes(changed) || text.includes("Anderson") || text.includes("496 0007");
      if (AFTER) check(!anyOf24(JSON.stringify(kept24)), `the tab keeps nothing typed for the plan: ${JSON.stringify(kept24)}`);
      else note(`the tab keeps: ${JSON.stringify(kept24)}`);
      await visit.hit(visit.dialog().getByRole("button", { name: "Back to layout" }));
      await page.waitForTimeout(400);
      await visit.pressSend();
      const fields25 = [await visit.value("#ge-email"), await visit.value("#ge-name"), await visit.value("#ge-phone"), await visit.value("#ge-guests")];
      const heard25 = await visit.heard();
      await visit.take("25-same-plan-after-a-late-answer", { fields: fields25, heard: heard25 });
      if (AFTER) check(fields25.every((one) => one === "") && heard25.send === "Send to Events Team", `the same plan's form opens empty, with a first Send: ${JSON.stringify(fields25)} ${String(heard25.send)}`);
      else note(`the same plan's form opens with ${JSON.stringify(fields25)}, Send reading ${JSON.stringify(heard25.send)}`);
      await page.keyboard.press("Escape");
      await visit.dialog().waitFor({ state: "detached", timeout: 10000 });

      // An enquiry that arrives while the form is put away, after the person changed the form once it said it had not
      // heard back.
      await visit.openPlan(fourth);
      await visit.pressSend();
      await visit.type("#ge-email", `away.${size}@example.test`);
      await visit.type("#ge-name", "Morag Anderson");
      // As long as a person takes: the API keeps a Send made under 3 seconds after opening, but emails nobody.
      await page.waitForTimeout(3200);
      gate.hold();
      await visit.press("Send to Events Team");
      await unanswered.waitFor({ state: "visible", timeout: 50000 });
      await visit.type("#ge-email", `away.changed.${size}@example.test`);
      await visit.type("#ge-name", "Morag A. Anderson");
      await page.keyboard.press("Escape");
      await visit.dialog().waitFor({ state: "detached", timeout: 10000 });
      await gate.letGoAndWait(recordHas(FIRST ? '"arrivedFor":"away\\.' : '"arrived":true'));
      await visit.pressSend();
      const heard17 = await visit.heard();
      const notice17 = visit.dialog().getByTestId("enquiry-before");
      const words17 = flat(await notice17.innerText().catch(() => ""));
      const shown17 = await visit.inView(notice17);
      const kept17 = await visit.kept();
      const fields17 = [await visit.value("#ge-email"), await visit.value("#ge-name")];
      await visit.take("17-arrived-while-away", { words: words17, noticeInView: shown17, heard: heard17, kept: kept17, fields: fields17 });
      check(/has arrived/u.test(words17) && /Sending now sends another\./u.test(words17) && shown17, "opened again after it arrived while away, the form says so, in the window");
      const anyOf17 = (text) => text.includes(`away.${size}`) || text.includes(`away.changed.${size}`) || text.includes("Anderson");
      if (AFTER) {
        check(words17 === "The enquiry you sent before has arrived, and Trades Hall of Glasgow will reply to the address you gave. Sending now sends another.", `and names no address: "${words17}"`);
        check(!anyOf17(JSON.stringify(kept17)), `the tab keeps nothing typed for the plan, neither what was sent nor what was changed after Send: ${JSON.stringify(kept17)}`);
        check(fields17.every((one) => one === ""), `the form opened again is empty: ${JSON.stringify(fields17)}`);
      } else {
        note(`the tab keeps for it: ${JSON.stringify(kept17)}; the form opens with ${JSON.stringify(fields17)}`);
      }
      check(heard17.dialogDescribed === words17 && heard17.sendDescribed === words17 && heard17.send === "Send it again", "and it is heard as the form opens and at Send");
      say(`    the venue holds: ${JSON.stringify(await api.enquiries(fourth))}`);

      // From here the API refuses this browser's Sends: its hourly limit, used up by other requests from the same address.
      say(`    the hour's allowance for ${from} used up after ${String(await api.exhaust(from))} more requests`);

      // Refused after the form was put away and opened again.
      await visit.type("#ge-email", `away.${size}@example.test`);
      await sendUnanswered("Send it again");
      await visit.pressSend();
      const before18 = await visit.dialog().getByTestId("enquiry-before").innerText().catch(() => "");
      check(/We have not heard back/u.test(before18), "opened again before the answer, the form says the Send may have arrived");
      await gate.letGoAndWait({ check: () => /did not reach the venue/u.test(document.querySelector("[role=dialog]")?.textContent ?? ""), arg: null });
      await page.waitForTimeout(400);
      const answer18 = gate.last();
      const heard18 = await visit.heard();
      const shown18 = await visit.inView(visit.dialog().getByText(/did not reach the venue/u));
      const drawn = (selector) => page.locator(selector).first().evaluate((node) => { const style = getComputedStyle(node); return [style.color, style.backgroundColor, style.borderTopColor]; }).catch(() => null);
      const drawn18 = await drawn("#enquiry-refusal");
      await visit.take("18-refused-after-opening-again", { heard: heard18, inView: shown18, record: await visit.record(fourth) });
      say(`    the API answered ${String(answer18?.status)} ${String(answer18?.body)}; a page from another site may read ${JSON.stringify(answer18?.exposed)}; retry-after ${JSON.stringify(answer18?.retryAfter)}`);
      check(answer18?.status === 429 && answer18.body === '{"error":"Too many requests — please slow down.","code":"RATE_LIMITED"}', "the API's own answer to its hourly limit, as it reaches the page, carries no wait");
      check(!/retry-after/iu.test(answer18?.exposed ?? ""), "and its Retry-After header is not among what a page from another site may read");
      check(shown18 && heard18.send === "Send to Events Team" && await unanswered.count() === 0, "the late refusal is said in the form open now, in the window; it no longer says the Send may have arrived, and Send is a first Send");
      check(Visit.times(heard18, /did not reach the venue/u) === 1 && /did not reach the venue/u.test(heard18.sendDescribed), "the refusal reaches a screen reader once, and describes Send");
      if (AFTER) check(heard18.alerts.includes(WORDS.limitBefore), `in the form's own words: ${JSON.stringify(heard18.alerts)}`);
      else note(`said: ${JSON.stringify(heard18.alerts)}`);

      // Refused while the form was put away.
      await visit.type("#ge-email", `away.${size}@example.test`);
      await sendUnanswered("Send to Events Team");
      await gate.letGoAndWait(recordHas('"refusedWith":[{"]'));
      await visit.pressSend();
      const heard19 = await visit.heard();
      const notice19 = visit.dialog().getByTestId("enquiry-before");
      const words19 = flat(await notice19.innerText().catch(() => ""));
      const drawn19 = await drawn("#enquiry-before-refused");
      const shown19 = await visit.inView(notice19);
      await visit.take("19-refused-while-away", { words: words19, noticeInView: shown19, heard: heard19 });
      check(/^The layout you sent before did not reach the venue/u.test(words19) && shown19 && heard19.send === "Send to Events Team", "opened again after a refusal while away, the form says it did not reach the venue, in the window, and Send is a first Send");
      check(heard19.dialogDescribed === words19 && heard19.sendDescribed === words19, "and it is heard as the form opens and at Send");
      check(drawn18 !== null && JSON.stringify(drawn18) === JSON.stringify(drawn19), `it is drawn as the refusal in the open form was: ${JSON.stringify(drawn19)}`);
      if (AFTER) check(words19 === WORDS.limitBefore, `in the form's own words: "${words19}"`);
      else note(`said: "${words19}"`);

      // Refused beside Send, as it happens.
      await visit.type("#ge-email", `away.${size}@example.test`);
      const focusBefore22 = await visit.focus();
      await visit.press("Send to Events Team");
      await page.waitForFunction(() => document.querySelector("#enquiry-refusal") !== null, null, { timeout: 20000, polling: 200 });
      await page.waitForTimeout(400);
      const heard22 = await visit.heard();
      await visit.take("22-refused-for-the-hour", { heard: heard22 });
      if (AFTER) {
        check(heard22.alerts.length === 1 && heard22.alerts[0] === WORDS.limitNow, `the hourly limit is said in the form's own words, with the venue's number: ${JSON.stringify(heard22.alerts)}`);
        check(keptAt(heard22, focusBefore22) && !(heard22.focusAx?.states.includes("disabled") ?? false), `with the keyboard where it was, free again: ${heard22.focus} ${JSON.stringify(heard22.focusAx)}`);
        check(await visit.inView(visit.dialog().getByRole("link", { name: NUMBER })), "the number to ring is in the window");
      } else {
        note(`said: ${JSON.stringify(heard22.alerts)}; the keyboard on ${heard22.focus}`);
      }
      const fourthHolds = await api.enquiries(fourth);
      say(`    the venue holds: ${JSON.stringify(fourthHolds)}`);
      check(fourthHolds.length === 1, "the venue holds the one enquiry that arrived, and none of the refused");
    } catch (error) {
      faults.push(`${size}: ${String(error?.message ?? error).slice(0, 500)}`);
      await page.screenshot({ path: join(OUT, `FAILED-${LABEL}-${size}.png`), timeout: 30000 }).catch(() => undefined);
    }
    for (const one of run.pageErrors) faults.push(`${size}: the page threw: ${one}`);
    await run.finish();
  }
  await new Promise((wake) => setTimeout(wake, 1500));
  say(`  emails the API decided on, in order:`);
  for (const one of await api.emails()) say(`    ${one.about} to ${one.recipient}: ${one.status}`);
} catch (error) {
  faults.push(String(error?.stack ?? error).slice(0, 700));
} finally {
  await api?.stop().catch(() => undefined);
  site.close();
}
say(`${LABEL}: ${String(faults.length)} faults`);
for (const fault of faults) say(`  FAULT ${fault}`);
process.exit(faults.length === 0 ? 0 : 1);
