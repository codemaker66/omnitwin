import { expect, test } from "@playwright/test";
import { walkBackUp } from "./support/covered-focus.js";
import { API, emulate, openDiary } from "./support/diary-timetable.js";

// The small mends of the second batch, looked at: the Diary's guide on a short window, an event-day board that is refused or
// has no event behind it, and the keyboard's place on the way back up a page. Put beside the browser stories
// (packages/web/e2e/) to run; LAB_OUT names the folder. The venue and its people are made up.
test.use({ locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block" });
test.describe.configure({ timeout: 150_000 });
const OUT = process.env["LAB_OUT"] ?? "test-results";
const EVENT = "00000000-0000-4000-8000-00000000abcd";

for (const [width, height] of [[1366, 641], [390, 844], [320, 568]] as const) {
  const size = `${String(width)}x${String(height)}`;
  test(`the guide, the refused board and the keyboard's place at ${size}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await emulate(page);
    await openDiary(page);
    await page.getByRole("button", { name: "View", exact: true }).click();
    await page.getByRole("button", { name: "How the Diary works", exact: true }).click();
    const guide = page.getByRole("dialog", { name: "Using the Diary" });
    await expect(guide.getByRole("button", { name: "Open Diary" })).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `${OUT}/guide-${size}.png` });
    await page.keyboard.press("Tab");
    await page.keyboard.press("End");
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}/guide-${size}-its-end.png` });
    await guide.getByRole("button", { name: "Open Diary" }).click();

    const back = await walkBackUp(page);
    expect(back.covered).toEqual([]);

    for (const [status, heading] of [[403, "Access needed"], [404, "No event at this address"], [500, "Event-day board unavailable"]] as const) {
      await page.route(`${API}/**/${EVENT}/**`, (route) => route.fulfill({ status, json: { error: "Refused", code: "REFUSED" } }));
      await page.route(`${API}/**/${EVENT}`, (route) => route.fulfill({ status, json: { error: "Refused", code: "REFUSED" } }));
      await page.goto(`/ops/events/${EVENT}`);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible({ timeout: 30_000 });
      await page.keyboard.press("End");
      await page.screenshot({ path: `${OUT}/board-${String(status)}-${size}.png` });
      const next = status === 403 ? page.getByRole("link", { name: "Open today's Day Board" }) : page.getByRole("button", { name: "Retry" });
      await next.focus();
      await page.screenshot({ path: `${OUT}/board-${String(status)}-${size}-focus.png` });
    }
  });
}
