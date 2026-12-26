import { expect, test, type Page } from "@playwright/test";
import { buildBridge, isOpen, PLAN, studioOver } from "./support/studio-bridge.js";

// ---------------------------------------------------------------------------
// E2E: a plan in Trades Hall Studio, kept by the bridge (T-1044).
//
// The bridge's own cases run in Node, over made-up pages. These say that the
// one file a release builds does the same in a real browser: with its real
// storage, its real tabs, and a connection that really goes.
// ---------------------------------------------------------------------------

let bridge = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  bridge = await buildBridge();
});

const says = (page: Page): Promise<string> => page.evaluate(() => window.studio.says());
const firstAt = (page: Page): Promise<number> => page.evaluate(() => window.studio.firstAt());
/** Whether this device holds anything of the plan, by the plan's own id. */
const isKept = (page: Page): Promise<boolean> => page.evaluate((id) => Object.entries(localStorage).some((entry) => entry.join(" ").includes(id)), PLAN);

test("a move is saved, and with no connection the plan opens again from this device and saves later", async ({ context, baseURL }) => {
  const platform = await studioOver(context, bridge, baseURL ?? "", { owner: "anna", person: "anna" });
  const page = await platform.open();
  expect(await page.evaluate(() => [window.studio.kind, window.studio.pieces()])).toEqual(["plan", 2]);

  await page.evaluate(() => { window.studio.move(3); });
  await expect.poll(() => platform.stored()).toEqual([2, 3]);
  await expect.poll(() => says(page)).toBe("Saved");
  expect(await isKept(page)).toBe(true);

  await platform.connection(false);
  await page.reload();
  await isOpen(page);
  expect(await firstAt(page)).toBe(3);
  await page.evaluate(() => { window.studio.move(4); });
  await expect.poll(() => says(page)).toBe("Offline: kept on this device");
  expect(platform.stored()).toEqual([2, 3]);

  await platform.connection(true);
  await expect.poll(() => platform.stored(), { timeout: 15_000 }).toEqual([3, 4]);
  await expect.poll(() => says(page)).toBe("Saved");
});

test("two tabs of one plan hold the same room, and one of them saves it", async ({ context, baseURL }) => {
  const platform = await studioOver(context, bridge, baseURL ?? "", { owner: "anna", person: "anna" });
  const one = await platform.open();
  const two = await platform.open();
  await two.evaluate(() => { window.studio.move(6); });
  await expect.poll(() => platform.stored(), { timeout: 15_000 }).toEqual([2, 6]);
  // The device holds the move for both tabs. That the other one is told of it is what draws it there, and a browser may take a moment to say so.
  await expect.poll(() => one.evaluate(() => window.studio.told)).toEqual(["room"]);
  expect(await firstAt(one)).toBe(6);
  expect(await two.evaluate(() => window.studio.told)).toEqual([]);
  await expect.poll(() => says(two)).toBe("Saved");
  expect(platform.saves()).toBe(1);
});

test("a choice made in the tab that does not save is carried out by the one that does", async ({ context, baseURL }) => {
  const platform = await studioOver(context, bridge, baseURL ?? "", { owner: "anna", person: "anna" });
  const one = await platform.open();
  const two = await platform.open(one);
  platform.colleague();
  await two.evaluate(() => { window.studio.move(6); });
  for (const tab of [one, two]) await expect.poll(() => tab.evaluate(() => window.studio.offers()), { timeout: 15_000 }).toEqual(["mine", "theirs"]);
  await two.evaluate(() => window.studio.choose("mine"));
  await expect.poll(() => platform.stored(), { timeout: 15_000 }).toEqual([3, 6]);
  for (const tab of [one, two]) await expect.poll(() => says(tab)).toBe("Saved");
});

test("a plan is sent once although the first answer is lost, is looked at while the venue has it, and is changed again once it is withdrawn", async ({ context, baseURL }) => {
  const platform = await studioOver(context, bridge, baseURL ?? "", { owner: "anna", person: "anna", sendRoute: "open" });
  const page = await platform.open();
  const lookedAt = (): Promise<string | null> => page.evaluate(() => window.studio.lookedAt());
  const form = (): Promise<string> => page.evaluate(() => {
    const { form: shown } = window.studio.sending();
    return shown === null ? "no form" : [shown.title, shown.working].join(" | ");
  });

  // The press comes before the change is saved: that goes first, and the plan follows by itself.
  await page.evaluate(() => {
    window.studio.move(3);
    window.studio.opensForm();
  });
  await expect.poll(form).toBe("Send this plan to The venue? | ");
  platform.answersToASend(false);
  await page.evaluate(() => { window.studio.sendsIt(window.studio.sending().form?.name?.value ?? ""); });
  await expect.poll(form, { timeout: 15_000 }).toBe("Sending to The venue | No answer yet. The plan may have gone. Checking again.");
  expect(platform.stored()).toEqual([2, 3]);
  platform.answersToASend(true);
  await expect.poll(form, { timeout: 15_000 }).toMatch(/^Sent to The venue at [0-9]{2}:[0-9]{2} \| $/u);
  // However often it was asked for, the venue has the plan as it was on the screen, and was told once.
  expect(platform.sent()).toEqual({ asked: expect.any(Number) as number, kept: 1, messages: 1, firstAt: 3 });
  expect(platform.sent().asked).toBeGreaterThan(1);
  expect([await says(page), await lookedAt()]).toEqual(["View only: sent to the venue", "sent"]);

  await page.evaluate(() => window.studio.choose("withdraw"));
  await expect.poll(() => page.evaluate(() => window.studio.offers())).toEqual(["reload"]);
  const again = page.waitForEvent("load");
  await page.evaluate(() => { void window.studio.choose("reload"); });
  await again;
  await isOpen(page);
  expect([await says(page), await lookedAt(), await firstAt(page)]).toEqual(["Saved", null, 3]);
  await page.evaluate(() => { window.studio.move(4); });
  await expect.poll(() => platform.stored()).toEqual([3, 4]);
});

test("somebody else's plan is not opened, and nothing of it is given to the page", async ({ context, baseURL }) => {
  const platform = await studioOver(context, bridge, baseURL ?? "", { owner: "anna", person: "ben" });
  const page = await platform.open();
  expect(await page.evaluate(() => [window.studio.kind, window.studio.code, window.studio.hasPlan])).toEqual(["no-access", "not-yours", false]);
  expect(await isKept(page)).toBe(false);
});
