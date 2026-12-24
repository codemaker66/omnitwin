import { expect, test } from "@playwright/test";
import { WEB_ORIGIN } from "../journeys/support/addresses.js";

// Lab only: what the app reports itself reaches the monkey's list, and is no error that nobody caught.
test("reported", async ({ browser }) => {
  const context = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block" });
  const listed: string[] = [], uncaught: string[] = [];
  await context.exposeFunction("reportError", (error: unknown) => { listed.push(String(error)); });
  const page = await context.newPage();
  page.on("pageerror", (error) => { uncaught.push(error.message); });
  await page.goto("/pricing");
  await page.evaluate(() => { globalThis.reportError(new TypeError("Failed to fetch, reported")); });
  await expect.poll(() => listed).toEqual(["TypeError: Failed to fetch, reported"]);
  await page.evaluate(() => { setTimeout(() => { throw new Error("nobody caught this"); }, 0); });
  await expect.poll(() => uncaught).toEqual(["nobody caught this"]);
  await context.close();
});
