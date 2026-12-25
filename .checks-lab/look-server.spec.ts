import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { TWIN_FIXTURE_MANIFEST_EQUIRECT, TWIN_FIXTURE_TILE_DATA_URI } from "../src/twin/__fixtures__/twin-fixture.js";

// What a guest and a supplier read when the answer to a Send is refused or lost (T-1050), and that the same words sent
// again carry the same key. Every answer is stood in for, nothing is sent anywhere, and every name is made up.
const OUT = process.env.LAB_OUT ?? "test-results";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "idempotency-replay" };
const YES = { data: { enquiryId: "00000000-0000-4000-8000-000000000001", message: "Your enquiry has been sent to the events team" } };
const TOKEN = "t1050-supplier-share-made-up-token-0001";
const NOW = "2026-06-12T12:00:00.000Z";
const PACK = {
  title: "Flowers for the Anderson dinner", venueName: "Trades Hall Glasgow", supplierName: "Petal & Stem", contactName: "Jordan", contactEmail: "jordan@example.test", contactPhone: null,
  status: "issued", safeStatus: "supplier_safe_operations_handoff", issuedAt: NOW, expiresAt: "2099-06-19T12:00:00.000Z",
  source: { sourceLabel: "Approved configuration snapshot v3", handoffVersion: 3, compiledAt: NOW, snapshotHashPrefix: "a".repeat(12), sourceDigest: "a".repeat(64) },
  changesSincePreviousHandoff: { summary: "No change.", addedCount: 0, removedCount: 0, changedCount: 0 },
  items: [{ title: "Load-in", detail: "Arrive at the staff entrance.", kind: "load_in_window", arrivalWindow: "15:00-15:30", sourceRef: "load-in", sortOrder: 0 }],
  acknowledgements: [], supplierNotice: "Confirm details with the venue team before arrival.",
};
const REPLY = { id: "00000000-0000-4000-8000-000000000002", packId: "00000000-0000-4000-8000-000000000003", shareTokenId: null, status: "acknowledged", acknowledgedByName: "Jordan", acknowledgedByEmail: null, note: null, createdAt: NOW };

function glb(): Buffer {
  const json = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{}] }));
  const chunk = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + chunk.length, 8); head.writeUInt32LE(chunk.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, chunk]);
}
const size = (page: Page, width: number) => page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
async function picture(page: Page, name: string, width: number, said: Locator): Promise<void> {
  await said.scrollIntoViewIfNeeded();
  await page.evaluate(() => Promise.all(document.getAnimations().filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))));
  await expect(said).toBeInViewport({ ratio: 1 });
  expect(await said.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), "the words are not cut").toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "nothing runs off the side").toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${OUT}/server-${name}-${String(width)}.png` });
}
/** The enquiry route: the first Send is lost, the next is kept. Gives the keys the page sent. */
async function losesTheFirst(page: Page): Promise<string[]> {
  const keys: string[] = [];
  await page.route("**/public/enquiries", async (route: Route) => {
    if (route.request().method() === "OPTIONS") { await route.fulfill({ status: 204, headers: CORS }); return; }
    keys.push(route.request().headers()["idempotency-key"] ?? "none");
    if (keys.length === 1) await route.abort("connectionreset");
    else await route.fulfill({ status: 201, headers: CORS, json: YES });
  });
  return keys;
}

for (const width of [390, 1440]) {
  test(`a supplier's reply refused, then lost, then sent, at ${String(width)}`, async ({ page }) => {
    await size(page, width);
    let asked = 0;
    await page.route(`**/supplier-share/${TOKEN}`, (route) => (route.request().resourceType() === "document" ? route.continue() : route.fulfill({ headers: CORS, json: { data: PACK } })));
    await page.route(`**/supplier-share/${TOKEN}/acknowledge`, async (route) => {
      if (route.request().method() === "OPTIONS") { await route.fulfill({ status: 204, headers: CORS }); return; }
      asked += 1;
      if (asked === 1) await route.fulfill({ status: 429, headers: CORS, json: { error: "Too many requests", code: "RATE_LIMITED" } });
      else if (asked === 2) await route.abort("connectionreset");
      else await route.fulfill({ status: 201, headers: CORS, json: { data: REPLY } });
    });
    await page.goto(`/supplier-share/${TOKEN}`);
    await page.getByLabel("Your name").fill("Jordan");
    const read = page.getByRole("button", { name: "I've read it" });
    const said = page.getByRole("alert");
    await read.click();
    await expect(said).toHaveText(/^Your reply did not reach the venue\. Please try again/u);
    await picture(page, "supplier-refused", width, said);
    await read.click();
    await expect(said).toHaveText(/^No answer came back, so the venue may or may not have your reply\..*Sent again unchanged, it reaches them once\.$/u);
    await picture(page, "supplier-lost", width, said);
    await read.click();
    const sent = page.getByText("team can see you have read this.");
    await expect(sent).toBeVisible();
    await expect(said).toHaveCount(0);
    await picture(page, "supplier-sent", width, sent);
  });

  test(`an enquiry from the tour lost, then sent once, at ${String(width)}`, async ({ page }) => {
    await size(page, width);
    await page.addInitScript(() => { localStorage.setItem("vv-twin-coach-seen", "1"); });
    await page.route("**/twin/trades-hall/manifest.json", (route) => route.fulfill({ json: TWIN_FIXTURE_MANIFEST_EQUIRECT }));
    await page.route("**/twin/trades-hall/tiles/**", (route) => route.fulfill({ contentType: "image/png", body: Buffer.from(TWIN_FIXTURE_TILE_DATA_URI.slice(TWIN_FIXTURE_TILE_DATA_URI.indexOf(",") + 1), "base64") }));
    await page.route("**/twin/trades-hall/mesh/dollhouse.glb", (route) => route.fulfill({ contentType: "model/gltf-binary", body: glb() }));
    const keys = await losesTheFirst(page);
    await page.goto("/tour");
    await page.getByRole("button", { name: /enquire about hosting/iu }).click();
    await page.getByLabel(/^email/iu).fill("guest@example.test");
    await page.getByRole("spinbutton", { name: "Guests" }).fill("90");
    const send = page.getByRole("button", { name: "Send to the events team" });
    await send.click();
    const said = page.getByRole("alert");
    await expect(said).toContainText("send it again: unchanged, it goes to the team once.");
    await picture(page, "tour-lost", width, said);
    await send.click();
    await expect(page.getByRole("heading", { name: "Enquiry sent" })).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/u);
    expect(keys[1]).toBe(keys[0]);
  });

  test(`an enquiry from the prices lost, then sent once, at ${String(width)}`, async ({ page }) => {
    await size(page, width);
    await page.addInitScript(() => {
      Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
      Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: "e2e-user-admin", email: "admin@example.test", role: "admin", platformRole: "admin", venueId: null, name: "E2E Admin" }, writable: false });
    });
    const keys = await losesTheFirst(page);
    await page.goto("/pricing");
    await page.getByLabel("Your email").fill("venue@example.test");
    const send = page.getByRole("button", { name: "Send enquiry" });
    await send.click();
    const said = page.getByText("We could not confirm that this enquiry arrived. Send it again: unchanged, it goes once.");
    await expect(said).toBeVisible();
    await picture(page, "prices-lost", width, said);
    await send.click();
    await expect(page.getByText("Thank you. We will reply to venue@example.test.")).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });
}
