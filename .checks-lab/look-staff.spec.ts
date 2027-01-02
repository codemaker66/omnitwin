import { expect, test } from "@playwright/test";
import { emulate, openDiary } from "./support/diary-timetable.js";

// The staff pages at the widths they are used at: what the Diary and the header look like with their new names.
const OUT = process.env.LAB_OUT ?? "test-results";
const SIZES = [[1440, 900], [1366, 641], [1024, 768], [768, 1024], [390, 844], [320, 640]] as const;

test.describe("staff pages", () => {
  test.describe.configure({ timeout: 120_000 });
  for (const [width, height] of SIZES) {
    test(`the Diary at ${String(width)}`, async ({ page }) => {
      await page.setViewportSize({ width, height }); await page.emulateMedia({ reducedMotion: "reduce" });
      await emulate(page); await openDiary(page);
      await page.screenshot({ path: `${OUT}/staff-diary-${String(width)}.png` });
      const names = await page.locator("button[id^='diary-block-'], .diary-overview-booking, .diary-agenda-booking").evaluateAll((all) => all.length);
      console.log(`LOOK diary ${String(width)}: ${String(names)} bookings drawn`);
      console.log(`LOOK diary ${String(width)}: page scrolls sideways by ${String(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))}`);
    });
    test(`the header's own buttons at ${String(width)}`, async ({ page }) => {
      await page.setViewportSize({ width, height }); await page.emulateMedia({ reducedMotion: "reduce" });
      await emulate(page); await openDiary(page);
      const header = page.locator("header.dashboard-layout-header");
      await expect(header.getByRole("button", { name: /Find/u })).toBeVisible();
      const account = header.getByRole("button", { name: /, account$/u });
      await expect(account).toBeVisible();
      await header.screenshot({ path: `${OUT}/staff-header-${String(width)}.png` });
      const over = await header.evaluate((node) => node.scrollWidth - node.clientWidth);
      console.log(`LOOK header ${String(width)}: wider than its box by ${String(over)}`);
      expect(over).toBeLessThanOrEqual(0);
    });
  }
});
