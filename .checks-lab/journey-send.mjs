// A visitor sends a plan to the venue: every state of the form and of the screen after it, photographed in Chromium on a
// production build against the product's own API on this runner. The answer to a Send is held back here, in the browser,
// after the API has taken it, to show a slow answer and one that comes after the form has stopped waiting.
//   node journey-send.mjs --build <built web folder> --label after|before --out <folder>
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DEVICES, Run, roundsOfTen, serveBuild } from "./planner-lib.mjs";
import { API, startApi } from "./real-api.mjs";

const option = (name) => { const at = process.argv.indexOf(`--${name}`); if (at < 0) throw new Error(`--${name} is needed`); return process.argv[at + 1]; };
const [BUILD, LABEL, OUT] = [option("build"), option("label"), option("out")];
const AFTER = LABEL === "after";
mkdirSync(OUT, { recursive: true });
const faults = [];
const say = (line) => { console.log(line); if (process.env.FRAMES_RESULTS !== undefined) appendFileSync(process.env.FRAMES_RESULTS, `${line}\n`); };
const check = (ok, words) => { if (!ok) faults.push(words); say(`    ${ok ? "as expected" : "NOT AS EXPECTED"}: ${words}`); };

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };
DEVICES["desk-1366"] = { viewport: { width: 1366, height: 641 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false };

/** The words a person can see in the dialog, each with its contrast against the pixels behind it. */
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
      if (top === null || !(top === element || element.contains(top) || top.contains(element))) return;
      let opacity = 1;
      for (let up = element; up !== null; up = up.parentElement) opacity *= Number(getComputedStyle(up).opacity);
      found.push({ text: text.slice(0, 70), x, y, colour, opacity, size: getComputedStyle(element).fontSize, disabled: element.matches(":disabled, :disabled *") });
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
      add(field, empty ? `(placeholder) ${field.placeholder}` : `(value) ${field.value}`, { left: box.left + 14, top: box.top + 8, width: 60, height: Math.min(box.height - 16, 20) }, style.color);
    }
    return found;
  });
  if (words.length === 0) return [];
  // The same screen with every word made clear, so that the pixel under a word is what stands behind it.
  const clear = await page.addStyleTag({ content: "[role=dialog] *, [role=dialog] *::placeholder { color: transparent !important; -webkit-text-fill-color: transparent !important; caret-color: transparent !important; } [role=dialog] * { animation: none !important; transition: none !important; }" });
  const picture = (await page.screenshot({ scale: "css", timeout: 60000 })).toString("base64");
  await clear.evaluate((node) => { node.remove(); });
  return page.evaluate(async ({ list, data }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [image.width, image.height];
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const channel = (value) => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const light = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    return list.map((one) => {
      const behind = [...context.getImageData(Math.round(one.x), Math.round(one.y), 1, 1).data].slice(0, 3);
      const parts = one.colour.match(/[\d.]+/gu).map(Number);
      const alpha = (parts[3] ?? 1) * one.opacity;
      const ink = parts.slice(0, 3).map((value, index) => value * alpha + behind[index] * (1 - alpha));
      const [a, b] = [light(ink), light(behind)];
      return { text: one.text, size: one.size, held: one.disabled, ratio: Math.round(100 * (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) / 100 };
    });
  }, { list: words, data: picture });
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
    const read = await contrasts(this.page);
    const faint = read.filter((one) => one.ratio < 4.5).sort((a, b) => a.ratio - b.ratio);
    const lowest = [...read].sort((a, b) => a.ratio - b.ratio)[0];
    say(`  ${file}: ${JSON.stringify(facts)}`);
    say(`    contrast: ${String(read.length)} words read, lowest ${lowest === undefined ? "none" : `${String(lowest.ratio)} "${lowest.text}"`}; under 4.5: ${faint.map((one) => `${String(one.ratio)} "${one.text}" (${one.size}${one.held ? ", held" : ""})`).join("; ") || "none"}`);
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
    const button = this.page.getByRole("button", { name: "Send to Events Team" }).first();
    if (this.run.touch) await button.tap(); else await button.click();
    await this.dialog().waitFor({ state: "visible", timeout: 60000 });
    await this.page.getByText(/shared only with the Trades Hall/u).waitFor({ state: "attached", timeout: 20000 });
    await this.page.waitForTimeout(600);
  }
  async press(name) {
    const button = this.dialog().getByRole("button", { name, exact: true });
    await button.scrollIntoViewIfNeeded();
    if (this.run.touch) await button.tap(); else await button.click();
  }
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
  said() { return this.page.evaluate(() => [...document.querySelectorAll("[role=dialog] [role=alert]")].map((node) => node.textContent.trim())); }
  /** What a screen reader is given: the alerts, where focus is with the words that name and describe it, what describes
   *  the dialog (heard as focus enters it) and what describes Send. Read from the page's own markup. */
  heard() {
    return this.page.evaluate(() => {
      const words = (ids) => (ids ?? "").split(" ").filter((id) => id !== "").map((id) => document.getElementById(id)?.textContent.trim() ?? "").join(" ");
      const dialog = document.querySelector("[role=dialog]");
      const at = document.activeElement;
      const send = dialog?.querySelector("button[type=submit]") ?? null;
      return {
        alerts: [...document.querySelectorAll("[role=dialog] [role=alert]")].map((node) => node.textContent.trim()),
        focus: at === null || at === document.body ? "page" : at.id || `${at.tagName.toLowerCase()}${at.getAttribute("role") === null ? "" : ` role=${at.getAttribute("role")}`}`,
        focusNamed: words(at?.getAttribute("aria-labelledby")),
        focusDescribed: words(at?.getAttribute("aria-describedby")),
        dialogDescribed: words(dialog?.getAttribute("aria-describedby")),
        send: send === null ? null : send.textContent.trim(),
        sendDescribed: words(send?.getAttribute("aria-describedby")),
      };
    });
  }
  /** How many times the given words reach a screen reader at this moment: in an alert, or as what names where focus is. */
  static times(heard, pattern) { return heard.alerts.filter((one) => pattern.test(one)).length + (pattern.test(heard.focusNamed) ? 1 : 0); }
  /** What this tab keeps of a plan's Sends. */
  record(plan) { return this.page.evaluate((id) => sessionStorage.getItem(`venviewer.enquiry-sends.${id}`), plan); }
}

/** The API's answers to a Send are held back from the page until let go, though the API has already taken the enquiry. */
async function holdAnswers(page, from) {
  const gate = { open: true, waiting: [], taken: 0 };
  await page.route(`${API}/public/enquiries`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const answer = await route.fetch({ headers: { ...route.request().headers(), "x-forwarded-for": from } });
    gate.taken += 1;
    if (!gate.open) await new Promise((wake) => { gate.waiting.push(wake); });
    return route.fulfill({ response: answer }).catch(() => undefined);
  });
  gate.hold = () => { gate.open = false; };
  gate.letGo = () => { gate.open = true; for (const wake of gate.waiting.splice(0)) wake(); };
  /** Lets the answers go, and waits until the page has taken them. */
  gate.letGoAndWait = async (until) => { gate.letGo(); await page.waitForFunction(until.check, until.arg, { timeout: 20000, polling: 200 }); };
  return gate;
}

const site = await serveBuild(BUILD);
let api = null;
try {
  api = await startApi(site.base, process.env.LAB_OUT ?? OUT);
  for (const [size, device, from] of [["1366x641", "desk-1366", "10.88.0.1"], ["390x844", "phone-390", "10.88.0.2"]]) {
    const twelve = (id) => roundsOfTen(12, id);
    const eight = (id) => roundsOfTen(8, id);
    const [first, second, third] = [await api.newPlan("Dinner for 120", twelve), await api.newPlan("Another person's plan", eight), await api.newPlan("A count typed oddly", eight)];
    const fourth = AFTER ? await api.newPlan("Sent while the form was away", eight) : null;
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
    say(`${LABEL} ${size}`);
    try {
      const gate = await holdAnswers(page, from);
      await visit.openPlan(first);
      await visit.pressSend();
      await visit.take("01-form", { eventType: await visit.value("#ge-type"), focus: await page.evaluate(() => document.activeElement?.id ?? "") });
      check(await visit.value("#ge-type") === (AFTER ? "wedding" : ""), `the event type opens as "${await visit.value("#ge-type")}"`);
      const sendShown = await visit.inView(visit.dialog().getByRole("button", { name: "Send to Events Team", exact: true }));
      say(`    Send is ${sendShown ? "" : "not "}wholly in the window as the form opens`);
      if (AFTER) check(sendShown, "Send is wholly in the window as the form opens");
      await visit.foot();
      await visit.take("02-form-foot");

      // A count typed with a word round it.
      await visit.type("#ge-email", address);
      await visit.type("#ge-name", "Morag Anderson");
      await visit.type("#ge-phone", "0141 496 0000");
      if (AFTER) {
        await visit.type("#ge-guests", "about 120");
        await visit.press("Send to Events Team");
        await page.waitForTimeout(300);
        const heard = await visit.heard();
        const shown = await visit.inView(page.locator("#ge-guests-problem"));
        await visit.take("03-guests-held", { heard, sentenceInView: shown, taken: gate.taken });
        check(gate.taken === 0 && heard.focus === "ge-guests", "a count that is not a number is held, with the place taken to it");
        check(shown, "the sentence under the count is wholly in the window");
        check(heard.focusDescribed === "Enter a whole number, such as 120." && heard.alerts.length === 0, "the sentence is heard once, as the field's description where focus lands");
      }
      await visit.type("#ge-guests", "120");
      await page.locator("#ge-date").fill("2027-05-14");
      await page.locator("#ge-message").fill("We would like the top table under the windows, and a space for a small band.");
      await visit.foot();
      await visit.take("04-form-filled");

      // Send, with the answer held back.
      gate.hold();
      await visit.press("Send to Events Team");
      await page.waitForTimeout(1200);
      const editable = await page.locator("#ge-email").isEditable();
      if (!AFTER && editable) await page.locator("#ge-email").fill("a.wrong.address@example.test");
      await visit.take("05-sending", { emailCanBeChanged: editable, closeHeld: await visit.dialog().getByRole("button", { name: "Close", exact: true }).isDisabled().catch(() => null) });
      check(editable === !AFTER, `while sending the email ${editable ? "can" : "cannot"} be changed`);
      const limit = page.getByText(/We have not heard back/u);
      const came = await limit.waitFor({ state: "visible", timeout: AFTER ? 25000 : 24000 }).then(() => true, () => false);
      const heardAt6 = await visit.heard();
      await visit.take("06-no-answer", { heard: heardAt6, emailCanBeChanged: await page.locator("#ge-email").isEditable(), enquiriesTaken: gate.taken });
      check(came === AFTER, `after the wait the form ${came ? "says it has not heard back" : "still says it is sending"}`);
      if (AFTER) {
        check(Visit.times(heardAt6, /We have not heard back/u) === 1, `what became of the Send reaches a screen reader once (${String(Visit.times(heardAt6, /We have not heard back/u))})`);
        check(/heard back/u.test(heardAt6.sendDescribed), "and Send is described by it");
        const ring = visit.dialog().getByRole("link", { name: "+44 141 552 2418" });
        check(await ring.getAttribute("href").catch(() => null) === "tel:+441415522418" && await visit.inView(ring), "the venue's published number is there to ring, in the window");
        const both = [await visit.inView(visit.dialog().getByTestId("enquiry-unanswered")), await visit.inView(visit.dialog().getByRole("button", { name: "Send it again", exact: true }))];
        check(both.every(Boolean), `what became of the Send and the button to send again are both in the window: ${JSON.stringify(both)}`);
      }
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
      const left = await visit.dialog().count() === 0;
      check(left === AFTER, `the form ${left ? "can" : "cannot"} then be closed`);
      if (left) {
        await visit.pressSend();
        const heard = await visit.heard();
        const shown = await visit.inView(visit.dialog().getByTestId("enquiry-before"));
        await visit.take("07-opened-again", { heard, noticeInView: shown, email: await visit.value("#ge-email"), guests: await visit.value("#ge-guests") });
        check(shown, "opened again, the notice that the Send may have arrived is wholly in the window");
        check(/heard back/u.test(heard.dialogDescribed) && /heard back/u.test(heard.sendDescribed) && heard.send === "Send it again", "it describes the dialog, heard as the form opens, and Send, which reads \"Send it again\"");
        await visit.foot();
        await visit.take("07b-opened-again-foot");
      }
      // The answer comes at last, long after the Send it belongs to.
      gate.letGo();
      const sent = page.getByRole("heading", { name: "Layout sent" });
      const shown = await sent.waitFor({ state: "visible", timeout: 20000 }).then(() => true, () => false);
      await page.waitForTimeout(900);
      const receipt = await visit.dialog().innerText().catch(() => "");
      await visit.take("08-sent", { shown, names: receipt.match(/\S+@\S+/gu), enquiriesTaken: gate.taken });
      check(shown, "the late answer shows the sent screen");
      const held = await api.enquiries(first);
      say(`    the venue holds: ${JSON.stringify(held)}`);
      check(held.length === 1 && held[0].email === address && held[0].guests === 120, "the venue holds one enquiry, with the address and the count as sent");
      check((receipt.match(/\S+@\S+/gu) ?? []).includes(address) === AFTER, `the sent screen ${receipt.includes(address) ? "names" : "does not name"} the address that was sent`);
      await visit.foot();
      await visit.take("09-sent-foot");

      // The links: one made, then the limit of five.
      const make = visit.dialog().getByRole("button", { name: "Copy a view-only link" });
      await make.scrollIntoViewIfNeeded();
      if (run.touch) await make.tap(); else await make.click();
      await visit.dialog().getByText(/Works until/u).first().waitFor({ state: "visible", timeout: 20000 });
      await visit.take("10-link-made");
      await visit.foot();
      await visit.take("11-link-made-foot");
      await visit.press("Back to layout");
      for (let n = 0; n < 4; n += 1) await api.makeLink(first);

      // The same plan again: the contact details are there, and the rest is for the new enquiry.
      await visit.pressSend();
      await visit.take("12-same-plan-again", { email: await visit.value("#ge-email"), name: await visit.value("#ge-name"), phone: await visit.value("#ge-phone"), guests: await visit.value("#ge-guests") });
      check(await visit.value("#ge-email") !== "", "the same plan keeps its contact details");
      await visit.foot();
      await visit.type("#ge-guests", "90");
      await visit.press("Send to Events Team");
      await sent.waitFor({ state: "visible", timeout: 20000 });
      await page.waitForTimeout(800);
      await make.scrollIntoViewIfNeeded();
      if (run.touch) await make.tap(); else await make.click();
      await visit.dialog().getByText(/already has five working links/u).waitFor({ state: "visible", timeout: 20000 });
      const stops = await visit.dialog().getByRole("button", { name: /^Stop the link made/u }).count();
      await visit.take("13-five-links", { stops });
      check((stops === 5) === AFTER, `at the limit the screen lists ${String(stops)} links to stop`);
      await visit.foot();
      await visit.take("14-five-links-foot");
      if (stops > 0) {
        const stop = visit.dialog().getByRole("button", { name: /^Stop the link made/u }).last();
        if (run.touch) await stop.tap(); else await stop.click();
        await visit.dialog().getByText(/^Stopped\./u).first().waitFor({ state: "visible", timeout: 20000 });
        await visit.foot();
        await visit.take("15-one-stopped", { left: await visit.dialog().getByRole("button", { name: /^Stop the link made/u }).count() });
      }

      // The next person's plan, in the same tab.
      await visit.openPlan(second);
      await visit.pressSend();
      const carried = [await visit.value("#ge-email"), await visit.value("#ge-name"), await visit.value("#ge-phone")];
      await visit.take("16-next-plan", { carried, eventType: await visit.value("#ge-type") });
      check(carried.every((one) => one === "") === AFTER, `the next plan's form opens with ${JSON.stringify(carried)}`);

      // 1e2 in the count.
      await visit.openPlan(third);
      await visit.pressSend();
      await visit.type("#ge-email", `count.${size}@example.test`);
      await visit.type("#ge-guests", "1e2");
      await visit.press("Send to Events Team");
      const gone = await sent.waitFor({ state: "visible", timeout: 6000 }).then(() => true, () => false);
      const counted = await api.enquiries(third);
      say(`    "1e2" typed: ${gone ? "sent" : "held"}; the venue holds ${JSON.stringify(counted)}`);
      check(AFTER ? !gone && counted.length === 0 : counted[0]?.guests === 1, AFTER ? "1e2 is held" : "1e2 reaches the venue as 1");

      if (AFTER) {
        const unanswered = page.getByText(/We have not heard back/u);
        const flat = (text) => text.replace(/\s+/gu, " ").trim();
        const drawn = (selector) => page.locator(selector).first().evaluate((node) => { const style = getComputedStyle(node); return [style.color, style.backgroundColor, style.borderTopColor]; }).catch(() => null);
        const recordHas = (words) => ({ check: ({ id, has }) => (sessionStorage.getItem(`venviewer.enquiry-sends.${id}`) ?? "").includes(has), arg: { id: fourth, has: words } });
        const sendUnanswered = async (name) => {
          gate.hold();
          await visit.press(name);
          await unanswered.waitFor({ state: "visible", timeout: 25000 });
          await page.keyboard.press("Escape");
          await visit.dialog().waitFor({ state: "detached", timeout: 10000 });
        };

        // An enquiry that arrives while the form is put away.
        await visit.openPlan(fourth);
        await visit.pressSend();
        await visit.type("#ge-email", `away.${size}@example.test`);
        await visit.type("#ge-name", "Morag Anderson");
        // As long as a person takes: the API keeps a Send made under 3 seconds after opening, but emails nobody.
        await page.waitForTimeout(3200);
        await sendUnanswered("Send to Events Team");
        await gate.letGoAndWait(recordHas("\"arrivedFor\":\"away."));
        await visit.pressSend();
        const heard17 = await visit.heard();
        const notice17 = visit.dialog().getByTestId("enquiry-before");
        const words17 = flat(await notice17.innerText().catch(() => ""));
        const exact17 = await notice17.evaluate((node) => getComputedStyle(node).fontFeatureSettings).catch(() => null);
        const shown17 = await visit.inView(notice17);
        await visit.take("17-arrived-while-away", { words: words17, noticeInView: shown17, heard: heard17, fontFeatures: exact17 });
        check(/"calt" 0/u.test(exact17 ?? ""), `the address in it is drawn as typed (${String(exact17)})`);
        check(/has arrived/u.test(words17) && /Sending now sends another\./u.test(words17) && shown17, "opened again after it arrived while away, the form says so, in the window");
        check(heard17.dialogDescribed === words17 && heard17.sendDescribed === words17 && heard17.send === "Send it again", "and it is heard as the form opens and at Send");
        say(`    the venue holds: ${JSON.stringify(await api.enquiries(fourth))}`);

        // From here the API refuses this browser's Sends: its hourly limit, used up by other requests from the same address.
        say(`    the hour's allowance for ${from} used up after ${String(await api.exhaust(from))} more requests`);

        // Refused after the form was put away and opened again.
        await sendUnanswered("Send it again");
        await visit.pressSend();
        const before18 = await visit.dialog().getByTestId("enquiry-before").innerText().catch(() => "");
        check(/We have not heard back/u.test(before18), "opened again before the answer, the form says the Send may have arrived");
        await gate.letGoAndWait({ check: () => /did not reach the venue/u.test(document.querySelector("[role=dialog]")?.textContent ?? ""), arg: null });
        await page.waitForTimeout(400);
        const heard18 = await visit.heard();
        const came18 = visit.dialog().getByText(/did not reach the venue/u);
        const shown18 = await visit.inView(came18);
        const drawn18 = await drawn("#enquiry-refusal");
        await visit.take("18-refused-after-opening-again", { heard: heard18, inView: shown18, record: await visit.record(fourth) });
        check(shown18 && heard18.send === "Send to Events Team" && await unanswered.count() === 0, "the late refusal is said in the form open now, in the window; it no longer says the Send may have arrived, and Send is a first Send");
        check(Visit.times(heard18, /did not reach the venue/u) === 1 && /did not reach the venue/u.test(heard18.sendDescribed), "the refusal reaches a screen reader once, and describes Send");

        // Refused while the form was put away.
        await sendUnanswered("Send to Events Team");
        await gate.letGoAndWait(recordHas("\"refusedWith\":\""));
        await visit.pressSend();
        const heard19 = await visit.heard();
        const notice19 = visit.dialog().getByTestId("enquiry-before");
        const words19 = flat(await notice19.innerText().catch(() => ""));
        const drawn19 = await drawn("#enquiry-before-refused");
        const shown19 = await visit.inView(notice19);
        await visit.take("19-refused-while-away", { words: words19, noticeInView: shown19, heard: heard19 });
        check(/^The layout you sent before did not reach the venue: /u.test(words19) && shown19 && heard19.send === "Send to Events Team", "opened again after a refusal while away, the form says it did not reach the venue, in the window, and Send is a first Send");
        check(heard19.dialogDescribed === words19 && heard19.sendDescribed === words19, "and it is heard as the form opens and at Send");
        check(drawn18 !== null && JSON.stringify(drawn18) === JSON.stringify(drawn19), `it is drawn as the refusal in the open form was: ${JSON.stringify(drawn19)}`);
        const fourthHolds = await api.enquiries(fourth);
        say(`    the venue holds: ${JSON.stringify(fourthHolds)}`);
        check(fourthHolds.length === 1, "the venue holds the one enquiry that arrived, and none of the refused");
      }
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
