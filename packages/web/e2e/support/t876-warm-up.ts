// T-876 probe only, never to be merged: loads the planner's page once before any case, so the development server has
// transformed what the first case will ask for. It is no case of its own and no case's time counts it.
import { chromium, type FullConfig } from "@playwright/test";

export default async function warmUp(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use.baseURL;
  if (baseURL === undefined) return;
  const started = Date.now();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // No API answers here: the page's own code and the planner's route code are what the server must have ready.
    await page.goto(new URL("/plan/warm-up", baseURL).href, { waitUntil: "load", timeout: 120_000 });
    const loaded = Date.now();
    await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => undefined);
    console.log(`T876WARM load ${String(loaded - started)} ms, quiet ${String(Date.now() - started)} ms`);
  } finally {
    await browser.close();
  }
}
