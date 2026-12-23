import { expect, test } from "@playwright/test";
const OUT = process.env.LAB_OUT ?? ".";
const API = "http://localhost:3001";
const TOKEN = "lookAtTheProposalToken_0123456789abcdefghijklmnopqr";
const PAGE = `/proposal-share/${TOKEN}`;
const STATEMENT = "I have read this contract and agree to its terms. I understand that typing my name and pressing Sign is my electronic signature, and that it binds me as my handwritten signature would.";

// A room that is not a box: a long hall with a bay, tables turned a quarter of the way round.
const OUTLINE = [[0, 0], [9.5, 0], [9.5, 3], [11.2, 4.2], [11.2, 7.8], [9.5, 9], [9.5, 15], [0, 15]].map(([xM, zM]) => ({ xM, zM }));
const items: Record<string, unknown>[] = [];
for (let row = 0; row < 3; row += 1) for (let col = 0; col < 2; col += 1) {
  const x = 2.6 + col * 4.2, z = 5.6 + row * 3.4;
  items.push({ shape: "round", kind: "table", xM: x, zM: z, widthM: 1.8, depthM: 1.8, rotationDeg: 0 });
  for (let n = 0; n < 8; n += 1) {
    const a = (n / 8) * Math.PI * 2;
    items.push({ shape: "rect", kind: "chair", xM: x + Math.cos(a) * 1.2, zM: z + Math.sin(a) * 1.2, widthM: 0.45, depthM: 0.45, rotationDeg: (-a * 180) / Math.PI });
  }
}
items.push({ shape: "rect", kind: "stage", xM: 4.7, zM: 1.5, widthM: 5, depthM: 2.2, rotationDeg: 0 });
items.push({ shape: "rect", kind: "table", xM: 9.9, zM: 6, widthM: 2.4, depthM: 0.75, rotationDeg: 60 });
const LAYOUT = { roomWidthM: 11.2, roomLengthM: 15, items, outline: OUTLINE };

const QUOTE = {
  quoteId: null, currency: "GBP", subtotalMinor: 460_000, totalMinor: 460_000,
  lineItems: [
    { description: "Hall hire, noon to midnight", quantity: 1, unitAmountMinor: 250_000, lineTotalMinor: 250_000 },
    { description: "Dinner, three courses", quantity: 48, unitAmountMinor: 4_375, lineTotalMinor: 210_000 },
  ],
};
const FACTS = { eventDate: "2027-06-12", guestCount: 48, occasion: "wedding", roomName: "Reception Room", roomSlug: "reception-room" };
const proposal = (extra: Record<string, unknown> = {}) => ({
  title: "Baird and Fraser wedding", status: "sent", sentAt: "2026-12-18T10:00:00.000Z", venueName: "Trades Hall Glasgow", venueSlug: "trades-hall-glasgow",
  venueAddress: "85 Glassford Street, Glasgow G1 1UH", preparedAt: "2026-12-18T09:30:00.000Z", facts: FACTS, accepted: null,
  clientMessage: "The room for forty-eight, with the bay kept clear for the band.", capacityNote: null, quote: QUOTE, layoutSnapshot: LAYOUT, version: 2,
  comments: [{ kind: "comment", from: "client", authorName: "Fiona Baird", body: "Is there parking nearby?", createdAt: "2026-12-19T10:00:00.000Z" }], ...extra,
});
const ACCEPTED = proposal({ status: "accepted", accepted: { by: "Fiona Baird", at: "2026-12-20T12:00:00.000Z" } });
const TERMS = Array.from({ length: 24 }, (_, at) => `${String(at + 1)}. ${["A deposit of 25% of the price secures the date.", "Cancelling within ninety days of the event forfeits the deposit.", "The room is available from noon on the day, and is cleared by midnight.", "Candles stand in glass, and nothing is fixed to the panelling."][at % 4] ?? ""}`).join("\n");
const contract = (signature: unknown = null, signable = true) => ({
  version: 1, documentHash: "c".repeat(64), signature, signable,
  document: {
    schemaVersion: "venviewer.contract.v1", contractVersion: 1, preparedAt: "2026-12-21T10:00:00.000Z",
    venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street, Glasgow G1 1UH" }, client: { name: "Fiona Baird", email: "fiona@example.test" },
    proposal: { title: "Baird and Fraser wedding", version: 2, versionHash: "b".repeat(64) }, event: FACTS, quote: QUOTE, terms: TERMS,
  },
});
const DEPOSIT = {
  id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "requested", basis: "percent", percentBasisPoints: 2500, amountMinor: 115_000, currency: "GBP",
  quoteTotalMinor: 460_000, proposalVersion: 2, createdAt: "2026-12-21T10:00:00.000Z", cancelledAt: null, payments: [] as unknown[],
};
interface Answers { proposal?: unknown; contract?: unknown; deposit?: unknown }
/** Each answer can be changed while the page is open; "lost" drops the connection. */
async function serve(page: any, now: Answers): Promise<Answers> {
  const give = async (route: any, answer: unknown): Promise<void> => { if (answer === "lost") await route.abort(); else await route.fulfill({ json: { data: answer } }); };
  await page.route(`${API}/**`, (route: any) => route.abort());
  await page.route(`${API}/proposal-share/${TOKEN}`, (route: any) => give(route, now.proposal));
  await page.route(`${API}/proposal-share/${TOKEN}/contract`, (route: any) => give(route, now.contract === "lost" ? "lost" : { consentStatement: STATEMENT, contract: now.contract ?? null }));
  await page.route(`${API}/proposal-share/${TOKEN}/deposit`, (route: any) => give(route, now.deposit === "lost" ? "lost" : { mode: "test", request: now.deposit ?? null, payable: true }));
  page.on("pageerror", (error: Error) => { console.log(`  PAGE ERROR ${error.message}`); });
  return now;
}
async function shot(page: any, name: string, whole = false): Promise<void> {
  await page.evaluate(async () => { await document.fonts.ready; });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: whole });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 0) console.log(`  ${name}: SIDEWAYS ${String(wide)} px`);
}
async function near(page: any, locator: any, name: string): Promise<void> {
  await locator.evaluate((element: Element) => { element.scrollIntoView({ block: "center" }); });
  await shot(page, name);
}

for (const [size, width, height] of [["390", 390, 844], ["1440", 1440, 900]] as const) {
  test(`${size}: the proposal and its drawing`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const now = await serve(page, { proposal: proposal() });
    await page.goto(PAGE);
    const plan = page.getByRole("img", { name: /^Read-only top-down plan/u });
    await near(page, plan, `${size}-c1-drawn-as-it-is`);
    now.proposal = proposal({ layoutSnapshot: { ...LAYOUT, outline: undefined, itemsOmitted: 0 } });
    await page.goto(PAGE);
    await near(page, plan, `${size}-c2-an-older-version`);
    now.proposal = proposal({ layoutSnapshot: { ...LAYOUT, itemsOmitted: 124 } });
    await page.goto(PAGE);
    await near(page, plan, `${size}-c3-pieces-left-out`);
    now.proposal = "lost";
    await page.goto(PAGE);
    await expect(page.getByTestId("proposal-unreachable")).toBeVisible();
    await shot(page, `${size}-c4-not-opened`);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { name: "The proposal could not be opened just now" })).toBeFocused();
    now.proposal = proposal();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(plan).toBeVisible();
  });

  test(`${size}: answers that were lost`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const now = await serve(page, { proposal: proposal() });
    await page.goto(PAGE);
    const box = page.getByTestId("proposal-comments").getByRole("textbox");
    await box.fill("Could the band set up from ten?");
    now.proposal = "lost";
    await page.getByTestId("comment-submit").click();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("cannot tell whether your message was posted");
    await near(page, alert, `${size}-c5-message-cannot-tell`);
    now.proposal = proposal();
    await page.locator(".pd-decision").getByLabel(/name/iu).fill("Fiona Baird");
    await page.getByTestId("accept-button").click();
    await expect(page.getByText(/this version is not accepted yet/u)).toBeVisible();
    await near(page, page.getByText(/this version is not accepted yet/u), `${size}-c6-not-accepted-yet`);
  });

  test(`${size}: the contract and the deposit`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const now = await serve(page, { proposal: ACCEPTED, contract: contract(), deposit: DEPOSIT });
    await page.goto(PAGE);
    const section = page.getByTestId("client-contract");
    await near(page, section.getByRole("heading").first(), `${size}-c7-contract`);
    await section.getByLabel("Your full name").fill("Fiona Baird");
    await section.getByRole("checkbox").check();
    now.contract = "lost";
    await section.getByRole("button", { name: "Sign version 1" }).click();
    await expect(page.getByTestId("contract-check-again")).toBeVisible();
    await near(page, page.getByTestId("contract-check-again"), `${size}-c8-signature-cannot-tell`);
    now.contract = contract({ signerName: "Fiona Baird", signedAt: "2026-12-23T09:00:00.000Z" }, false);
    await page.getByTestId("contract-check-again").click();
    await expect(page.getByTestId("contract-signed")).toBeFocused();
    await near(page, page.getByTestId("contract-signed"), `${size}-c9-signed`);
    const deposit = page.getByTestId("client-deposit");
    await near(page, deposit, `${size}-c10-deposit`);
    await page.route(`${API}/proposal-share/${TOKEN}/deposit/checkout`, (route: any) => route.fulfill({ status: 409, json: { error: "changed", code: "DEPOSIT_REQUEST_CHANGED" } }));
    now.deposit = "lost";
    await deposit.getByRole("button", { name: /^Pay/u }).click();
    await expect(page.getByTestId("deposit-check-again")).toBeVisible();
    await near(page, deposit, `${size}-c11-deposit-changed-unread`);
    now.deposit = null;
    await page.getByTestId("deposit-check-again").click();
    await expect(deposit).toContainText("The venue team has withdrawn this deposit request. Nothing was charged when you pressed Pay.");
    await near(page, deposit, `${size}-c12-deposit-withdrawn`);
  });
}

test("on paper", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const now = await serve(page, { proposal: ACCEPTED, contract: contract({ signerName: "Fiona Baird", signedAt: "2026-12-23T09:00:00.000Z" }, false), deposit: DEPOSIT });
  const print = async (name: string): Promise<void> => {
    await page.evaluate(async () => { await document.fonts.ready; });
    await page.waitForTimeout(600);
    await page.pdf({ path: `${OUT}/${name}.pdf`, format: "A4", preferCSSPageSize: true, printBackground: false });
  };
  await page.goto(PAGE);
  await expect(page.getByTestId("contract-signed")).toBeVisible();
  await print("paper-signed");
  now.contract = contract();
  await page.goto(PAGE);
  await expect(page.getByTestId("contract-sign")).toBeVisible();
  await print("paper-not-signed");
  now.contract = "lost";
  await page.goto(PAGE);
  await expect(page.getByText("The contract could not be loaded.")).toBeVisible();
  await print("paper-contract-not-read");
  now.contract = null;
  now.proposal = proposal();
  await page.goto(PAGE);
  await expect(page.getByTestId("proposal-comments")).toBeVisible();
  await print("paper-sent");
});
