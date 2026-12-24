// Not for the product: what moves at the press in the way the case measured before. Logs, never fails.
import { expect, test } from "@playwright/test";
test("what moves at the press, measured as before", async ({ page }) => {
  await page.goto("/#enquire");
  const form = page.getByTestId("enquiry-composer"); const send = form.getByRole("button", { name: "Send enquiry" });
  const where = () => send.evaluate((b) => { const r = b.getBoundingClientRect(); const f = document.querySelector("#enquire")!.getBoundingClientRect(); return { y: r.y, scroll: window.scrollY, inForm: r.y - f.y, inPage: r.y + window.scrollY }; });
  for (const [width, height] of [[390, 844], [820, 900], [820, 960], [1440, 960]] as const) {
    await page.setViewportSize({ width, height });
    await form.getByLabel("Guests").fill("5000"); await form.getByLabel("Date (optional)").fill("2020-01-01");
    await form.getByLabel(/^Your email/u).fill("elaine@example.test"); await expect(form.getByText("Enter a valid email address.")).toHaveCount(0); await form.getByLabel(/^Your email/u).fill("elaine");
    await page.evaluate(async () => { await document.fonts.ready; });
    await send.evaluate((button) => { button.scrollIntoView({ behavior: "instant", block: "center" }); });
    const a = await where(); await page.mouse.move(200, a.y + 8); const box = (await send.boundingBox())!; await page.mouse.move(box.x + box.width / 2, a.y + 8); await page.mouse.down();
    await expect(form.getByText("Enter a valid email address.")).toBeVisible(); const z = await where(); await page.mouse.up();
    const d = (k: keyof typeof a) => Number((z[k] - a[k]).toFixed(3));
    console.log(`PRESS ${String(width)}x${String(height)} y ${String(d("y"))} scroll ${String(d("scroll"))} inForm ${String(d("inForm"))} inPage ${String(d("inPage"))}`);
    await page.waitForTimeout(100);
  }
});
