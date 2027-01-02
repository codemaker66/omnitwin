import { expect, test, type Locator, type Page } from "@playwright/test";
import { FIONA, FIONAS_LETTER, HAMISH, ISLA, LettersHouse } from "./support/letters-house.js";
import { unreadableText } from "./support/readability.js";

/** The development server sends the staff pages file by file on a first visit: only arrival is given longer. */
const ARRIVES = { timeout: 20_000 };
const LOST = /^No answer came, so nobody can tell yet whether the letter went\./u;
const SENT = "Sent to fiona@example.test at 15:00. Their answer will come to events@venue.test.";

interface Desk {
  readonly reply: Locator;
  readonly letter: Locator;
  readonly send: Locator;
  readonly said: Locator;
}

const rowOf = (page: Page, name: string): Locator => page.getByRole("button", { name: new RegExp(`^${name},`, "u") });

async function openDesk(page: Page, house: LettersHouse, width: number, height: number): Promise<Desk> {
  await page.setViewportSize({ width, height });
  await house.serve(page);
  await page.goto("/dashboard?view=enquiries");
  await expect(rowOf(page, FIONA.name)).toBeVisible(ARRIVES);
  const reply = page.getByRole("region", { name: "Reply", exact: true });
  return {
    reply, letter: reply.getByLabel("Letter", { exact: true }), said: reply.getByRole("alert"),
    send: reply.getByRole("button", { name: /^Send (?:reply|it again|it all the same)$/u }),
  };
}

/** Where the next step's button stands in the panel, however far the panel or the page is scrolled. */
const nextStepAt = (page: Page): Promise<number> => page.getByRole("button", { name: "Start review", exact: true }).evaluate((button) => {
  const body = button.closest(".enq-panel__body");
  if (body === null) throw new Error("The next step stands outside the panel.");
  return Math.round(button.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop);
});

/** Opens Fiona's enquiry while its letters and its Diary are slow, and sees that nothing under the letter moves as they come. */
async function letterComes(page: Page, house: LettersHouse, desk: Desk, open: () => Promise<void>): Promise<void> {
  house.hold("letters");
  house.hold("diary");
  await open();
  await expect(desk.reply.getByText("Reading what they have been sent…")).toBeVisible();
  const before = await nextStepAt(page);
  house.letGo("letters");
  await expect(desk.reply.getByText("Reading the Diary for this letter…")).toBeVisible();
  expect(await nextStepAt(page), "the next step stays where it was while the Diary is read").toBe(before);
  house.letGo("diary");
  await expect(desk.letter).toHaveValue(FIONAS_LETTER);
  expect(await nextStepAt(page), "the next step stays where it was once the letter is there").toBe(before);
}

/** The letter can be read, stays within the page, and has nothing that a thumb would miss. */
async function holdsTogether(page: Page, state: string): Promise<void> {
  expect(await unreadableText(page, ".enq-letter", state)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${state}: no scrolling sideways`).toBeLessThanOrEqual(0);
  const small = await page.locator(".enq-letter :is(button, a[href], input, textarea)").evaluateAll((all) => all
    .filter((control) => control.checkVisibility() && control.getBoundingClientRect().height < 43.5)
    .map((control) => control.getAttribute("aria-label") ?? control.textContent ?? ""));
  expect(small, `${state}: every control is 44 pixels high`).toEqual([]);
}

/** Goes on with Tab until a control has the keyboard; what has it on the way is never under the button that stays at the bottom. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let presses = 0; presses < 20; presses += 1) {
    await page.keyboard.press("Tab");
    const covered = (): Promise<string | null> => page.evaluate(() => {
      const { activeElement } = document;
      const foot = document.querySelector(".enq-letter__foot");
      // A letter is taller than what is left of the screen: of it, only where it begins is asked.
      if (activeElement === null || foot === null || foot.contains(activeElement) || activeElement.closest(".enq-letter") === null) return null;
      const { top, bottom } = activeElement.getBoundingClientRect();
      const under = (activeElement instanceof HTMLTextAreaElement ? top : bottom) > foot.getBoundingClientRect().top + 1;
      return under ? activeElement.outerHTML.slice(0, 120) : null;
    });
    await expect.poll(covered, { message: "what has the keyboard can be seen" }).toBeNull();
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error("Twenty presses of Tab did not get there.");
}

for (let turn = 1; turn <= 20; turn += 1) test.describe(`turn ${String(turn)}`, () => {
  test("the case as it is now, as it plays", async ({ page }) => {
    const house = new LettersHouse();
    const desk = await openDesk(page, house, 1440, 900);
    await letterComes(page, house, desk, async () => {
      await rowOf(page, FIONA.name).focus();
      await page.keyboard.press("Enter");
    });
    await holdsTogether(page, "a letter at a desk");

    await tabTo(page, desk.letter);
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("\n\nBring the band along when you come.");
    const hers = `${FIONAS_LETTER}\n\nBring the band along when you come.`;
    await expect(desk.letter).toHaveValue(hers);
    // The way to the button leads over what stands at the letter's end.
    await tabTo(page, desk.send);
    await desk.letter.focus();
    house.dropsAtThePress = true;
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(desk.said).toHaveText(LOST);
    // The page asks at once what became of it, and again once she is back at it. Each time the line is still down.
    const unheard = (): number => house.unheard.filter((id) => id === FIONA.id).length;
    await expect.poll(unheard).toBe(1);
    await holdsTogether(page, "a lost answer at a desk");

    // On to the next enquiry and back: her words are there, and what nobody can tell of them.
    await tabTo(page, desk.send);
    await page.keyboard.press("j");
    await expect(page.getByRole("heading", { name: HAMISH.name, exact: true })).toBeFocused();
    await expect(desk.letter).toHaveCount(0);
    await page.keyboard.press("k");
    await expect(page.getByRole("heading", { name: FIONA.name, exact: true })).toBeFocused();
    await expect(desk.letter).toHaveValue(hers);
    await expect(desk.said).toHaveText(LOST);

    // Heard now, the page would say by itself that it went, and there would be no button to press.
    await expect.poll(unheard).toBe(2);
    house.cut = false;
    await tabTo(page, desk.send);
    await page.keyboard.press("Enter");
    await expect(desk.reply.getByText(SENT, { exact: true })).toBeVisible();
    await expect(desk.reply.getByRole("heading", { name: "Reply", exact: true })).toBeFocused();
    const [first, second] = house.presses;
    expect(house.presses).toHaveLength(2);
    expect(second).toEqual(first);
    expect(house.emails.map(({ body }) => body)).toEqual([hers]);
  });

  test("the case as it is now, kept back", async ({ page }) => {
    const house = new LettersHouse();
    const desk = await openDesk(page, house, 1440, 900);
    // Each question for the letters sets out half a second late.
    await page.route("**/replies", async (route) => { if (route.request().method() === "GET") await new Promise((done) => { setTimeout(done, 500); }); await route.fallback(); });
    await letterComes(page, house, desk, async () => {
      await rowOf(page, FIONA.name).focus();
      await page.keyboard.press("Enter");
    });
    await holdsTogether(page, "a letter at a desk");

    await tabTo(page, desk.letter);
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("\n\nBring the band along when you come.");
    const hers = `${FIONAS_LETTER}\n\nBring the band along when you come.`;
    await expect(desk.letter).toHaveValue(hers);
    // The way to the button leads over what stands at the letter's end.
    await tabTo(page, desk.send);
    await desk.letter.focus();
    house.dropsAtThePress = true;
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(desk.said).toHaveText(LOST);
    // The page asks at once what became of it, and again once she is back at it. Each time the line is still down.
    const unheard = (): number => house.unheard.filter((id) => id === FIONA.id).length;
    await expect.poll(unheard).toBe(1);
    await holdsTogether(page, "a lost answer at a desk");

    // On to the next enquiry and back: her words are there, and what nobody can tell of them.
    await tabTo(page, desk.send);
    await page.keyboard.press("j");
    await expect(page.getByRole("heading", { name: HAMISH.name, exact: true })).toBeFocused();
    await expect(desk.letter).toHaveCount(0);
    await page.keyboard.press("k");
    await expect(page.getByRole("heading", { name: FIONA.name, exact: true })).toBeFocused();
    await expect(desk.letter).toHaveValue(hers);
    await expect(desk.said).toHaveText(LOST);

    // Heard now, the page would say by itself that it went, and there would be no button to press.
    await expect.poll(unheard).toBe(2);
    house.cut = false;
    await tabTo(page, desk.send);
    await page.keyboard.press("Enter");
    await expect(desk.reply.getByText(SENT, { exact: true })).toBeVisible();
    await expect(desk.reply.getByRole("heading", { name: "Reply", exact: true })).toBeFocused();
    const [first, second] = house.presses;
    expect(house.presses).toHaveLength(2);
    expect(second).toEqual(first);
    expect(house.emails.map(({ body }) => body)).toEqual([hers]);
  });

  test("the control, the line back right after the key: red is right", async ({ page }) => {
    test.fail();
    test.setTimeout(40_000);
    const house = new LettersHouse();
    const desk = await openDesk(page, house, 1440, 900);
    await letterComes(page, house, desk, async () => {
      await rowOf(page, FIONA.name).focus();
      await page.keyboard.press("Enter");
    });
    await holdsTogether(page, "a letter at a desk");

    await tabTo(page, desk.letter);
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("\n\nBring the band along when you come.");
    const hers = `${FIONAS_LETTER}\n\nBring the band along when you come.`;
    await expect(desk.letter).toHaveValue(hers);
    // The way to the button leads over what stands at the letter's end.
    await tabTo(page, desk.send);
    await desk.letter.focus();
    house.dropsAtThePress = true;
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(desk.said).toHaveText(LOST);
    // The page asks at once what became of it, and again once she is back at it. Each time the line is still down.
    await holdsTogether(page, "a lost answer at a desk");

    // On to the next enquiry and back: her words are there, and what nobody can tell of them.
    await tabTo(page, desk.send);
    await page.keyboard.press("j");
    await expect(page.getByRole("heading", { name: HAMISH.name, exact: true })).toBeFocused();
    await expect(desk.letter).toHaveCount(0);
    await page.keyboard.press("k");
    house.cut = false;
    await expect(page.getByRole("heading", { name: FIONA.name, exact: true })).toBeFocused();
    await expect(desk.letter).toHaveValue(hers);
    await expect(desk.said).toHaveText(LOST);

    // Heard now, the page would say by itself that it went, and there would be no button to press.
    house.cut = false;
    await tabTo(page, desk.send);
    await page.keyboard.press("Enter");
    await expect(desk.reply.getByText(SENT, { exact: true })).toBeVisible();
    await expect(desk.reply.getByRole("heading", { name: "Reply", exact: true })).toBeFocused();
    const [first, second] = house.presses;
    expect(house.presses).toHaveLength(2);
    expect(second).toEqual(first);
    expect(house.emails.map(({ body }) => body)).toEqual([hers]);
  });
});
