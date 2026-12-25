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
// which it is to be.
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
    await page.keyboard.press("Enter");
    await expect(deal.getByRole("status").filter({ hasText: "Saved" }))
      .toHaveText("Saved: 130 expected and 100 guaranteed. The deal, the enquiry and Dinner now say 130. The floor is asked to acknowledge it.");
    await expect(open).toBeFocused();
    await expect(deal.locator("dt", { hasText: /^guests$/u }).locator("xpath=following-sibling::dd[1]")).toHaveText("130");
    expect(world.changes).toEqual([{ headcountExpected: 130, seen: { headcountExpected: 120 } }]);

    await page.goto(`/dashboard?view=enquiries&enquiry=${WEDDING.enquiry}`);
    const enquiry = page.getByRole("region", { name: "Anna Sinclair" });
    await expect(enquiry.locator("dt", { hasText: /^guests$/u }).locator("xpath=following-sibling::dd[1]")).toHaveText("130");

    await page.goto("/diary?date=2027-05-14");
    await page.getByRole("button", { name: /^Sinclair wedding — /u }).click();
    await expect(page.getByRole("dialog", { name: "Booking details" }).getByRole("region", { name: "Booking summary" })).toContainText("Guests130");

    await page.goto(`/ops/events/${WEDDING.event}`);
    await expect(page.getByText(/ 130 guests$/u)).toBeVisible();
    await page.getByRole("button", { name: "Change the guest numbers" }).click();
    await page.getByRole("textbox", { name: "Expected" }).fill("125");
    world.numbers = { ...world.numbers, headcountExpected: 140 };
    await page.getByRole("button", { name: "Save the numbers" }).click();
    await expect(page.getByText("These numbers were changed after you opened them, so nothing was saved.")).toBeVisible();
    await expect(page.getByText(/ 140 guests$/u)).toBeVisible();
    await page.getByRole("button", { name: "Use what is saved: Expected" }).click();
    await expect(page.getByRole("textbox", { name: "Expected" })).toHaveValue("140");
    expect(world.numbers.headcountExpected).toBe(140);
  });
});
