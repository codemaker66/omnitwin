import { expect, test, type Page } from "@playwright/test";
import {
  ProposalBillToSchema, ProposalInvoicesSchema, ProposalPaymentsSchema, invoicesFor, workedOut,
  type InvoiceFor, type InvoiceFrom, type MoneyOnRecord, type NoPaper, type ProposalBillTo, type RecordedPayment, type ReturnablePayment, type WorkedOut,
} from "@omnitwin/types";
import { WEDDING } from "../src/test/invoices.js";
import { unreadableText } from "./support/readability.js";

// Pictures of money given back on the Proposals desk, at 320, 390, 768 and 1440 px: the form with two payments it can have been of, one chosen
// and its sum written; where the payment is not in the list; an older record that says nothing, asked which it was; and what its last line
// leads to. Every answer goes through the shared schemas; everybody is made up.
test.use({ locale: "en-GB", launchOptions: { args: ["--lang=en-GB"] } });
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

async function open(page: Page, house: House, width: number, paid: readonly RecordedPayment[], offered: readonly ReturnablePayment[]): Promise<void> {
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
  const counted = paid.filter((one) => one.takenBack === null), sum = (way: string): number => counted.reduce((all, one) => (one.direction === way ? all + one.amountMinor : all), 0);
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
        today: NOW.slice(0, 10), open: true, acceptedTotalMinor: quote?.totalMinor ?? null, currency: "GBP", receivedMinor: sum("received"), givenBackMinor: sum("given_back"), heldMinor: sum("received") - sum("given_back"), payments: paid, returnable: offered,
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

const PART = "recorded-payments";
async function look(page: Page, name: string, width: number): Promise<void> {
  const at = `${name} at ${String(width)}`, section = page.getByTestId(PART);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/back-${name}-${String(width)}.png` });
  await section.screenshot({ path: `${OUT}/back-${name}-${String(width)}-part.png` });
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${at}: nothing runs off the side`).toBeLessThanOrEqual(1);
  expect.soft(await unreadableText(page, `[data-testid=${PART}]`, at)).toEqual([]);
}

const record = (n: number, over: Partial<RecordedPayment>): RecordedPayment => ({
  id: id(n), direction: "received", amountMinor: 322_245, currency: "GBP", method: "bank_transfer", paidOn: "2027-02-22", depositRequestId: null, reference: null, note: null,
  wordsRemoved: false, recordedBy: "Sam Example", recordedAt: "2027-02-22T12:00:00.000Z", takenBack: null, ...over,
});
const FIRST = record(301, {}), SECOND = record(302, { amountMinor: 150_000, method: "cash", paidOn: "2027-03-01", recordedAt: "2027-03-01T12:00:00.000Z" });
const offer = (of: RecordedPayment): ReturnablePayment => ({ kind: "recorded", id: of.id, amountMinor: of.amountMinor, method: of.method, paidOn: of.paidOn, leftMinor: of.amountMinor, depositRequestId: null });
const BOTH = [offer(SECOND), offer(FIRST)];
const UNSAID = record(303, { direction: "given_back", amountMinor: 50_000, paidOn: "2027-03-02", recordedAt: "2027-03-02T12:00:00.000Z", couldBe: BOTH });

for (const width of [320, 390, 768, 1440]) {
  test(`money given back, with its payment, at ${String(width)}`, async ({ page }) => {
    await open(page, { from: WEDDING }, width, [SECOND, FIRST], BOTH);
    const section = page.getByTestId(PART);
    await page.waitForTimeout(700);
    await section.getByTestId("record-given-back").click();
    await expect(section.getByRole("group", { name: "Which payment it was" })).toBeVisible();
    await look(page, "form", width);
    await section.getByRole("radio").nth(1).check();
    await section.getByTestId("payment-amount").fill("500.00");
    await look(page, "form-chosen", width);
    await section.getByRole("button", { name: "It is not here: write it down first" }).click();
    await expect(section.getByTestId("payment-said")).toContainText("Of that, nothing is recorded yet.");
    await look(page, "form-not-here", width);
  });
  test(`an older record that does not say, at ${String(width)}`, async ({ page }) => {
    await open(page, { from: WEDDING }, width, [UNSAID, SECOND, FIRST], BOTH);
    const section = page.getByTestId(PART);
    await look(page, "unsaid", width);
    await section.getByRole("button", { name: /^Say which payment it was/u }).click();
    await expect(section.getByTestId("which-form")).toBeVisible();
    await look(page, "unsaid-form", width);
    await section.getByRole("button", { name: "It is not here: write it down first" }).click();
    await expect(section.getByTestId("payment-said")).toContainText("only if it is written down as not for the deposit.");
    await look(page, "unsaid-not-here", width);
  });
}
