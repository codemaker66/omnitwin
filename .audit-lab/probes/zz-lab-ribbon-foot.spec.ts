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
// and at rest the foot is one row. Every figure goes to figures/<set>.txt and every still to stills/<set>/, failing
// or not; a case fails only after its walk is done.

const WIDTHS = [1280, 1366, 1536, 1920] as const;
const SET = process.env["RIBBON_STILLS"] ?? "candidate";
/** One row of the foot: its buttons are 19 to 20 px high. */
const ONE_ROW_PX = 20.5;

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

async function openStage(page: Page, width: number, kind: "ink" | "hold"): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/zz-lab-ribbon-stage.html${kind === "hold" ? "?kind=hold" : ""}`);
  await expect(page.getByTestId("when-ribbon-price")).toContainText("£1,250", { timeout: 60_000 });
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

/** Press a button at its centre with the mouse, where it can be; recorded as cut off otherwise, and pressed anyway. */
async function press(page: Page, control: Locator): Promise<void> {
  const reached = await control.evaluate((element) => {
    const at = element.getBoundingClientRect();
    const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
    return hit !== null && (hit === element || element.contains(hit));
  });
  if (!reached) { await control.dispatchEvent("click"); return; }
  const box = await boxOf(control);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

for (const width of WIDTHS) {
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
    await expect(page.getByText("Working out the price…")).toBeVisible();
    await lineOpened(page, width, "undo on offer", sentence, [undo], rest, dropped, problems);

    await expect(page.locator("#stage-error")).toBeHidden();
    expect(problems).toEqual([]);
  });
}

// The keys after an answer, in Chromium with real key presses: Live moved from its own keys, then the line answered from
// the keyboard each of three ways. The line stands above the strip, so a person at the keyboard goes back to it
// (Shift+Tab). The focus must then be on Live's marker, and ArrowLeft must move Live and leave the booking's time.
const WAYS = [
  { name: "Set Doors, by Shift+Tab and Enter", button: "^Set Doors at ", key: "Enter", saves: true, liveAfter: "Live 19:30" },
  { name: "Leave it, by Shift+Tab and Enter", button: "^Leave it$", key: "Enter", saves: false, liveAfter: "Live 19:45" },
  { name: "Escape on Leave it", button: "^Leave it$", key: "Escape", saves: false, liveAfter: "Live 19:45" },
] as const;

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
    let reached = false;
    for (let presses = 0; presses < 12 && !reached; presses += 1) {
      await page.keyboard.press("Shift+Tab");
      reached = await page.evaluate((source) => {
        const active = document.activeElement;
        return active instanceof HTMLButtonElement && new RegExp(source, "u").test((active.textContent ?? "").trim());
      }, way.button);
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
