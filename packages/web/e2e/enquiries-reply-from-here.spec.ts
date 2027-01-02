import { expect, test, type Locator, type Page } from "@playwright/test";
import { FIONA, FIONAS_LETTER, HAMISH, ISLA, LettersHouse } from "./support/letters-house.js";
import { unreadableText } from "./support/readability.js";

// ---------------------------------------------------------------------------
// E2E: a reply sent from the Enquiries desk (T-1025), with the venue in memory
// (support/letters-house.ts).
//
// On a phone, Elaine opens Fiona's enquiry and the letter is there, with what
// Fiona wrote just above it and the button in reach. The line drops as she
// presses Send: nobody can tell whether it went, and the page says so until it
// has read, once the line is back, that it did. At a desk, with the keyboard
// alone, she adds a line, the answer is lost again, she looks at the next
// enquiry, comes back and sends it again: Fiona gets it once. And while she
// reads a letter, the room is booked and a colleague answers: nothing goes
// until she has been told of each.
//
// The journey of job 2 walks the same button against the real API.
// ---------------------------------------------------------------------------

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

test.describe("A reply sent from the Enquiries desk", () => {
  test("is read and sent on a phone with their message in reach, and says that it went once the line is back", async ({ page, context }) => {
    const house = new LettersHouse();
    const desk = await openDesk(page, house, 390, 844);
    await letterComes(page, house, desk, () => rowOf(page, FIONA.name).click());

    // What she wrote, the beginning of the letter, the facts it was made from and the button are on one screen.
    const theirs = page.locator(".enq-panel .enq-quote");
    await expect(theirs).toHaveText(FIONA.message ?? "");
    await theirs.evaluate((element) => { element.scrollIntoView({ block: "start", behavior: "instant" }); });
    await expect(desk.send).toBeInViewport({ ratio: 1 });
    await expect(desk.reply.getByText("Fri 14 May 2027 · 120 guests · Grand Hall", { exact: true })).toBeInViewport({ ratio: 1 });
    const [begins, foot] = await Promise.all([desk.letter, desk.reply.locator(".enq-letter__foot")].map((part) => part.evaluate((element) => element.getBoundingClientRect().top)));
    expect(begins, "the letter begins above the button, under what she wrote").toBeLessThan(foot ?? 0);
    await holdsTogether(page, "a letter on a phone");

    house.dropsAtThePress = true;
    await desk.send.click();
    await expect(desk.said).toHaveText(LOST);
    await expect(desk.said).toBeInViewport();
    await expect(desk.send).toHaveText("Send it again");
    await holdsTogether(page, "a lost answer on a phone");

    // Back on the line, the page finds the letter among those that went. Nothing is pressed again.
    house.cut = false;
    await context.setOffline(true);
    await context.setOffline(false);
    await expect(desk.reply.getByText(SENT, { exact: true })).toBeVisible();
    await expect(desk.send).toHaveCount(0);
    await expect(page.getByText("By you, to fiona@example.test.", { exact: true })).toBeVisible();
    await holdsTogether(page, "a letter that went, on a phone");
    expect(house.presses).toHaveLength(1);
    expect(house.emails).toEqual([{ to: "fiona@example.test", subject: "Your enquiry to Trades Hall Glasgow, Friday 14 May 2027", body: FIONAS_LETTER }]);
  });

  test("is changed, lost, left, found again and sent with the keyboard alone, and they get it once", async ({ page }) => {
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

  test("does not go while the room has been booked, or a colleague has answered, since it was written", async ({ page }) => {
    const house = new LettersHouse();
    const desk = await openDesk(page, house, 1440, 900);
    await rowOf(page, FIONA.name).click();
    await expect(desk.letter).toHaveValue(FIONAS_LETTER);

    house.books("2027-05-14");
    await house.clockSays(page, "2026-09-24T14:03:00.000Z");
    await desk.send.click();
    await expect(desk.said).toHaveText("The Grand Hall was free when this letter was written and is booked now. The letter is written again, and nothing has been sent.");
    await expect(desk.letter).toHaveValue(/\n\nAs I write, the Grand Hall already has a booking that day\. The Saloon is free that day\. I have not held it for you: [^\n]+\n\n/u);
    await expect(desk.letter).not.toHaveValue(/Law Society/u);
    await holdsTogether(page, "a room booked meanwhile");
    expect(house.presses).toEqual([]);

    house.answers(ISLA, FIONA);
    await house.clockSays(page, "2026-09-24T14:04:00.000Z");
    await desk.send.click();
    await expect(desk.said).toHaveText("Isla Munro sent them a letter at 15:03, so yours has not gone. What was sent is in the timeline.");
    await expect(page.getByText("By Isla Munro, to fiona@example.test.", { exact: true })).toBeVisible();
    await holdsTogether(page, "a colleague's letter meanwhile");
    expect(house.emails).toHaveLength(1);

    // Pressed knowing it, it goes.
    await expect(desk.send).toHaveText("Send it all the same");
    await desk.send.click();
    await expect(desk.reply.getByText("Sent to fiona@example.test at 15:04.", { exact: false })).toBeVisible();
    expect(house.emails).toHaveLength(2);
    expect(house.emails[1]?.body).toContain("the Grand Hall already has a booking that day");
  });

  test("holds together on the narrowest screen, and its button gives way to a keyboard and to large letters", async ({ page }) => {
    const house = new LettersHouse();
    const desk = await openDesk(page, house, 320, 720);
    await rowOf(page, FIONA.name).click();
    await expect(desk.letter).toHaveValue(FIONAS_LETTER);
    const stands = (): Promise<string> => desk.reply.locator(".enq-letter__foot").evaluate((foot) => getComputedStyle(foot).position);
    expect(await stands()).toBe("sticky");
    await holdsTogether(page, "a letter 320 pixels wide");
    // The letter stands whole: none of it is behind a scroll of its own.
    expect(await desk.letter.evaluate((box) => box.scrollHeight - box.clientHeight)).toBeLessThanOrEqual(1);

    // Written in, it has the screen to itself: over a phone's keyboard there is no room for both.
    await desk.letter.click();
    expect(await stands()).toBe("relative");
    // A desk's screen at four times the size leaves 256 pixels.
    await desk.letter.blur();
    await page.setViewportSize({ width: 320, height: 256 });
    await expect.poll(stands).toBe("relative");
    await holdsTogether(page, "a letter at four times the size");
    await desk.send.click();
    await expect(desk.reply.getByText(SENT, { exact: true })).toBeVisible();
    expect(house.emails).toHaveLength(1);
  });
});
