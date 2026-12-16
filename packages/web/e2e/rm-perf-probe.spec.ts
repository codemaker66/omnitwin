import { test } from "@playwright/test";

// A measurement on a throwaway branch, never to be merged: where performance.spec.ts's "page loads within 10 seconds"
// spends its time. The same page and the same two waits, with the page's own account of them. It always passes.
const API = "http://localhost:3001";
const CONFIG_ID = "e2e-config-001";

test("where the page-load case's time goes", async ({ page }) => {
  test.setTimeout(90_000);
  await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => {
    void route.fulfill({ json: { data: { id: CONFIG_ID, spaceId: "e2e-space-001", venueId: "e2e-venue-001", userId: null, name: "Test Layout", isPublicPreview: true, revision: 1, objects: [] } } });
  });
  const start = Date.now();
  await page.goto(`/plan/${CONFIG_ID}`);
  const loaded = Date.now() - start;
  await page.waitForSelector("canvas", { timeout: 60_000 });
  const elapsed = Date.now() - start;
  const said = await page.evaluate(() => {
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    return { load: Math.round(navigation.loadEventEnd), now: Math.round(performance.now()), requests: resources.length, bytes: Math.round(resources.reduce((sum, entry) => sum + entry.decodedBodySize, 0) / 1_000) };
  });
  // eslint-disable-next-line no-console -- the measurement's output
  console.log(`PERFPROBE elapsed=${String(elapsed)} gotoReturned=${String(loaded)} pageLoadEvent=${String(said.load)} pageClockAtCanvas=${String(said.now)} requests=${String(said.requests)} decodedKB=${String(said.bytes)}`);
});
