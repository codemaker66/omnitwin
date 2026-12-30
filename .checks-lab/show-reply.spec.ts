import { expect, test, type Page } from "@playwright/test";
import type { EnquiryReplies, SentEmail, SentEnquiryReply } from "@omnitwin/types";
import { ELAINE, FIONA, HAMISH, ISLA, LettersHouse } from "./support/letters-house.js";
import { unreadableText } from "./support/readability.js";

test.use({ deviceScaleFactor: 2, locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });

/** The moment as the owner is to see it: a window that holds the whole form, and put back as it was. */
async function show(page: Page, name: string, width: number, at: string | null, tall: number, block: "start" | "center" | "end" | "only" = "start", phone = 844): Promise<void> {
  if (width !== 390 && width !== 1440) return;
  const was = page.viewportSize();
  await page.setViewportSize({ width, height: width < 500 ? phone : tall });
  await page.waitForTimeout(600);
  const file = `${process.env["LAB_OUT"] ?? "test-results"}/${name}-${String(width)}.png`;
  if (at !== null && block === "only") {
    // A picture of a part taller than the window catches the hidden link of the page's head in its middle.
    await page.addStyleTag({ content: ".dashboard-layout-skip:not(:focus) { visibility: hidden !important; }" });
    await page.locator(at).first().screenshot({ path: file, animations: "disabled" });
    if (was !== null) await page.setViewportSize(was);
    return;
  }
  if (at !== null) await page.locator(at).first().evaluate((one, where) => { one.scrollIntoView({ block: where, behavior: "instant" }); }, block === "only" ? "start" : block);
  await page.waitForTimeout(500);
  await page.screenshot({ path: file });
  if (was !== null) await page.setViewportSize(was);
}

// Pictures of a reply sent from the Enquiries desk (T-1025), every state at phone and desktop size.
// Put beside the browser stories (packages/web/e2e/) to run; LAB_OUT names the folder. Every name is made up.
//
// Each state gives two pictures: the screen as the person has it, and the letter's section alone from top to bottom.
const OUT = process.env.LAB_OUT ?? "test-results";
const ARRIVES = { timeout: 20_000 };

const reply = (page: Page) => page.getByRole("region", { name: "Reply", exact: true });
const letter = (page: Page) => reply(page).getByLabel("Letter", { exact: true });
const send = (page: Page) => reply(page).getByRole("button", { name: /^Send (?:reply|it again|it all the same)$/u });
const said = (page: Page) => reply(page).getByRole("alert");

async function look(page: Page, name: string, width: number, part = ".enq-letter"): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity).map((one) => one.finished.catch(() => undefined))).then(() => undefined));
  await page.screenshot({ path: `${OUT}/${name}-${String(width)}.png` });
  await page.locator(part).first().screenshot({ path: `${OUT}/${name}-close-${String(width)}.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} at ${String(width)} is not wider than the screen`).toBeLessThanOrEqual(1);
  // The first screen's heading stands on a sheet drawn behind it, which this tree's helper does not see: it is measured where the helper does (T-1087, T-1116).
  if (part !== ".enq-summary") expect.soft(await unreadableText(page, part, `${name} at ${String(width)}`)).toEqual([]);
  const low = await page.locator(`${part} :is(button, a, input, textarea):visible`).evaluateAll((all) => all
    .map((one) => ({ words: one.textContent?.trim() ?? "", high: Math.round(one.getBoundingClientRect().height) })).filter(({ high }) => high < 44));
  if (low.length > 0) console.log(`SMALL ${name} at ${String(width)}: ${low.map(({ words, high }) => `${words} ${String(high)}`).join(", ")}`);
  // What the held height leaves over, or the letter pushes down (45rem at a desk, 49rem on a phone).
  const sheet = page.locator(".enq-letter__sheet");
  if (await sheet.count() > 0) {
    const [high, words] = await sheet.evaluate((one) => [one.getBoundingClientRect().height, one.querySelector(".enq-letter__words")?.getBoundingClientRect().height ?? 0]);
    console.log(`HEIGHT ${name} at ${String(width)}: sheet ${String(Math.round(high ?? 0))}, letter ${String(Math.round(words ?? 0))}`);
  }
}

async function desk(page: Page, house: LettersHouse, width: number): Promise<void> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
  await house.serve(page);
  await page.goto("/dashboard?view=enquiries");
  await expect(page.getByRole("button", { name: /^Fiona Baird,/u })).toBeVisible(ARRIVES);
}
async function opened(page: Page, house: LettersHouse, width: number): Promise<void> {
  await desk(page, house, width);
  await page.getByRole("button", { name: /^Fiona Baird,/u }).click();
  await expect(letter(page)).toBeVisible();
}

/** Fiona's letter on its way, which the venue in memory never leaves it. */
async function onItsWay(page: Page): Promise<void> {
  const email: SentEmail = { state: "going", sentAt: null, why: null, canSendAgain: false };
  let kept: SentEnquiryReply["reply"] | null = null;
  await page.route(`**/enquiries/${FIONA.id}/replies`, async (route) => {
    const seen = { replyIds: kept === null ? [] : [kept.id], firstResponseAt: null, proposalSentAt: null, status: "submitted" } as const;
    if (route.request().method() === "POST") {
      const { subject, body } = route.request().postDataJSON() as { readonly subject: string; readonly body: string };
      kept = { id: "00000000-0000-4000-8000-000000009999", enquiryId: FIONA.id, sentBy: ELAINE, to: "fiona@example.test", subject, body, writtenAt: "2026-09-24T14:00:00.000Z", email };
      await route.fulfill({ status: 201, json: { data: { reply: kept, replay: false, firstResponse: null, seen: { ...seen, replyIds: [kept.id] } } satisfies SentEnquiryReply } });
      return;
    }
    await route.fulfill({ json: { data: {
      enquiryId: FIONA.id, replies: kept === null ? [] : [kept], seen, sending: { refusal: null, to: "fiona@example.test", answersTo: "events@venue.test", testVenue: false },
    } satisfies EnquiryReplies } });
  });
}

for (const width of [390, 1440]) {
  test.describe(`at ${String(width)}`, () => {
    test("while it comes", async ({ page }) => {
      const house = new LettersHouse();
      await desk(page, house, width);
      house.hold("letters");
      house.hold("diary");
      await page.getByRole("button", { name: /^Fiona Baird,/u }).click();
      await expect(reply(page).getByText("Reading what they have been sent…")).toBeVisible();
      await look(page, "01-reading-what-they-have-been-sent", width);
      house.letGo("letters");
      await expect(reply(page).getByRole("button", { name: "Write it without the Diary" })).toBeVisible({ timeout: 8_000 });
      await look(page, "02-a-slow-diary", width);
      await reply(page).getByRole("button", { name: "Write it without the Diary" }).click();
      await expect(letter(page)).toBeVisible();
      await look(page, "03-written-without-the-diary", width);
      house.letGo("diary");
    });

    test("the letter, and a press", async ({ page }) => {
      const house = new LettersHouse();
      await opened(page, house, width);
      await look(page, "04-written", width);
await show(page, "reply-letter", width, ".enq-letter", 1180);
      await page.locator(".enq-panel .enq-quote").evaluate((one) => { one.scrollIntoView({ block: "start" }); });
      await look(page, "05-their-words-and-the-letter", width);
      await letter(page).fill(`${await letter(page).inputValue()}\n\nBring the band along when you come.`);
      await look(page, "06-her-own-words", width);
      await reply(page).getByLabel("Subject", { exact: true }).fill("");
      await send(page).click();
      await expect(said(page)).toHaveText("Give the letter a subject.");
      await look(page, "07-no-subject", width);
      await reply(page).getByRole("button", { name: "Put the letter back as it was written" }).click();
      await look(page, "08-put-back", width);
      house.hold("press");
      await send(page).click();
      await expect(reply(page).getByRole("button", { name: "Sending the reply…" })).toBeVisible();
      await look(page, "09-sending", width);
      house.letGo("press");
      await expect(reply(page).getByText(/^Sent to fiona@example\.test/u)).toBeVisible();
      await look(page, "10-gone", width);
      await page.locator(".enq-timeline").scrollIntoViewIfNeeded();
      await look(page, "11-in-the-timeline", width, ".enq-timeline");
      await reply(page).getByRole("button", { name: "Write another reply" }).click();
      await expect(letter(page)).toBeFocused();
      await look(page, "12-another", width);
    });

    test("when it does not go, or nobody can tell", async ({ page }) => {
      const house = new LettersHouse();
      house.emailService = "busy";
      await opened(page, house, width);
      await send(page).click();
      await expect(said(page)).toContainText("The letter did not go.");
      await look(page, "13-did-not-go", width);
await show(page, "reply-did-not-go", width, ".enq-letter", 1180);
      house.emailService = "never answers";
      await send(page).click();
      await expect(said(page)).toContainText("Nobody can tell whether the letter went");
      await look(page, "14-nobody-can-tell", width);
      house.dropsAtThePress = true;
      await send(page).click();
      await expect(said(page)).toContainText("No answer came");
      await look(page, "15-no-answer", width);
      await letter(page).fill(`${await letter(page).inputValue()}\n\nBring the band along when you come.`);
      await expect(said(page)).toContainText("before you changed it");
      await look(page, "16-changed-after-no-answer", width);
    });

    test("when the day or the enquiry has moved on", async ({ page }) => {
      const house = new LettersHouse();
      await opened(page, house, width);
      await house.clockSays(page, "2026-09-24T14:03:00.000Z");
      house.fails.add("diary");
      await send(page).click();
      await expect(said(page)).toContainText("The Diary could not be read just now");
      await look(page, "17-the-diary-cannot-be-read", width);
      house.fails.delete("diary");
      house.books("2027-05-14");
      await house.clockSays(page, "2026-09-24T14:06:00.000Z");
      await send(page).click();
      await expect(said(page)).toContainText("is booked now");
      await look(page, "18-booked-meanwhile", width);
      house.answers(ISLA, FIONA);
      await house.clockSays(page, "2026-09-24T14:07:00.000Z");
      await send(page).click();
      await expect(said(page)).toContainText("Isla Munro sent them a letter");
      await look(page, "19-a-colleague-meanwhile", width);
    });

    test("where nothing can go, or not to them", async ({ page }) => {
      const house = new LettersHouse();
      house.sending = { ...house.sending, testVenue: true };
      await opened(page, house, width);
      await look(page, "20-a-test-venue", width);
      await send(page).click();
      await expect(reply(page).getByText(/^Sent at 15:00 to the venue’s own address/u)).toBeVisible();
      await look(page, "21-gone-from-a-test-venue", width);
    });

    test("where email is not set up, or its letters cannot be read", async ({ page }) => {
      const house = new LettersHouse();
      house.sending = { ...house.sending, refusal: { code: "EMAIL_NOT_SET_UP", error: "Email is not set up to send from here yet, so a reply cannot be sent. Ask an administrator." } };
      await desk(page, house, width);
      await page.getByRole("button", { name: /^Fiona Baird,/u }).click();
      await expect(reply(page).getByText(/^Email is not set up/u)).toBeVisible();
      await look(page, "22-not-set-up", width);
      house.fails.add("letters");
      await page.reload();
      await page.getByRole("button", { name: /^Fiona Baird,/u }).click();
      await expect(reply(page).getByRole("button", { name: "Try again" })).toBeVisible(ARRIVES);
      await look(page, "23-not-read", width);
    });

    test("on its way", async ({ page }) => {
      const house = new LettersHouse();
      await desk(page, house, width);
      await onItsWay(page);
      await page.getByRole("button", { name: /^Fiona Baird,/u }).click();
      await expect(letter(page)).toBeVisible();
      await send(page).click();
      await expect(reply(page).getByText("The reply is on its way. This page says when it has gone.")).toBeVisible();
      await look(page, "24-on-its-way", width);
    });

    for (const [name, email] of [
      ["25-decided-and-told", { state: "sent", sentAt: "2026-09-24T13:12:00.000Z", why: null, canSendAgain: false }],
      ["26-decided-and-not-told", { state: "not_sent", sentAt: null, why: "service_busy", canSendAgain: true }],
      ["27-decided-and-nobody-can-tell", { state: "unknown", sentAt: null, why: null, canSendAgain: false }],
      ["28-decided-and-nobody-emailed", null],
    ] as const) {
      test(name, async ({ page }) => {
        const house = new LettersHouse();
        house.enquiries = [{ ...FIONA, state: "approved" }, HAMISH];
        house.decisionEmails.set(FIONA.id, email);
        await desk(page, house, width);
        await page.getByRole("button", { name: /^Fiona Baird,/u }).click();
        await expect(page.locator(".enq-told p").first()).toBeVisible();
        await look(page, name, width, ".enq-told");
      });
    }
  });
}

/** The alarm: Fiona was declined and may not know; Hamish waits for a first reply where he is named too. */
async function mayNotKnow(page: Page, both: boolean): Promise<void> {
  const fiona = { id: FIONA.id, arrivedAt: "2026-09-21T08:00:00.000Z", untold: true };
  const hamish = { id: HAMISH.id, arrivedAt: "2026-09-23T07:00:00.000Z" };
  await page.route(/\/enquiries\/reply-alarm/u, (route) => route.fulfill({ json: { data: {
    thresholdHours: 24, asOf: "2026-09-24T14:00:00.000Z", overdue: both ? 2 : 1, untold: 1, longest: both ? hamish : fiona, enquiries: both ? [hamish, fiona] : [fiona], nextDueAt: null,
  } } }));
}

for (const width of [390, 1440]) {
  test.describe(`who may not know, at ${String(width)}`, () => {
    for (const both of [false, true]) {
      test(both ? "beside one that waits for a reply" : "named above the list and marked in it, and rung", async ({ page }) => {
        const house = new LettersHouse();
        house.enquiries = [{ ...FIONA, state: "rejected" }, HAMISH];
        house.decisionEmails.set(FIONA.id, { state: "not_sent", sentAt: null, why: "service_busy", canSendAgain: true });
        await mayNotKnow(page, both);
        await desk(page, house, width);
        await mayNotKnow(page, both);
        await page.reload();
        await expect(page.getByTestId("untold-alarm")).toBeVisible(ARRIVES);
        await look(page, both ? "33-may-not-know-and-waits" : "32-may-not-know", width, ".enq-summary");
        await page.getByTestId("untold-mark").first().scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${OUT}/${both ? "33" : "32"}-the-mark-${String(width)}.png` });
        if (both) return;
        await page.route(`**/enquiries/${FIONA.id}/first-response`, (route) => route.fulfill({ json: { data: {
          enquiryId: FIONA.id, changed: true, firstResponse: { at: "2026-09-24T14:00:00.000Z", byUserId: ELAINE.id, channel: "phone", recordedAt: "2026-09-24T14:00:00.000Z" },
        } } }));
        await page.getByTestId("untold-alarm").getByRole("button").click();
        await expect(page.locator(".enq-told").getByRole("button", { name: "I rang them" })).toBeVisible(ARRIVES);
        await look(page, "34-send-it-again-or-ring", width, ".enq-told");
        await page.locator(".enq-told").getByRole("button", { name: "I rang them" }).click();
        await page.waitForTimeout(1_500);
        await look(page, "35-rang", width, ".enq-told");
      });
    }

    test("a letter that failed after its sender had gone on", async ({ page }) => {
      const house = new LettersHouse();
      await desk(page, house, width);
      let kept: SentEnquiryReply["reply"] | null = null;
      let failed = false;
      await page.route(`**/enquiries/${FIONA.id}/replies`, async (route) => {
        const email: SentEmail = failed ? { state: "not_sent", sentAt: null, why: "service_busy", canSendAgain: true } : { state: "going", sentAt: null, why: null, canSendAgain: false };
        const seen = { replyIds: kept === null || failed ? [] : [kept.id], firstResponseAt: null, proposalSentAt: null, status: "submitted" } as const;
        if (route.request().method() === "POST") {
          const { subject, body } = route.request().postDataJSON() as { readonly subject: string; readonly body: string };
          kept = { id: "00000000-0000-4000-8000-000000009999", enquiryId: FIONA.id, sentBy: ELAINE, to: "fiona@example.test", subject, body, writtenAt: "2026-09-24T14:00:00.000Z", email };
          await route.fulfill({ status: 201, json: { data: { reply: kept, replay: false, firstResponse: null, seen: { ...seen, replyIds: [kept.id] } } satisfies SentEnquiryReply } });
          return;
        }
        await route.fulfill({ json: { data: {
          enquiryId: FIONA.id, replies: kept === null ? [] : [{ ...kept, email }], seen, sending: { refusal: null, to: "fiona@example.test", answersTo: "events@venue.test", testVenue: false },
        } satisfies EnquiryReplies } });
      });
      await page.getByRole("button", { name: /^Fiona Baird,/u }).click();
      await expect(letter(page)).toBeVisible();
      await send(page).click();
      await expect(reply(page).getByText("The reply is on its way. This page says when it has gone.")).toBeVisible();
      failed = true;
      await page.getByRole("button", { name: /^Hamish Orr,/u }).first().click({ timeout: 2_000 }).catch(async () => { await page.keyboard.press("Escape"); });
      const notice = page.getByText(/reply to Fiona Baird/u).first();
      await expect(notice).toBeVisible({ timeout: 25_000 });
      await page.screenshot({ path: `${OUT}/36-failed-later-${String(width)}.png` });
    });
  });
}

test("the narrowest phone, and a high-contrast theme", async ({ page }) => {
  await opened(page, new LettersHouse(), 320);
  await look(page, "30-narrowest", 320);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ forcedColors: "active" });
  await look(page, "31-high-contrast", 1440);
});
