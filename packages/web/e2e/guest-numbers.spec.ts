import { expect, test } from "@playwright/test";
import { WEDDING, serveWedding } from "./support/guest-numbers-server.js";

// ---------------------------------------------------------------------------
// E2E: an event's guest numbers, changed where they are read (T-1081).
//
// The client rings: 130 are coming, not 120. Catherine changes it once, on the
// deal she has open, with the keyboard, and hears what went with it. The
// enquiry, the booking and the event's own day then say 130 without being
// touched. On the event's day the numbers are changed again after a colleague
// has changed them too: nothing is written over the colleague's until she says
// which it is to be. Then the line drops twice, before a Save gets through and
// after one has: the page reads the numbers and says how they stand.
// ---------------------------------------------------------------------------

test.describe("An event's guest numbers", () => {
  test("changed once on the deal, are read the same on every page, and never go over a colleague's unasked", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const world = await serveWedding(page);

    await page.goto(`/dashboard?view=pipeline&opportunity=${WEDDING.deal}`);
    const deal = page.getByRole("region", { name: "Sinclair wedding" });
    const open = deal.getByRole("button", { name: "Change the guest numbers" });
    await open.focus();
    await page.keyboard.press("Enter");
    const expected = deal.getByRole("textbox", { name: "Expected" });
    await expect(expected).toBeFocused();
    await expect(expected).toHaveValue("120");
    await expected.fill("130");
    await expect(deal.getByText("The floor will be asked to acknowledge it.")).toBeVisible();
    // She has read down to the last line, so the top of the form is off the screen.
    await deal.getByRole("button", { name: "Save the numbers" }).evaluate((save) => { save.scrollIntoView({ block: "center" }); });
    await page.keyboard.press("Enter");
    await expect(deal.getByRole("status").filter({ hasText: "Saved" }))
      .toHaveText("Saved: 130 expected and 100 guaranteed. The deal, the enquiry and Dinner now say 130. The floor is asked to acknowledge it.");
    await expect(open).toBeFocused();
    // The form has folded away while the page still glided to its Save. Once the page has come to rest, the button
    // stands on the screen and below the header, not behind it.
    await page.evaluate(() => new Promise<void>((rested) => {
      let last = Number.NaN, still = 0;
      const look = (): void => {
        still = window.scrollY === last ? still + 1 : 0;
        last = window.scrollY;
        if (still === 30) rested(); else requestAnimationFrame(look);
      };
      look();
    }));
    const header = await page.getByRole("banner").first().boundingBox();
    const button = await open.boundingBox();
    if (header === null || button === null) throw new Error("the header and the button are on the page");
    expect(button.y, "below the header").toBeGreaterThanOrEqual(header.y + header.height);
    expect(button.y + button.height, "above the bottom of the screen").toBeLessThanOrEqual(844);
    await expect(deal.locator("dt", { hasText: /^guests$/u }).locator("xpath=following-sibling::dd[1]")).toHaveText("130");
    expect(world.changes).toEqual([{ headcountExpected: 130, seen: { headcountExpected: 120 } }]);

    await page.goto(`/dashboard?view=enquiries&enquiry=${WEDDING.enquiry}`);
    const enquiry = page.getByRole("region", { name: "Anna Sinclair" });
    await expect(enquiry.locator("dt", { hasText: /^guests$/u }).locator("xpath=following-sibling::dd[1]")).toHaveText("130");

    await page.goto("/diary?date=2027-05-14");
    await page.locator("button[id^=\"diary-block-\"]", { hasText: "Sinclair wedding" }).click();
    await expect(page.getByRole("dialog", { name: "Booking details" }).getByRole("region", { name: "Booking summary" })).toContainText("Guests130");

    await page.goto(`/ops/events/${WEDDING.event}`);
    await expect(page.getByText(/ 130 guests$/u)).toBeVisible();
    await page.getByRole("button", { name: "Change the guest numbers" }).click();
    await page.getByRole("textbox", { name: "Expected" }).fill("125");
    world.colleagueGives(140);
    await page.getByRole("button", { name: "Save the numbers" }).click();
    await expect(page.getByText("These numbers were changed after you opened them, so nothing was saved.")).toBeVisible();
    await expect(page.getByText(/ 140 guests$/u)).toBeVisible();
    await page.getByRole("button", { name: "Use what is saved: Expected" }).click();
    await expect(page.getByRole("textbox", { name: "Expected" })).toHaveValue("140");
    expect(world.numbers.headcountExpected).toBe(140);

    await page.getByRole("textbox", { name: "Expected" }).fill("150");
    world.nextAnswer = "never sent";
    await page.getByRole("button", { name: "Save the numbers" }).click();
    await expect(page.getByText("No answer came, and the numbers stand as they were. Save them again: unchanged, it goes once.")).toBeVisible();
    world.nextAnswer = "lost";
    await page.getByRole("button", { name: "Save the numbers" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toHaveText("Saved: 150 expected and 100 guaranteed. The floor is asked to acknowledge it.");
    await expect(page.getByText(/ 150 guests$/u)).toBeVisible();
    expect(world.changes.slice(-1)).toEqual([{ headcountExpected: 150, seen: { headcountExpected: 140 } }]);
  });
});
