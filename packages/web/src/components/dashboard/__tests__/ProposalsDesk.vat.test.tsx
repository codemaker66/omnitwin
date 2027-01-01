import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { CreateQuoteSchema, otherVatOf, quoteMoney, type CreateQuote, type ProposalVersionPayload, type VatTreatment, type VenueVat } from "@omnitwin/types";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { NOTHING_SAID, VAT_ADDED, VAT_INCLUDED } from "../../../test/quote-with-vat.js";
import { ProposalsDesk } from "../ProposalsDesk.js";
import { forgetProposalMemory } from "../proposals/proposal-memory.js";

// ---------------------------------------------------------------------------
// VAT on the quote as the booker writes it (T-NNN): the line's word, the tick,
// the total under the lines, and a save that stores the total that was read or
// nothing. The stand-in is the network itself, and answers as the API does:
// it holds the figures sent against its own.
// ---------------------------------------------------------------------------

const VENUE = "11111111-1111-4111-8111-111111111111";
const PROPOSAL = "22222222-2222-4222-8222-222222222222";
const QUOTE = "33333333-3333-4333-8333-333333333333";
const [ROOM, LUNCH, TECHNICIAN] = ["44444444-4444-4444-8444-444444444401", "44444444-4444-4444-8444-444444444402", "44444444-4444-4444-8444-444444444403"] as const;
const ADA: AuthUser = { id: "u1", email: "ada@example.test", role: "staff", platformRole: "none", venueId: VENUE, name: "Ada Fraser" };
/** 14:30 in Glasgow on Tuesday 29 December 2026. */
const NOW = "2026-12-29T14:30:00.000Z";
const TURNED_AT = "2026-12-29T14:05:00.000Z";

type Json = Record<string, unknown>;
type Registered = Exclude<VenueVat, { basis: "not_registered" }>;
const registered = (over: Partial<Registered> = {}): Registered => ({ basis: "included", number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: [], ...over });
const BEFORE_VAT = registered({ basis: "added" });

/** What the stand-in keeps, and what it answers with. */
let venue: { vat: VenueVat | null; since: string | null };
/** The day whose rate it takes. */
let day: string;
let row: Json;
let versions: { readonly version: number; readonly payload: ProposalVersionPayload }[];
let quotes: CreateQuote[];
let asked: string[];
/** Answers in place of the API's own, by "METHOD /path", the venue being v1 and the proposal p1. */
let instead: Partial<Record<string, () => Response | Promise<Response>>>;

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refusal = (status: number, code: string, error: string, details?: unknown): Response => json(status, { error, code, details });
const missing = (): Response => refusal(404, "NOT_FOUND", "Not found");

function price(id: string, name: string, type: "flat_rate" | "per_head" | "per_hour", amount: string, vatTreatment: VatTreatment | null = null): Json {
  return {
    id, venueId: VENUE, spaceId: null, name, type, amount, currency: "GBP", minHours: null, minGuests: null, tiers: null,
    dayOfWeekModifiers: null, seasonalModifiers: null, isActive: true, validFrom: null, validTo: null, vatTreatment,
  };
}
const PRICES = [price(ROOM, "Meeting room", "flat_rate", "450.00", "exempt"), price(LUNCH, "Lunch", "per_head", "18.50"), price(TECHNICIAN, "Technician", "per_hour", "35.00")];

function writeQuote(body: unknown): Response {
  const read = CreateQuoteSchema.safeParse(body);
  if (!read.success) return refusal(400, "VALIDATION_ERROR", "Validation failed", read.error.issues);
  const { vat, lineItems } = read.data;
  const stands = { ...venue, vatMinor: null, totalMinor: null };
  if (vat === undefined && venue.vat?.basis === "added") return refusal(409, "QUOTE_VAT_NOT_STATED", "This page is older.", stands);
  if (vat !== undefined && vat.basis !== venue.vat?.basis) return refusal(409, "VENUE_VAT_CHANGED", "Changed.", stands);
  const money = quoteMoney(vat?.basis ?? "not_registered", lineItems.map((line) => ({ lineTotalMinor: line.quantity * line.unitAmountMinor, treatment: line.vatTreatment ?? "outside" })), day);
  if (vat !== undefined && (vat.vatMinor !== money.vatMinor || vat.totalMinor !== money.totalMinor)) {
    return refusal(409, "QUOTE_TOTAL_CHANGED", "Another total.", { ...venue, vatMinor: money.vatMinor, totalMinor: money.totalMinor });
  }
  quotes.push(read.data);
  return json(201, { data: {
    id: QUOTE, venueId: VENUE, opportunityId: null, proposalId: PROPOSAL, enquiryId: null, spaceId: null, name: read.data.name, status: "draft", currency: "GBP",
    subtotalMinor: money.subtotalMinor, totalMinor: money.totalMinor, vatBasis: vat?.basis ?? null, vatMinor: vat === undefined ? null : money.vatMinor,
    validUntil: null, supersededByQuoteId: null, notes: null, createdBy: "u1", createdAt: NOW, updatedAt: NOW, deletedAt: null,
    lineItems: lineItems.map((line, index) => ({
      id: `line-${String(index)}`, quoteId: QUOTE, pricingRuleId: line.pricingRuleId ?? null, description: line.description, quantity: line.quantity,
      unitAmountMinor: line.unitAmountMinor, lineTotalMinor: line.quantity * line.unitAmountMinor, sortOrder: index,
      vatTreatment: line.vatTreatment ?? null, vatRateBp: money.lineVat?.[index]?.rateBasisPoints ?? null, vatMinor: money.lineVat?.[index]?.vatMinor ?? null,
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

function answer(method: string, path: string, body: unknown): Response {
  switch (`${method} ${path}`) {
    case "GET /proposals/desk": return json(200, { data: [row], meta: { total: 1, limit: 50, offset: 0 }, statusCounts: { [String(row["status"])]: 1 } });
    case "GET /proposals/p1": return json(200, { data: row });
    case "GET /proposals/p1/versions/latest": return versions.length === 0 ? missing() : json(200, { data: latestVersion() });
    case "GET /proposals/p1/history":
    case "GET /proposals/p1/comments":
    case "GET /venues/v1/spaces": return json(200, { data: [] });
    case "GET /venues/v1/pricing": return json(200, { vat: venue.vat, data: PRICES.map((rate) => ({ ...rate, otherVat: otherVatOf(rate["vatTreatment"] as VatTreatment | null, venue.vat) ?? undefined })) });
    case "GET /venues/v1/billing-details": return json(200, { data: {
      legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat: venue.vat, revision: 1, updatedAt: NOW, updatedBy: "Morag Baillie",
    } });
    case "POST /quotes": return writeQuote(body);
    case `DELETE /quotes/${QUOTE}`: return new Response(null, { status: 204 });
    case "POST /proposals/p1/versions": return json(201, { data: keepVersion(body as ProposalVersionPayload) });
    default: return missing();
  }
}

const proposal = (over: Json = {}): Json => ({
  id: PROPOSAL, venueId: VENUE, opportunityId: null, enquiryId: null, configurationId: null, title: "Autumn gala", status: "draft", currentVersion: 0, shareCode: null,
  sentAt: null, createdBy: "u1", createdAt: "2026-12-19T09:00:00.000Z", updatedAt: "2026-12-21T09:00:00.000Z", deletedAt: null, dealTitle: null,
  clientName: "Ada Client", eventDate: "2027-11-20", guestCount: 40, eventType: "conference", latestTotalMinor: null, latestCurrency: null, linkOpenedAt: null,
  sentVersion: null, linkOpen: false, deposit: null, agreement: null, ...over,
});
/** The proposal with a first version that has this quote. */
function withVersion(quote: ProposalVersionPayload["quote"], over: Json = {}): void {
  row = proposal(over);
  versions = [];
  keepVersion({ schemaVersion: "venviewer.proposal-version.v1", title: "Autumn gala", clientMessage: "Here is your day.", configurationId: null, layoutRevision: null, capacityNote: null, quote });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  forgetProposalMemory();
  venue = { vat: registered(), since: null };
  day = "2026-12-29";
  row = proposal();
  versions = [];
  quotes = [];
  asked = [];
  instead = {};
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const [method, path] = [init?.method ?? "GET", new URL(input, "http://api.test").pathname.replace(VENUE, "v1").replace(PROPOSAL, "p1")];
    asked.push(`${method} ${path}`);
    const other = instead[`${method} ${path}`];
    if (other !== undefined) return Promise.resolve(other());
    return Promise.resolve(answer(method, path, typeof init?.body === "string" ? JSON.parse(init.body) as unknown : null));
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
/** What the composer says of its quote, from its heading to its last word. */
const quoteWords = (): string => screen.getByText("Quote", { selector: ".pr-quote__title" }).parentElement?.textContent ?? "";
const field = (id: string): HTMLInputElement => screen.getByTestId<HTMLInputElement>(id);
const type = (id: string, value: string): void => { fireEvent.change(screen.getByTestId(id), { target: { value } }); };
const press = (id: string): void => { fireEvent.click(screen.getByTestId(id)); };
const save = (): void => { press("composer-save"); };
const times = (request: string): number => asked.filter((one) => one === request).length;

async function open(): Promise<void> {
  render(<MemoryRouter><ProposalsDesk /></MemoryRouter>);
  fireEvent.click(await screen.findByTestId(`proposal-row-${PROPOSAL}`));
  const heading = await screen.findByRole("heading", { level: 2, name: "Autumn gala" });
  await waitFor(() => { expect(document.activeElement).toBe(heading); });
  await screen.findByTestId("composer-message");
}
/** One line typed by hand. */
function writeLine(index: number, description: string, quantity: string, pounds: string): void {
  press("add-quote-line");
  type(`quote-desc-${String(index)}`, description);
  type(`quote-qty-${String(index)}`, quantity);
  type(`quote-price-${String(index)}`, pounds);
}
/** The conference of the price list: the room, lunch for forty and four hours of a technician. Five presses and one field. */
async function priceTheDay(): Promise<void> {
  press("price-list-toggle");
  await screen.findByTestId(`price-${ROOM}`);
  for (const id of [ROOM, LUNCH, TECHNICIAN]) press(`price-${id}`);
  type("quote-qty-2", "4");
  await waitFor(() => { expect(said("quote-total")).toMatch(/^Comes to £/u); });
}

describe("a quote written at a venue registered for VAT", () => {
  it.each([
    ["included", "Comes to £1,330.00, including £146.66 VAT.", 14_666, 133_000],
    ["added", "Comes to £1,506.00: £1,330.00 and £176.00 VAT.", 17_600, 150_600],
  ] as const)("says what it comes to with prices that are %s, and saves that, with not a press more than without VAT", async (basis, words, vatMinor, totalMinor) => {
    venue.vat = registered({ basis });
    await open();
    await priceTheDay();
    expect(said("quote-total")).toBe(words);
    // The price's own word, and the venue's for the two that have none.
    expect([0, 1, 2].map((index) => said(`quote-vat-${String(index)}`))).toEqual(["Exempt from VAT", "20% VAT", "20% VAT"]);
    expect(screen.getByTestId("composer-save").getAttribute("aria-describedby")?.split(" ")).toContain(screen.getByTestId("quote-total").id);
    save();
    expect(await screen.findByText("Version 1 is saved.")).toBeDefined();
    expect(quotes).toHaveLength(1);
    expect(quotes[0]?.vat).toEqual({ basis, vatMinor, totalMinor });
    expect(quotes[0]?.lineItems.map((line) => [line.pricingRuleId, line.quantity, line.vatTreatment])).toEqual([[ROOM, 1, "exempt"], [LUNCH, 40, "standard"], [TECHNICIAN, 4, "standard"]]);
    // The version is the saved quote, VAT and all, for the client to read.
    const kept = versions[0]?.payload.quote;
    expect(kept).toMatchObject({ quoteId: QUOTE, totalMinor, vat: { basis, vatMinor } });
    expect(kept?.lineItems.map((line) => line.vat?.treatment)).toEqual(["exempt", "standard", "standard"]);
  });

  it("lets a line be put otherwise in two presses, keeps the reader's place, and counts it at once", async () => {
    venue.vat = BEFORE_VAT;
    await open();
    writeLine(0, "Crèche", "2", "50");
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £120.00: £100.00 and £20.00 VAT."); });
    const button = screen.getByRole("button", { name: "20% VAT, line 1" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    // From the price the keyboard passes the button by: it opens nothing until it is pressed.
    const order = [...(button.closest(".pr-line")?.querySelectorAll("input, button") ?? [])];
    expect(order.indexOf(button)).toBeGreaterThan(order.indexOf(field("quote-price-0")));
    fireEvent.click(button);
    const five = within(screen.getByRole("group", { name: "How line 1 stands with VAT" })).getAllByRole("button");
    expect(five.map((one) => [one.textContent, one.getAttribute("aria-pressed")]))
      .toEqual([["20% VAT", "true"], ["5% VAT", "false"], ["0% VAT", "false"], ["Exempt from VAT", "false"], ["Outside VAT", "false"]]);
    fireEvent.click(screen.getByRole("button", { name: "Exempt from VAT" }));
    expect(screen.queryByRole("group", { name: "How line 1 stands with VAT" })).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute("aria-label")).toBe("Exempt from VAT, line 1");
    expect(said("quote-total")).toBe("Comes to £100.00, with no VAT.");
    // Escape closes them and changes nothing.
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByRole("button", { name: "5% VAT" }), { key: "Escape" });
    expect(screen.queryByRole("group", { name: "How line 1 stands with VAT" })).toBeNull();
    expect(document.activeElement).toBe(button);
    save();
    await screen.findByText("Version 1 is saved.");
    expect(quotes[0]).toMatchObject({ vat: { basis: "added", vatMinor: 0, totalMinor: 10_000 }, lineItems: [{ description: "Crèche", vatTreatment: "exempt" }] });
  });

  it("keeps the price's VAT on a line whose words and price are changed by hand, and when that price is gone from the list", async () => {
    await open();
    await priceTheDay();
    type("quote-desc-0", "Meeting room and the landing");
    type("quote-price-0", "500");
    expect(said("quote-vat-0")).toBe("Exempt from VAT");
    let first = true;
    instead["POST /quotes"] = () => {
      delete instead["POST /quotes"];
      first = false;
      return refusal(404, "NOT_FOUND", "Price list entry not found");
    };
    save();
    await screen.findByText("Version 1 is saved.");
    expect(first).toBe(false);
    expect(quotes[0]?.lineItems.map((line) => [line.description, line.pricingRuleId, line.vatTreatment]))
      .toEqual([["Meeting room and the landing", undefined, "exempt"], ["Lunch", undefined, "standard"], ["Technician", undefined, "standard"]]);
  });

  it("has no total while a line is not complete, and says so", async () => {
    await open();
    press("add-quote-line");
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to a total once every line is complete."); });
    type("quote-desc-0", "Season");
    type("quote-price-0", "900000");
    expect(said("quote-total")).toBe("Comes to £900,000.00, including £150,000.00 VAT.");
  });

  it("says why there is no total where every line is there and they come to too much", async () => {
    await open();
    writeLine(0, "Season", "1", "600000");
    writeLine(1, "Second season", "1", "500000");
    await waitFor(() => { expect(said("quote-total")).toBe("The quote comes to more than £1,000,000, the most one can hold."); });
    type("quote-price-1", "4000000");
    expect(said("quote-total")).toBe("Quote line 2 can be priced at most £1,000,000 each.");
    type("quote-price-1", "");
    expect(said("quote-total")).toBe("Comes to a total once every line is complete.");
  });

  it("says that it is the VAT that makes the quote too much", async () => {
    venue.vat = BEFORE_VAT;
    await open();
    writeLine(0, "Season", "1", "900000");
    await waitFor(() => { expect(said("quote-total")).toBe("With its VAT the quote comes to more than £1,000,000, the most one can hold."); });
    save();
    await waitFor(() => { expect(said("composer-error")).toBe("With its VAT the quote comes to more than £1,000,000, the most one can hold."); });
    expect(times("POST /quotes")).toBe(0);
  });
});

describe("everything on the quote at 20%", () => {
  const WEDDINGS = registered({ basis: "added", usualTreatment: "exempt", wholeBookingOccasions: ["wedding"] });

  it("is set for an occasion the venue has named, says so, and leaves no line with another word", async () => {
    venue.vat = WEDDINGS;
    row = proposal({ eventType: "wedding" });
    await open();
    await priceTheDay();
    expect(field("quote-whole").checked).toBe(true);
    expect(screen.getByRole("checkbox", { name: "Everything on this quote at 20%" })).toBe(field("quote-whole"));
    expect(screen.getByText("Set for a wedding, as in the venue's settings.").id).toBe(field("quote-whole").getAttribute("aria-describedby"));
    expect([0, 1, 2].map((index) => said(`quote-vat-${String(index)}`))).toEqual(["20% VAT", "20% VAT", "20% VAT"]);
    expect(screen.queryByRole("button", { name: /VAT, line/u })).toBeNull();
    expect(said("quote-total")).toBe("Comes to £1,596.00: £1,330.00 and £266.00 VAT.");
    save();
    await screen.findByText("Version 1 is saved.");
    expect(quotes[0]?.lineItems.map((line) => line.vatTreatment)).toEqual(["standard", "standard", "standard"]);
  });

  it("gives each line its own word back when it is cleared, and is not ticked again by the version that follows", async () => {
    venue.vat = WEDDINGS;
    row = proposal({ eventType: "wedding" });
    await open();
    await priceTheDay();
    press("quote-whole");
    expect(screen.getByText("Cleared on this quote. The venue's settings set it for a wedding.")).toBeDefined();
    expect([0, 1, 2].map((index) => said(`quote-vat-${String(index)}`))).toEqual(["Exempt from VAT", "Exempt from VAT", "Exempt from VAT"]);
    fireEvent.click(screen.getByTestId("quote-vat-1"));
    fireEvent.click(screen.getByRole("button", { name: "20% VAT" }));
    expect(said("quote-total")).toBe("Comes to £1,478.00: £1,330.00 and £148.00 VAT.");
    save();
    await screen.findByText("Version 1 is saved.");
    await waitFor(() => { expect(said("composer-start")).toMatch(/^Starts from version 1\./u); });
    expect(field("quote-whole").checked).toBe(false);
    expect([0, 1, 2].map((index) => said(`quote-vat-${String(index)}`))).toEqual(["Exempt from VAT", "20% VAT", "Exempt from VAT"]);
    expect(said("composer-start")).not.toMatch(/VAT|Changed/u);
  });

  // What is said over the prices and beside each is what the line it adds then is.
  it("goes before each price's own VAT in the open list too, whoever set it", async () => {
    venue.vat = registered({ wholeBookingOccasions: ["reception"] });
    // The occasion as the booker's enquiry has it, by its name and not by its key.
    row = proposal({ eventType: "Drinks reception" });
    await open();
    press("price-list-toggle");
    const beside = async (): Promise<string | null> => (await screen.findByTestId(`price-${ROOM}`)).textContent;
    expect(await beside()).toBe("Meeting room£450");
    expect(screen.getByText("For a drinks reception everything is at 20% VAT.")).toBeDefined();
    press(`price-${ROOM}`);
    expect(said("quote-vat-0")).toBe("20% VAT");
    expect(screen.getByText("Set for a drinks reception, as in the venue's settings.")).toBeDefined();
    press("quote-whole");
    expect(await beside()).toBe("Meeting room£450Exempt from VAT");
    expect(screen.queryByText(/everything is at 20% VAT/u)).toBeNull();
    expect(said("quote-vat-0")).toBe("Exempt from VAT");
    // For an event that the settings do not name it is the person's own.
    cleanup();
    forgetProposalMemory();
    row = proposal({ eventType: "conference" });
    await open();
    press("price-list-toggle");
    expect(await beside()).toBe("Meeting room£450Exempt from VAT");
    press(`price-${ROOM}`);
    press("quote-whole");
    expect(screen.getByText("Everything on this quote is at 20% VAT.")).toBeDefined();
    expect(await beside()).toBe("Meeting room£450");
  });

  it("is not there where every line stands at 20% by itself, and is offered where one does not", async () => {
    await open();
    writeLine(0, "Lunch", "1", "10");
    await waitFor(() => { expect(said("quote-vat-0")).toBe("20% VAT"); });
    expect(screen.queryByTestId("quote-whole")).toBeNull();
    fireEvent.click(screen.getByTestId("quote-vat-0"));
    fireEvent.click(screen.getByRole("button", { name: "0% VAT" }));
    expect(field("quote-whole").checked).toBe(false);
    expect(field("quote-whole").getAttribute("aria-describedby")).toBeNull();
    press("quote-whole");
    expect(said("quote-vat-0")).toBe("20% VAT");
  });
});

describe("a venue that has said nothing of VAT, or is not registered for it", () => {
  it("gets one line more than before, and sends nothing of VAT", async () => {
    venue.vat = null;
    await open();
    await priceTheDay();
    expect(said("quote-total")).toBe("Comes to £1,330.00. VAT is not stated.");
    expect(quoteWords().match(/VAT/gu)).toHaveLength(1);
    expect(screen.queryByRole("link", { name: "State it in Venue settings" })).toBeNull();
    save();
    await screen.findByText("Version 1 is saved.");
    expect(quotes[0]).not.toHaveProperty("vat");
    expect(quotes[0]?.lineItems.some((line) => "vatTreatment" in line)).toBe(false);
    expect(versions[0]?.payload.quote).not.toHaveProperty("vat");
  });

  it("leads whoever may say it to where it is said", async () => {
    venue.vat = null;
    useAuthStore.getState().setUser({ ...ADA, role: "manager" });
    await open();
    writeLine(0, "Lunch", "1", "10");
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £10.00. VAT is not stated. State it in Venue settings"); });
    expect(screen.getByRole("link", { name: "State it in Venue settings" }).getAttribute("href")).toBe("/dashboard?view=settings");
  });

  it("reads not a word of VAT where the venue is not registered, and the quote keeps that it is not", async () => {
    venue.vat = { basis: "not_registered" };
    await open();
    writeLine(0, "Lunch", "2", "10");
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £20.00."); });
    expect(quoteWords()).not.toContain("VAT");
    save();
    await screen.findByText("Version 1 is saved.");
    expect(quotes[0]?.vat).toEqual({ basis: "not_registered", vatMinor: 0, totalMinor: 2_000 });
    expect(versions[0]?.payload.quote?.vat).toEqual({ basis: "not_registered", vatMinor: 0 });
  });

  it("has the composer of before with an API from before a venue could say", async () => {
    instead["GET /venues/v1/billing-details"] = missing;
    await open();
    writeLine(0, "Lunch", "2", "10");
    await waitFor(() => { expect(times("GET /venues/v1/billing-details")).toBe(1); });
    save();
    await screen.findByText("Version 1 is saved.");
    expect(screen.queryByTestId("quote-total")).toBeNull();
    expect(quoteWords()).not.toMatch(/VAT|Comes to/u);
    expect(quotes[0]).not.toHaveProperty("vat");
  });
});

describe("while how the venue stands is not known", () => {
  it("says that it is being read, saves nothing without a total, and takes a version with no quote at once", async () => {
    let answered: (value: Response) => void = () => undefined;
    instead["GET /venues/v1/billing-details"] = () => new Promise<Response>((resolve) => { answered = resolve; });
    await open();
    type("composer-message", "Here is your day.");
    save();
    await screen.findByText("Version 1 is saved.");
    writeLine(0, "Lunch", "2", "10");
    expect(quoteWords()).toContain("Reading how the venue's prices stand with VAT…");
    save();
    expect(said("composer-waits")).toBe("Save again once the total is there: a version is saved with the total you have read.");
    expect(field("quote-desc-0").value).toBe("Lunch");
    answered(answer("GET", "/venues/v1/billing-details", null));
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £20.00, including £3.33 VAT."); });
    // Whoever pressed Save hears the total they waited for beside it, once: not each total after it.
    const heard = screen.getByTestId("composer-waits");
    expect(heard.getAttribute("role")).toBe("status");
    expect(said("composer-waits")).toBe("Comes to £20.00, including £3.33 VAT. Save again if that is right.");
    type("quote-qty-0", "3");
    expect(said("quote-total")).toBe("Comes to £30.00, including £5.00 VAT.");
    expect(said("composer-waits")).toBe("");
    type("quote-qty-0", "2");
    expect(said("composer-waits")).toBe("");
    expect(times("POST /quotes")).toBe(0);
    save();
    await screen.findByText("Version 2 is saved.");
    expect(said("composer-waits")).toBe("");
  });

  it("says what is missing, where a save waited for a total and a line is not complete", async () => {
    let answered: (value: Response) => void = () => undefined;
    instead["GET /venues/v1/billing-details"] = () => new Promise<Response>((resolve) => { answered = resolve; });
    await open();
    writeLine(0, "Lunch", "2", "");
    save();
    answered(answer("GET", "/venues/v1/billing-details", null));
    await waitFor(() => { expect(said("composer-waits")).toBe("Comes to a total once every line is complete."); });
    expect(said("quote-total")).toBe("Comes to a total once every line is complete.");
  });

  it("keeps the keyboard at Try again while it reads, and takes it to the total once that is there", async () => {
    instead["GET /venues/v1/billing-details"] = () => refusal(500, "INTERNAL", "Failed");
    await open();
    writeLine(0, "Lunch", "2", "10");
    await screen.findByTestId("quote-total-unread");
    const again = screen.getByTestId("quote-vat-retry");
    const readAgain = async (): Promise<(value: Response) => void> => {
      let answered: (value: Response) => void = () => undefined;
      instead["GET /venues/v1/billing-details"] = () => new Promise<Response>((resolve) => { answered = resolve; });
      const before = times("GET /venues/v1/billing-details");
      fireEvent.click(again);
      await waitFor(() => { expect(quoteWords()).toContain("Reading how the venue's prices stand with VAT…"); });
      expect(screen.queryByTestId("quote-total-unread")).toBeNull();
      expect(again.getAttribute("aria-disabled")).toBe("true");
      // Pressed again meanwhile, it asks for nothing more.
      fireEvent.click(again);
      expect(times("GET /venues/v1/billing-details")).toBe(before + 1);
      return answered;
    };
    again.focus();
    // It fails once more: said again, with the button where it was.
    (await readAgain())(refusal(500, "INTERNAL", "Failed"));
    await screen.findByTestId("quote-total-unread");
    expect(document.activeElement).toBe(again);
    expect(again.getAttribute("aria-disabled")).toBe("false");
    const answered = await readAgain();
    expect(document.activeElement).toBe(again);
    answered(answer("GET", "/venues/v1/billing-details", null));
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByTestId("quote-total")); });
    expect(said("quote-total")).toBe("Comes to £20.00, including £3.33 VAT.");
    expect(said("composer-waits")).toBe("");
  });

  it("leaves whoever has gone on to a line meanwhile where they are", async () => {
    instead["GET /venues/v1/billing-details"] = () => refusal(500, "INTERNAL", "Failed");
    await open();
    writeLine(0, "Lunch", "2", "10");
    await screen.findByTestId("quote-total-unread");
    screen.getByTestId("quote-vat-retry").focus();
    delete instead["GET /venues/v1/billing-details"];
    press("quote-vat-retry");
    field("quote-desc-0").focus();
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £20.00, including £3.33 VAT."); });
    await settled();
    expect(document.activeElement).toBe(field("quote-desc-0"));
  });

  it("says that it could not be read, and asks again at Try again or at the next save", async () => {
    instead["GET /venues/v1/billing-details"] = () => refusal(500, "INTERNAL", "Failed");
    await open();
    writeLine(0, "Lunch", "2", "10");
    await waitFor(() => { expect(said("quote-total-unread")).toContain("How the venue's prices stand with VAT could not be read, so the total cannot be worked out."); });
    const before = times("GET /venues/v1/billing-details");
    press("quote-vat-retry");
    await waitFor(() => { expect(times("GET /venues/v1/billing-details")).toBe(before + 1); });
    await screen.findByTestId("quote-total-unread");
    delete instead["GET /venues/v1/billing-details"];
    save();
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £20.00, including £3.33 VAT."); });
    expect(said("composer-waits")).toBe("Comes to £20.00, including £3.33 VAT. Save again if that is right.");
    expect(times("POST /quotes")).toBe(0);
    save();
    await screen.findByText("Version 1 is saved.");
  });

  it("asks once a visit, and again without a word when somebody comes back to what they were writing", async () => {
    await open();
    writeLine(0, "Lunch", "2", "10");
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £20.00, including £3.33 VAT."); });
    expect(times("GET /venues/v1/billing-details")).toBe(1);
    venue = { vat: BEFORE_VAT, since: TURNED_AT };
    vi.spyOn(performance, "now").mockReturnValue(1_000_000);
    fireEvent(window, new Event("focus"));
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £24.00: £20.00 and £4.00 VAT."); });
    expect(said("quote-vat-turned")).toBe("How the venue's prices stand with VAT was changed after you began. The total goes by how they stand now.");
    expect(field("quote-desc-0").value).toBe("Lunch");
    save();
    await screen.findByText("Version 1 is saved.");
    expect(quotes[0]?.vat?.totalMinor).toBe(2_400);
  });
});

describe("a save that the API holds to other figures", () => {
  it("saves nothing where the venue's prices were turned meanwhile, says since when and what it comes to, and goes through at the second press", async () => {
    await open();
    type("composer-message", "Here is your day.");
    await priceTheDay();
    venue = { vat: BEFORE_VAT, since: TURNED_AT };
    save();
    await waitFor(() => {
      expect(said("composer-error")).toBe("The venue's prices are before VAT since 14:05, so this quote comes to £1,506.00 instead of £1,330.00. Nothing is saved yet. Save again if that is right.");
    });
    expect(screen.getByTestId("composer-error").getAttribute("role")).toBe("alert");
    expect(screen.queryByTestId("quote-vat-turned")).toBeNull();
    expect(said("quote-total")).toBe("Comes to £1,506.00: £1,330.00 and £176.00 VAT.");
    // Not a word is lost, and nothing was written.
    expect([field("composer-message").value, field("quote-desc-0").value, field("quote-qty-2").value]).toEqual(["Here is your day.", "Meeting room", "4"]);
    expect([quotes.length, versions.length]).toEqual([0, 0]);
    save();
    await screen.findByText("Version 1 is saved.");
    expect(quotes[0]?.vat).toEqual({ basis: "added", vatMinor: 17_600, totalMinor: 150_600 });
    expect(times("GET /venues/v1/billing-details")).toBe(1);
  });

  // The list open beside the total was read before the turn, and would go on saying the opposite.
  it("has the open price list say the same as the total then: read again once, under what it shows", async () => {
    await open();
    await priceTheDay();
    expect(screen.getByText("Prices include VAT, 20% unless a price says otherwise.")).toBeDefined();
    const list = screen.getByTestId("price-list");
    const taken = vi.fn();
    const watch = new MutationObserver(() => { if (within(list).queryByTestId(`price-${ROOM}`) === null) taken(); });
    watch.observe(list, { childList: true, subtree: true });
    const price = screen.getByTestId(`price-${LUNCH}`);
    price.focus();
    venue = { vat: BEFORE_VAT, since: TURNED_AT };
    save();
    await screen.findByText("Prices are before VAT, 20% unless a price says otherwise.");
    expect(screen.queryByText("Prices include VAT, 20% unless a price says otherwise.")).toBeNull();
    expect(times("GET /venues/v1/pricing")).toBe(2);
    watch.disconnect();
    expect(taken).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(price);
    // Once for the turn, however often the page is drawn after it.
    type("quote-qty-2", "5");
    await settled();
    expect(times("GET /venues/v1/pricing")).toBe(2);
  });

  it("asks for the list once for a turn, also where it comes back as it was", async () => {
    await open();
    await priceTheDay();
    const asItWas: unknown = await answer("GET", "/venues/v1/pricing", null).json();
    venue = { vat: BEFORE_VAT, since: TURNED_AT };
    instead["GET /venues/v1/pricing"] = () => json(200, asItWas);
    save();
    await waitFor(() => { expect(times("GET /venues/v1/pricing")).toBe(2); });
    for (let turn = 0; turn < 12; turn += 1) await new Promise((done) => { setTimeout(done, 0); });
    expect(times("GET /venues/v1/pricing")).toBe(2);
    expect(said("quote-total")).toBe("Comes to £1,506.00: £1,330.00 and £176.00 VAT.");
  });

  it("shows no list from before the turn where it cannot be read again, and says so", async () => {
    await open();
    await priceTheDay();
    venue = { vat: BEFORE_VAT, since: TURNED_AT };
    instead["GET /venues/v1/pricing"] = () => refusal(500, "INTERNAL", "Failed");
    save();
    await screen.findByTestId("price-list-error");
    expect(screen.queryByText("Prices include VAT, 20% unless a price says otherwise.")).toBeNull();
    expect(times("GET /venues/v1/pricing")).toBe(2);
    delete instead["GET /venues/v1/pricing"];
    press("price-list-retry");
    await screen.findByText("Prices are before VAT, 20% unless a price says otherwise.");
    expect(times("GET /venues/v1/pricing")).toBe(3);
  });

  it("does the same for a page that read no answer of the venue's yet, where the venue has said meanwhile that it adds VAT", async () => {
    venue.vat = null;
    await open();
    writeLine(0, "Lunch", "2", "10");
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £20.00. VAT is not stated."); });
    venue = { vat: BEFORE_VAT, since: null };
    save();
    await waitFor(() => { expect(said("composer-error")).toBe("The venue's prices are before VAT now, so this quote comes to £24.00 instead of £20.00. Nothing is saved yet. Save again if that is right."); });
    save();
    await screen.findByText("Version 1 is saved.");
    expect(quotes[0]?.vat?.totalMinor).toBe(2_400);
  });

  it("takes the API's own total for the next press where it comes to another", async () => {
    venue.vat = BEFORE_VAT;
    // The venue's day has another rate than the page's.
    day = "2011-01-03";
    await open();
    writeLine(0, "Lunch", "40", "18.50");
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £888.00: £740.00 and £148.00 VAT."); });
    save();
    await waitFor(() => { expect(said("composer-error")).toBe("The quote comes to £869.50, not £888.00 as this page had it. Nothing is saved yet. Save again to take £869.50."); });
    expect(said("quote-total")).toBe("Comes to £869.50: £740.00 and £129.50 VAT.");
    save();
    await screen.findByText("Version 1 is saved.");
    expect(versions[0]?.payload.quote).toMatchObject({ totalMinor: 86_950, vat: { basis: "added", vatMinor: 12_950 } });
  });

  it("says nothing of lines that have changed since: the plain words stand, and are not read out again", async () => {
    await open();
    writeLine(0, "Lunch", "2", "10");
    await waitFor(() => { expect(said("quote-total")).toMatch(/^Comes to £20\.00/u); });
    venue = { vat: BEFORE_VAT, since: TURNED_AT };
    save();
    await waitFor(() => { expect(said("composer-error")).toMatch(/^The venue's prices are before VAT since 14:05/u); });
    type("quote-qty-0", "3");
    expect(said("composer-error")).toBe("The version did not save. Your changes are still here.");
    expect(screen.getByTestId("composer-error").getAttribute("role")).toBeNull();
    expect(said("quote-vat-turned")).toMatch(/was changed after you began/u);
    expect(said("quote-total")).toBe("Comes to £36.00: £30.00 and £6.00 VAT.");
  });

  it("takes back what it said of the venue once the venue stands another way again, and says no word more of it", async () => {
    await open();
    writeLine(0, "Lunch", "2", "10");
    await waitFor(() => { expect(said("quote-total")).toMatch(/^Comes to £20\.00/u); });
    venue = { vat: BEFORE_VAT, since: TURNED_AT };
    save();
    await waitFor(() => { expect(said("composer-error")).toMatch(/^The venue's prices are before VAT since 14:05/u); });
    // Put back by whoever turned them, before this person pressed again.
    venue = { vat: registered(), since: "2026-12-29T14:20:00.000Z" };
    vi.spyOn(performance, "now").mockReturnValue(1_000_000);
    fireEvent(window, new Event("focus"));
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £20.00, including £3.33 VAT."); });
    expect(said("composer-error")).toBe("The version did not save. Your changes are still here.");
    expect(screen.getByTestId("composer").textContent).not.toMatch(/before VAT|14:05|changed after you began/u);
    save();
    await screen.findByText("Version 1 is saved.");
    expect(quotes[0]?.vat).toEqual({ basis: "included", vatMinor: 333, totalMinor: 2_000 });
  });

  it("keeps no quote that an API from before VAT made without it, and says what is going on", async () => {
    instead["POST /quotes"] = () => json(201, { data: {
      id: QUOTE, venueId: VENUE, opportunityId: null, proposalId: PROPOSAL, enquiryId: null, spaceId: null, name: "Autumn gala quote", status: "draft", currency: "GBP",
      subtotalMinor: 2_000, totalMinor: 2_000, validUntil: null, supersededByQuoteId: null, notes: null, createdBy: "u1", createdAt: NOW, updatedAt: NOW, deletedAt: null,
      lineItems: [{ id: "l1", quoteId: QUOTE, pricingRuleId: null, description: "Lunch", quantity: 2, unitAmountMinor: 1_000, lineTotalMinor: 2_000, sortOrder: 0 }],
    } });
    venue.vat = BEFORE_VAT;
    await open();
    writeLine(0, "Lunch", "2", "10");
    await waitFor(() => { expect(said("quote-total")).toMatch(/^Comes to £24\.00/u); });
    save();
    await waitFor(() => { expect(said("composer-error")).toBe("Venviewer is being updated and cannot do this just yet. Try again in a few minutes. Your changes are still here."); });
    expect(times(`DELETE /quotes/${QUOTE}`)).toBe(1);
    expect(times("POST /proposals/p1/versions")).toBe(0);
  });

  it("is never taken for a colleague's version with the same lines and no VAT, when its own answer is lost", async () => {
    withVersion(null);
    venue.vat = BEFORE_VAT;
    await open();
    for (const [index, line] of NOTHING_SAID.lineItems.entries()) writeLine(index, line.description, String(line.quantity), String(line.unitAmountMinor / 100));
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £11,580.00: £9,650.00 and £1,930.00 VAT."); });
    instead["POST /proposals/p1/versions"] = () => {
      const [first] = versions;
      if (first !== undefined) keepVersion({ ...first.payload, quote: NOTHING_SAID });
      throw new TypeError("Failed to fetch");
    };
    save();
    await waitFor(() => { expect(times("POST /proposals/p1/versions")).toBe(1); });
    await waitFor(() => { expect(screen.queryByText("Saving…")).toBeNull(); });
    expect(screen.queryByText("Version 2 is saved.")).toBeNull();
    expect(useToastStore.getState().toasts.some((toast) => /saved/u.test(toast.message))).toBe(false);
  });
});

describe("a version begun from one before", () => {
  it("says what its VAT changes though nobody typed it", async () => {
    withVersion(NOTHING_SAID);
    venue.vat = BEFORE_VAT;
    await open();
    await waitFor(() => {
      expect(said("composer-start")).toContain("This version changes the quote from £9,650.00 to £11,580.00: VAT is stated for the first time.");
    });
    expect(said("composer-start")).not.toContain("the VAT of");
    expect(document.body.textContent).not.toContain("not carried over");
  });

  // A page cannot know whether a price has VAT in it already; whoever wrote it can.
  it.each([
    ["said nothing of VAT", NOTHING_SAID, "If a price already has VAT in it, write it without.", ["2083.33", "54.17"]],
    ["had VAT in its prices", VAT_INCLUDED, "Its prices had VAT in them: write them without, or it is charged twice.", [null, "15.42", "29.17"]],
  ] as const)("asks for its prices without VAT where it %s and VAT now comes on top, until each is another", async (_before, quote, asks, without) => {
    withVersion(quote);
    venue.vat = BEFORE_VAT;
    await open();
    await waitFor(() => { expect(said("composer-start")).toContain(asks); });
    // Read with the save, too.
    expect(screen.getByTestId("composer-save").getAttribute("aria-describedby")?.split(" ")).toContain(screen.getByTestId("composer-start").id);
    without.forEach((pounds, index) => {
      expect(said("composer-start")).toContain(asks);
      if (pounds !== null) type(`quote-price-${String(index)}`, pounds);
    });
    expect(said("composer-start")).not.toContain(asks);
    expect(said("composer-start")).toMatch(/^Starts from version 1\. You have changed the quote from £/u);
  });

  it("asks for nothing of the kind where VAT is in the venue's prices", async () => {
    withVersion(NOTHING_SAID);
    await open();
    await waitFor(() => { expect(said("composer-start")).toContain("VAT is stated for the first time."); });
    expect(said("composer-start")).not.toMatch(/write/u);
  });

  it("carries each line's word, and changes nothing where the venue stands as it did", async () => {
    withVersion(VAT_ADDED);
    venue.vat = BEFORE_VAT;
    await open();
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £1,506.00: £1,330.00 and £176.00 VAT."); });
    expect([0, 1, 2].map((index) => said(`quote-vat-${String(index)}`))).toEqual(["Exempt from VAT", "20% VAT", "20% VAT"]);
    expect(said("composer-start")).not.toMatch(/VAT|Changed/u);
    expect(screen.queryByTestId("composer-start-again")).toBeNull();
    fireEvent.click(screen.getByTestId("quote-vat-1"));
    fireEvent.click(screen.getByRole("button", { name: "Exempt from VAT" }));
    expect(said("composer-start")).toContain("the VAT, which takes the quote from £1,506 to £1,358");
  });

  it("says that the VAT is left out only where the venue says nothing of it any more", async () => {
    withVersion(VAT_INCLUDED);
    venue.vat = null;
    await open();
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £1,330.00. VAT is not stated."); });
    expect(document.body.textContent).toContain("That £146.66 of its total is VAT is not carried over.");
  });
});

// A platform administrator goes from one venue's proposal to another's, and each venue has its own way.
describe("two venues that stand differently", () => {
  const [OTHER_VENUE, OTHER] = ["11111111-1111-4111-8111-111111111112", "22222222-2222-4222-8222-222222222223"] as const;
  const DETAILS = `GET /venues/${OTHER_VENUE}/billing-details`;
  const detailsOf = (vat: VenueVat): Response => json(200, { data: { legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat, revision: 1, updatedAt: NOW, updatedBy: "Isla Brown" } });
  /** Beside the first venue's proposal, one of another venue that stands so. */
  async function openFirst(other: VenueVat): Promise<void> {
    useAuthStore.getState().setUser({ ...ADA, role: "admin", platformRole: "admin" });
    const second = proposal({ id: OTHER, venueId: OTHER_VENUE, title: "Winter dinner", clientName: "Iain Client" });
    instead["GET /proposals/desk"] = () => json(200, { data: [row, second], meta: { total: 2, limit: 50, offset: 0 }, statusCounts: { draft: 2 } });
    instead[`GET /proposals/${OTHER}`] = () => json(200, { data: second });
    for (const path of [`/proposals/${OTHER}/history`, `/proposals/${OTHER}/comments`, `/venues/${OTHER_VENUE}/spaces`]) instead[`GET ${path}`] = () => json(200, { data: [] });
    instead[DETAILS] = () => detailsOf(other);
    await open();
  }
  async function goTo(id: string, title: string): Promise<void> {
    fireEvent.click(screen.getByTestId(`proposal-row-${id}`));
    await screen.findByRole("heading", { level: 2, name: title });
    await screen.findByTestId("composer-message");
  }

  it("shows a proposal by its own venue's way, and never first by the other's", async () => {
    await openFirst(BEFORE_VAT);
    writeLine(0, "Lunch", "2", "10");
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £20.00, including £3.33 VAT."); });
    let answered: (value: Response) => void = () => undefined;
    instead[DETAILS] = () => new Promise<Response>((resolve) => { answered = resolve; });
    await goTo(OTHER, "Winter dinner");
    writeLine(0, "Supper", "2", "10");
    expect(quoteWords()).toContain("Reading how the venue's prices stand with VAT…");
    expect(quoteWords()).not.toMatch(/Comes to|20%/u);
    answered(detailsOf(BEFORE_VAT));
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £24.00: £20.00 and £4.00 VAT."); });
    // Nobody turned anything: the other venue's way was never this composer's.
    expect(screen.queryByTestId("quote-vat-turned")).toBeNull();
    // And back.
    await goTo(PROPOSAL, "Autumn gala");
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £20.00, including £3.33 VAT."); });
    expect(screen.queryByTestId("quote-vat-turned")).toBeNull();
  });

  it("tells the refusal of one venue's proposal to no other's, and says it where it belongs", async () => {
    await openFirst(registered({ usualTreatment: "reduced" }));
    writeLine(0, "Lunch", "2", "10");
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £20.00, including £3.33 VAT."); });
    venue = { vat: BEFORE_VAT, since: TURNED_AT };
    let refused: () => void = () => undefined;
    instead["POST /quotes"] = () => new Promise<Response>((resolve) => { refused = () => { resolve(refusal(409, "VENUE_VAT_CHANGED", "Changed.", { ...venue, vatMinor: null, totalMinor: null })); }; });
    save();
    await waitFor(() => { expect(times("POST /quotes")).toBe(1); });
    await goTo(OTHER, "Winter dinner");
    writeLine(0, "Supper", "2", "10");
    await waitFor(() => { expect(said("quote-total")).toBe("Comes to £20.00, including £0.95 VAT."); });
    refused();
    await settled();
    expect(said("quote-total")).toBe("Comes to £20.00, including £0.95 VAT.");
    expect(screen.queryByTestId("composer-error")).toBeNull();
    expect(screen.queryByTestId("quote-vat-turned")).toBeNull();
    await goTo(PROPOSAL, "Autumn gala");
    await waitFor(() => {
      expect(said("composer-error")).toBe("The venue's prices are before VAT since 14:05, so this quote comes to £24.00 instead of £20.00. Nothing is saved yet. Save again if that is right.");
    });
    expect(said("quote-total")).toBe("Comes to £24.00: £20.00 and £4.00 VAT.");
  });
});
