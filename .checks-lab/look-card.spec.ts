import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { unreadableText } from "./support/readability.js";

// Pictures of the card in front of a page that a sign-in does not open, at phone and desktop size. The browser stories sign
// in past it, so it is drawn here by itself: the real card, its real styles and the app's own store, with a stand-in for the
// sign-in service. Put beside the browser stories (packages/web/e2e/) to run; LAB_OUT names the folder. Every name is made up.
const OUT = process.env["LAB_OUT"] ?? "test-results";
const CARD = join(process.cwd(), "src", "look-card-drawn.tsx");
const EVENT = "00000000-0000-4000-8000-000000950001";

test.beforeAll(() => {
  writeFileSync(CARD, `import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { WorkspaceAccessGate } from "./components/auth/WorkspaceAccessGate.js";
import { useAuthStore } from "./stores/auth-store.js";
import "./global.css";
useAuthStore.setState({ accessStatus: "pending", accessEmail: "fiona.macleod@example.test", accessIdentity: "somebody" });
createRoot(document.getElementById("root")!).render(<BrowserRouter><WorkspaceAccessGate><p>The page</p></WorkspaceAccessGate></BrowserRouter>);
`);
});
test.afterAll(() => { rmSync(CARD, { force: true }); });

async function open(page: Page, address: string, width: number): Promise<void> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await page.route((url) => url.pathname === address.split("?")[0], (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Card</title>
<link rel="stylesheet" href="/src/components/shared/Activity.css"><link rel="stylesheet" href="/src/styles/fonts/site-slim.css">
<script type="module">import refresh from "/@react-refresh"; refresh.injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (type) => type; window.__vite_plugin_react_preamble_installed__ = true;</script>
<script type="module" src="/src/look-card-drawn.tsx"></script></head><body><div id="root"></div></body></html>` }));
  await page.route(/@clerk_react\.js/u, (route) => route.fulfill({ contentType: "text/javascript", body: `
const user = { id: "somebody", primaryEmailAddress: { emailAddress: "fiona.macleod@example.test", verification: { status: "verified" } } };
const clerk = { client: { signedInSessions: [], removeSessions: () => Promise.resolve() }, setActive: () => Promise.resolve(), openUserProfile() {}, status: "ready" };
const nothing = () => null;
export const useClerk = () => clerk, useUser = () => ({ isLoaded: true, isSignedIn: true, user }), useAuth = () => ({ getToken: () => Promise.resolve(null) });
export { nothing as ClerkProvider, nothing as ClerkLoaded, nothing as SignIn, nothing as SignUp, nothing as OAuthConsent, nothing as Show };` }));
  await page.goto(address);
  await expect(page.locator(".workspace-access__card")).toBeVisible({ timeout: 60_000 });
}

async function look(page: Page, name: string, width: number): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png`, fullPage: true });
  expect.soft(await unreadableText(page, ".workspace-access", `${name} at ${String(width)}`), `${name} at ${String(width)}: every word can be read`).toEqual([]);
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${String(width)}: nothing runs off the side`).toBeLessThanOrEqual(1);
}

for (const width of [390, 1440] as const) {
  test(`the card in front of an event's page, "Your events" and a staff page at ${String(width)}`, async ({ page }) => {
    await open(page, `/events/${EVENT}`, width);
    await expect(page.getByRole("heading", { name: "Your event", exact: true })).toBeVisible();
    await expect(page.getByText("sign in with the address it wrote to", { exact: false })).toBeVisible();
    await look(page, "card-a-an-event", width);
    await expect(page.getByRole("button", { name: "Request access", exact: true })).toHaveCount(0);
    await open(page, "/events", width);
    await expect(page.getByRole("heading", { name: "Your events", exact: true })).toBeVisible();
    await look(page, "card-c-your-events", width);
    await open(page, "/dashboard", width);
    await expect(page.getByRole("heading", { name: "Venue access pending", exact: true })).toBeVisible();
    await look(page, "card-d-a-staff-page", width);
    await page.getByRole("button", { name: "Request access", exact: true }).click();
    await look(page, "card-e-a-staff-page-asking", width);
  });
}
