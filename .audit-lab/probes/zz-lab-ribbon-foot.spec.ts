import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

// Lab case, never in the repository: the real When ribbon in Chromium, in the planner's own box for it, at four window
// widths with a price on its foot. At each width: the line that asks for Doors, the question about moving a confirmed
// booking, and an error sentence must lie wholly inside the ribbon, which clips what runs past its edge, and each
// button must take a press at its centre. A still of each is kept for the owner, failing or not.

const WIDTHS = [1280, 1366, 1536, 1920] as const;

function stillPath(name: string): string {
  const out = process.env["LAB_OUT"];
  // Each step keeps its own stills: RIBBON_STILLS names the folder (the candidate, or the foot as it was).
  const set = process.env["RIBBON_STILLS"] ?? "candidate";
  const file = out === undefined ? path.join("test-results", "ribbon-stills", set, `${name}.png`) : path.join(out, "stills", set, `${name}.png`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return file;
}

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

async function press(page: Page, control: Locator, fair: boolean): Promise<void> {
  if (!fair) {
    // Already recorded as cut off: go on with the walk, so every still is kept.
    await control.dispatchEvent("click");
    return;
  }
  const own = await control.boundingBox();
  if (own === null) return;
  await page.mouse.click(own.x + own.width / 2, own.y + own.height / 2);
}

for (const width of WIDTHS) {
  test(`the ribbon's questions and sentences lie inside it and take a press at ${String(width)} px, with a price on its foot`, async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/zz-lab-ribbon-stage.html");
    const stageError = page.locator("#stage-error");
    const ribbon = page.getByTestId("when-ribbon");
    const panel = page.locator(".reference-when-ribbon");
    await expect(page.getByTestId("when-ribbon-price")).toContainText("£1,250", { timeout: 60_000 });
    await expect(stageError).toBeHidden();
    const problems: string[] = [];
    const check = async (what: string, control: Locator, pressable: boolean): Promise<boolean> => {
      const why = await cutOff(ribbon, control, pressable);
      if (why !== null) problems.push(`${String(width)} px, ${what}: ${why}`);
      return why === null;
    };

    // The line that asks for Doors: Live moved alone from the keys, Doors only drawn.
    const live = page.getByTestId("when-ribbon-grip-live");
    await live.focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    const line = page.getByTestId("when-ribbon-doors");
    await expect(line).toBeVisible();
    const setDoors = line.getByRole("button", { name: /^Set Doors at / });
    const leave = line.getByRole("button", { name: "Leave it" });
    await check("the line's words", line, false);
    const setFair = await check("\"Set Doors at …\"", setDoors, true);
    const leaveFair = await check("the line's \"Leave it\"", leave, true);
    await panel.screenshot({ path: stillPath(`doors-line-${String(width)}`) });
    await press(page, leave, leaveFair);
    await expect(line).toBeHidden();
    // Asked again, and answered the other way: the arrival is stored and the ribbon says so.
    await live.focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await expect(line).toBeVisible();
    await press(page, setDoors, setFair);
    await expect(page.locator(".when-ribbon__notice")).toHaveText("Phases saved.");

    // The question about moving a confirmed booking.
    const bar = page.getByTestId("when-ribbon-ingot");
    await bar.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    const question = page.getByTestId("when-ribbon-confirm");
    await expect(question).toBeVisible();
    await check("the question's words", question, false);
    await check("\"Move it\"", question.getByRole("button", { name: "Move it" }), true);
    const leaveQuestion = question.getByRole("button", { name: "Leave it" });
    const leaveQuestionFair = await check("the question's \"Leave it\"", leaveQuestion, true);
    await panel.screenshot({ path: stillPath(`move-it-${String(width)}`) });
    await press(page, leaveQuestion, leaveQuestionFair);
    await expect(question).toBeHidden();

    // An error sentence: a Clear-down save refused.
    await page.evaluate(() => { (window as unknown as { ribbonStage: { refuseSaves: boolean } }).ribbonStage.refuseSaves = true; });
    const clearDown = page.getByTestId("when-ribbon-grip-clear-down");
    await clearDown.focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    const error = page.getByRole("alert");
    await expect(error).toHaveText("The phases could not be saved.");
    await check("the error sentence", error, false);
    await panel.screenshot({ path: stillPath(`error-sentence-${String(width)}`) });

    await expect(stageError).toBeHidden();
    expect(problems).toEqual([]);
  });
}

// The keys after an answer, in Chromium with real key presses: Live moved from its own keys, then the line answered from
// the keyboard each of three ways (Tab to "Set Doors at …" and Enter; Tab to "Leave it" and Enter; Tab to "Leave it" and
// Escape). The focus must then be on Live's marker, and ArrowLeft must move Live and leave the booking's time as it was.
const WAYS = [
  { name: "Set Doors, by Tab and Enter", button: "^Set Doors at ", key: "Enter", saves: true, liveAfter: "Live 19:30" },
  { name: "Leave it, by Tab and Enter", button: "^Leave it$", key: "Enter", saves: false, liveAfter: "Live 19:45" },
  { name: "Escape on Leave it", button: "^Leave it$", key: "Escape", saves: false, liveAfter: "Live 19:45" },
] as const;

for (const way of WAYS) {
  test(`answered from the keys (${way.name}), the keys go back to Live's marker: ArrowLeft moves Live and the booking stays`, async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/zz-lab-ribbon-stage.html");
    await expect(page.getByTestId("when-ribbon-price")).toContainText("£1,250", { timeout: 60_000 });
    const live = page.getByTestId("when-ribbon-grip-live");
    const time = page.locator(".when-ribbon__ingot-time");
    const legend = page.getByTestId("when-ribbon-legend");
    const timeBefore = (await time.textContent()) ?? "";
    await live.focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    const line = page.getByTestId("when-ribbon-doors");
    await expect(line).toBeVisible();
    // Tab until the button holds the focus, as a person at the keyboard reaches it.
    let reached = false;
    for (let presses = 0; presses < 12 && !reached; presses += 1) {
      await page.keyboard.press("Tab");
      reached = await page.evaluate((source) => {
        const active = document.activeElement;
        return active instanceof HTMLButtonElement && new RegExp(source, "u").test((active.textContent ?? "").trim());
      }, way.button);
    }
    expect(reached, "the button takes the focus by Tab").toBe(true);
    await page.keyboard.press(way.key);
    await expect(line).toBeHidden();
    if (way.saves) await expect(page.locator(".when-ribbon__notice")).toHaveText("Phases saved.");
    await expect(live).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(legend).toContainText(way.liveAfter);
    expect((await time.textContent()) ?? "").toBe(timeBefore);
  });
}
