// Writes two browser specs for this look alone, on the made-up evenings and layouts of the repository's own specs.
import { readFileSync, writeFileSync } from "node:fs";
const E2E = "packages/web/e2e/";
const head = (file, before) => {
  const text = readFileSync(E2E + file, "utf8").replaceAll("\r\n", "\n");
  const at = text.indexOf(before);
  if (at < 0) throw new Error(`${file}: ${before} not found`);
  return text.slice(0, at);
};
const once = (text, from, to) => {
  if (text.split(from).length !== 2) throw new Error(`${from} stands ${text.split(from).length - 1} times`);
  return text.replace(from, to);
};
const SHOT = `
const OUT = process.env["LAB_OUT"] ?? "test-results";
const SIZES = [["phone", 390, 844], ["desktop", 1440, 900]] as const;
`;

writeFileSync(`${E2E}zz-look-mission.spec.ts`, `${head("mission-control.spec.ts", 'test.describe("Mission Control"')}${SHOT}
for (const [name, width, height] of SIZES) {
  test(\`look: the history of an evening, \${name}\`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await openEvening(page);
    const held: Route[] = [];
    await page.route(\`\${API}/event-missions/\${MISSION}/replay**\`, (route) => {
      const through = Number(new URL(route.request().url()).searchParams.get("throughSequence"));
      if (through === 8) void route.fulfill({ status: 503, json: { error: "made to fail", code: "UNAVAILABLE" } });
      else held.push(route);
    });
    const older = (through: number): unknown => ({
      missionId: MISSION, baselineHash: "b".repeat(64), throughSequence: through,
      state: {
        missionId: MISSION, eventId: EVENT, venueId: VENUE, missionStatus: "live", currentPhaseId: null,
        phases: [phase(0, "Arrival", "active"), phase(1, "Dinner", "pending"), phase(2, "Speeches", "pending"), phase(3, "Dancing", "pending")],
        tasks: [MISSION_TASK], incidents: [], acknowledgedEventIds: [], lastSequence: through,
      },
    });
    const shell = page.getByRole("region", { name: "Event mission record" });
    const chip = shell.locator(".mission-live-state");
    const history = shell.getByRole("region", { name: "History" });
    const shot = async (step: string): Promise<void> => {
      await shell.screenshot({ path: \`\${OUT}/mission-\${name}-\${step}.png\` });
      expect(await unreadableText(page, ".mission-shell", \`mission record, \${step}, \${name}\`)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    };
    await expect(shell.getByRole("heading", { name: "Now · Dinner" })).toBeVisible({ timeout: 30_000 });
    await expect(chip).toContainText("Live now");
    await expect(shell.getByText("20:30:00").first()).toBeVisible();
    await shot("1-live");

    const slider = shell.getByRole("slider");
    await slider.focus();
    for (let step = 0; step < 9; step += 1) await page.keyboard.press("ArrowLeft");
    await expect(history.getByText("Opening #5…")).toBeVisible();
    await expect(chip).toContainText("Showing the latest");
    for (const gone of ["Complete", "Skip", "Finish mission", "Resolve"]) await expect(shell.getByRole("button", { name: gone, exact: true })).toHaveCount(0);
    await shot("2-on-its-way");

    await expect.poll(() => held.length).toBe(1);
    await held[0]?.fulfill({ json: { data: older(5) } });
    await expect(chip).toContainText("Replay · #5");
    await expect(history.getByText("Opening #5…")).toHaveCount(0);
    await shot("3-older-moment");

    await slider.focus();
    for (let step = 0; step < 3; step += 1) await page.keyboard.press("ArrowRight");
    await expect(history.getByRole("alert")).toHaveText("#8 did not load, so this is still #5.", { timeout: 30_000 });
    await expect(chip).toContainText("Replay · #5");
    const again = await history.getByRole("button", { name: "Try again" }).boundingBox();
    console.log(\`"Try again" on a \${name}: \${JSON.stringify(again)}\`);
    await shot("4-did-not-load");

    await history.getByRole("button", { name: "Return to live" }).focus();
    await page.keyboard.press("Enter");
    await expect(chip).toContainText("Live now");
    await expect(shell.getByRole("heading", { name: "History" })).toBeFocused();
    await expect(shell.getByRole("button", { name: "Finish mission" })).toBeVisible();
    await shot("5-back");
  });
}
`);

let desk = head("reviews-desk.spec.ts", 'test.describe("Layout reviews desk"');
desk = once(desk, 'role: "staff", platformRole: "none"', 'role: "admin", platformRole: "admin"');
desk = once(desk, "venueId: VENUE_ID, spaceId: ROOM_ID, userId: PLANNER_ID,",
  'venueId: VENUE_ID, venueName: id === DINNER_ID ? "North Hall" : "Trades Hall Glasgow", spaceId: ROOM_ID, userId: PLANNER_ID,');
writeFileSync(`${E2E}zz-look-reviews.spec.ts`, `${desk}${SHOT}
for (const [name, width, height] of SIZES) {
  test(\`look: the reviews of every venue, \${name}\`, async ({ page }) => {
    test.setTimeout(120_000);
    await openDesk(page);
    await page.setViewportSize({ width, height });
    const shot = async (step: string): Promise<void> => {
      await page.screenshot({ path: \`\${OUT}/reviews-\${name}-\${step}.png\`, fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    };
    await arriveAtDesk(page, "/dashboard?view=reviews");
    await expect(queueRow(page, "Merchants' dinner")).toContainText("North Hall");
    await expect(queueRow(page, "Hogmanay ball")).toContainText("Trades Hall Glasgow");
    await shot("1-queue");

    await queueRow(page, "Merchants' dinner").click();
    await expect(page.getByText(/^Layout review at North Hall · submitted/u)).toBeVisible();
    await page.getByRole("button", { name: "Start review" }).click();
    await page.getByRole("button", { name: "Approve…" }).click();
    await expect(page.getByTestId("approve-consequence")).toHaveText("Approving emails the planner and the hallkeepers at North Hall.");
    await shot("2-before-the-decision");

    await page.getByRole("button", { name: "Approve and email" }).click();
    await expect(page.getByText("Approved. The planner and the hallkeepers at North Hall are being emailed.")).toBeVisible();
    await expect(page.getByText(/^Next: .+, Trades Hall Glasgow$/u)).toBeVisible();
    await shot("3-after-it");
  });
}
`);
console.log("two specs written");
