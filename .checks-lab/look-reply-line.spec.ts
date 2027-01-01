import { expect, test, type Page } from "@playwright/test";
import { LettersHouse } from "./support/letters-house.js";
import { unreadableText } from "./support/readability.js";

// Pictures of a reply's letter on a phone, whose line on the date wraps (T-1165). LAB_OUT names the folder. Every name is made up.
const OUT = process.env.LAB_OUT ?? "test-results";
test.use({ locale: "en-GB" });
for (const width of [320, 390, 768, 1280]) {
  test(`the letter and the line beside it at ${String(width)}`, async ({ page }: { page: Page }) => {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    await new LettersHouse().serve(page);
    await page.goto("/dashboard?view=enquiries");
    await page.getByRole("button", { name: /^Fiona Baird,/u }).click({ timeout: 30_000 });
    await expect(page.getByRole("region", { name: "Reply", exact: true }).getByLabel("Letter", { exact: true })).toBeVisible();
    await expect(page.locator(".enq-letter__facts p").last()).not.toBeEmpty();
    await page.locator(".enq-letter").first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/reply-line-${String(width)}.png` });
    await page.locator(".enq-letter").first().screenshot({ path: `${OUT}/reply-line-${String(width)}-part.png` });
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    expect.soft(await unreadableText(page, ".enq-letter", `the letter at ${String(width)}`)).toEqual([]);
  });
}
