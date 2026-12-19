import { expect, test } from "@playwright/test";

// Lab probe, never committed: three long notices that stay until dismissed, on a phone's screen. The stack must keep
// within the screen and scroll, and the last notice's Dismiss must be reachable. Stills go to the run's artifact.

const API = "http://localhost:3001";
const OUT = process.env["LAB_OUT"] ?? "test-results";

test("three long staying notices keep within a small phone's screen and scroll", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.addInitScript(() => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "00000000-0000-4000-8000-000000009691", email: "", role: "staff", platformRole: "none",
        venueId: "00000000-0000-4000-8000-000000009601", name: "" },
      writable: false,
    });
  });
  await page.route(`${API}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/notifications/unread-count") void route.fulfill({ json: { data: { unread: 0 } } });
    else if (path.startsWith("/notifications")) void route.fulfill({ json: { data: [] } });
    else void route.fulfill({ status: 404, json: { error: `Not emulated: ${path}` } });
  });
  await page.goto("/dashboard?view=pipeline");
  const region = page.getByRole("status", { name: "Notifications" });
  await expect(region).toBeAttached();

  // A next step near its 500-character limit, as a booker writes one: about twelve lines in a notice.
  const words = "Send the menus, the revised floor plan for the Grand Hall with the top table moved to the north wall, the "
    + "wine list with the two reds the client tasted, and the deposit invoice, then call to confirm the guest numbers, "
    + "the dietary list for the two tables of children, the time the piper starts, whether the cake is cut before or "
    + "after the speeches, and where the photographer may stand during the first dance, and ask for the final word on "
    + "the evening buffet before the kitchen orders on Thursday";
  // Added through the page's own notices module, as the desk adds them; written as text so that nothing compiles
  // the import for Node.
  const titles = ["First deal", "Second deal", "Third deal"];
  await page.evaluate(`(async () => {
    const notices = await import("/src/stores/toast-store.ts");
    for (const deal of ${JSON.stringify(titles)}) {
      notices.useToastStore.getState().addToast(
        deal + ": the next step \\"" + ${JSON.stringify(words)} + "\\" due 9 Oct 2026 was not saved. It was changed elsewhere; open the deal to see what was saved.",
        "error", { stay: true });
    }
  })()`);

  const alerts = region.getByRole("alert");
  await expect(alerts).toHaveCount(3);
  await page.screenshot({ path: `${OUT}/notices-phone-top.png` });
  const box = await region.boundingBox();
  if (box === null) throw new Error("the notices have no box");
  expect(box.y + box.height).toBeLessThanOrEqual(667);
  const sizes = await region.evaluate((element) => ({ scroll: element.scrollHeight, client: element.clientHeight }));
  expect(sizes.scroll).toBeGreaterThan(sizes.client);

  const last = region.getByRole("button", { name: /^Dismiss notification: Third deal/u });
  await last.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/notices-phone-scrolled.png` });
  await last.click();
  await expect(alerts).toHaveCount(2);
});
