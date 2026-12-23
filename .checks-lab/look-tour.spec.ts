import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { TWIN_FIXTURE_MANIFEST_EQUIRECT, TWIN_FIXTURE_TILE_DATA_URI } from "../src/twin/__fixtures__/twin-fixture.js";

// Pictures of the tour's enquiry form (T-1005), every answer stood in for. Nothing is sent anywhere, and the guest is made up.
const OUT = process.env.LAB_OUT ?? "test-results";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const YES = { enquiryId: "00000000-0000-4000-8000-000000000001", message: "ok" };
const NO = { error: "Too many requests — please slow down.", code: "RATE_LIMITED", details: { limit: "network", max: 60, retryAfterSeconds: 2400 } };
interface Post { readonly guests: unknown; readonly answer: (status: number, body: unknown) => Promise<void>; readonly lose: () => Promise<void> }

function glb(): Buffer {
  const json = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{}] }));
  const chunk = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + chunk.length, 8); head.writeUInt32LE(chunk.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, chunk]);
}
async function open(page: Page, width: number): Promise<Post[]> {
  const posts: Post[] = [];
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await page.addInitScript(() => { localStorage.setItem("vv-twin-coach-seen", "1"); });
  await page.clock.install();
  await page.route("**/twin/trades-hall/manifest.json", (route) => route.fulfill({ json: TWIN_FIXTURE_MANIFEST_EQUIRECT }));
  await page.route("**/twin/trades-hall/tiles/**", (route) => route.fulfill({ contentType: "image/png", body: Buffer.from(TWIN_FIXTURE_TILE_DATA_URI.slice(TWIN_FIXTURE_TILE_DATA_URI.indexOf(",") + 1), "base64") }));
  await page.route("**/twin/trades-hall/mesh/dollhouse.glb", (route) => route.fulfill({ contentType: "model/gltf-binary", body: glb() }));
  await page.route("**/public/enquiries", async (route: Route) => {
    if (route.request().method() === "OPTIONS") { await route.fulfill({ status: 204, headers: CORS }); return; }
    const body = route.request().postDataJSON() as { readonly guestCount?: unknown };
    posts.push({ guests: body.guestCount, answer: (status, json) => route.fulfill({ status, headers: CORS, json }), lose: () => route.abort("connectionreset") });
  });
  await page.goto("/tour");
  await enquire(page).click();
  await expect(page.getByTestId("twin-enquiry-form")).toBeVisible();
  return posts;
}
const enquire = (page: Page) => page.getByRole("button", { name: /enquire about hosting/iu });
const guests = (page: Page) => page.getByRole("spinbutton", { name: "Guests" });
const close = (page: Page) => page.getByRole("button", { name: "Close" });
async function send(page: Page, posts: Post[], count: string): Promise<Post> {
  const before = posts.length;
  await page.getByLabel(/^email/iu).fill("guest@example.test");
  await guests(page).fill(count);
  await page.getByRole("button", { name: "Send to the events team" }).click();
  await expect.poll(() => posts.length).toBe(before + 1);
  return posts[before] ?? expect.fail("nothing was sent");
}
async function wait35(page: Page): Promise<void> {
  await page.clock.fastForward(35_000);
  await expect(page.getByRole("alert")).toContainText("not heard back");
}
async function picture(page: Page, name: string, width: number, said?: Locator): Promise<void> {
  await page.clock.runFor(600);
  if (said !== undefined) {
    await expect(said).toBeInViewport({ ratio: 1 });
    expect(await said.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), "the words are not cut").toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "nothing runs off the side").toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${OUT}/tour-${name}-${String(width)}.png` });
}
for (const width of [320, 390, 1440]) {
  test(`the form while it waits, when nobody can tell, and once it is sent, at ${String(width)}`, async ({ page }) => {
    const posts = await open(page, width);
    await picture(page, "1-empty", width);
    const first = await send(page, posts, "120");
    await expect(page.getByRole("button", { name: /sending/iu })).toBeVisible();
    await picture(page, "2-on-its-way", width);
    await wait35(page);
    await picture(page, "3-nobody-can-tell", width, page.getByRole("alert"));
    await first.answer(201, YES);
    await expect(page.getByRole("heading", { name: "Enquiry sent" })).toBeVisible();
    await picture(page, "4-sent-after-all", width, page.getByRole("heading", { name: "Enquiry sent" }));
  });
  test(`a refusal beside an earlier one nobody has heard of, and at the next opening, at ${String(width)}`, async ({ page }) => {
    const posts = await open(page, width);
    await send(page, posts, "120");
    await wait35(page);
    const second = await send(page, posts, "140");
    await second.answer(429, NO);
    await expect(page.getByRole("alert")).toContainText("An earlier one you sent may have arrived.");
    await picture(page, "5-refused-the-earlier-one-may-have-arrived", width, page.getByRole("alert"));
    const third = await send(page, posts, "150");
    await wait35(page);
    await close(page).click();
    await third.answer(429, NO);
    await page.clock.runFor(200);
    await enquire(page).click();
    await expect(guests(page)).toHaveValue("150");
    await picture(page, "6-refused-said-at-the-next-opening", width, page.locator("#vv-twin-enq-refused-before"));
  });
  test(`an arrival said at the next opening, and a connection lost after a later one arrived, at ${String(width)}`, async ({ page }) => {
    const posts = await open(page, width);
    const first = await send(page, posts, "120");
    await wait35(page);
    await close(page).click();
    await first.answer(201, YES);
    await page.clock.runFor(200);
    await enquire(page).click();
    await expect(guests(page)).toHaveValue("");
    await picture(page, "7-arrived-said-at-the-next-opening", width, page.locator("#vv-twin-enq-arrived-before"));
    const second = await send(page, posts, "130");
    await wait35(page);
    const third = await send(page, posts, "140");
    await third.answer(201, YES);
    await expect(page.getByRole("heading", { name: "Enquiry sent" })).toBeVisible();
    await page.getByRole("button", { name: "Back to the walkthrough" }).click();
    await second.lose();
    await page.clock.runFor(200);
    await enquire(page).click();
    const fourth = await send(page, posts, "20");
    await fourth.answer(429, NO);
    await expect(page.getByRole("alert")).toContainText("not sent");
    await expect(page.getByRole("alert")).not.toContainText("may have arrived");
    await picture(page, "8-refused-and-nothing-said-of-an-earlier-one", width, page.getByRole("alert"));
  });
}
