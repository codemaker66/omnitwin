import { expect, test, type Page } from "@playwright/test";
import {
  ProposalBillToSchema, ProposalInvoicesSchema, ProposalPaymentsSchema, invoicesFor, workedOut,
  type InvoiceFor, type InvoiceFrom, type MoneyOnRecord, type NoPaper, type ProposalBillTo, type WorkedOut,
} from "@omnitwin/types";
import { CONFERENCE, NOT_REGISTERED, WEDDING, WHOLE, came, quoteOf } from "../src/test/invoices.js";
import { unreadableText } from "./support/readability.js";

// Pictures of the invoices of an accepted proposal, worked out and not issued, on the Proposals desk. "1:" at 320, 390, 768 and 1440 px: closed; the
// three papers of the wedding; the last of the conference; one that is paid, and one in part; no agreed payments, without its day, with one that has
// passed and with its day; each refusal that can be met; the event off, with money held and without; no bank details; a test venue; not registered for
// VAT; not to be read again; something changed since; copied, and copied where the browser refuses; the keyboard's way in and out. "2:" in print,
// on A4: 1, 25 and 60 lines, long words, an address of eight lines, a test, no bank details. Put beside the browser stories (packages/web/e2e/) to
// run; LAB_OUT names the folder. Every answer is worked out by the shared function and goes through the shared schemas; everybody is made up.
test.use({ channel: "chromium", locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });
// The first page of a cold server takes longer than the usual half minute allows.
test.describe.configure({ timeout: 240_000 });
const OUT = process.env.LAB_OUT ?? "test-results";
const API = "http://localhost:3001";
const id = (n: number): string => `00000000-0000-4000-8000-${String(980_000 + n).padStart(12, "0")}`;
const [VENUE, ME, PROPOSAL] = [id(1), id(91), id(51)];
const NOW = "2027-03-03T14:30:00.000Z";

const GIVEN: ProposalBillTo = {
  name: "Anna Example and Tom Example", address: "2 Sample Road\nExampletown\nEX2 2BB", reference: null, revision: 1, givenBy: "client", updatedAt: "2027-03-03T10:00:00.000Z",
  acceptedName: "Anna Example", asks: true, updatedBy: null, clearedAt: null, known: null, mayChange: true,
};
/** What the next reading of a paper meets; the last goes on. */
type Read = WorkedOut | NoPaper | "lost" | "waits";
interface House {
  readonly from: InvoiceFrom;
  readonly money?: Partial<MoneyOnRecord>;
  readonly role?: "admin" | "manager" | "sales";
  /** In place of what is worked out of `from`. */
  readonly reads?: readonly Read[];
  /** What the next question is answered with, for a case that changes it while the paper stands open. */
  readonly stands?: { now: Read };
  readonly rows?: readonly InvoiceFor[];
}

const answer = (from: InvoiceFrom, over: Partial<InvoiceFrom> = {}, money: Partial<MoneyOnRecord> = {}): WorkedOut | NoPaper => workedOut({ ...from, ...over }, { back: [], twice: [], ...money });

async function open(page: Page, house: House, width: number): Promise<void> {
  const { from, role = "manager" } = house, { accepted } = from;
  const title = accepted?.title ?? "A proposal", day = from.event.day;
  let reads = 0;
  await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(({ venueId, me, as }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: { id: me, email: "sam@look.example.test", role: as, platformRole: "none", venueId, name: "Sam Example" }, writable: false });
  }, { venueId: VENUE, me: ME, as: role });
  const quote = accepted?.quote ?? null;
  const venue = { id: VENUE, name: "The Example Rooms", slug: "example-rooms", address: "1 Example Street", logoUrl: null, brandColour: null, timezone: "Europe/London", spaces: [] };
  const row = {
    id: PROPOSAL, venueId: VENUE, opportunityId: null, enquiryId: null, configurationId: null, title, status: "accepted", currentVersion: 2, shareCode: null, sentAt: "2027-02-20T10:00:00.000Z",
    createdBy: ME, createdAt: "2027-02-19T10:00:00.000Z", updatedAt: "2027-03-02T10:00:00.000Z", deletedAt: null, dealTitle: null, clientName: "Anna Example", eventDate: day, guestCount: 110, eventType: "wedding",
    latestTotalMinor: quote?.totalMinor ?? null, latestCurrency: "GBP", linkOpenedAt: null, sentVersion: 2, lastSentAt: "2027-02-20T10:00:00.000Z", hasLink: true, linkOpen: true, latestVatUnstated: null, deposit: null, agreement: null,
  };
  await page.route(`${API}/**`, async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const data = (value: unknown): Promise<void> => route.fulfill({ json: { data: value } });
    if (pathname === `/proposals/${PROPOSAL}/invoices`) {
      const all = house.reads ?? [], meets = house.stands?.now ?? all[Math.min(reads, all.length - 1)] ?? answer(from, { part: Number(searchParams.get("part") ?? "1"), dueOn: searchParams.get("dueOn") }, house.money);
      reads += 1;
      if (meets === "waits") return;
      if (meets === "lost") return route.abort("connectionreset");
      return data(ProposalInvoicesSchema.parse({ numbers: "not_started", startedOn: null, invoices: [], next: meets }));
    }
    if (pathname === `/proposals/${PROPOSAL}/bill-to`) return data(ProposalBillToSchema.parse(from.billTo === null ? { ...GIVEN, name: null, address: null, revision: 0, givenBy: null, updatedAt: null } : { ...GIVEN, ...from.billTo }));
    if (pathname === `/proposals/${PROPOSAL}`) return data(row);
    if (pathname === "/proposals/desk") return route.fulfill({ json: { data: [row], meta: { total: 1, limit: 50, offset: 0 }, statusCounts: { accepted: 1 }, depositsToCome: 0, agreementsUnsigned: 0 } });
    if (pathname === `/proposals/${PROPOSAL}/history`) return data([{ id: id(72), proposalId: PROPOSAL, fromStatus: "sent", toStatus: "accepted", changedBy: null, changedByName: null, note: null, createdAt: "2027-03-03T10:00:00.000Z" }]);
    if (pathname === `/proposals/${PROPOSAL}/versions/latest`) {
      return data({
        id: id(71), proposalId: PROPOSAL, version: 2, sourceHash: "a".repeat(64), createdBy: ME, createdAt: "2027-02-19T10:00:00.000Z",
        payload: { schemaVersion: "venviewer.proposal-version.v1", title, clientMessage: null, configurationId: null, layoutRevision: null, capacityNote: null, quote },
      });
    }
    if (pathname === `/proposals/${PROPOSAL}/deposit`) return data({ availability: "off", requests: [] });
    if (pathname === `/proposals/${PROPOSAL}/payments`) {
      return data(ProposalPaymentsSchema.parse({
        today: NOW.slice(0, 10), open: true, acceptedTotalMinor: quote?.totalMinor ?? null, currency: "GBP", receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [],
        invoices: house.rows ?? invoicesFor({ quote, schedule: accepted?.schedule }),
      }));
    }
    if (pathname === `/venues/${VENUE}/spaces` || pathname === `/venues/${VENUE}/pricing` || pathname === `/venues/${VENUE}/proposal-templates`) return data([]);
    if (pathname === "/venues") return data([venue]);
    if (pathname === `/venues/${VENUE}`) return data(venue);
    if (pathname === "/ai/status") return data({ configured: false, provider: null, model: null, disabledReason: "None." });
    if (pathname === "/notifications/unread-count") return data({ unread: 0 });
    if (pathname.startsWith("/notifications") || pathname.endsWith("/comments")) return data([]);
    return route.fulfill({ status: 404, json: { error: `Not mocked: ${pathname}`, code: "NOT_FOUND" } });
  });
  await page.goto(`/dashboard?view=proposals&proposal=${PROPOSAL}`);
  await expect(page.getByTestId(PART)).toBeVisible({ timeout: 90_000 });
}

const PART = "invoices";
const paper = (page: Page) => page.getByTestId("invoice-open").getByTestId("invoice-paper");
async function see(page: Page, name = "Deposit"): Promise<void> {
  // The list has only just come: a press within half a second of it is taken for the second tap of one finger.
  await page.waitForTimeout(700);
  await page.getByRole("button", { name: `See the paper: ${name}` }).click();
  await expect(page.getByTestId("invoice-open").getByText("Working out this invoice…")).toHaveCount(0);
  await expect(page.getByTestId("invoice-open").getByRole("heading", { level: 4 })).toBeFocused();
  // A press within half a second of something moving is taken for the second tap of one finger.
  await page.waitForTimeout(700);
}

/** The section as a person has it, and what is too faint, too small to press, or wider than the page. */
async function look(page: Page, name: string, width: number): Promise<void> {
  const at = `${name} at ${String(width)}`, section = page.getByTestId(PART);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/gb-nextinv-${name}-${String(width)}.png` });
  await section.screenshot({ path: `${OUT}/gb-nextinv-${name}-${String(width)}-part.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${at}: nothing runs off the side`).toBeLessThanOrEqual(1);
  expect.soft(await unreadableText(page, `[data-testid=${PART}]`, at)).toEqual([]);
  // No figure runs over the edge of the sheet, and none is broken over two lines.
  const figures = await section.locator(".inv-paper__figure:visible").evaluateAll((all) => all.map((one) => {
    const sheet = one.closest(".inv-paper")?.getBoundingClientRect(), box = one.getBoundingClientRect(), range = document.createRange();
    range.selectNodeContents(one);
    return { text: one.textContent ?? "", over: sheet === undefined || box.right > sheet.right + 0.5 || box.left < sheet.left - 0.5, lines: one.tagName === "TD" ? [...range.getClientRects()].map((line) => line.bottom).sort((a, b) => a - b).filter((bottom, index, all) => index === 0 || bottom - (all[index - 1] ?? 0) > 8).length : 1 };
  }).filter(({ over, lines }) => over || lines > 1));
  expect.soft(figures, `${at}: each figure whole, and on the sheet`).toEqual([]);
  // A table is a table, or each figure has its name beside it.
  const table = section.locator(".inv-paper table");
  if (await table.count() > 0) {
    const [asTable, named] = await table.first().evaluate((one) => [getComputedStyle(one).display === "table", [...one.querySelectorAll(".inv-paper__name")].every((name) => name.getClientRects().length > 0)]);
    expect.soft(asTable !== named, `${at}: columns with headings, or names beside the figures`).toBe(true);
    if (width <= 390) expect.soft(named, `${at}: blocks on a phone`).toBe(true);
    if (width >= 768) expect.soft(asTable, `${at}: a table`).toBe(true);
  }
  const small = await section.locator("button:visible, input:visible").evaluateAll((all) => all.map((one) => ({ what: (one.textContent ?? one.id).slice(0, 40), height: Math.round(one.getBoundingClientRect().height), type: one instanceof HTMLInputElement ? Number.parseFloat(getComputedStyle(one).fontSize) : 16 }))
    .filter((one) => one.height < 44 || one.type < 16));
  if (width < 1_024) expect.soft(small, `${at}: a finger's size, and fields that do not zoom`).toEqual([]);
}

const MISSING = { ...WEDDING.venue, legalName: null, billingAddress: null, vat: null };
const off = { event: { day: WEDDING.event.day, goingAhead: false } };
const PAPERS: readonly (readonly [name: string, house: House, row?: string])[] = [
  ["wedding-1", { from: WEDDING }], ["wedding-2", { from: WEDDING }, "Second payment"], ["wedding-3", { from: WEDDING }, "Balance"],
  ["conference-2", { from: CONFERENCE }, "Balance"], ["paid", { from: { ...WEDDING, happened: [came(322_245)] } }], ["paid-in-part", { from: { ...WEDDING, happened: [came(100_000)] } }],
  ["went-back", { from: WEDDING, money: { back: [{ on: "2027-03-02", amountMinor: 10_000, reported: true }], twice: [50_000] } }],
  ["more-than-the-booking", { from: { ...WEDDING, happened: [came(1_288_980, "2027-03-01"), came(100_000, "2027-03-02")] } }, "Balance"],
  ["off-with-money", { from: { ...WEDDING, ...off, happened: [came(279_500)] } }], ["not-registered", { from: NOT_REGISTERED }],
  ["no-bank-details", { from: { ...WEDDING, payTo: null } }], ["no-bank-details-admin", { from: { ...WEDDING, payTo: null }, role: "admin" }], ["test-venue", { from: { ...WEDDING, test: true, payTo: null } }],
];
/** Said by the sums once they know it; the page has its way out already. */
const SEVERAL: NoPaper = {
  refusal: "SEVERAL_PAYMENTS", details: { on: "2027-03-03", amountMinor: 150_000 },
  error: "£1,500.00 was given back on 3 March, but by then less than that was left of the payments on record that it could be of. If a payment is missing, write it down. If not, say which payment it was. If it was of more than one, take that record back and write down how much of each payment went back.",
};
const REFUSED: readonly (readonly [name: string, house: House])[] = [
  ["details-missing", { from: { ...WEDDING, venue: MISSING }, role: "sales" }], ["details-missing-manager", { from: { ...WEDDING, venue: MISSING } }], ["bill-to-missing", { from: { ...WEDDING, billTo: null } }],
  ["which-payment", { from: { ...WEDDING, happened: [came(200_000, "2027-03-01"), came(200_000, "2027-03-02"), { what: "money went back", on: "2027-03-03", amountMinor: 5_000 }] } }],
  ["several-payments", { from: WEDDING, reads: [SEVERAL] }],
  ["payment-missing", { from: { ...WEDDING, happened: [{ what: "money went back", on: "2027-03-03", amountMinor: 5_000 }] } }],
  ["off-without-money", { from: { ...WEDDING, ...off } }], ["no-such-part", { from: WEDDING, reads: [answer(WEDDING, { part: 6 })] }],
  ["accountant", { from: { ...WEDDING, today: "2027-03-21", happened: [came(322_245, "2027-03-15")], vatAnswers: [{ on: "2027-01-04", registered: true }, { on: "2027-03-10", registered: false }, { on: "2027-03-20", registered: true }] } }],
  ["vat-not-stated", { from: { ...WEDDING, accepted: WEDDING.accepted === null ? null : { ...WEDDING.accepted, quote: WEDDING.accepted.quote === null ? null : { ...WEDDING.accepted.quote, vat: undefined } } } }],
  ["vat-status-changed", { from: { ...NOT_REGISTERED, venue: WEDDING.venue } }],
];

for (const width of [320, 390, 768, 1440]) {
  test(`1: closed, and with nothing to invoice, at ${String(width)}`, async ({ page }) => {
    await open(page, { from: WEDDING }, width);
    await page.getByTestId(PART).scrollIntoViewIfNeeded();
    await look(page, "closed", width);
  });
  for (const [name, house, row] of PAPERS) {
    test(`1: the paper ${name}, at ${String(width)}`, async ({ page }) => {
      await open(page, house, width);
      await see(page, row);
      await expect(paper(page)).toBeVisible();
      await look(page, name, width);
    });
  }
  for (const [name, house] of REFUSED) {
    test(`1: why there is none, ${name}, at ${String(width)}`, async ({ page }) => {
      await open(page, house, width);
      await see(page);
      await expect(page.getByTestId("invoice-refused")).toBeVisible();
      await look(page, `refused-${name}`, width);
    });
  }
  test(`1: no agreed payments, and a day that is given, at ${String(width)}`, async ({ page }) => {
    await open(page, { from: WHOLE }, width);
    await see(page, "The whole booking");
    await look(page, "no-day", width);
    await page.getByLabel("To be paid by").fill("2027-03-02");
    await expect(page.getByTestId("invoice-open").getByRole("alert")).toHaveText("That day has passed. Say by when this is to be paid.");
    await look(page, "day-passed", width);
    await page.getByLabel("To be paid by").fill("2027-03-31");
    await expect(paper(page)).toContainText("To pay £12,889.80, by 31 March 2027");
    await look(page, "day-given", width);
  });
  test(`1: changed since, then not to be read again, at ${String(width)}`, async ({ page }) => {
    const stands: { now: Read } = { now: answer(WEDDING) };
    await open(page, { from: WEDDING, stands }, width);
    await see(page);
    await expect(paper(page)).toBeVisible();
    stands.now = answer(WEDDING, { happened: [came(100_000)] });
    const back = (): Promise<unknown> => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await back();
    await expect(page.getByText("This has changed since you opened it.")).toBeVisible();
    await look(page, "changed", width);
    stands.now = "lost";
    await back();
    await expect(page.getByTestId("invoice-open").getByRole("alert")).toHaveText("This could not be read again just now, so it is not shown. Try again.");
    await look(page, "not-readable", width);
  });
  test(`1: copied, and where the browser refuses, at ${String(width)}`, async ({ page }) => {
    await page.addInitScript(() => {
      const held = { text: "", refuses: false };
      Object.defineProperty(window, "__COPIED__", { value: held });
      Object.defineProperty(navigator, "clipboard", { value: { writeText: (text: string) => { if (held.refuses) return Promise.reject(new Error("no")); held.text = text; return Promise.resolve(); } } });
    });
    await open(page, { from: CONFERENCE }, width);
    await see(page, "Balance");
    await page.getByRole("button", { name: "Copy the lines" }).click();
    await expect(page.getByText("The lines are copied.")).toBeInViewport();
    expect(await page.evaluate(() => (window as unknown as { __COPIED__: { text: string } }).__COPIED__.text.split("\n")[1])).toBe("Lunch\t616.67\t20%\t123.33\t740.00");
    await look(page, "copied", width);
    await page.evaluate(() => { (window as unknown as { __COPIED__: { refuses: boolean } }).__COPIED__.refuses = true; });
    await page.getByRole("button", { name: "Copy the address" }).click();
    await expect(page.getByText("The address is not copied")).toBeInViewport();
    await look(page, "copy-refused", width);
  });
}

test("1: the keyboard goes to the paper's heading and back to its button", async ({ page }) => {
  await open(page, { from: WEDDING }, 1440);
  const button = page.getByRole("button", { name: "See the paper: Second payment" });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("invoice-open").getByRole("heading", { level: 4 })).toBeFocused();
  await expect(paper(page)).toBeVisible();
  for (const name of ["Copy the lines", "Copy the address", "Print", "Close: Second payment"]) {
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("invoice-open").getByRole("button", { name })).toBeFocused();
  }
  await page.keyboard.press("Enter");
  await expect(button).toBeFocused();
  await expect(paper(page)).toHaveCount(0);
});

const many = (n: number): InvoiceFrom => {
  const quote = quoteOf("included", Array.from({ length: n }, (_, index) => [`Item ${String(index + 1)} of the day, made up`, 1 + (index % 7), 1_250 + index * 35, index % 9 === 0 ? "exempt" : "standard"] as const));
  return { ...CONFERENCE, accepted: { version: 2, title: "Example Society conference", quote, schedule: undefined, recordedOn: "2027-03-03" }, dueOn: "2027-03-31" };
};
const long = quoteOf("included", [["Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaftsempfang mit anschließendem Abendessen", 1, 4_500_000], ["Everything else that the two of you and we have talked about since the first evening, down to the last candle", 120, 12_345]]);
const PRINTS: readonly (readonly [string, InvoiceFrom])[] = [
  ["1-line", WEDDING], ["25-lines", many(25)], ["60-lines", many(60)], ["test", { ...many(60), test: true, payTo: null }], ["no-bank-details", { ...WEDDING, payTo: null }], ["paid", { ...WEDDING, happened: [came(322_245)] }],
  ["long-words", { ...CONFERENCE, accepted: { version: 2, title: "Example Society conference", quote: long, schedule: undefined, recordedOn: "2027-03-03" }, dueOn: "2027-03-31" }],
  ["long-address", { ...WEDDING, billTo: { name: "The Exampletown and District Amalgamated Society of Sample Makers", address: ["Accounts office", "Unit 14b, Second Floor", "The Old Sample Works", "2 Sample Road", "North Side", "Exampletown", "Exampleshire", "EX2 2BB"].join("\n"), reference: "PO/2027/000014" } }],
];
for (const [name, from] of PRINTS) {
  test(`2: in print, ${name}`, async ({ page }) => {
    await page.addInitScript(() => { window.print = () => undefined; });
    await open(page, { from, reads: [answer(from)] }, 1440);
    await see(page, invoicesFor({ quote: from.accepted?.quote ?? null, schedule: from.accepted?.schedule })[0]?.name ?? "The whole booking");
    await page.getByRole("button", { name: "Print" }).click();
    await expect(page.getByTestId("invoice-print")).toBeAttached();
    await page.emulateMedia({ media: "print" });
    await expect(page.getByTestId("invoice-print")).toBeVisible();
    await expect(page.getByTestId(PART)).toBeHidden();
    await page.screenshot({ path: `${OUT}/gb-nextinv-print-${name}.png`, fullPage: true });
    // Read before the pages are made: making them ends the print, and the sheet goes with it.
    const text = await page.getByTestId("invoice-print").textContent();
    expect.soft(text).not.toMatch(/copy or print it$|Venue settings/u);
    // The pages themselves: each has "Not issued" at its head, or "Test, not an invoice", and the sums stand with the last row. Read in the file.
    await page.pdf({ path: `${OUT}/gb-nextinv-print-${name}.pdf`, format: "A4", preferCSSPageSize: false, printBackground: false });
  });
}
