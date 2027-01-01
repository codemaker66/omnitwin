import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AIDraftSchema, AI_ASSISTANT_SCHEMA_VERSION, CreateQuoteSchema, scheduleOf, type ProposalFacts, type PlanPart, type ProposalVersionPayload, type Schedule } from "@omnitwin/types";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { PRICE, THREE_PAYMENTS, THREE_UNDATED } from "../../../test/agreed-payments.js";
import { ProposalsDesk } from "../ProposalsDesk.js";
import { forgetProposalMemory, rememberDraft } from "../proposals/proposal-memory.js";

// ---------------------------------------------------------------------------
// When a quote is to be paid, as the office writes it in the composer (T-NNN):
// the rows, what they come to as the quote changes, and a save that stores the
// payments that were read or nothing. The stand-in is the network itself, and
// answers as the API does: it works the payments out again.
// ---------------------------------------------------------------------------

/** Whether an AI draft is switched on here: the desk asks once a visit, so a case says it. */
const ai = vi.hoisted(() => ({ available: false }));
vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({ useAIDraftsAvailable: (): boolean => ai.available, markAIDraftsUnavailable: (): void => undefined }));

const VENUE = "11111111-1111-4111-8111-111111111111";
const PROPOSAL = "22222222-2222-4222-8222-222222222222";
const SECOND = "44444444-4444-4444-8444-444444444444";
const QUOTE = "33333333-3333-4333-8333-333333333333";
const ADA: AuthUser = { id: "u1", email: "ada@example.test", role: "staff", platformRole: "none", venueId: VENUE, name: "Ada Fraser" };
/** Ten in the morning in Glasgow on Monday 1 February 2027; the wedding is on Saturday 5 June. */
const NOW = "2027-02-01T10:00:00.000Z";

type Json = Record<string, unknown>;
let row: Json;
/** The event's day as the API has it, and today at the venue. */
let eventDay: string | null;
let today: string;
/** When the venue's clients usually pay, nothing until a case sets it, and how often that was saved. */
let usual: PlanPart[] | null;
let saves: number;
/** A second proposal on the desk, for the same event and with no version yet. */
let second: Json | null;
/** The stored quote comes to this much more than what was sent. */
let dearer: number;
let versions: { readonly version: number; readonly payload: ProposalVersionPayload }[];
let asked: string[];
let sent: ProposalVersionPayload[];
/** Answers in place of the API's own, once each, by "METHOD /path", the venue being v1 and the proposals p1 and p2. */
let instead: Partial<Record<string, (body: unknown) => Response | Promise<Response>>>;

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refusal = (status: number, code: string, error: string, details?: unknown): Response => json(status, { error, code, details });
const missing = (): Response => refusal(404, "NOT_FOUND", "Not found");
const facts = (): ProposalFacts => ({ eventDate: eventDay, guestCount: 110, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" });

function writeQuote(body: unknown): Response {
  const { name, lineItems } = CreateQuoteSchema.parse(body);
  const totalMinor = lineItems.reduce((sum, line) => sum + line.quantity * line.unitAmountMinor, 0);
  return json(201, { data: {
    id: QUOTE, venueId: VENUE, opportunityId: null, proposalId: PROPOSAL, enquiryId: null, spaceId: null, name, status: "draft", currency: "GBP",
    subtotalMinor: totalMinor, totalMinor, vatBasis: null, vatMinor: null,
    validUntil: null, supersededByQuoteId: null, notes: null, createdBy: "u1", createdAt: NOW, updatedAt: NOW, deletedAt: null,
    lineItems: lineItems.map((line, index) => ({
      id: `line-${String(index)}`, quoteId: QUOTE, pricingRuleId: null, description: line.description, quantity: line.quantity,
      unitAmountMinor: line.unitAmountMinor, lineTotalMinor: line.quantity * line.unitAmountMinor, sortOrder: index, vatTreatment: null, vatRateBp: null, vatMinor: null,
    })),
  } });
}
function keepVersion(payload: ProposalVersionPayload): Json {
  versions.push({ version: versions.length + 1, payload });
  row = { ...row, currentVersion: versions.length, latestTotalMinor: payload.quote?.totalMinor ?? null, latestCurrency: "GBP" };
  return latestVersion();
}
function latestVersion(): Json {
  const last = versions[versions.length - 1];
  if (last === undefined) throw new Error("No version");
  return { id: `version-${String(last.version)}`, proposalId: PROPOSAL, ...last, sourceHash: "a".repeat(64), createdBy: "u1", createdAt: NOW };
}
/** What is stored are the parts worked out here, and what was sent is held against them. */
function saveVersion(payload: ProposalVersionPayload): Response {
  sent.push(payload);
  const { quote, schedule } = payload;
  if (schedule === undefined || quote === null) return json(201, { data: keepVersion(payload) });
  const worked = scheduleOf(schedule.parts, quote.totalMinor + dearer, eventDay, today);
  dearer = 0;
  if (!worked.ok) return refusal(422, "SCHEDULE_REFUSED", "Refused", { at: worked.at, refusal: worked.refusal });
  const differs = (of: (part: Schedule["parts"][number]) => unknown): boolean => worked.parts.some((part, at) => of(part) !== schedule.parts.map(of)[at]);
  if (differs(({ amountMinor }) => amountMinor)) return refusal(409, "SCHEDULE_CHANGED", "Changed", { parts: worked.parts });
  if (differs(({ dueOn }) => dueOn)) return refusal(409, "REVISION_CONFLICT", "The event changed.");
  return json(201, { data: keepVersion(payload) });
}

function answerOfSecond(request: string, body: unknown): Response {
  switch (request) {
    case "GET ": return json(200, { data: second });
    case "GET /versions/next": return json(200, { data: { basedOn: 0, layout: "same", facts: { saved: null, now: facts() }, basis: "c".repeat(64) } });
    case "GET /history":
    case "GET /comments": return json(200, { data: [] });
    case "POST /versions": {
      sent.push(body as ProposalVersionPayload);
      second = { ...second, currentVersion: 1 };
      return json(201, { data: { id: "version-2-1", proposalId: SECOND, version: 1, payload: body, sourceHash: "a".repeat(64), createdBy: "u1", createdAt: NOW } });
    }
    default: return missing();
  }
}

function answer(method: string, path: string, body: unknown): Response {
  if (path.startsWith("/proposals/p2")) return answerOfSecond(`${method} ${path.slice("/proposals/p2".length)}`, body);
  const rows = [row, ...(second === null ? [] : [second])];
  switch (`${method} ${path}`) {
    case "GET /proposals/desk": return json(200, { data: rows, meta: { total: rows.length, limit: 50, offset: 0 }, statusCounts: { [String(row["status"])]: rows.length } });
    case "GET /proposals/p1": return json(200, { data: row });
    case "GET /proposals/p1/versions/latest": return versions.length === 0 ? missing() : json(200, { data: latestVersion() });
    case "GET /proposals/p1/versions/next": return json(200, { data: { basedOn: versions.length, layout: "same", facts: { saved: versions.length === 0 ? null : facts(), now: facts() }, basis: "b".repeat(64) } });
    case "GET /proposals/p1/history":
    case "GET /proposals/p1/comments":
    case "GET /venues/v1/spaces": return json(200, { data: [] });
    case "GET /venues/v1/billing-details": return json(200, { data: {
      legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat: null, revision: 0, updatedAt: null, updatedBy: null,
    } });
    case "GET /venues/v1/payment-plan": return json(200, { data: { parts: usual, revision: saves, updatedAt: NOW, updatedBy: "Moira Manager" } });
    case "POST /quotes": return writeQuote(body);
    case `DELETE /quotes/${QUOTE}`: return new Response(null, { status: 204 });
    case "POST /proposals/p1/versions": return saveVersion(body as ProposalVersionPayload);
    default: return missing();
  }
}

const proposal = (over: Json = {}): Json => ({
  id: PROPOSAL, venueId: VENUE, opportunityId: null, enquiryId: null, configurationId: null, title: "Fraser wedding", status: "draft", currentVersion: 0, shareCode: null,
  sentAt: null, createdBy: "u1", createdAt: "2027-01-19T09:00:00.000Z", updatedAt: "2027-01-21T09:00:00.000Z", deletedAt: null, dealTitle: null,
  clientName: "Ada Client", eventDate: eventDay, guestCount: 110, eventType: "wedding", latestTotalMinor: null, latestCurrency: null, linkOpenedAt: null,
  sentVersion: null, linkOpen: false, deposit: null, agreement: null, ...over,
});
/** The proposal with a first version for £12,889.80 and these payments. */
function withVersion(schedule: Schedule | undefined): void {
  row = proposal();
  keepVersion({
    schemaVersion: "venviewer.proposal-version.v1", title: "Fraser wedding", clientMessage: "Here is your day.", configurationId: null, layoutRevision: null, capacityNote: null,
    quote: PRICE, ...(schedule === undefined ? {} : { schedule }),
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  forgetProposalMemory();
  [eventDay, today, dearer] = ["2027-06-05", "2027-02-01", 0];
  [versions, asked, sent, instead, usual, saves, second] = [[], [], [], {}, null, 1, null];
  row = proposal();
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const [method, path] = [init?.method ?? "GET", new URL(input, "http://api.test").pathname.replace(VENUE, "v1").replace(PROPOSAL, "p1").replace(SECOND, "p2")];
    const request = `${method} ${path}`;
    asked.push(request);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as unknown : null;
    const other = instead[request];
    instead = Object.fromEntries(Object.entries(instead).filter(([one]) => one !== request));
    return Promise.resolve(other === undefined ? answer(method, path, body) : other(body));
  });
  useAuthStore.getState().setUser(ADA);
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(min-width: 1180px)" || query === "(pointer: fine)", media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined,
    addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false,
  }));
});
/** What a case left under way is still answered by its own stand-in: neither by none, nor by the next case's. */
async function settled(): Promise<void> {
  for (let quiet = 0; quiet < 3;) {
    const before = asked.length;
    await new Promise((done) => { setTimeout(done, 0); });
    quiet = asked.length === before ? quiet + 1 : 0;
  }
}
afterEach(async () => {
  cleanup();
  await settled();
  forgetProposalMemory();
  useAuthStore.getState().setUser(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const said = (id: string): string => (screen.getByTestId(id).textContent ?? "").replace(/\s+/gu, " ").trim();
const block = (): HTMLElement => screen.getByTestId("composer-payments");
const names = (): readonly (string | null)[] => [...block().querySelectorAll("li")].map((one) => one.getAttribute("aria-label"));
const comes = (): readonly string[] => [...block().querySelectorAll<HTMLElement>("[data-testid$='-comes']")].map((one) => one.textContent ?? "");
const faults = (): readonly string[] => [...block().querySelectorAll("[role='alert']")].map((one) => one.textContent ?? "");
const at = (id: string): HTMLInputElement => screen.getByTestId<HTMLInputElement>(id);
let presses = 0;
let fields = 0;
const type = (id: string, value: string): void => { fields += 1; fireEvent.change(at(id), { target: { value } }); };
/** With the keyboard, which presses where it is: a key ends the wait after the rows have moved. */
const press = (id: string): void => { presses += 1; fireEvent.keyDown(at(id), { key: "Enter" }); fireEvent.click(at(id)); };
const save = (): void => { press("composer-save"); };
const times = (request: string): number => asked.filter((one) => one === request).length;

async function open(): Promise<void> {
  render(<MemoryRouter><ProposalsDesk /></MemoryRouter>);
  await turnTo(PROPOSAL, "Fraser wedding");
}
async function turnTo(id: string, name: string): Promise<void> {
  fireEvent.click(await screen.findByTestId(`proposal-row-${id}`));
  const heading = await screen.findByRole("heading", { level: 2, name });
  await waitFor(() => { expect(document.activeElement).toBe(heading); });
  await screen.findByTestId("composer-message");
}
/** The hall and dinner for a hundred and ten: £12,889.80. */
async function priceTheDay(): Promise<void> {
  for (const [index, line] of PRICE.lineItems.entries()) {
    press("add-quote-line");
    type(`quote-desc-${String(index)}`, line.description);
    type(`quote-qty-${String(index)}`, String(line.quantity));
    type(`quote-price-${String(index)}`, String(line.unitAmountMinor / 100));
  }
  await waitFor(() => { expect(said("quote-total")).toMatch(/^Comes to £12,889\.80/u); });
}
/** A quarter on acceptance, half sixty days before, the rest a fortnight before. */
function sayThePayments(): void {
  press("pays-say");
  type("pays-0-figure", "25");
  press("pays-add");
  type("pays-1-figure", "50");
  type("pays-1-days", "60");
  type("pays-2-days", "14");
}
function takeTheLinesAway(): void {
  for (const line of [2, 1]) {
    const remove = screen.getByRole("button", { name: `Remove quote line ${String(line)}` });
    fireEvent.keyDown(remove, { key: "Enter" });
    fireEvent.click(remove);
  }
}
const THREE_WORDS = ["£3,222.45", "£6,444.90 by 6 April 2027", "£3,222.45 by 22 May 2027"];

describe("when a quote is to be paid, in the composer", () => {
  it("is said of the usual wedding in two presses and four fields, and saved as it was read", async () => {
    await open();
    expect(screen.queryByTestId("composer-payments")).toBeNull();
    await priceTheDay();
    expect(block().textContent).toBe("PaymentsThis version says nothing about when it is to be paid.Say when payments are due");
    [presses, fields] = [0, 0];
    sayThePayments();
    expect([presses, fields]).toEqual([2, 4]);
    expect(names()).toEqual(["Deposit", "Second payment", "Balance"]);
    expect(comes()).toEqual(THREE_WORDS);
    expect(block().textContent).toContain("The client reads these under the quote and accepts them with it. Nothing is asked for or taken by itself.");
    save();
    expect(await screen.findByText("Version 1 is saved.")).toBeDefined();
    expect(versions[0]?.payload.schedule).toEqual(THREE_PAYMENTS);
    // The next version starts with the same ones, and says so of nothing.
    await waitFor(() => { expect(screen.getByRole("heading", { name: "Version 2" })).toBeDefined(); });
    expect(comes()).toEqual(THREE_WORDS);
    await waitFor(() => { expect(said("composer-start")).toBe("Starts from version 1. Nothing is changed from it yet."); });
  });

  it("begins with two rows that have nothing in them, and the keyboard in the first", async () => {
    await open();
    await priceTheDay();
    press("pays-say");
    expect(names()).toEqual(["Deposit", "Balance"]);
    expect(document.activeElement).toBe(at("pays-0-figure"));
    expect([at("pays-0-figure").value, at("pays-1-days").value]).toEqual(["", ""]);
    // Nobody is told off for what they have not got to.
    fireEvent.blur(at("pays-0-figure"));
    expect(faults()).toEqual([]);
    // Saved like that, each missing one is asked for under its own row, the first has the keyboard, and nothing is sent.
    save();
    expect(faults()).toEqual(["Give a percentage or an amount.", "Give the number of days."]);
    expect(at("pays-0-figure").getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(at("pays-0-figure").getAttribute("aria-describedby") ?? "")?.textContent).toBe("Give a percentage or an amount.");
    expect(document.activeElement).toBe(at("pays-0-figure"));
    type("pays-0-figure", "25");
    expect(faults()).toEqual(["Give the number of days."]);
    save();
    expect(document.activeElement).toBe(at("pays-1-days"));
    expect(times("POST /quotes")).toBe(0);
  });

  it("offers acceptance to the first payment alone", async () => {
    const whens = (id: string): readonly string[] => [...at(id).querySelectorAll("option")].map(({ value }) => value);
    await open();
    await priceTheDay();
    sayThePayments();
    expect(whens("pays-0-when")).toContain("acceptance");
    for (const id of ["pays-1-when", "pays-2-when"]) expect(whens(id)).toEqual(whens("pays-0-when").filter((when) => when !== "acceptance"));
  });

  it("is counted from the event's day as it stands, and not as the page was opened with", async () => {
    eventDay = "2027-07-10";
    expect(row["eventDate"]).toBe("2027-06-05");
    await open();
    await priceTheDay();
    sayThePayments();
    await waitFor(() => { expect(comes()).toEqual(["£3,222.45", "£6,444.90 by 11 May 2027", "£3,222.45 by 26 June 2027"]); });
  });

  it("follows the quote, and is taken away with its lines", async () => {
    await open();
    await priceTheDay();
    sayThePayments();
    type("quote-qty-1", "119");
    expect(comes()).toEqual(["£3,396.11", "£6,792.21 by 6 April 2027", "£3,396.10 by 22 May 2027"]);
    type("quote-price-1", "");
    expect(comes()).toEqual(["", "by 6 April 2027", "by 22 May 2027"]);
    expect(block().textContent).toContain("The amounts are here once every line has a price.");
    takeTheLinesAway();
    expect(screen.queryByTestId("composer-payments")).toBeNull();
    save();
    await screen.findByText("Version 1 is saved.");
    expect(sent[0]).not.toHaveProperty("schedule");
  });

  it("takes a pound sign for an amount, and says of a sum that cannot be once the field is left", async () => {
    await open();
    await priceTheDay();
    press("pays-say");
    type("pays-0-figure", "£13000");
    expect([at("pays-0-figure").value, at("pays-0-unit").value]).toEqual(["13000", "amount"]);
    type("pays-1-days", "14");
    expect(faults()).toEqual([]);
    fireEvent.blur(at("pays-1-days"));
    expect(faults()).toEqual(["These payments come to £13,000.00, more than the quote’s £12,889.80."]);
    type("pays-0-figure", "500");
    expect(faults()).toEqual([]);
    expect(comes()).toEqual(["£500.00", "£12,389.80 by 22 May 2027"]);
  });

  it("says a day that has passed beside its payment, also once the page was left open over midnight", async () => {
    vi.setSystemTime("2027-04-06T10:00:00.000Z");
    withVersion(THREE_PAYMENTS);
    await open();
    await waitFor(() => { expect(comes()).toEqual(THREE_WORDS); });
    expect(screen.queryByTestId("pays-1-passed")).toBeNull();
    vi.setSystemTime("2027-04-07T00:00:10.000+01:00");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(said("pays-1-passed")).toBe("6 April 2027 has passed, so this is due on acceptance.");
    expect(faults()).toEqual([]);
  });

  it("looks at the day again as Save is pressed: a typed day that has passed meanwhile is not sent", async () => {
    vi.setSystemTime("2027-03-31T10:00:00.000Z");
    await open();
    await priceTheDay();
    press("pays-say");
    type("pays-0-figure", "25");
    type("pays-1-when", "date");
    type("pays-1-date", "2027-03-31");
    expect(comes()).toEqual(["£3,222.45", "£9,667.35 by 31 March 2027"]);
    vi.setSystemTime("2027-04-01T09:00:00.000Z");
    save();
    expect(faults()).toEqual(["That day has passed."]);
    expect(document.activeElement).toBe(at("pays-1-date"));
    expect(times("POST /quotes")).toBe(0);
  });

  it("asks for a day that there is where the year has a digit too many, and sends nothing", async () => {
    withVersion(undefined);
    rememberDraft(ADA.id, PROPOSAL, { composer: 9_002, start: 1, begun: null, draft: {
      message: "Here is your day.", capacityNote: "", lines: PRICE.lineItems.map((line, carried) => ({ description: line.description, quantity: String(line.quantity), pounds: (line.unitAmountMinor / 100).toFixed(2), carried })),
      payments: [{ share: "percent", figure: "25", when: "acceptance", days: "", date: "" }, { share: "rest", figure: "", when: "date", days: "", date: "20270-05-22" }],
    } });
    await open();
    await waitFor(() => { expect(comes()).toEqual(["£3,222.45", "£9,667.35"]); });
    // The field itself takes four digits for a year, where the browser holds to that.
    expect(at("pays-1-date").getAttribute("max")).toBe("9999-12-31");
    save();
    expect(faults()).toEqual(["There is no such day."]);
    expect(document.activeElement).toBe(at("pays-1-date"));
    expect(times("POST /quotes")).toBe(0);
  });

  it("is saved without days for an event that has none, and says when they are counted", async () => {
    eventDay = null;
    row = proposal();
    await open();
    await priceTheDay();
    sayThePayments();
    expect(comes()).toEqual(["£3,222.45", "£6,444.90", "£3,222.45"]);
    expect(block().textContent).toContain("These days are counted once the event has a date.");
    save();
    await screen.findByText("Version 1 is saved.");
    expect(versions[0]?.payload.schedule).toEqual(THREE_UNDATED);
  });

  it("puts the keyboard where the next thing is when a row or the whole of it goes or comes", async () => {
    await open();
    await priceTheDay();
    sayThePayments();
    press("pays-1-remove");
    expect(names()).toEqual(["Deposit", "Balance"]);
    expect(document.activeElement).toBe(at("pays-1-when"));
    press("pays-0-remove");
    expect(names()).toEqual(["Payment in full"]);
    expect(document.activeElement).toBe(at("pays-0-when"));
    expect(comes()).toEqual(["£12,889.80 by 22 May 2027"]);
    press("pays-out");
    expect(block().textContent).toContain("This version says nothing about when it is to be paid.");
    expect(document.activeElement).toBe(at("pays-undo"));
    press("pays-undo");
    expect(comes()).toEqual(["£12,889.80 by 22 May 2027"]);
    expect(document.activeElement).toBe(at("pays-out"));
  });

  it("does not take the second tap of a finger for a press on what has just come under it", async () => {
    await open();
    await priceTheDay();
    sayThePayments();
    press("pays-out");
    // The same finger, the same spot: the button there now is another.
    fireEvent.click(at("pays-undo"));
    fireEvent.click(at("composer-save"));
    expect(screen.getByTestId("pays-undo")).toBeDefined();
    expect(times("POST /quotes")).toBe(0);
  });

  it("does not call a field wrong while the mouse that left it is still down: its button would move away", async () => {
    await open();
    await priceTheDay();
    press("pays-say");
    type("pays-0-figure", "a quarter");
    fireEvent.pointerDown(at("composer-save"));
    fireEvent.blur(at("pays-0-figure"));
    expect(faults()).toEqual([]);
    fireEvent.pointerUp(at("composer-save"));
    await waitFor(() => { expect(faults()).toEqual(["Write a percentage like 25 or 33.33, up to 99.99."]); });
  });
});

describe("the payments of the version before", () => {
  it("are carried by their shares and days, and named where one of those is another", async () => {
    withVersion(THREE_PAYMENTS);
    await open();
    await waitFor(() => { expect(said("composer-start")).toBe("Starts from version 1. Nothing is changed from it yet."); });
    // Nine dinners more: the amounts follow, and are not named as a change of their own.
    type("quote-qty-1", "119");
    expect(said("composer-start")).toBe("Starts from version 1. Changed: the quote from £12,889.80 to £13,584.42.");
    type("pays-1-days", "61");
    expect(said("composer-start")).toBe("Starts from version 1. Changed: the quote from £12,889.80 to £13,584.42 and when payments are due.");
    type("pays-1-days", "60");
    expect(said("composer-start")).toBe("Starts from version 1. Changed: the quote from £12,889.80 to £13,584.42.");
    save();
    await screen.findByText("Version 2 is saved.");
    expect(versions[1]?.payload.schedule?.parts.map(({ amountMinor }) => amountMinor)).toEqual([339_611, 679_221, 339_610]);
  });

  it("are left out of the next only on purpose, and that is said", async () => {
    withVersion(THREE_PAYMENTS);
    await open();
    press("pays-out");
    await waitFor(() => { expect(said("composer-start")).toBe("Starts from version 1. Changed: when payments are due (now left out)."); });
    save();
    await screen.findByText("Version 2 is saved.");
    expect(versions[1]?.payload).not.toHaveProperty("schedule");
  });

  it("are untouched in words kept from before there were any here", async () => {
    withVersion(THREE_PAYMENTS);
    rememberDraft(ADA.id, PROPOSAL, { composer: 9_001, start: 1, begun: null, draft: {
      message: "Here is your day, and the piper.", capacityNote: "", lines: PRICE.lineItems.map((line, carried) => ({ description: line.description, quantity: String(line.quantity), pounds: (line.unitAmountMinor / 100).toFixed(2), carried })),
    } });
    await open();
    expect(at("composer-message").value).toBe("Here is your day, and the piper.");
    expect(comes()).toEqual(THREE_WORDS);
    await waitFor(() => { expect(said("composer-start")).toBe("Starts from version 1. Changed: the message."); });
  });

  it("are kept to copy with the rest of what somebody wrote when they start again", async () => {
    withVersion(undefined);
    await open();
    sayThePayments();
    press("composer-start-again");
    const kept = await screen.findByTestId("kept-version");
    expect(kept.textContent).toContain("Deposit: 25%, on acceptanceSecond payment: 50%, 60 days before the eventBalance: the rest, 14 days before the event");
    expect(screen.getByTestId("pays-say")).toBeDefined();
  });

  it("are said to have been left out in what is kept to copy, where somebody did that", async () => {
    withVersion(THREE_PAYMENTS);
    await open();
    press("pays-out");
    press("composer-start-again");
    expect((await screen.findByTestId("kept-version")).textContent).toContain("Payments left out.");
    expect(comes()).toEqual(THREE_WORDS);
  });
});

describe("a save of the payments", () => {
  const quarterAndRest = (days: string): void => {
    press("pays-say");
    type("pays-0-figure", "25");
    type("pays-1-days", days);
  };

  it("asks for a line's price first, and then for what is wrong with the payments, never for both", async () => {
    await open();
    await priceTheDay();
    quarterAndRest("");
    type("quote-price-1", "");
    save();
    await waitFor(() => { expect(said("composer-error")).toBe("Quote line 2 needs a price like 120 or 120.50."); });
    expect(faults()).toEqual([]);
    type("quote-price-1", "77.18");
    save();
    expect(faults()).toEqual(["Give the number of days."]);
    expect(screen.queryByTestId("composer-error")).toBeNull();
    expect(times("POST /quotes")).toBe(0);
  });

  it("asks for the VAT first, which changes what they are parts of, and saves both at the next press", async () => {
    await open();
    await priceTheDay();
    quarterAndRest("14");
    instead["POST /quotes"] = () => refusal(409, "VENUE_VAT_CHANGED", "Changed.", {
      vat: { basis: "added", number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: [] }, since: "2027-02-01T09:30:00.000Z", vatMinor: null, totalMinor: null,
    });
    save();
    await waitFor(() => { expect(said("composer-error")).toMatch(/so this quote comes to £15,467\.76 instead of £12,889\.80/u); });
    expect(comes()).toEqual(["£3,866.94", "£11,600.82 by 22 May 2027"]);
    expect(faults()).toEqual([]);
    expect(times("POST /proposals/p1/versions")).toBe(0);
  });

  it("puts the API's refusal under the payment it is of, until somebody writes on", async () => {
    await open();
    await priceTheDay();
    sayThePayments();
    instead["POST /proposals/p1/versions"] = () => refusal(422, "SCHEDULE_REFUSED", "This payment is due before the one above it.", { at: 2, refusal: "out_of_order" });
    save();
    await waitFor(() => { expect(faults()).toEqual(["This payment is due before the one above it."]); });
    expect(at("pays-2-days").getAttribute("aria-invalid")).toBe("true");
    expect(said("composer-error")).toBe("The version did not save, for what is said under its payments.");
    // The quote made for it is not left behind.
    expect(times(`DELETE /quotes/${QUOTE}`)).toBe(1);
    type("pays-2-days", "13");
    expect(faults()).toEqual([]);
    expect(screen.queryByTestId("composer-error")).toBeNull();
    save();
    await screen.findByText("Version 1 is saved.");
  });

  it("stores nothing where they come to something else than the page showed, says so, and goes through at the next press", async () => {
    await open();
    await priceTheDay();
    sayThePayments();
    dearer = 1;
    save();
    await waitFor(() => { expect(said("composer-error")).toBe("The payments do not come to what this page showed, so nothing was saved. Read them again and save."); });
    expect([versions.length, faults().length]).toEqual([0, 0]);
    expect(comes()).toEqual(THREE_WORDS);
    save();
    await screen.findByText("Version 1 is saved.");
    expect(times("POST /quotes")).toBe(2);
  });

  it("shows the new days where the event was moved meanwhile, before anything is saved", async () => {
    withVersion(undefined);
    await open();
    sayThePayments();
    await waitFor(() => { expect(comes()).toEqual(THREE_WORDS); });
    eventDay = "2027-06-12";
    row = { ...row, eventDate: eventDay };
    save();
    await waitFor(() => { expect(comes()).toEqual(["£3,222.45", "£6,444.90 by 13 April 2027", "£3,222.45 by 29 May 2027"]); });
    expect(said("composer-error")).toBe("The layout or the event's details changed before the version arrived, so it did not save. Your changes are still here.");
    expect(versions).toHaveLength(1);
    save();
    await screen.findByText("Version 2 is saved.");
    expect(versions[1]?.payload.schedule?.parts.map(({ dueOn }) => dueOn)).toEqual([null, "2027-04-13", "2027-05-29"]);
  });

  it("is not said to be done where an older API kept the version without them, or took neither", async () => {
    await open();
    await priceTheDay();
    sayThePayments();
    instead["POST /proposals/p1/versions"] = () => refusal(422, "SCHEDULE_NOT_TAKEN", "Not yet.");
    save();
    await waitFor(() => { expect(said("composer-error")).toBe("Venviewer is being updated and cannot do this just yet. Try again in a few minutes. Your changes are still here."); });
    expect(comes()).toEqual(THREE_WORDS);
    instead["POST /proposals/p1/versions"] = (body) => {
      const { schedule: _schedule, ...without } = body as ProposalVersionPayload;
      return json(201, { data: keepVersion(without) });
    };
    save();
    expect(await screen.findByText("This version was saved without its payments. Save a new version to add them.")).toBeDefined();
    expect(screen.queryByText("Version 1 is saved.")).toBeNull();
  });

  it("is found by its payments when its answer was lost, and is not taken for a version with others", async () => {
    await open();
    await priceTheDay();
    sayThePayments();
    // A colleague's, with the same words and lines, and paid otherwise.
    instead["POST /proposals/p1/versions"] = (body) => {
      const payload = body as ProposalVersionPayload;
      keepVersion({ ...payload, schedule: { parts: (payload.schedule?.parts ?? []).map((part, index) => index === 1 ? { ...part, due: { on: "before_event", days: 61 }, dueOn: "2027-04-05" } : part) } });
      return json(502, {});
    };
    save();
    await waitFor(() => { expect(screen.getByText("We could not confirm whether the version saved. Another has been saved since, and your changes are still here.")).toBeDefined(); });
    cleanup();
    await settled();
    forgetProposalMemory();
    [versions, row] = [[], proposal()];
    await open();
    await priceTheDay();
    sayThePayments();
    instead["POST /proposals/p1/versions"] = (body) => { keepVersion(body as ProposalVersionPayload); return json(502, {}); };
    save();
    expect(await screen.findByText("Version 1 is saved.")).toBeDefined();
    expect(versions).toHaveLength(1);
  });

  it("waits with the total while how the venue stands with VAT is being read", async () => {
    let read: (response: Response) => void = () => undefined;
    instead["GET /venues/v1/billing-details"] = () => new Promise<Response>((done) => { read = done; });
    withVersion(THREE_PAYMENTS);
    await open();
    expect(comes()).toEqual(["", "by 6 April 2027", "by 22 May 2027"]);
    expect(block().textContent).toContain("The amounts are here once the total is.");
    save();
    expect(said("composer-waits")).toBe("Save again once the total is there: a version is saved with the total you have read.");
    expect(times("POST /quotes")).toBe(0);
    read(answer("GET", "/venues/v1/billing-details", null));
    await waitFor(() => { expect(comes()).toEqual(THREE_WORDS); });
  });
});

const PLAN = "GET /venues/v1/payment-plan";
const FROM_USUAL = "From the venue’s usual payments.";
const THREE: PlanPart[] = THREE_PAYMENTS.parts.map(({ share, due }) => ({ share, due }));
/** The plan's answer is held back until the case lets it go. */
const held = (): (() => void) => {
  let goes: (response: Response) => void = () => undefined;
  instead[PLAN] = () => new Promise<Response>((done) => { goes = done; });
  return () => { goes(answer("GET", "/venues/v1/payment-plan", null)); };
};

describe("the venue's usual payments, in the composer", () => {
  it("are what a first version starts with, without a press, and are nothing that somebody would lose", async () => {
    usual = THREE;
    await open();
    await priceTheDay();
    [presses, fields] = [0, 0];
    await waitFor(() => { expect(comes()).toEqual(THREE_WORDS); });
    expect(block().textContent).toContain(FROM_USUAL);
    save();
    await screen.findByText("Version 1 is saved.");
    expect([presses, fields]).toEqual([1, 0]);
    expect(versions[0]?.payload.schedule).toEqual(THREE_PAYMENTS);
    expect(times(PLAN)).toBe(1);
  });

  it("are the person's own from the first change, and again the venue's when that is taken back", async () => {
    usual = THREE;
    await open();
    await priceTheDay();
    await waitFor(() => { expect(comes()).toEqual(THREE_WORDS); });
    type("pays-0-figure", "30");
    expect(block().textContent).not.toContain(FROM_USUAL);
    expect(comes()[0]).toBe("£3,866.94");
    type("pays-0-figure", "25");
    expect(block().textContent).toContain(FROM_USUAL);
    // Left out on purpose they stay out, and can be asked for again.
    press("pays-out");
    expect(block().textContent).toContain("This version says nothing about when it is to be paid.");
    press("pays-usual");
    expect(comes()).toEqual(THREE_WORDS);
    expect(document.activeElement).toBe(at("pays-out"));
  });

  it("are something to lose once somebody leaves them out, and nothing once they stand as the venue has them", async () => {
    usual = THREE;
    await open();
    await priceTheDay();
    await waitFor(() => { expect(comes()).toEqual(THREE_WORDS); });
    type("pays-0-figure", "30");
    type("pays-0-figure", "25");
    takeTheLinesAway();
    expect(screen.queryByTestId("composer-start-again")).toBeNull();
    await priceTheDay();
    press("pays-out");
    takeTheLinesAway();
    expect(at("composer-start-again").textContent).toBe("Start again");
  });

  it("are not named where a version starts from one that is paid the same way", async () => {
    usual = THREE;
    withVersion(THREE_PAYMENTS);
    await open();
    await waitFor(() => { expect(times(PLAN)).toBe(1); });
    await settled();
    expect(comes()).toEqual(THREE_WORDS);
    expect(block().textContent).not.toContain(FROM_USUAL);
  });

  it("never change a version that somebody has begun from another, and are one press away where that one has none", async () => {
    usual = [{ share: { of: "rest" }, due: { on: "after_event", days: 14 } }];
    withVersion(THREE_PAYMENTS);
    await open();
    await waitFor(() => { expect(times(PLAN)).toBe(1); });
    expect(comes()).toEqual(THREE_WORDS);
    expect(block().textContent).not.toContain(FROM_USUAL);
    cleanup();
    await settled();
    forgetProposalMemory();
    versions = [];
    withVersion(undefined);
    await open();
    await screen.findByTestId("pays-usual");
    expect(block().textContent).toContain("This version says nothing about when it is to be paid.");
    press("pays-usual");
    expect([names(), comes()]).toEqual([["Payment in full"], ["£12,889.80 by 19 June 2027"]]);
    await waitFor(() => { expect(said("composer-start")).toBe("Starts from version 1. Changed: when payments are due."); });
  });

  it("are waited for by a save pressed before they are there, and saved at the next press", async () => {
    usual = THREE;
    const arrive = held();
    await open();
    await priceTheDay();
    expect(block().textContent).toContain("Reading the venue’s usual payments…");
    save();
    expect(said("composer-waits")).toBe("Save again once the venue’s usual payments are there: a version is saved with the payments you have read.");
    expect(times("POST /quotes")).toBe(0);
    arrive();
    await waitFor(() => { expect(comes()).toEqual(THREE_WORDS); });
    expect(said("composer-waits")).toBe("The venue’s usual payments are there now. Save again if they are right.");
    save();
    await screen.findByText("Version 1 is saved.");
    expect(versions[0]?.payload.schedule).toEqual(THREE_PAYMENTS);
  });

  it("are said to be missing where they could not be read, are read again by a press, and hold no save back", async () => {
    usual = THREE;
    instead[PLAN] = () => refusal(500, "INTERNAL", "Failed");
    await open();
    await priceTheDay();
    await waitFor(() => { expect(said("pays-unread")).toBe("The venue’s usual payments could not be read, so this version says nothing about when it is to be paid."); });
    press("pays-usual-retry");
    await waitFor(() => { expect(comes()).toEqual(THREE_WORDS); });
    cleanup();
    await settled();
    forgetProposalMemory();
    instead[PLAN] = () => refusal(500, "INTERNAL", "Failed");
    await open();
    await priceTheDay();
    await screen.findByTestId("pays-unread");
    save();
    await screen.findByText("Version 1 is saved.");
    expect(versions[0]?.payload).not.toHaveProperty("schedule");
  });

  it("are none where the API is older than the page, and nothing is said of it", async () => {
    instead[PLAN] = missing;
    await open();
    await priceTheDay();
    await waitFor(() => { expect(screen.getByTestId("pays-say")).toBeDefined(); });
    expect([screen.queryByTestId("pays-unread"), screen.queryByTestId("pays-usual")]).toEqual([null, null]);
  });

  it("say at once that a day of theirs has passed for this event, and at Save that they do not fit this quote", async () => {
    usual = [{ share: { of: "amount", amountMinor: 2_000_000 }, due: { on: "acceptance" } }, { share: { of: "rest" }, due: { on: "before_event", days: 150 } }];
    await open();
    await priceTheDay();
    await waitFor(() => { expect(said("pays-1-passed")).toBe("6 January 2027 has passed, so this is due on acceptance."); });
    expect(faults()).toEqual([]);
    save();
    expect(faults()).toEqual(["These payments come to £20,000.00, more than the quote’s £12,889.80."]);
    expect(times("POST /quotes")).toBe(0);
  });
});

describe("the venue's usual payments, changed while somebody writes", () => {
  const CHANGED = "The venue’s usual payments have changed since you began.";
  const STOPPED = "The venue has stopped using usual payments since you began.";
  const HALF: PlanPart[] = [{ share: { of: "percent", basisPoints: 5_000 }, due: { on: "acceptance" } }, { share: { of: "rest" }, due: { on: "before_event", days: 30 } }];
  const HALF_WORDS = ["£6,444.90", "£6,444.90 by 6 May 2027"];
  const IN_FULL: PlanPart[] = [{ share: { of: "rest" }, due: { on: "acceptance" } }];
  const venueSets = (parts: PlanPart[] | null): void => { usual = parts; saves += 1; };
  const termsSent = (at = 0): readonly PlanPart[] | undefined => sent[at]?.schedule?.parts.map(({ share, due }) => ({ share, due }));
  /** What is said of where the payments come from, and whether others are offered in their place. */
  const word = (): readonly [string, boolean] => {
    const [now, since] = [screen.queryByTestId("pays-from-usual")?.textContent ?? "", screen.queryByTestId("pays-turned")?.textContent ?? ""];
    return [`${now}${since}`, screen.queryByTestId("pays-usual") !== null];
  };
  let away = 0;
  const focusPage = (): void => {
    away += 5_000;
    vi.spyOn(performance, "now").mockReturnValue(1_000_000 + away);
    fireEvent(window, new Event("focus"));
  };
  /** Somebody comes back to the page, a while after the last time, and all that is asked for then is answered. */
  async function comeBack(): Promise<void> {
    focusPage();
    await act(async () => { await settled(); });
  }
  async function writeWith(parts: PlanPart[] | null): Promise<void> {
    usual = parts;
    await open();
    await priceTheDay();
    await act(async () => { await settled(); });
  }

  it("are read for each proposal that is opened: one opened after the change starts with them as they are now", async () => {
    second = proposal({ id: SECOND, title: "Reid wedding" });
    await writeWith(THREE);
    expect(comes()).toEqual(THREE_WORDS);
    venueSets(HALF);
    const arrive = held();
    await turnTo(SECOND, "Reid wedding");
    await priceTheDay();
    // Nor do the older ones stand there meanwhile.
    expect(block().textContent).toContain("Reading the venue’s usual payments…");
    save();
    expect(sent).toEqual([]);
    arrive();
    await waitFor(() => { expect(comes()).toEqual(HALF_WORDS); });
    expect(word()).toEqual([FROM_USUAL, false]);
    save();
    await screen.findByText("Version 1 is saved.");
    expect([termsSent(), times(PLAN)]).toEqual([HALF, 2]);
  });

  it("stay as somebody has read them, are said to have changed since, and are the new ones after a press", async () => {
    await writeWith(THREE);
    venueSets(HALF);
    expect(word()).toEqual([FROM_USUAL, false]);
    await comeBack();
    expect(comes()).toEqual(THREE_WORDS);
    expect(word()).toEqual([CHANGED, true]);
    expect([at("pays-turned").getAttribute("role"), at("pays-usual").textContent]).toEqual(["status", "Use the venue’s usual payments"]);
    press("pays-usual");
    expect(comes()).toEqual(HALF_WORDS);
    expect(word()).toEqual([FROM_USUAL, false]);
    expect(document.activeElement?.textContent).toBe("Payments");
    save();
    await screen.findByText("Version 1 is saved.");
    expect(termsSent()).toEqual(HALF);
  });

  it("are saved as they stand on the screen where nobody takes the new ones, and those can change again", async () => {
    await writeWith(THREE);
    venueSets(HALF);
    await comeBack();
    press("pays-usual");
    venueSets(IN_FULL);
    await comeBack();
    expect([comes(), word()]).toEqual([HALF_WORDS, [CHANGED, true]]);
    save();
    await screen.findByText("Version 1 is saved.");
    expect(termsSent()).toEqual(HALF);
  });

  it("are not spoken of over rows that somebody changed by hand, until those are the older ones again", async () => {
    await writeWith(THREE);
    type("pays-0-figure", "30");
    venueSets(HALF);
    await comeBack();
    expect(comes()[0]).toBe("£3,866.94");
    expect(word()).toEqual(["", false]);
    type("pays-0-figure", "25");
    expect(word()).toEqual([CHANGED, true]);
    // Left out and brought back, they are still the older ones.
    press("pays-out");
    press("pays-undo");
    expect([comes(), word()]).toEqual([THREE_WORDS, [CHANGED, true]]);
  });

  it("stay where the venue has stopped using any, and nothing is offered in their place", async () => {
    await writeWith(THREE);
    venueSets(null);
    await comeBack();
    expect([comes(), word()]).toEqual([THREE_WORDS, [STOPPED, false]]);
    save();
    await screen.findByText("Version 1 is saved.");
    expect(termsSent()).toEqual(THREE);
  });

  it("stand as they did where they cannot be read on coming back, hold no save, and are told of the next time", async () => {
    await writeWith(THREE);
    venueSets(HALF);
    instead[PLAN] = () => refusal(500, "INTERNAL", "Failed");
    await comeBack();
    expect([times(PLAN), comes(), word(), screen.queryByTestId("pays-unread")]).toEqual([2, THREE_WORDS, [FROM_USUAL, false], null]);
    await comeBack();
    expect([times(PLAN), comes(), word()]).toEqual([3, THREE_WORDS, [CHANGED, true]]);
    instead[PLAN] = () => refusal(500, "INTERNAL", "Failed");
    await comeBack();
    save();
    await screen.findByText("Version 1 is saved.");
    expect(termsSent()).toEqual(THREE);
  });

  it("are offered, and do not come in by themselves, once this version was said to be without them", async () => {
    instead[PLAN] = () => refusal(500, "INTERNAL", "Failed");
    await writeWith(HALF);
    expect(at("pays-unread").textContent).toContain("so this version says nothing about when it is to be paid");
    await comeBack();
    expect([block().textContent?.includes("This version says nothing about when it is to be paid."), word()]).toEqual([true, ["", true]]);
    save();
    await screen.findByText("Version 1 is saved.");
    expect(sent[0]).not.toHaveProperty("schedule");
  });

  it("have not been stopped by an API from before there were any, and are offered once a newer one answers", async () => {
    await writeWith(THREE);
    instead[PLAN] = missing;
    await comeBack();
    expect([times(PLAN), comes(), word()]).toEqual([2, THREE_WORDS, [FROM_USUAL, false]]);
    cleanup();
    await settled();
    forgetProposalMemory();
    instead[PLAN] = missing;
    await writeWith(HALF);
    const NOTHING_SAID = "This version says nothing about when it is to be paid.";
    expect([block().textContent?.includes(NOTHING_SAID), word()]).toEqual([true, ["", false]]);
    // What was read there stays: no payments come into it unasked.
    await comeBack();
    expect([block().textContent?.includes(NOTHING_SAID), word()]).toEqual([true, ["", true]]);
    press("pays-usual");
    expect([comes(), word()]).toEqual([HALF_WORDS, [FROM_USUAL, false]]);
  });

  it("go by the last time that somebody came back, whichever answer is there first", async () => {
    await writeWith(THREE);
    let late: (response: Response) => void = () => undefined;
    instead[PLAN] = () => new Promise<Response>((done) => { late = done; });
    venueSets(HALF);
    const older = answer("GET", "/venues/v1/payment-plan", null);
    focusPage();
    venueSets(IN_FULL);
    await comeBack();
    // The window and the page both say so, and one read answers both.
    fireEvent(document, new Event("visibilitychange"));
    await act(async () => { await settled(); });
    expect([times(PLAN), word()]).toEqual([3, [CHANGED, true]]);
    await act(async () => { late(older); await settled(); });
    press("pays-usual");
    expect([comes(), word()]).toEqual([["£12,889.80"], [FROM_USUAL, false]]);
  });

  it("are no news where the venue saved the same ones again, or went back to them", async () => {
    await writeWith(THREE);
    venueSets(THREE);
    await comeBack();
    expect([times(PLAN), word()]).toEqual([2, [FROM_USUAL, false]]);
    venueSets(HALF);
    await comeBack();
    expect(word()).toEqual([CHANGED, true]);
    venueSets(THREE);
    await comeBack();
    expect([comes(), word()]).toEqual([THREE_WORDS, [FROM_USUAL, false]]);
  });

  it("are the new ones, without a word, where none had come onto the screen yet", async () => {
    usual = THREE;
    await open();
    await act(async () => { await settled(); });
    venueSets(HALF);
    await comeBack();
    await priceTheDay();
    expect([comes(), word()]).toEqual([HALF_WORDS, [FROM_USUAL, false]]);
  });

  /** A message and no line yet, so no payments either, and the desk is left. */
  async function writeOnlyAMessage(): Promise<void> {
    usual = THREE;
    await open();
    await act(async () => { await settled(); });
    type("composer-message", "Thank you for coming to see us.");
  }

  it("do not come in as they were at an earlier opening that showed none, where this one cannot read them", async () => {
    await writeOnlyAMessage();
    await openAgain(HALF, lineDown);
    await priceTheDay();
    expect([comes(), word()]).toEqual([[], ["", false]]);
    expect(at("pays-unread").textContent).toContain("so this version says nothing about when it is to be paid");
    save();
    await screen.findByText("Version 1 is saved.");
    expect(sent[0]?.schedule).toBeUndefined();
  });

  it.each([["changed them", HALF, HALF_WORDS, FROM_USUAL], ["stopped using any", null, [], ""]] as const)("come in as they are now where that opening showed none and this one's answer is late, once the venue has %s", async (_what, parts, words, from) => {
    await writeOnlyAMessage();
    let arrive: () => void = () => undefined;
    await openAgain(parts === null ? null : [...parts], () => new Promise<Response>((done) => { arrive = () => { done(answer("GET", "/venues/v1/payment-plan", null)); }; }));
    await priceTheDay();
    expect([comes(), block().textContent?.includes("Reading the venue’s usual payments…")]).toEqual([[], true]);
    arrive();
    await act(async () => { await settled(); });
    expect([comes(), word()]).toEqual([words, [from, false]]);
  });

  it("are the ones that were read in a first version that somebody takes up again, with the true word of them", async () => {
    second = proposal({ id: SECOND, title: "Reid wedding" });
    await writeWith(THREE);
    await turnTo(SECOND, "Reid wedding");
    await turnTo(PROPOSAL, "Fraser wedding");
    await act(async () => { await settled(); });
    expect([comes(), word()]).toEqual([THREE_WORDS, [FROM_USUAL, false]]);
    await turnTo(SECOND, "Reid wedding");
    venueSets(HALF);
    await turnTo(PROPOSAL, "Fraser wedding");
    await waitFor(() => { expect(word()).toEqual([CHANGED, true]); });
    expect(comes()).toEqual(THREE_WORDS);
    // And so when the desk itself was left.
    cleanup();
    await settled();
    await open();
    await waitFor(() => { expect(word()).toEqual([CHANGED, true]); });
    save();
    await screen.findByText("Version 1 is saved.");
    expect(termsSent()).toEqual(THREE);
  });

  const lineDown = (): Promise<Response> => Promise.reject(new TypeError("Failed to fetch"));
  const tooMany = (): Response => new Response(JSON.stringify({ error: "Too many", code: "RATE_LIMITED", retryAfterSeconds: 0.05 }), { status: 429, headers: { "content-type": "application/json" } });
  /** The desk is left, the venue's payments become these, and somebody comes back to the version they had begun. */
  async function openAgain(parts: PlanPart[] | null, reads?: () => Response | Promise<Response>): Promise<void> {
    cleanup();
    await settled();
    venueSets(parts);
    if (reads !== undefined) instead[PLAN] = reads;
    await open();
    await act(async () => { await settled(); });
  }

  it("are not said to be the venue's in a version taken up again whose reading of them fails, and can be asked for again", async () => {
    await writeWith(THREE);
    await openAgain(HALF, lineDown);
    expect([comes(), word()]).toEqual([THREE_WORDS, ["", false]]);
    expect(at("pays-unread").textContent).toContain("The venue’s usual payments could not be read.");
    expect(at("pays-unread").textContent).not.toContain("this version says nothing");
    press("pays-usual-retry");
    await waitFor(() => { expect(word()).toEqual([CHANGED, true]); });
    expect([comes(), screen.queryByTestId("pays-unread"), document.activeElement?.textContent]).toEqual([THREE_WORDS, null, "Payments"]);
  });

  it("are saved as they stood where they cannot be read in a version taken up again", async () => {
    await writeWith(THREE);
    await openAgain(HALF, lineDown);
    expect(word()).toEqual(["", false]);
    save();
    await screen.findByText("Version 1 is saved.");
    expect(termsSent()).toEqual(THREE);
  });

  it("are waited for at Save in a version taken up again, as in a new one, and then said to have changed", async () => {
    await writeWith(THREE);
    cleanup();
    await settled();
    venueSets(HALF);
    const arrive = held();
    await open();
    expect(block().textContent).toContain("Reading the venue’s usual payments…");
    save();
    await act(async () => { await settled(); });
    expect([sent, said("composer-waits")]).toEqual([[], "Save again once the venue’s usual payments are there: a version is saved with the payments you have read."]);
    arrive();
    await waitFor(() => { expect(word()).toEqual([CHANGED, true]); });
    expect([comes(), said("composer-waits")]).toEqual([THREE_WORDS, ""]);
    save();
    await screen.findByText("Version 1 is saved.");
    expect(termsSent()).toEqual(THREE);
  });

  it("are asked for by each opening on a phone too, and what an earlier one read is not said to be how they stand", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
      matches: false, media: query, onchange: null, addListener: () => undefined, removeListener: () => undefined,
      addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false,
    }));
    usual = THREE;
    await open();
    await act(async () => { await settled(); });
    fireEvent.click(screen.getByRole("button", { name: /Back to proposals/u }));
    await act(async () => { await settled(); });
    venueSets(HALF);
    instead[PLAN] = lineDown;
    await turnTo(PROPOSAL, "Fraser wedding");
    await priceTheDay();
    expect([times(PLAN), word()]).toEqual([2, ["", false]]);
    expect(at("pays-unread").textContent).toContain("so this version says nothing about when it is to be paid");
  });

  it("are read by the page itself once the limit is over in a version taken up again, and nothing is claimed until then", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    await writeWith(THREE);
    await openAgain(HALF, tooMany);
    expect([comes(), word()]).toEqual([THREE_WORDS, ["", false]]);
    await waitFor(() => { expect(word()).toEqual([CHANGED, true]); }, { timeout: 4_000 });
    expect([times(PLAN), screen.queryByTestId("pays-unread")]).toEqual([3, null]);
  });

  it("stay on the screen, and the keyboard in them, while the page reads them again by itself, and Save waits", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    await writeWith(THREE);
    await openAgain(HALF, tooMany);
    at("pays-1-days").focus();
    const arrive = held();
    await waitFor(() => { expect(times(PLAN)).toBe(3); }, { timeout: 4_000 });
    expect([comes(), document.activeElement, screen.queryByTestId("pays-unread")]).toEqual([THREE_WORDS, at("pays-1-days"), null]);
    expect(block().textContent).toContain("Reading the venue’s usual payments…");
    save();
    await act(async () => { await settled(); });
    expect(sent).toEqual([]);
    arrive();
    await waitFor(() => { expect(word()).toEqual([CHANGED, true]); });
    expect([comes(), document.activeElement]).toEqual([THREE_WORDS, at("pays-1-days")]);
    expect(block().textContent).not.toContain("Reading the venue’s usual payments…");
  });

  it("stay said to be unread while somebody writes in them, and are asked for again by a press", async () => {
    await writeWith(THREE);
    await openAgain(HALF, lineDown);
    type("pays-0-figure", "30");
    expect([comes()[0], screen.queryByTestId("pays-unread") !== null]).toEqual(["£3,866.94", true]);
    const arrive = held();
    press("pays-usual-retry");
    await act(async () => { await settled(); });
    expect([comes()[0], block().textContent?.includes("Reading the venue’s usual payments…"), document.activeElement?.textContent]).toEqual(["£3,866.94", true, "Payments"]);
    arrive();
    await waitFor(() => { expect(word()).toEqual([CHANGED, true]); });
    expect(comes()[0]).toBe("£3,866.94");
  });

  it("are not said to be unread to somebody who writes payments from the start, or has left them out", async () => {
    usual = THREE;
    instead[PLAN] = lineDown;
    await open();
    await priceTheDay();
    await act(async () => { await settled(); });
    expect(screen.queryByTestId("pays-unread")).not.toBeNull();
    press("pays-say");
    expect([names().length, screen.queryByTestId("pays-unread"), document.activeElement]).toEqual([2, null, at("pays-0-figure")]);
    press("pays-out");
    expect([names().length, screen.queryByTestId("pays-unread")]).toEqual([0, null]);
  });

  it("are heard to have changed as a version is opened again: the line for it is there before its words", async () => {
    await writeWith(THREE);
    let arrive: () => void = () => undefined;
    await openAgain(HALF, () => new Promise<Response>((done) => { arrive = () => { done(answer("GET", "/venues/v1/payment-plan", null)); }; }));
    const line = at("pays-turned");
    expect([line.getAttribute("role"), line.textContent]).toEqual(["status", ""]);
    arrive();
    await waitFor(() => { expect(word()).toEqual([CHANGED, true]); });
    expect(at("pays-turned")).toBe(line);
  });

  it.each([["changed them", HALF, [CHANGED, true]], ["stopped using any", null, [STOPPED, false]]] as const)("are not said beside Save to be there once the venue has %s", async (_what, parts, words) => {
    usual = THREE;
    const arrive = held();
    await open();
    await priceTheDay();
    save();
    arrive();
    await waitFor(() => { expect(said("composer-waits")).toBe("The venue’s usual payments are there now. Save again if they are right."); });
    venueSets(parts === null ? null : [...parts]);
    await comeBack();
    expect([word(), said("composer-waits")]).toEqual([words, ""]);
  });

  it("take no press in the half second after the word of them has moved the rows, and take the next", async () => {
    await writeWith(THREE);
    venueSets(HALF);
    let now = 5_000_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    fireEvent(window, new Event("focus"));
    await waitFor(() => { expect(word()).toEqual([CHANGED, true]); });
    const finger = (): void => {
      const remove = at("pays-0-remove");
      fireEvent.pointerDown(remove);
      fireEvent.click(remove);
    };
    finger();
    expect(names()).toHaveLength(3);
    await act(async () => { await new Promise((done) => { requestAnimationFrame(() => { done(undefined); }); }); });
    now += 400;
    finger();
    expect(names()).toHaveLength(3);
    now += 200;
    finger();
    expect(names()).toHaveLength(2);
  });

  it("take no press at Save in the half second after they came in above it, and take the next", async () => {
    usual = THREE;
    const arrive = held();
    await open();
    await priceTheDay();
    let now = 5_000_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    arrive();
    await waitFor(() => { expect(comes()).toEqual(THREE_WORDS); });
    await act(async () => { await new Promise((done) => { requestAnimationFrame(() => { done(undefined); }); }); });
    const finger = (): void => {
      fireEvent.pointerDown(at("composer-save"));
      fireEvent.click(at("composer-save"));
    };
    now += 400;
    finger();
    await act(async () => { await settled(); });
    expect(sent).toEqual([]);
    now += 200;
    finger();
    await screen.findByText("Version 1 is saved.");
    expect(termsSent()).toEqual(THREE);
  });

  it("hold off no press on the quote above them as they come in, nor as the word that they have changed does", async () => {
    usual = THREE;
    const arrive = held();
    await open();
    await priceTheDay();
    vi.spyOn(performance, "now").mockReturnValue(1_000_000);
    const finger = (): void => {
      fireEvent.pointerDown(at("add-quote-line"));
      fireEvent.click(at("add-quote-line"));
    };
    arrive();
    await waitFor(() => { expect(comes()).toEqual(THREE_WORDS); });
    finger();
    expect(screen.queryByTestId("quote-desc-2")).not.toBeNull();
    venueSets(HALF);
    focusPage();
    await waitFor(() => { expect(word()).toEqual([CHANGED, true]); });
    finger();
    expect(screen.queryByTestId("quote-desc-3")).not.toBeNull();
    // That word goes again: scrolled to its end, the whole form comes down with it.
    venueSets(THREE);
    focusPage();
    await waitFor(() => { expect(word()).toEqual([FROM_USUAL, false]); });
    finger();
    expect(screen.queryByTestId("quote-desc-4")).toBeNull();
  });

  it("are not said to be unread over the payments that a later version has of its own", async () => {
    withVersion(THREE_PAYMENTS);
    usual = HALF;
    instead[PLAN] = lineDown;
    await open();
    await act(async () => { await settled(); });
    expect([times(PLAN), comes(), word(), screen.queryByTestId("pays-unread")]).toEqual([1, THREE_WORDS, ["", false], null]);
  });

  it("stay said to have changed while somebody writes in the rows below, which do not jump under them", async () => {
    await writeWith(THREE);
    venueSets(HALF);
    await comeBack();
    type("pays-0-figure", "2");
    expect(word()).toEqual([CHANGED, true]);
    type("pays-0-figure", "30");
    expect([comes()[0], word()]).toEqual(["£3,866.94", [CHANGED, true]]);
    press("pays-usual");
    expect([comes(), word()]).toEqual([HALF_WORDS, [FROM_USUAL, false]]);
  });

  it("give back what somebody wrote where the button above it was pressed, until they write on", async () => {
    await writeWith(THREE);
    venueSets(HALF);
    await comeBack();
    type("pays-0-figure", "30");
    const wrote = comes();
    press("pays-usual");
    expect(comes()).toEqual(HALF_WORDS);
    press("pays-undo");
    expect([comes(), document.activeElement, screen.queryByTestId("pays-undo")]).toEqual([wrote, at("pays-out"), null]);
    // So too where they were left out first. Once somebody writes in the venue's, nothing of theirs is behind them any more.
    press("pays-out");
    press("pays-usual");
    expect(comes()).toEqual(HALF_WORDS);
    press("pays-undo");
    expect(comes()).toEqual(wrote);
    press("pays-out");
    press("pays-usual");
    type("pays-0-figure", "40");
    expect(screen.queryByTestId("pays-undo")).toBeNull();
  });

  it("give nothing back where the venue's own older ones stood, which nobody wrote", async () => {
    await writeWith(THREE);
    venueSets(HALF);
    await comeBack();
    press("pays-usual");
    expect([comes(), screen.queryByTestId("pays-undo")]).toEqual([HALF_WORDS, null]);
    press("pays-out");
    press("pays-usual");
    expect([comes(), screen.queryByTestId("pays-undo")]).toEqual([HALF_WORDS, null]);
  });

  it.each(["pays-usual-retry", "pays-usual"])("leave the keyboard on their title where %s goes by itself and there are no rows", async (button) => {
    usual = THREE;
    instead[PLAN] = lineDown;
    await open();
    await priceTheDay();
    await act(async () => { await settled(); });
    if (button === "pays-usual") {
      // Something was pressed here before, which says nothing of what goes by itself now.
      await comeBack();
      press("pays-say");
      press("pays-out");
    }
    at(button).focus();
    expect(document.activeElement).toBe(at(button));
    if (button === "pays-usual") venueSets(null);
    await comeBack();
    expect([screen.queryByTestId(button), document.activeElement?.textContent]).toEqual([null, "Payments"]);
  });

  it("leave the keyboard on their title where they come in by themselves over the button to say when", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    usual = THREE;
    instead[PLAN] = tooMany;
    await open();
    await priceTheDay();
    at("pays-say").focus();
    await waitFor(() => { expect(comes()).toEqual(THREE_WORDS); }, { timeout: 4_000 });
    expect(document.activeElement?.textContent).toBe("Payments");
  });

  it.each([["went back to them", THREE, [FROM_USUAL, false]], ["stopped using any", null, [STOPPED, false]]] as const)("leave the keyboard on their title where the button it stood on goes, as the venue %s", async (_what, parts, words) => {
    await writeWith(THREE);
    venueSets(HALF);
    await comeBack();
    at("pays-usual").focus();
    venueSets(parts === null ? null : [...parts]);
    await comeBack();
    expect(word()).toEqual(words);
    expect(document.activeElement?.textContent).toBe("Payments");
  });

  it("give the keyboard to what a press opens, though the button that it stood on goes with the press", async () => {
    usual = THREE;
    await open();
    await priceTheDay();
    press("pays-out");
    // A press in a browser puts the keyboard on the button first.
    at("pays-say").focus();
    press("pays-say");
    expect(document.activeElement).toBe(at("pays-0-figure"));
    press("pays-out");
    at("pays-usual").focus();
    press("pays-usual");
    expect(document.activeElement).toBe(at("pays-out"));
  });

  it("take the keyboard from nowhere else as that button goes", async () => {
    await writeWith(THREE);
    venueSets(HALF);
    await comeBack();
    at("composer-message").focus();
    venueSets(null);
    await comeBack();
    expect([word(), document.activeElement]).toEqual([[STOPPED, false], at("composer-message")]);
  });

  it("stay beside an AI draft that takes the place of a message somebody wrote, with the true word of them", async () => {
    ai.available = true;
    onTestFinished(() => { ai.available = false; });
    const draft = AIDraftSchema.parse({
      schemaVersion: AI_ASSISTANT_SCHEMA_VERSION, useCase: "proposal_draft", title: "Message", body: "A message to read through.", blockedUnsafeClaims: [], safeLanguageApplied: false,
      humanReviewRequired: true, provenance: "ai_generated", evidenceStatus: "unverified", sendState: "draft_only", generatedAt: NOW, digest: "d".repeat(64),
    });
    instead["POST /proposals/p1/message-draft"] = () => json(200, { data: { draft, drewOn: { event: true, enquiry: false, clientWords: false } } });
    await writeWith(THREE);
    type("composer-message", "My own words.");
    venueSets(HALF);
    await comeBack();
    press("ai-draft-ask");
    await screen.findByTestId("ai-draft-use");
    press("ai-draft-use");
    await waitFor(() => { expect(at("composer-message").value).toBe("A message to read through."); });
    expect([comes(), word()]).toEqual([THREE_WORDS, [CHANGED, true]]);
  });

  it("stay beside a template that takes the place of the message, with the true word of them", async () => {
    const TEMPLATE = "55555555-5555-4555-8555-555555555555";
    instead["GET /venues/v1/proposal-templates"] = () => json(200, { data: [{
      id: TEMPLATE, venueId: VENUE, spaceId: null, roomName: null, roomListed: true, occasion: null, name: "Wedding", message: "Here is your day.", lines: [],
      readable: true, createdAt: NOW, updatedAt: NOW, updatedByName: null,
    }] });
    const event = (): Response => json(200, { data: { facts: facts(), spaceId: null } });
    instead["GET /proposals/p1/event"] = event;
    instead["GET /venues/v1/pricing"] = () => json(200, { data: [] });
    await writeWith(THREE);
    venueSets(HALF);
    await comeBack();
    instead["GET /proposals/p1/event"] = event;
    press("template-toggle");
    const use = await screen.findByTestId(`template-use-${TEMPLATE}`);
    await waitFor(() => { expect(use.getAttribute("aria-disabled")).not.toBe("true"); });
    press(`template-use-${TEMPLATE}`);
    press("template-replace");
    await waitFor(() => { expect(at("composer-message").value).toBe("Here is your day."); });
    expect([comes(), word()]).toEqual([THREE_WORDS, [CHANGED, true]]);
  });
});

describe("a yes that the office writes down", () => {
  it("says above the press which payments go with it", async () => {
    withVersion(THREE_PAYMENTS);
    row = { ...row, status: "sent", sentVersion: 1, sentAt: NOW, hasLink: true };
    render(<MemoryRouter><ProposalsDesk /></MemoryRouter>);
    fireEvent.click(await screen.findByTestId(`proposal-row-${PROPOSAL}`));
    fireEvent.click(await screen.findByTestId("accept-open"));
    await waitFor(() => { expect(said("answer-goes-with")).toBe("With version 1 go its payments: £3,222.45 is due on acceptance, £6,444.90 by 6 April 2027 and £3,222.45 by 22 May 2027."); });
    expect(at("answer-save").getAttribute("aria-describedby")?.split(" ")).toContain(at("answer-goes-with").id);
    fireEvent.click(screen.getByLabelText("They decline it"));
    expect(screen.queryByTestId("answer-goes-with")).toBeNull();
  });
});
