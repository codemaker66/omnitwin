import { expect, test, type Page } from "@playwright/test";
import { unreadableText } from "./support/readability.js";
import { WEDDING, serveWedding, type GuestNumbersWorld } from "./support/guest-numbers-server.js";

// Pictures of the guest numbers changed where they are read, at phone and desktop size. Every name is made up.
const OUT = process.env.LAB_OUT ?? "test-results";

/** Several desks lie on a sheet drawn as a ::before, which the reading of what is behind a text
 *  passes over: for as long as it reads, the element has its sheet's colour. */
async function sheets(page: Page, laid: boolean): Promise<void> {
  await page.evaluate((lay) => {
    for (const element of document.querySelectorAll<HTMLElement>("body *")) {
      if (!lay) { if (element.dataset["sheet"] !== undefined) { element.style.backgroundColor = ""; delete element.dataset["sheet"]; } continue; }
      if (element.style.backgroundColor !== "") continue;
      for (const part of ["::before", "::after"]) {
        const drawn = getComputedStyle(element, part), box = element.getBoundingClientRect();
        if (drawn.content === "none" || drawn.position !== "absolute" || /rgba\(0, 0, 0, 0\)|transparent/u.test(drawn.backgroundColor)) continue;
        if (Number.parseFloat(drawn.width) < box.width * 0.9 || Number.parseFloat(drawn.height) < box.height * 0.9 || box.width === 0) continue;
        element.style.backgroundColor = drawn.backgroundColor;
        element.dataset["sheet"] = "";
      }
    }
  }, laid);
}

async function look(page: Page, name: string, width: number): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.locator(".guest-numbers-place").first().scrollIntoViewIfNeeded();
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
  await page.evaluate(async () => {
    for (let still = 0, last = -1; still < 20;) {
      await new Promise((drawn) => { requestAnimationFrame(drawn); });
      still = window.scrollY === last ? still + 1 : 0;
      last = window.scrollY;
    }
  });
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  await page.locator(".guest-numbers-place").first().screenshot({ path: `${OUT}/${name}-close-${String(width)}.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} at ${String(width)} is not wider than the screen`).toBeLessThanOrEqual(1);
  await sheets(page, true);
  const unreadable = await unreadableText(page, ".guest-numbers-place", `${name} at ${String(width)}`);
  await sheets(page, false);
  expect.soft(unreadable).toEqual([]);
  const low = await page.locator(".guest-numbers-place button:visible, .guest-numbers-place input:visible")
    .evaluateAll((all) => all.map((one) => ({ words: (one.textContent ?? "").trim() || one.getAttribute("name"), high: Math.round(one.getBoundingClientRect().height) })).filter((one) => one.high < 44));
  if (low.length > 0) console.log(`SMALL ${name} at ${String(width)}: ${low.map((one) => `${String(one.words)} ${String(one.high)}`).join(", ")}`);
}

const PAGES = [
  ["deal", `/dashboard?view=pipeline&opportunity=${WEDDING.deal}`],
  ["enquiry", `/dashboard?view=enquiries&enquiry=${WEDDING.enquiry}`],
  ["booking", "/diary?date=2027-05-14"],
  ["day", `/ops/events/${WEDDING.event}`],
] as const;

async function arrive(page: Page, name: string, path: string, width: number): Promise<GuestNumbersWorld> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 1000 });
  const world = await serveWedding(page);
  await page.goto(path);
  if (name === "booking") await page.getByRole("button", { name: /^Sinclair wedding — /u }).first().click();
  await expect(page.getByRole("button", { name: "Change the guest numbers" })).toBeVisible();
  return world;
}

const NUMBERS = `**/events/${WEDDING.event}/numbers`;

for (const width of [390, 1440]) {
  test(`apart at ${String(width)}`, async ({ page }) => {
    const world = await arrive(page, "deal", `/dashboard?view=pipeline&opportunity=${WEDDING.deal}`, width);
    // The event was given another number than the deal and the enquiry hold.
    world.numbers = { ...world.numbers, headcountExpected: 130 };
    await page.getByRole("button", { name: "Change the guest numbers" }).click();
    await expect(page.getByText("The event says 130, the deal 120 and the enquiry from Anna Sinclair 120. Save the numbers to bring them together.")).toBeVisible();
    await look(page, "deal-8-apart", width);
    await page.getByRole("button", { name: "Save the numbers" }).click();
    await expect(page.getByText("Saved: 130 expected and 100 guaranteed. The deal and the enquiry now say 130.")).toBeVisible();
    await look(page, "deal-9-together", width);
  });

  for (const [name, path] of PAGES) {
    test(`${name} at ${String(width)}`, async ({ page }) => {
      const world = await arrive(page, name, path, width);
      await look(page, `${name}-1-before`, width);
      await page.getByRole("button", { name: "Change the guest numbers" }).click();
      const expected = page.getByRole("textbox", { name: "Expected" });
      await expect(expected).toBeFocused();
      await look(page, `${name}-2-open`, width);
      await expected.fill("130");
      await page.getByRole("textbox", { name: "Room set for" }).fill("124");
      await expect(page.getByText("The room is set for 6 fewer than are expected.")).toBeVisible();
      await look(page, `${name}-3-typed`, width);
      if (name === "deal") {
        // Two things going wrong: a figure that is none, and a colleague's number under it.
        await page.getByRole("textbox", { name: "Guaranteed" }).fill("42,50");
        await page.getByRole("button", { name: "Save the numbers" }).click();
        await look(page, `${name}-4-wrong-figure`, width);
        await page.getByRole("textbox", { name: "Guaranteed" }).fill("100");
        world.colleagueGives(140);
        await page.getByRole("button", { name: "Save the numbers" }).click();
        const question = page.getByTestId("saved-or-yours");
        await expect(question).toBeVisible();
        // The question takes the keyboard, and must come to rest clear of the header that stays at the top.
        await expect.poll(() => question.evaluate((one) => {
          const under = document.querySelector("header.dashboard-layout-header")?.getBoundingClientRect().bottom ?? 0;
          return Math.round(one.getBoundingClientRect().top - under);
        }), { message: "the question stands below the staff header" }).toBeGreaterThanOrEqual(0);
        await look(page, `${name}-5-colleague`, width);
        await page.getByRole("button", { name: "Keep mine: Expected" }).click();
        world.nextAnswer = "never sent";
        await page.getByRole("button", { name: "Save the numbers" }).click();
        await expect(page.getByText("No answer came, and the numbers stand as they were.")).toBeVisible();
        await look(page, `${name}-6-no-answer`, width);
      }
      if (name === "enquiry") {
        // No answer to the Save, and none to the reading after it: the form says so, and goes on saying so when it is let go.
        world.nextAnswer = "lost";
        await page.route(NUMBERS, (route) => route.abort("connectionreset"));
        await page.getByRole("button", { name: "Save the numbers" }).click();
        await expect(page.getByText(/^No answer came, so nobody can say/u)).toBeVisible();
        await look(page, `${name}-5-doubt`, width);
        await page.getByRole("button", { name: "Discard the change" }).click();
        await expect(page.getByText(/^Nobody can say yet whether your earlier Save went through/u)).toBeVisible();
        await look(page, `${name}-6-let-go`, width);
        await page.unroute(NUMBERS);
        await page.getByRole("button", { name: "Change the guest numbers" }).click();
        await expect(expected).toHaveValue("130");
        await page.getByRole("textbox", { name: "Guaranteed" }).fill("110");
      }
      await page.getByRole("button", { name: "Save the numbers" }).click();
      await expect(page.getByText(/^Saved: 130 expected/u)).toBeVisible();
      await look(page, `${name}-7-saved`, width);
    });
  }
}
