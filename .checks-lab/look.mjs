// Writes one browser spec for this look alone, on the made-up venue of the repository's own spec.
import { readFileSync, writeFileSync } from "node:fs";
const E2E = "packages/web/e2e/";
const text = readFileSync(`${E2E}button-action-audit.spec.ts`, "utf8").replaceAll("\r\n", "\n");
const at = text.indexOf('test.describe("SS++ button and action inventory"');
if (at < 0) throw new Error("the inventory's first group is not found");
writeFileSync(`${E2E}zz-look-registry.spec.ts`, `${text.slice(0, at)}
const OUT = process.env["LAB_OUT"] ?? "test-results";
const SIZES = [["phone", 390, 844], ["small-phone", 320, 568], ["desktop", 1440, 900]] as const;
const refusal = (status: number, error: string, code: string, details?: unknown) => ({ status, json: { error, code, ...(details === undefined ? {} : { details }) } });
for (const [name, width, height] of SIZES) {
  test(\`look: the registry's refusals, \${name}\`, async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width, height });
    await seedAuthenticatedUser(page, "platform-admin");
    await mockDashboardRoutes(page);
    await page.route(\`\${API}/venues\`, (route) => route.request().method() === "POST"
      ? route.fulfill(refusal(409, "Slug already exists", "SLUG_EXISTS")) : route.fallback());
    const heldName = "Reception Room";
    await page.route(\`\${API}/venues/\${VENUE_ID}/spaces\`, (route) => route.request().method() === "POST"
      ? route.fulfill(refusal(409, \`"\${heldName}" was deleted and still has this room's address. Restore it, or give the new room another name.\`, "SLUG_EXISTS",
        { deletedSpaceId: "00000000-0000-4000-8000-000000006099", deletedSpaceName: heldName })) : route.fallback());
    await page.route(\`\${API}/venues/\${VENUE_ID}/spaces/*/restore\`, (route) =>
      route.fulfill(refusal(409, "Another room has taken Reception Room's name since. Rename that one first.", "ROOM_NAME_TAKEN")));
    await page.route(\`\${API}/venues/\${VENUE_ID}/spaces/\${SPACE_ID}\`, (route) => route.request().method() === "PATCH"
      ? route.fulfill(refusal(403, "Only a platform admin can change a space.", "FORBIDDEN")) : route.fallback());
    await page.route(\`\${API}/venues/\${VENUE_ID}/pricing\`, (route) => route.request().method() === "POST"
      ? route.fulfill(refusal(403, "Only a platform admin can add a rate.", "FORBIDDEN")) : route.fallback());
    await page.route(\`\${API}/venues/\${VENUE_ID}/pricing/*/restore\`, (route) =>
      route.fulfill(refusal(409, "This rate is on the price list already.", "CONFLICT")));

    /** The words are in sight without a scroll by hand, after the notices' four seconds too, and nothing is wider than the screen. */
    const shot = async (step: string, words: string): Promise<void> => {
      const alert = page.getByRole("alert").filter({ hasText: words });
      await expect(alert).toHaveCount(1);
      await expect(alert).toBeInViewport({ ratio: 0.9 });
      await page.waitForTimeout(4500);
      await expect(alert).toBeInViewport({ ratio: 0.9 });
      await page.screenshot({ path: \`\${OUT}/registry-\${name}-\${step}.png\` });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    };

    await page.goto("/dashboard?view=admin");
    await expect(page.getByRole("heading", { name: "Venue Registry" })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "New Venue" }).click();
    await page.getByLabel("Venue Name").fill("New Venue");
    await page.getByLabel("Address").fill("1 Test Street");
    await page.getByRole("button", { name: "Create Venue" }).click();
    await shot("1-new-venue", "Slug already exists");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: /Trades Hall Glasgow/u }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Trades Hall Glasgow" })).toBeVisible();
    await page.getByRole("button", { name: "New Space" }).click();
    await page.getByLabel("Space Name").fill(heldName);
    await page.getByLabel("Height (m)").fill("0");
    await page.getByRole("button", { name: "Reset to rectangle" }).click();
    await page.getByRole("button", { name: "Create Space" }).click();
    await shot("2-new-space-height", "Height must be a positive number");
    await page.getByLabel("Height (m)").fill("4.2");
    await page.getByRole("button", { name: "Create Space" }).click();
    await shot("3-new-space", "was deleted and still has");
    await page.getByRole("button", { name: "Bring back Reception Room" }).click();
    await shot("4-bring-it-back", "Another room has taken");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "Edit space Grand Hall" }).click();
    await page.getByRole("dialog", { name: "Edit Space" }).getByLabel("Height (m)").fill("8");
    await page.getByRole("button", { name: "Save Changes" }).click();
    await shot("5-edit-space", "Only a platform admin can change a space.");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "New Rule" }).click();
    await page.getByLabel("Rule Name").fill("Reception Room Evening");
    await page.getByLabel("Amount (GBP)").fill("500");
    await page.getByRole("button", { name: "Create Rule" }).click();
    await shot("6-new-rule", "Only a platform admin can add a rate.");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }).click();
    await page.getByRole("button", { name: "Undo: bring back Grand Hall Half Day" }).click();
    await shot("7-undo-a-rule", "This rate is on the price list already.");
  });
}
`);
console.log("one spec written");
