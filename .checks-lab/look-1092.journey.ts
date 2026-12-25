import { mkdirSync } from "node:fs";
import { devices, expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { asMemberOfStaff, journeyStack, signIn } from "./support/stack.js";

// T-1092 on the whole product (throwaway, not part of the change): real layouts, sent, rejected and approved through the real API, and their sheets
// opened by the hallkeeper on a desk and on a phone.
const OUT = process.env["LOOKS"] ?? "looks";
mkdirSync(OUT, { recursive: true });
const say = (line: string): void => { process.stdout.write(`\nLOOK ${line}\n`); };
const QUESTION = "**/review/available-transitions";
const phone = devices["Pixel 7"];

async function layout(api: APIRequestContext, venueId: string, roomId: string, name: string): Promise<string> {
  const made = await api.post("/configurations", { data: { venueId, spaceId: roomId, name, layoutStyle: "dinner-rounds", guestCount: 80, visibility: "staff" } });
  expect(made.status(), await made.text()).toBe(201);
  return ((await made.json()) as { data: { id: string } }).data.id;
}
async function moved(api: APIRequestContext, id: string, ...steps: readonly string[]): Promise<void> {
  for (const step of steps) {
    const done = await api.post(`/configurations/${id}/review/${step}`, { data: step === "reject" ? { note: "The stage blocks the fire door." } : {} });
    expect(done.status(), `${step}: ${await done.text()}`).toBe(200);
  }
}
const band = (page: Page) => page.locator(".hkf-approval-band");
const back = (page: Page) => page.evaluate(() => { window.dispatchEvent(new Event("online")); });

for (const [size, options] of [["desk", { viewport: { width: 1440, height: 900 } }], ["phone", { viewport: phone.viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }]] as const) {
  test(`the sheet says where its layout really stands, on a ${size}`, async ({ browser }) => {
    const { people, today, venue } = await journeyStack();
    const manager = await asMemberOfStaff(people.manager);
    const room = today.confirmed.roomId;
    const context = await browser.newContext({ ...options, timezoneId: "Europe/London", serviceWorkers: "block" });
    await signIn(context, people.hallkeeper);
    const page = await context.newPage();
    const shot = async (name: string): Promise<void> => {
      await page.screenshot({ path: `${OUT}/whole-${size}-${name}.png` });
      say(`${size} ${name}: ${JSON.stringify(await band(page).allInnerTexts())}; stamp ${JSON.stringify(await page.locator(".hkf-approval-stamp").allInnerTexts())}`);
    };

    // Not sent yet, and answered by the real API.
    const draft = await layout(manager, venue.id, room, `Look draft ${size}`);
    await page.goto(`/hallkeeper/${draft}`);
    await expect(band(page)).toContainText("Draft"); await shot("1-draft");

    // Sent, taken up and rejected.
    const rejected = await layout(manager, venue.id, room, `Look rejected ${size}`);
    await moved(manager, rejected, "submit", "start-review", "reject");
    await page.goto(`/hallkeeper/${rejected}`);
    await expect(band(page)).toHaveAttribute("role", "alert"); await expect(band(page)).toContainText("Do not prepare the room from this sheet."); await shot("2-rejected");

    // The same sheet, its question cut off; then the line is back.
    await page.route(QUESTION, (route) => route.abort());
    await page.reload();
    await expect(band(page)).toContainText("Approval not known"); await shot("3-question-cut");
    await page.unroute(QUESTION); await back(page);
    await expect(band(page)).toContainText("Do not prepare the room from this sheet."); await shot("4-line-back");

    // Approved while the sheet stands open with its question cut off.
    const approved = await layout(manager, venue.id, room, `Look approved ${size}`);
    await moved(manager, approved, "submit", "start-review");
    await page.route(QUESTION, (route) => route.abort());
    await page.goto(`/hallkeeper/${approved}`);
    await expect(band(page)).toContainText("Approval not known");
    await moved(manager, approved, "approve");
    await page.unroute(QUESTION); await back(page);
    // The answer's own band, and beside it the mark of the check that every open sheet asks every two minutes: on the screen, and on paper.
    await expect(band(page).filter({ hasText: "Not the approved sheet" }).first()).toBeVisible(); await page.waitForTimeout(1_500); await shot("5-approved-meanwhile");
    const said = await page.getByText("Not the approved sheet", { exact: true }).all();
    const seen = (await Promise.all(said.map((one) => one.isVisible()))).filter(Boolean).length;
    say(`${size} says so ${String(said.length)} times, ${String(seen)} of them on the screen`);
    await page.reload();
    await expect(page.locator(".hkf-approval-stamp")).toContainText("Approved v"); await expect(band(page)).toHaveCount(0); await shot("6-loaded-again");
    // An approved sheet keeps its stamp when the question fails.
    await page.route(QUESTION, (route) => route.abort());
    await page.reload();
    await expect(page.locator(".hkf-approval-stamp")).toContainText("Approved v"); await page.waitForTimeout(6_000); await expect(band(page)).toHaveCount(0);
    await context.close(); await manager.dispose();
  });
}

test("whoever may open a sheet may ask where its layout stands", async () => {
  const { people, today, venue } = await journeyStack();
  const manager = await asMemberOfStaff(people.manager);
  const layouts = { "the manager's": await layout(manager, venue.id, today.confirmed.roomId, "Look access") };
  const guest = await asMemberOfStaff(people.client);
  Object.assign(layouts, { "the client's own": await layout(guest, venue.id, today.confirmed.roomId, "Look access, a client's") });
  for (const [whose, id] of Object.entries(layouts)) for (const [who, person] of Object.entries(people)) {
    const api = await asMemberOfStaff(person);
    const [sheet, question] = [await api.get(`/hallkeeper/${id}/v2`), await api.get(`/configurations/${id}/review/available-transitions`)];
    say(`${whose} layout, asked by ${who}: sheet ${String(sheet.status())}, question ${String(question.status())}`);
    expect(question.status() === 200, `${who} on ${whose} layout`).toBe(sheet.status() === 200);
    await api.dispose();
  }
  await manager.dispose(); await guest.dispose();
});
