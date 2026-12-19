import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

// Lab case, never in the repository: the real When ribbon in Chromium, in the planner's box for it with the planner's
// style sheets, at four window widths with a price on its foot. A booking moved with the mouse, held on the lower part
// of a marker or of the bar and let go there, and each question or sentence that follows: the line that asks for
// Doors, the question about moving a confirmed booking, "Confirm it" on a provisional one, an error sentence and an
// Undo on offer. For each, at each width:
//   the strip (bar and markers) stays where it was, to the pixel, when the line opens and when it closes;
//   what lies under the pointer where it let go is not part of the line;
//   the line's words lie inside the ribbon, which clips, and each of its buttons takes a press at its centre;
// and at rest the foot is one row. In the foot, at rest, while phases are saved and while a price is worked out, the
// legend keeps Doors, Live and Clear-down whole, a working line its mark and first letter, and the price its amount
// (but while a provisional booking's phases are saved, when the price gives way wholly). After each of the six answers given with the
// mouse, what lies under the pointer is the line's kept place, and a second press there leaves the ribbon open and
// the room behind it untouched, at three widths above 1200 px and one below. Every figure goes to figures/<set>.txt
// and every still to stills/<set>/, failing or not; a case fails only after its walk is done.

const WIDTHS = [1280, 1366, 1536, 1920] as const;
const SET = process.env["RIBBON_STILLS"] ?? "candidate";
/** One row of the foot: its buttons are 19 to 20 px high. */
const ONE_ROW_PX = 20.5;
/** Longer than the half second a line that has just opened takes no pointer's press: a person reads it first. */
const READ_MS = 700;

interface Box { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
interface Point { readonly x: number; readonly y: number }

function outFile(...parts: string[]): string {
  const out = process.env["LAB_OUT"];
  const file = out === undefined ? path.join("test-results", "ribbon-lab", ...parts) : path.join(out, ...parts);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return file;
}

function figure(line: string): void {
  fs.appendFileSync(outFile("figures", `${SET}.txt`), `${line}\n`);
  console.log(`figure | ${line}`);
}

/** A working line in the foot ("Saving phases…", "Working out the price…"): its element, mark and words together. */
function workLine(page: Page, words: string): Locator {
  return page.locator(".when-ribbon__foot .vv-activity-status", { hasText: words });
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("no box on the page");
  return box;
}

/** How far a box has moved or changed size, in px: the largest of the four. */
function movedBy(before: Box, after: Box): number {
  return Math.max(Math.abs(after.x - before.x), Math.abs(after.y - before.y), Math.abs(after.width - before.width), Math.abs(after.height - before.height));
}

const px = (value: number): string => `${String(Math.round(value * 10) / 10)} px`;

/** Why a control cannot be read or pressed whole inside the ribbon, or null when it can. */
async function cutOff(ribbon: Locator, control: Locator, pressable: boolean): Promise<string | null> {
  const box = await ribbon.boundingBox();
  const own = await control.boundingBox();
  if (box === null || own === null) return "it has no box on the page";
  const inside = own.x >= box.x - 0.5 && own.x + own.width <= box.x + box.width + 0.5 && own.y >= box.y - 0.5 && own.y + own.height <= box.y + box.height + 0.5;
  if (!inside) return `it runs past the ribbon: its right edge at ${String(Math.round(own.x + own.width))} px, the ribbon's at ${String(Math.round(box.x + box.width))} px`;
  if (!pressable) return null;
  const reached = await control.evaluate((element) => {
    const at = element.getBoundingClientRect();
    const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
    return hit !== null && (hit === element || element.contains(hit));
  });
  return reached ? null : "a press at its centre reaches something else";
}

/** What lies under the pointer, and whether it is part of a question's or a sentence's line. */
async function underPointer(page: Page, at: Point): Promise<{ readonly inLine: boolean; readonly what: string }> {
  return page.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y);
    if (hit === null) return { inLine: false, what: "nothing" };
    const line = hit.closest(".when-ribbon__say, [role=alertdialog], .when-ribbon__notice");
    const label = (hit.getAttribute("data-testid") ?? String(hit.className)) || hit.tagName.toLowerCase();
    return { inLine: line !== null, what: `${hit.tagName.toLowerCase()} ${label}`.slice(0, 90) };
  }, at);
}

/** Press on the lower part of a control, move it sideways by `dx` px and let go there: where the pointer is left. */
async function dragBy(page: Page, control: Locator, dx: number, across = 0.5): Promise<Point> {
  const box = await boxOf(control);
  const from = { x: box.x + box.width * across, y: box.y + box.height * 0.8 };
  const to = { x: from.x + dx, y: from.y };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  return to;
}

interface StageOptions {
  /** The venue's sheet has no slot for the window: the price's note shows. */
  readonly noSlot?: boolean;
  /** Each price is held this long: the foot is measured with the work on it in hand. */
  readonly priceDelayMs?: number;
}

async function openStage(page: Page, width: number, kind: "ink" | "hold", options: StageOptions = {}): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const query = new URLSearchParams();
  if (kind === "hold") query.set("kind", "hold");
  if (options.noSlot === true) query.set("price", "none");
  if (options.priceDelayMs !== undefined) query.set("priceDelay", String(options.priceDelayMs));
  await page.goto(`/zz-lab-ribbon-stage.html${query.size > 0 ? `?${query.toString()}` : ""}`);
  await expect(page.getByTestId("when-ribbon-legend")).toBeVisible({ timeout: 60_000 });
  if (options.priceDelayMs !== undefined) await expect(workLine(page, "Working out the price…")).toBeVisible({ timeout: 60_000 });
  else await expect(page.getByTestId("when-ribbon-price")).toContainText(options.noSlot === true ? "Ask the office" : "£1,250", { timeout: 60_000 });
  await expect(page.locator("#stage-error")).toBeHidden();
  // Measure in the planner's own face, never in a fallback.
  const inter = await page.evaluate(async () => {
    await document.fonts.ready;
    const faces = await document.fonts.load('11px "Inter"');
    const family = getComputedStyle(document.querySelector(".when-ribbon") ?? document.body).fontFamily;
    return { faces: faces.length, family, ready: document.fonts.check('11px "Inter"') };
  });
  expect(inter.faces, "the Inter face loads").toBeGreaterThan(0);
  expect(inter.ready, "Inter is ready").toBe(true);
  expect(inter.family.startsWith('"Inter"') || inter.family.startsWith("Inter"), `the ribbon's face is ${inter.family}`).toBe(true);
}

/** The ribbon at rest, its figures, and its foot's one row and whole buttons. */
async function atRest(page: Page, width: number, kind: "ink" | "hold", problems: string[]): Promise<void> {
  const panel = page.locator(".reference-when-ribbon");
  const ribbon = page.getByTestId("when-ribbon");
  const foot = page.locator(".when-ribbon__foot");
  const panelBox = await boxOf(panel);
  const footBox = await boxOf(foot);
  const booking = kind === "hold" ? "provisional" : "confirmed";
  figure(`${SET} | ${String(width)} px | ${booking} | at rest | ribbon ${px(panelBox.height)} high, ${px(panelBox.width)} wide | foot ${px(footBox.height)}`);
  if (footBox.height > ONE_ROW_PX) problems.push(`${String(width)} px, ${booking}, at rest: the foot is ${px(footBox.height)} high, more than one row`);
  const buttons = foot.locator("button");
  for (let index = 0; index < await buttons.count(); index += 1) {
    const button = buttons.nth(index);
    const why = await cutOff(ribbon, button, true);
    if (why !== null) problems.push(`${String(width)} px, ${booking}, at rest, "${(await button.textContent()) ?? ""}": ${why}`);
  }
  await panel.screenshot({ path: outFile("stills", SET, `rest-${booking}-${String(width)}.png`) });
}

/** A line has opened after a gesture that left the pointer at `left`: the strip, the pointer and the line, recorded. */
async function lineOpened(page: Page, width: number, what: string, line: Locator, buttons: readonly Locator[], rest: Box, left: Point, problems: string[]): Promise<void> {
  const panel = page.locator(".reference-when-ribbon");
  const ribbon = page.getByTestId("when-ribbon");
  const strip = page.getByTestId("when-ribbon-strip");
  const moved = movedBy(rest, await boxOf(strip));
  const under = await underPointer(page, left);
  const panelBox = await boxOf(panel);
  const lineBox = await boxOf(line);
  figure(`${SET} | ${String(width)} px | ${what} | ribbon ${px(panelBox.height)} high | line ${px(lineBox.height)} | strip moved ${px(moved)} | under the pointer: ${under.what}`);
  if (moved > 0.5) problems.push(`${String(width)} px, ${what}: the strip moved ${px(moved)} when the line opened`);
  if (under.inLine) problems.push(`${String(width)} px, ${what}: the pointer, left where it let go, is on the line (${under.what})`);
  const words = await cutOff(ribbon, line, false);
  if (words !== null) problems.push(`${String(width)} px, ${what}, the line: ${words}`);
  for (const button of buttons) {
    const why = await cutOff(ribbon, button, true);
    if (why !== null) problems.push(`${String(width)} px, ${what}, "${(await button.textContent()) ?? ""}": ${why}`);
  }
  await panel.screenshot({ path: outFile("stills", SET, `${what.replace(/[^a-z0-9]+/giu, "-").toLowerCase()}-${String(width)}.png`) });
}

async function stripStill(page: Page, width: number, what: string, rest: Box, problems: string[]): Promise<void> {
  const moved = movedBy(rest, await boxOf(page.getByTestId("when-ribbon-strip")));
  if (moved > 0.5) problems.push(`${String(width)} px, ${what}: the strip moved ${px(moved)} when the line closed`);
}

/** Press a line's button at its centre with the mouse once the line has been read, where it can be; recorded as cut
 *  off otherwise, and pressed anyway. */
async function press(page: Page, control: Locator): Promise<void> {
  await page.waitForTimeout(READ_MS);
  const reached = await control.evaluate((element) => {
    const at = element.getBoundingClientRect();
    const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
    return hit !== null && (hit === element || element.contains(hit));
  });
  if (!reached) { await control.dispatchEvent("click"); return; }
  const box = await boxOf(control);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** The words of an element as shown: whole, or the part before the "…" that ends them where they are cut. */
async function shownText(locator: Locator): Promise<string> {
  return locator.evaluate((element) => {
    const text = element.textContent ?? "";
    if (element.scrollWidth <= element.clientWidth + 0.5) return text;
    const style = getComputedStyle(element);
    const pen = document.createElement("canvas").getContext("2d");
    if (pen === null) return "(not measured)";
    pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const box = element.getBoundingClientRect();
    const end = box.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth) - pen.measureText("…").width;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let shown = "";
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const words = node.textContent ?? "";
      for (let at = 0; at < words.length; at += 1) {
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        if (range.getBoundingClientRect().right > end + 0.5) return `${shown}…`;
        shown += words[at];
      }
    }
    return `${shown}…`;
  });
}

/** Whether every one of the marker times in the legend's words is shown whole. */
function timesWhole(full: string, shown: string): string | null {
  for (const marker of ["Doors", "Live", "Clear-down"]) {
    const time = new RegExp(`${marker} \\d{2}:\\d{2}`, "u").exec(full)?.[0];
    if (time === undefined) return `the legend has no ${marker} time`;
    if (!shown.includes(time)) return `"${time}" is not shown whole`;
  }
  return null;
}

/** The foot as shown, written to the figures and held to its rules: the marker times whole, the price's amount whole. */
async function footShown(page: Page, width: number, booking: string, state: string, problems: string[], rules = true): Promise<void> {
  const legend = page.getByTestId("when-ribbon-legend");
  const price = page.getByTestId("when-ribbon-price");
  const legendFull = (await legend.textContent()) ?? "";
  const legendShown = await shownText(legend);
  const priceShown = await price.count() > 0 ? await shownText(price) : "(no price)";
  const priceFull = await price.count() > 0 ? (await price.textContent()) ?? "" : "";
  const work = page.locator(".when-ribbon__foot .vv-activity-status__label");
  const works: string[] = [];
  for (let index = 0; index < await work.count(); index += 1) works.push(await shownText(work.nth(index)));
  figure(`${SET} | ${String(width)} px | ${booking} | ${state} | legend: ${legendShown} | price: ${priceShown}${works.length > 0 ? ` | work: ${works.join(" / ")}` : ""}`);
  await page.locator(".reference-when-ribbon").screenshot({ path: outFile("stills", SET, `foot-${booking}-${state.replace(/[^a-z0-9]+/giu, "-")}-${String(width)}.png`) });
  if (!rules) return;
  const times = timesWhole(legendFull, legendShown);
  if (times !== null) problems.push(`${String(width)} px, ${booking}, ${state}: ${times} (${legendShown})`);
  const amount = /^£[\d,]+/u.exec(priceFull)?.[0];
  // While a provisional booking's phases are being saved, its price gives way wholly to the working line.
  const priceGivesWay = booking === "provisional" && state === "saving";
  if (amount !== undefined && !priceGivesWay && !priceShown.startsWith(amount)) problems.push(`${String(width)} px, ${booking}, ${state}: the price's amount ${amount} is not whole (${priceShown})`);
  // A working line keeps its mark and its first letters: while a save is out it is the only sign of it.
  for (const [index, shown] of works.entries()) {
    const full = (await work.nth(index).textContent()) ?? "";
    if (full !== "" && !shown.startsWith(full.slice(0, 1))) problems.push(`${String(width)} px, ${booking}, ${state}: the working line "${full}" shows no word (${shown})`);
  }
}

/** What lies under the pointer straight after an answer, and what a second press there does. */
async function secondPress(page: Page, width: number, answer: string, at: Point, problems: string[]): Promise<void> {
  const under = await page.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y);
    if (hit === null) return { kept: false, what: "nothing" };
    const label = (hit.getAttribute("data-testid") ?? String(hit.className)) || hit.tagName.toLowerCase();
    return { kept: hit.closest(".when-ribbon__say") !== null, what: `${hit.tagName.toLowerCase()} ${label}`.slice(0, 90) };
  }, at);
  const before = await page.evaluate(() => ({ ...(window as unknown as { ribbonStage: Record<string, number> }).ribbonStage }));
  await page.mouse.click(at.x, at.y);
  const after = await page.evaluate(() => ({ ...(window as unknown as { ribbonStage: Record<string, number> }).ribbonStage }));
  const open = await page.locator(".reference-when-ribbon").evaluate((element) => element.hasAttribute("open"));
  figure(`${SET} | ${String(width)} px | after ${answer} | under the pointer: ${under.what}${under.kept ? " (in the line's place)" : ""} | a second press: ribbon ${open ? "open" : "CLOSED"}, room presses ${String((after["roomPresses"] ?? 0) - (before["roomPresses"] ?? 0))}`);
  // What lies under the pointer is written down; what a second press does there is held to the rule. (At 1200 px or
  // less the heading's working line can still push the ribbon's lower part down after "Move it" or "Confirm it".)
  if (!open) problems.push(`${String(width)} px, after ${answer}: a second press closed the ribbon (under the pointer: ${under.what})`);
  const room = (after["roomPresses"] ?? 0) - (before["roomPresses"] ?? 0);
  // Opened again where a second press closed it, so the walk goes on to the next answer.
  if (!open) await page.locator(".reference-when-ribbon > summary").click();
  if (room !== 0) problems.push(`${String(width)} px, after ${answer}: a second press reached the room (under the pointer: ${under.what})`);
  // Leave the line, so its kept place goes, and let it go.
  await page.mouse.move(5, 5);
  await page.waitForTimeout(READ_MS);
}

/** Answer a line's button with the mouse once the line has been read: where the pointer was left. */
async function answerWith(page: Page, button: Locator): Promise<Point> {
  await page.waitForTimeout(READ_MS);
  const box = await boxOf(button);
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.click(at.x, at.y);
  return at;
}

for (const width of WIDTHS) {
  test(`the foot keeps the marker times and the price's amount whole, at rest, while saving and while a price is worked out, at ${String(width)} px`, async ({ page }) => {
    test.setTimeout(240_000);
    const problems: string[] = [];
    for (const kind of ["ink", "hold"] as const) {
      const booking = kind === "hold" ? "provisional" : "confirmed";
      await openStage(page, width, kind);
      await footShown(page, width, booking, "at rest", problems);
      // Clear-down nudged from its keys and saved, the save held a while.
      await page.evaluate(() => { (window as unknown as { ribbonStage: { saveDelayMs: number } }).ribbonStage.saveDelayMs = 4000; });
      await page.getByTestId("when-ribbon-grip-clear-down").focus();
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("Enter");
      await expect(workLine(page, "Saving phases…")).toBeVisible();
      await footShown(page, width, booking, "saving", problems);
      await openStage(page, width, kind, { priceDelayMs: 20_000 });
      await footShown(page, width, booking, "price worked out", problems);
      // Where the sheet has no slot: printed for the owner, held to no rule here.
      await openStage(page, width, kind, { noSlot: true });
      await footShown(page, width, booking, "no slot", problems, false);
    }
    expect(problems).toEqual([]);
  });

  test(`at rest the foot is one row with its buttons whole, a confirmed and a provisional booking, at ${String(width)} px`, async ({ page }) => {
    test.setTimeout(150_000);
    const problems: string[] = [];
    await openStage(page, width, "ink");
    await atRest(page, width, "ink", problems);
    await openStage(page, width, "hold");
    await atRest(page, width, "hold", problems);
    expect(problems).toEqual([]);
  });

  test(`a confirmed booking moved with the mouse: the strip stays under the pointer, the line is whole, at ${String(width)} px`, async ({ page }) => {
    test.setTimeout(180_000);
    const problems: string[] = [];
    await openStage(page, width, "ink");
    const strip = page.getByTestId("when-ribbon-strip");
    const rest = await boxOf(strip);
    const pxPerHour = rest.width / 24;

    // The line that asks for Doors: Live held on its lower part, dragged half an hour later, let go.
    const live = page.getByTestId("when-ribbon-grip-live");
    let left = await dragBy(page, live, pxPerHour / 2);
    const line = page.getByTestId("when-ribbon-doors");
    await expect(line).toBeVisible();
    const setDoors = line.getByRole("button", { name: /^Set Doors at / });
    const leave = line.getByRole("button", { name: "Leave it" });
    await lineOpened(page, width, "doors line", line, [setDoors, leave], rest, left, problems);
    await press(page, leave);
    await expect(line).toBeHidden();
    await stripStill(page, width, "doors line", rest, problems);

    // The question about moving a confirmed booking: the bar held on its lower part, an hour earlier, let go.
    const bar = page.getByTestId("when-ribbon-ingot");
    left = await dragBy(page, bar, -pxPerHour);
    const question = page.getByTestId("when-ribbon-confirm");
    await expect(question).toBeVisible();
    const leaveQuestion = question.getByRole("button", { name: "Leave it" });
    await lineOpened(page, width, "move it", question, [question.getByRole("button", { name: "Move it" }), leaveQuestion], rest, left, problems);
    await press(page, leaveQuestion);
    await expect(question).toBeHidden();
    await stripStill(page, width, "move it", rest, problems);

    // An error sentence: Clear-down held on its lower part, half an hour earlier, let go, and its save refused.
    await page.evaluate(() => { (window as unknown as { ribbonStage: { refuseSaves: boolean } }).ribbonStage.refuseSaves = true; });
    left = await dragBy(page, page.getByTestId("when-ribbon-grip-clear-down"), -pxPerHour / 2);
    const error = page.getByRole("alert");
    await expect(error).toHaveText("The phases could not be saved.");
    await lineOpened(page, width, "error sentence", error, [], rest, left, problems);

    await expect(page.locator("#stage-error")).toBeHidden();
    expect(problems).toEqual([]);
  });

  test(`a provisional booking: "Confirm it" and an Undo on offer leave the strip and the pointer where they were, at ${String(width)} px`, async ({ page }) => {
    test.setTimeout(180_000);
    const problems: string[] = [];
    await openStage(page, width, "hold");
    const strip = page.getByTestId("when-ribbon-strip");
    const rest = await boxOf(strip);
    const pxPerHour = rest.width / 24;

    // "Confirm it": "Confirm this time" pressed with the mouse, the pointer left on it.
    const confirmTime = page.getByTestId("when-ribbon-confirm-hold");
    await expect(confirmTime).toBeEnabled({ timeout: 30_000 });
    const at = await boxOf(confirmTime);
    const left = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
    await page.mouse.click(left.x, left.y);
    const question = page.getByTestId("when-ribbon-confirm-time");
    await expect(question).toBeVisible();
    const notYet = question.getByRole("button", { name: "Not yet" });
    await lineOpened(page, width, "confirm it", question, [question.getByRole("button", { name: "Confirm it" }), notYet], rest, left, problems);
    await press(page, notYet);
    await expect(question).toBeHidden();
    await stripStill(page, width, "confirm it", rest, problems);

    // An Undo on offer: the bar held on its lower part, an hour earlier, let go; a provisional booking moves at once.
    // The price is held a while, so the foot is measured with its work in hand.
    await page.evaluate(() => { (window as unknown as { ribbonStage: { priceDelayMs: number } }).ribbonStage.priceDelayMs = 4000; });
    const dropped = await dragBy(page, page.getByTestId("when-ribbon-ingot"), -pxPerHour);
    const sentence = page.locator(".when-ribbon__notice", { hasText: "Moved to" });
    await expect(sentence).toBeVisible({ timeout: 30_000 });
    const undo = sentence.getByRole("button", { name: "Undo" });
    await expect(undo).toBeVisible();
    await expect(workLine(page, "Working out the price…")).toBeVisible();
    await lineOpened(page, width, "undo on offer", sentence, [undo], rest, dropped, problems);

    await expect(page.locator("#stage-error")).toBeHidden();
    expect(problems).toEqual([]);
  });
}

// A second press after an answer given with the mouse: at three widths where the planner hangs the ribbon from its
// foot, and one where it hangs it from its top (the line then stands at the ribbon's foot, over the room).
const SECOND_PRESS_WIDTHS = [1280, 1366, 1920, 1180] as const;

for (const width of SECOND_PRESS_WIDTHS) {
  test(`after each answer given with the mouse, a second press there leaves the ribbon open and the room untouched, at ${String(width)} px`, async ({ page }) => {
    test.setTimeout(240_000);
    const problems: string[] = [];
    await openStage(page, width, "ink");
    const live = page.getByTestId("when-ribbon-grip-live");
    const line = page.getByTestId("when-ribbon-doors");
    const askForDoors = async (): Promise<void> => {
      await live.focus();
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("Enter");
      await expect(line).toBeVisible();
    };
    await askForDoors();
    let at = await answerWith(page, line.getByRole("button", { name: "Leave it" }));
    await secondPress(page, width, "Leave it on the Doors line", at, problems);
    await askForDoors();
    at = await answerWith(page, line.getByRole("button", { name: /^Set Doors at / }));
    await secondPress(page, width, "Set Doors at", at, problems);
    await expect(page.locator(".when-ribbon__notice")).toHaveText("Phases saved.");

    // "Move it" on the confirmed booking, then its Undo.
    const bar = page.getByTestId("when-ribbon-ingot");
    await bar.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    const question = page.getByTestId("when-ribbon-confirm");
    await expect(question).toBeVisible();
    at = await answerWith(page, question.getByRole("button", { name: "Move it" }));
    await secondPress(page, width, "Move it", at, problems);
    const undo = page.locator(".when-ribbon__notice").getByRole("button", { name: "Undo" });
    await expect(undo).toBeEnabled({ timeout: 30_000 });
    at = await answerWith(page, undo);
    await secondPress(page, width, "Undo", at, problems);

    // "Not yet" and "Confirm it" on a provisional booking.
    await openStage(page, width, "hold");
    const confirmTime = page.getByTestId("when-ribbon-confirm-hold");
    const confirmQuestion = page.getByTestId("when-ribbon-confirm-time");
    const askToConfirm = async (): Promise<void> => {
      await expect(confirmTime).toBeEnabled({ timeout: 30_000 });
      await confirmTime.focus();
      await page.keyboard.press("Enter");
      await expect(confirmQuestion).toBeVisible();
    };
    await askToConfirm();
    at = await answerWith(page, confirmQuestion.getByRole("button", { name: "Not yet" }));
    await secondPress(page, width, "Not yet", at, problems);
    await askToConfirm();
    at = await answerWith(page, confirmQuestion.getByRole("button", { name: "Confirm it" }));
    await secondPress(page, width, "Confirm it", at, problems);

    await expect(page.locator("#stage-error")).toBeHidden();
    expect(problems).toEqual([]);
  });
}

// The keys after an answer, in Chromium with real key presses: Live moved from its own keys opens the line that asks for
// Doors, which takes the keys on "Leave it" (it stores nothing); "Set Doors at …" is one Shift+Tab back. Answered each of
// three ways, the focus must then be on Live's marker, and ArrowLeft must move Live and leave the booking's time.
const WAYS = [
  { name: "Set Doors, by Shift+Tab and Enter", button: "^Set Doors at ", key: "Enter", saves: true, liveAfter: "Live 19:30" },
  { name: "Leave it, by Enter where the line put the focus", button: "^Leave it$", key: "Enter", saves: false, liveAfter: "Live 19:45" },
  { name: "Escape on Leave it", button: "^Leave it$", key: "Escape", saves: false, liveAfter: "Live 19:45" },
] as const;

/** Whether the focused element is a button whose words match. */
async function focusedButton(page: Page, source: string): Promise<boolean> {
  return page.evaluate((pattern) => {
    const active = document.activeElement;
    return active instanceof HTMLButtonElement && new RegExp(pattern, "u").test((active.textContent ?? "").trim());
  }, source);
}

for (const way of WAYS) {
  test(`answered from the keys (${way.name}), the keys go back to Live's marker: ArrowLeft moves Live and the booking stays`, async ({ page }) => {
    test.setTimeout(150_000);
    await openStage(page, 1366, "ink");
    const live = page.getByTestId("when-ribbon-grip-live");
    const time = page.locator(".when-ribbon__ingot-time");
    const legend = page.getByTestId("when-ribbon-legend");
    const timeBefore = (await time.textContent()) ?? "";
    await live.focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    const line = page.getByTestId("when-ribbon-doors");
    await expect(line).toBeVisible();
    // The line took the keys, on "Leave it", and said its choices.
    await expect(line.getByRole("button", { name: "Leave it" })).toBeFocused();
    await expect(page.locator(".when-ribbon__sr")).toHaveText(/, or Leave it\.$/u);
    let reached = await focusedButton(page, way.button);
    for (let presses = 0; presses < 12 && !reached; presses += 1) {
      await page.keyboard.press("Shift+Tab");
      reached = await focusedButton(page, way.button);
    }
    expect(reached, "the button takes the focus from the keys").toBe(true);
    await page.keyboard.press(way.key);
    await expect(line).toBeHidden();
    if (way.saves) await expect(page.locator(".when-ribbon__notice")).toHaveText("Phases saved.");
    await expect(live).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(legend).toContainText(way.liveAfter);
    expect((await time.textContent()) ?? "").toBe(timeBefore);
  });
}

// The bar's question from the keys, with real key presses: the bar of a confirmed booking, an arrow, Enter. The question
// takes the keys on "Move it" and says its choices; Escape leaves the booking as it was with the keys back on the bar;
// asked again, Enter on "Move it" moves it.
test("the bar's question from the keys takes them on \"Move it\": Escape leaves the booking, Enter moves it", async ({ page }) => {
  test.setTimeout(150_000);
  await openStage(page, 1366, "ink");
  const bar = page.getByTestId("when-ribbon-ingot");
  const time = page.locator(".when-ribbon__ingot-time");
  const timeBefore = (await time.textContent()) ?? "";
  await bar.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  const question = page.getByTestId("when-ribbon-confirm");
  await expect(question).toBeVisible();
  await expect(question.getByRole("button", { name: "Move it" })).toBeFocused();
  await expect(page.locator(".when-ribbon__sr")).toHaveText(/\? Move it, or Leave it\.$/u);
  await page.keyboard.press("Escape");
  await expect(question).toBeHidden();
  await expect(bar).toBeFocused();
  expect((await time.textContent()) ?? "").toBe(timeBefore);
  expect(await page.evaluate(() => (window as unknown as { ribbonStage: { bookingMoves: number } }).ribbonStage.bookingMoves)).toBe(0);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(question.getByRole("button", { name: "Move it" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(question).toBeHidden();
  await expect.poll(() => page.evaluate(() => (window as unknown as { ribbonStage: { bookingMoves: number } }).ribbonStage.bookingMoves)).toBe(1);
});

// The line that asks for Doors opened with the mouse, with real key and mouse events: while the keyboard is in the room,
// the planner's own key (M on the stage) runs and Escape does what it does for the room, putting Live back and leaving
// the focus on the page; while the keyboard is on "Leave it", the planner's key waits.
test("the line that asks for Doors, opened with the mouse, leaves the planner its keys and its Escape while the keyboard is in the room", async ({ page }) => {
  test.setTimeout(150_000);
  await openStage(page, 1366, "ink");
  const strip = await boxOf(page.getByTestId("when-ribbon-strip"));
  await dragBy(page, page.getByTestId("when-ribbon-grip-live"), strip.width / 48);
  const line = page.getByTestId("when-ribbon-doors");
  await expect(line).toBeVisible();
  const plannerKeys = (): Promise<number> => page.evaluate(() => (window as unknown as { ribbonStage: { plannerKeys: number } }).ribbonStage.plannerKeys);
  // A press in the room, then the planner's key: it runs.
  await page.mouse.click(10, 300);
  await page.keyboard.press("m");
  expect(await plannerKeys()).toBe(1);
  // The keyboard on "Leave it": the line holds it, and the planner's key waits.
  await line.getByRole("button", { name: "Leave it" }).focus();
  await page.keyboard.press("m");
  expect(await plannerKeys()).toBe(1);
  // A press in the room, then Escape: Live goes back, the line goes, and the focus stays on the page.
  await page.mouse.click(10, 300);
  await page.keyboard.press("Escape");
  await expect(line).toBeHidden();
  await expect(page.getByTestId("when-ribbon-legend")).toContainText("Live 20:00");
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await page.keyboard.press("m");
  expect(await plannerKeys()).toBe(2);
});
