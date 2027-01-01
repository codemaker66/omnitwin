import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ApiError } from "../api/client.js";
import { ProposalPage } from "../pages/ProposalPage.js";
import { PublicProposalSchema, type PublicProposal } from "../api/proposals.js";
import { routeDocumentFor } from "../lib/route-documents.js";
import { onEachDrawing } from "../test/each-drawing.js";
import { NOTHING_SAID, NOT_REGISTERED, VAT_ADDED, VAT_INCLUDED } from "../test/quote-with-vat.js";
import { NOBODY_ASKED, NOBODY_YET } from "../test/whom-to-invoice.js";
import { CONTRACT_CONSENT_STATEMENT, type ContractDocument } from "@omnitwin/types";

const {
  mockApproveProposalShare,
  mockCommentOnProposalShare,
  mockGetProposalShare,
  mockGetPublicProposal,
  mockRespondToProposal,
} = vi.hoisted(() => ({
  mockApproveProposalShare: vi.fn(),
  mockCommentOnProposalShare: vi.fn(),
  mockGetProposalShare: vi.fn(),
  mockGetPublicProposal: vi.fn(),
  mockRespondToProposal: vi.fn(),
}));

// An accepted proposal reads its deposit (Plan 19 L5); none asked for here.
const { mockGetShareDeposit } = vi.hoisted(() => ({ mockGetShareDeposit: vi.fn() }));
vi.mock("../api/deposits.js", () => ({
  getShareDeposit: mockGetShareDeposit,
  startShareDepositCheckout: vi.fn(),
}));
// What the venue has on record from the client; nothing here.
vi.mock("../api/payments.js", () => ({ getSharePayments: () => Promise.resolve(null) }));
// And its contract; none prepared, unless a case says that there is.
const { mockGetShareContract } = vi.hoisted(() => ({ mockGetShareContract: vi.fn() }));
vi.mock("../api/contracts.js", () => ({
  getShareContract: mockGetShareContract,
  signShareContract: vi.fn(),
}));
vi.mock("../api/agreements.js", () => ({ getShareAgreementRecord: () => Promise.resolve(null) }));
// And whom its invoices are made out to; nobody is asked, unless a case says so.
const { mockGetShareBillTo } = vi.hoisted(() => ({ mockGetShareBillTo: vi.fn() }));
vi.mock("../api/bill-to.js", async () => ({ ...(await import("../test/whom-to-invoice.js")).NOT_ABOUT_IT, getShareBillTo: mockGetShareBillTo }));

vi.mock("../api/proposals.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/proposals.js")>();
  return {
    ...actual,
    approveProposalShare: mockApproveProposalShare,
    commentOnProposalShare: mockCommentOnProposalShare,
    getProposalShare: mockGetProposalShare,
    getPublicProposal: mockGetPublicProposal,
    respondToProposal: mockRespondToProposal,
  };
});

// ---------------------------------------------------------------------------
// The client's proposal page (roadmap X1): the document, and the decision at
// its foot. Accepting asks for a name on a link; every answer names the
// version read; a refused answer reads the proposal again and keeps what was
// typed.
// ---------------------------------------------------------------------------

const QUOTE: NonNullable<PublicProposal["quote"]> = {
  quoteId: null,
  currency: "GBP",
  lineItems: [
    { description: "Grand Hall hire", quantity: 1, unitAmountMinor: 250000, lineTotalMinor: 250000 },
    { description: "Round table", quantity: 12, unitAmountMinor: 1250, lineTotalMinor: 15000 },
  ],
  subtotalMinor: 265000,
  totalMinor: 265000,
};

function fixtureProposal(overrides: Partial<PublicProposal> = {}): PublicProposal {
  return {
    title: "Summer wedding — Grand Hall",
    status: "sent",
    sentAt: "2026-06-11T09:00:00.000Z",
    venueName: "Trades Hall Glasgow",
    venueSlug: "trades-hall-glasgow",
    venueAddress: "85 Glassford Street, Glasgow G1 1UH",
    preparedAt: "2026-06-11T08:30:00.000Z",
    sentVersion: null,
    linkOpen: true,
    facts: { eventDate: "2027-06-05", guestCount: 160, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" },
    accepted: null,
    clientMessage: "Planning-grade draft for your review.",
    capacityNote: "Comfortable for around 120 guests.",
    quote: QUOTE,
    version: 1,
    ...overrides,
  };
}

const CONTRACT: ContractDocument = {
  schemaVersion: "venviewer.contract.v1", contractVersion: 1, preparedAt: "2026-10-02T10:00:00.000Z",
  venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street, Glasgow G1 1UH" },
  client: { name: "Elaine Crawford", email: "elaine@example.test" },
  proposal: { title: "Summer wedding", version: 1, versionHash: "b".repeat(64) },
  event: { eventDate: "2027-06-05", guestCount: 160, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" },
  quote: QUOTE, terms: "1. The deposit is 25% of the hire fee.",
};

/** The id a message is sent under. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const AN_ID = expect.stringMatching(UUID) as string;

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={["/proposal/abcdef"]}>
      <Routes>
        <Route path="/proposal/:shareCode" element={<ProposalPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function renderTokenPage(search = ""): void {
  render(
    <MemoryRouter initialEntries={[`/proposal-share/client-token${search}`]}>
      <Routes>
        <Route path="/proposal-share/:token" element={<ProposalPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockApproveProposalShare.mockReset();
  mockCommentOnProposalShare.mockReset();
  mockGetProposalShare.mockReset();
  mockGetPublicProposal.mockReset();
  mockRespondToProposal.mockReset();
  mockGetShareDeposit.mockReset();
  mockGetShareDeposit.mockResolvedValue(null);
  mockGetShareContract.mockReset();
  mockGetShareContract.mockResolvedValue(null);
  mockGetShareBillTo.mockReset();
  mockGetShareBillTo.mockResolvedValue(NOBODY_ASKED);
});

// RTL auto-cleanup is not wired globally in this suite's environment.
afterEach(() => {
  cleanup();
});

describe("the document", () => {
  it("ends the proposal, on paper, before what follows an acceptance", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal({ status: "accepted", accepted: { by: "Elaine Crawford", at: "2026-10-01T09:30:00.000Z" } }));
    mockGetShareDeposit.mockRejectedValue(new Error("no answer"));
    renderTokenPage();
    const deposit = await screen.findByRole("heading", { level: 2, name: "Your deposit" });
    const [paper, onScreen, ...more] = Array.from(document.querySelectorAll(".pd-foot"));
    expect(more).toEqual([]);
    expect([paper?.className, onScreen?.className]).toEqual(["pd-foot pd-foot--paper", "pd-foot pd-foot--screen"]);
    expect(paper?.textContent).toBe(onScreen?.textContent);
    // Before the contract and the deposit on paper, and after them on screen: only one of the two ever shows.
    expect(paper !== undefined && (paper.compareDocumentPosition(deposit) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    expect(onScreen !== undefined && (onScreen.compareDocumentPosition(deposit) & Node.DOCUMENT_POSITION_PRECEDING) !== 0).toBe(true);
  });

  it("states the event, the version, the exact quote and one caveat that leaves the price alone", async () => {
    mockGetPublicProposal.mockResolvedValue(fixtureProposal());
    renderPage();

    expect(await screen.findByRole("heading", { level: 1, name: "Summer wedding — Grand Hall" })).toBeTruthy();
    expect(screen.getByText("Trades Hall Glasgow")).toBeTruthy();
    expect(screen.getByText("Version 1 · prepared 11 June 2026")).toBeTruthy();
    const facts = within(screen.getByTestId("proposal-facts"));
    expect(facts.getByText("Saturday 5 June 2027")).toBeTruthy();
    expect(facts.getByText("160")).toBeTruthy();
    expect(facts.getByText("Wedding")).toBeTruthy();
    expect(facts.getByText("Grand Hall")).toBeTruthy();
    expect(screen.getByText("£12.50")).toBeTruthy();
    expect(within(screen.getByTestId("proposal-total")).getByText("£2,650.00")).toBeTruthy();
    expect(screen.getByText("Version 1 comes to £2,650.00.")).toBeTruthy();
    expect(screen.getAllByText(/planning estimates/u)).toHaveLength(1);
    expect(screen.getByText("Numbers and layout are planning estimates; the events team confirms them. Nothing here is a safety, occupancy or compliance determination.")).toBeTruthy();
    expect(screen.getByText("Trades Hall Glasgow, 85 Glassford Street, Glasgow G1 1UH")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Accept version 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ask for changes…" })).toBeTruthy();
    // The tab, and so a saved PDF, is named for the proposal.
    await waitFor(() => { expect(document.title).toBe("Summer wedding — Grand Hall — Trades Hall Glasgow — version 1"); });
  });

  it("says how many are guaranteed beside those expected, and beside the price only how many each line is for", async () => {
    const perHead = (quantity: number): NonNullable<PublicProposal["quote"]> => ({
      ...QUOTE, subtotalMinor: quantity * 6_500 + 90_000, totalMinor: quantity * 6_500 + 90_000,
      lineItems: [
        { description: "Dinner", quantity, unitAmountMinor: 6_500, lineTotalMinor: quantity * 6_500 },
        { description: "Evening rolls", quantity: 100, unitAmountMinor: 900, lineTotalMinor: 90_000 },
      ],
    });
    // The quote's words, whole: its lines and its total, and no sentence of the two numbers.
    const quoteOf = (total: string, ...lines: readonly string[]): string => `The quoteItemQtyEachAmount${lines.join("")}Total${total}`;
    const rolls = "Evening rolls100£9.00£900.00";
    mockGetPublicProposal.mockResolvedValue(fixtureProposal({
      facts: { eventDate: "2027-06-05", guestCount: 160, guestsGuaranteed: 140, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" },
      quote: perHead(140),
    }));
    renderPage();
    expect(within(await screen.findByTestId("proposal-facts")).getByText("160 expected, 140 guaranteed")).toBeTruthy();
    expect(screen.getByTestId("proposal-facts").dataset["twoNumbers"]).toBe("true");
    expect(screen.getByRole("region", { name: "The quote" }).textContent).toBe(quoteOf("£10,000.00", "Dinner140£65.00£9,100.00", rolls));
    cleanup();
    // One number said takes no line of its own on a phone.
    mockGetPublicProposal.mockResolvedValue(fixtureProposal({
      facts: { eventDate: "2027-06-05", guestCount: 140, guestsGuaranteed: 140, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" },
      quote: perHead(140),
    }));
    renderPage();
    expect(within(await screen.findByTestId("proposal-facts")).getByText("140 guaranteed")).toBeTruthy();
    expect(screen.getByTestId("proposal-facts").dataset["twoNumbers"]).toBe("false");
    cleanup();
    mockGetPublicProposal.mockResolvedValue(fixtureProposal({ quote: perHead(160) }));
    renderPage();
    expect(within(await screen.findByTestId("proposal-facts")).getByText("160")).toBeTruthy();
    expect(screen.getByRole("region", { name: "The quote" }).textContent).toBe(quoteOf("£11,300.00", "Dinner160£65.00£10,400.00", rolls));
  });

  it("draws a quote that says nothing of VAT to the letter as before one could, and one of a venue that is not registered the same", async () => {
    for (const quote of [NOTHING_SAID, NOT_REGISTERED]) {
      mockGetPublicProposal.mockResolvedValue(fixtureProposal({ quote }));
      renderPage();
      const section = await screen.findByRole("region", { name: "The quote" });
      expect(section.innerHTML.replace(/ id="[^"]*"/u, "")).toBe("<h2>The quote</h2><table><thead><tr><th scope=\"col\">Item</th>"
        + ["Qty", "Each", "Amount"].map((head) => `<th scope="col" class="pd-num">${head}</th>`).join("") + "</tr></thead><tbody>"
        + "<tr><td>Grand Hall hire</td><td class=\"pd-num\">1</td><td class=\"pd-num\">£2,500.00</td><td class=\"pd-num\">£2,500.00</td></tr>"
        + "<tr><td>Dinner</td><td class=\"pd-num\">110</td><td class=\"pd-num\">£65.00</td><td class=\"pd-num\">£7,150.00</td></tr></tbody></table>"
        + "<div class=\"pd-total ws-plane\" data-testid=\"proposal-total\"><span>Total</span><strong>£9,650.00</strong></div>");
      expect(screen.getByText("Version 1 comes to £9,650.00.")).toBeTruthy();
      cleanup();
    }
  });

  it("says inside the total's own block what of it is VAT, marks what carries none, and says so again where the client decides", async () => {
    const quoteOf = (...lines: readonly string[]): string => `The quoteItemQtyEachAmount${lines.join("")}`;
    const told = (vat: string): string => `VAT is included: ${vat} at 20%. Items marked “no\u00a0VAT” carry none.`;
    mockGetPublicProposal.mockResolvedValue(fixtureProposal({ quote: VAT_INCLUDED }));
    renderPage();
    expect((await screen.findByRole("region", { name: "The quote" })).textContent).toBe(quoteOf(
      "Meeting room no VAT1£450.00£450.00", "Lunch40£18.50£740.00", "Technician4£35.00£140.00", `Total£1,330.00${told("£146.66")}`));
    expect(within(screen.getByTestId("proposal-total")).getByTestId("proposal-vat").textContent).toBe(told("£146.66"));
    expect(screen.getByText("Version 1 comes to £1,330.00, VAT included.")).toBeTruthy();
    cleanup();
    // Prices written before VAT are shown as the client pays them, and add up to the total.
    mockGetPublicProposal.mockResolvedValue(fixtureProposal({ quote: VAT_ADDED }));
    renderPage();
    expect((await screen.findByRole("region", { name: "The quote" })).textContent).toBe(quoteOf(
      "Meeting room no VAT1£450.00£450.00", "Lunch40£22.20£888.00", "Technician4£42.00£168.00", `Total£1,506.00${told("£176.00")}`));
    expect(screen.getByText("Version 1 comes to £1,506.00, VAT included.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("£1,330.00");
    cleanup();
    // An organisation is told the sum before it too, in the same block, and never of a quote that says nothing of VAT.
    mockGetPublicProposal.mockResolvedValue(fixtureProposal({ quote: VAT_INCLUDED, saysBeforeVat: true }));
    renderPage();
    expect((await screen.findByTestId("proposal-total")).textContent).toBe(`Total£1,330.00${told("£146.66")}Before VAT: £1,183.34.`);
    cleanup();
    mockGetPublicProposal.mockResolvedValue(fixtureProposal({ quote: NOTHING_SAID, saysBeforeVat: true }));
    renderPage();
    expect((await screen.findByTestId("proposal-total")).textContent).toBe("Total£9,650.00");
  });

  it("leaves out what is not known, and an occasion that only says 'other'", async () => {
    mockGetPublicProposal.mockResolvedValue(fixtureProposal({
      facts: { eventDate: null, guestCount: null, occasion: "other", roomName: "Saloon", roomSlug: "saloon" },
    }));
    renderPage();
    const facts = within(await screen.findByTestId("proposal-facts"));
    expect(facts.getAllByRole("definition").map((node) => node.textContent)).toEqual(["Saloon"]);
    expect(screen.queryByText("Other occasion")).toBeNull();
  });

  it("shows a supplied photograph only of Trades Hall's own room", async () => {
    mockGetPublicProposal.mockResolvedValue(fixtureProposal());
    renderPage();
    expect((await screen.findByRole("img", { name: "The Grand Hall" })).getAttribute("src")).toMatch(/grand-hall/u);
    cleanup();

    // Another venue's "Grand Hall" is not this one.
    mockGetPublicProposal.mockResolvedValue(fixtureProposal({ venueSlug: "another-venue" }));
    renderPage();
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("img", { name: "The Grand Hall" })).toBeNull();
    cleanup();

    // A room with no supplied photograph shows none rather than a render.
    mockGetPublicProposal.mockResolvedValue(fixtureProposal({
      facts: { eventDate: null, guestCount: null, occasion: null, roomName: "Boardroom", roomSlug: "boardroom" },
    }));
    renderPage();
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("img", { name: "The Boardroom" })).toBeNull();
  });

  it("says where it stands once near the top, and asks nothing, when the client has already answered", async () => {
    mockGetPublicProposal.mockResolvedValue(fixtureProposal({
      status: "accepted", accepted: { by: "Elaine Crawford", at: "2026-10-01T09:30:00.000Z" },
    }));
    renderPage();
    expect((await screen.findByTestId("proposal-standing")).textContent).toBe("Accepted by Elaine Crawford on 1 October 2026.");
    expect(screen.queryByTestId("proposal-decision")).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it.each([
    { whose: "the client's own acceptance", accepted: { by: "Elaine Crawford", at: "2026-10-01T09:30:00.000Z" },
      stands: "Accepted by Elaine Crawford on 1 October 2026.",
      contract: "for the proposal you accepted (version 1).", deposit: "25% of the £2,650.00 you accepted in version 1." },
    { whose: "an acceptance the venue wrote down", accepted: { by: null, at: "2026-10-01T12:00:00.000Z", recorded: { by: "Elaine Crawford", how: "phone", on: "2026-10-01", at: "2026-10-02T09:30:00.000Z" } },
      stands: "The venue recorded your acceptance on 2 October 2026, as Elaine Crawford gave it by phone on 1 October 2026. If that is not right, please tell the venue team.",
      contract: "for the proposal the venue recorded as accepted (version 1).", deposit: "25% of the £2,650.00 the venue recorded as accepted in version 1." },
  ])("says whose word $whose is, at the top, on paper, beside the contract and beside the deposit", async ({ accepted, stands, contract, deposit }) => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal({ status: "accepted", accepted }));
    mockGetShareContract.mockResolvedValue({ consentStatement: CONTRACT_CONSENT_STATEMENT, contract: { version: 1, document: CONTRACT, documentHash: "c".repeat(64), signature: null, signable: true } });
    mockGetShareDeposit.mockResolvedValue({ mode: "test", payable: true, request: {
      id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "requested", basis: "percent", percentBasisPoints: 2_500, amountMinor: 66_250, currency: "GBP",
      quoteTotalMinor: 265_000, proposalVersion: 1, createdAt: "2026-10-02T10:00:00.000Z", cancelledAt: null, payments: [],
    } });
    renderTokenPage();
    expect((await screen.findByTestId("client-contract")).textContent).toContain(contract);
    expect((await screen.findByTestId("client-deposit")).textContent).toContain(deposit);
    expect(screen.getByTestId("proposal-standing").textContent).toBe(stands);
    expect(document.querySelector(".pd-printed-decision")?.textContent).toBe(stands);
    // Nowhere on the page is what the venue wrote down called the client's own.
    if ("recorded" in accepted) expect(document.body.textContent).not.toMatch(/you accepted|Accepted by|Accepted on/iu);
  });

  it("asks whom the invoices are made out to under all the rest, once it is accepted and not before", async () => {
    mockGetShareBillTo.mockResolvedValue(NOBODY_YET);
    mockGetProposalShare.mockResolvedValueOnce(fixtureProposal());
    renderTokenPage();
    await screen.findByRole("button", { name: "Accept version 1" });
    expect(mockGetShareBillTo).not.toHaveBeenCalled();
    cleanup();
    mockGetProposalShare.mockResolvedValue(fixtureProposal({ status: "accepted", accepted: { by: "Elaine Crawford", at: "2026-10-01T09:30:00.000Z" } }));
    mockGetShareDeposit.mockRejectedValue(new Error("no answer"));
    renderTokenPage();
    const asked = await screen.findByRole("heading", { level: 2, name: "For your invoices" });
    const deposit = await screen.findByRole("heading", { level: 2, name: "Your deposit" });
    expect(deposit.compareDocumentPosition(asked) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(mockGetShareBillTo.mock.calls).toHaveLength(1);
  });

  it("says a declined or expired proposal is so, with nothing to press", async () => {
    mockGetPublicProposal.mockResolvedValue(fixtureProposal({ status: "expired" }));
    renderPage();
    expect((await screen.findByTestId("proposal-standing")).textContent)
      .toBe("This proposal has expired. Ask the venue team for a current one.");
    expect(screen.queryByRole("button", { name: /Accept/u })).toBeNull();
  });

  it("shows the plain-English unavailable state when the link cannot be read", async () => {
    mockGetPublicProposal.mockRejectedValue(new ApiError(410, "This proposal link has been retired.", "SHARE_CODE_RETIRED"));
    renderPage();
    expect(await screen.findByText("This proposal link isn't available")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says a link copied short is not one it can open, as one withdrawn", async () => {
    mockGetProposalShare.mockRejectedValue(new ApiError(400, "Invalid share token", "VALIDATION_ERROR"));
    renderTokenPage();
    expect(await screen.findByText("This proposal link isn't available")).toBeTruthy();
  });

  it("says where a payment just made is, on a closed link, to somebody who comes back from the card page alone", async () => {
    mockGetProposalShare.mockRejectedValue(new ApiError(404, "Not found", "NOT_FOUND"));
    const said: (readonly [string, string | null])[] = [];
    for (const search of ["?deposit=returned", "?deposit=left", ""]) {
      renderTokenPage(search);
      expect(await screen.findByRole("heading", { name: "This proposal link isn't available" })).toBeTruthy();
      said.push([search, screen.queryByText(/paid/u)?.textContent ?? null]);
      cleanup();
    }
    expect(said).toEqual([["?deposit=returned", "If you have just paid, your payment goes to the venue all the same."], ["?deposit=left", null], ["", null]]);
  });

  it.each([
    ["the connection drops", new ApiError(0, "Network error", "NETWORK_ERROR")],
    ["the server has a fault", new ApiError(503, "Unavailable", "UNAVAILABLE")],
    ["too many people ask at once", new ApiError(429, "Too many requests", "RATE_LIMITED")],
  ])("never blames the link when %s, and opens the proposal on another try", async (_why, failure) => {
    mockGetProposalShare.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure).mockResolvedValue(fixtureProposal());
    renderTokenPage();
    expect(await screen.findByRole("heading", { name: "The proposal could not be opened just now" })).toBeTruthy();
    expect(screen.queryByText(/isn't available|withdrawn|expired/u)).toBeNull();
    // A try that fails too moves the focus to the sentence that says so.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(mockGetProposalShare).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { name: "The proposal could not be opened just now" })); });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Summer wedding — Grand Hall" })).toBeTruthy();
  });

  it("does so though Try again was pressed in the moment it was drawn", async () => {
    mockGetProposalShare.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    let pressed = false;
    onEachDrawing(() => {
      const again = pressed ? null : screen.queryByRole("button", { name: "Try again" });
      if (again === null) return;
      pressed = true;
      again.focus();
      again.click();
    });
    renderTokenPage();
    await waitFor(() => { expect(mockGetProposalShare).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { name: "The proposal could not be opened just now" })); });
  });

  it("draws the layout to scale when there is one, on ivory", async () => {
    mockGetPublicProposal.mockResolvedValue(fixtureProposal({
      layoutSnapshot: {
        roomWidthM: 20,
        roomLengthM: 10,
        items: [
          { shape: "round", kind: "table", xM: 4, zM: 3, widthM: 1.8, depthM: 1.8, rotationDeg: 0 },
          { shape: "rect", kind: "chair", xM: 4, zM: 4.5, widthM: 0.45, depthM: 0.45, rotationDeg: 0 },
        ],
      },
    }));
    renderPage();
    const plan = await screen.findByTestId("proposal-layout-visual");
    expect(plan.querySelector("ellipse")?.getAttribute("stroke")).toBe("#94491f");
    expect(screen.getByRole("heading", { level: 2, name: "The layout" })).toBeTruthy();
    cleanup();

    mockGetPublicProposal.mockResolvedValue(fixtureProposal());
    renderPage();
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByTestId("proposal-layout-visual")).toBeNull();
  });
});

describe("the decision", () => {
  it("accepts through the older share code with the version read, reads the proposal again and says so where the buttons were", async () => {
    mockGetPublicProposal
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ status: "accepted", accepted: { by: null, at: "2026-10-01T09:30:00.000Z" } }));
    mockRespondToProposal.mockResolvedValue({ status: "accepted" });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Accept version 1" }));
    await waitFor(() => { expect(mockRespondToProposal).toHaveBeenCalledWith("abcdef", "accept", undefined, 1); });
    const outcome = await screen.findByText("You accepted this version. The venue team has been told.");
    await waitFor(() => { expect(document.activeElement).toBe(outcome); });
    expect(mockGetPublicProposal).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("proposal-standing").textContent).toBe("Accepted on 1 October 2026.");
    expect(screen.queryByRole("button", { name: "Accept version 1" })).toBeNull();
  });

  it("asks the name to accept in on a link, and sends it with the version", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal({
      comments: [{ kind: "comment", authorName: "Elaine", body: "Looks good.", createdAt: "2026-06-11T10:00:00.000Z", from: "client" }],
    }));
    mockApproveProposalShare.mockResolvedValue({ status: "accepted" });
    renderTokenPage();

    fireEvent.click(await screen.findByRole("button", { name: "Accept version 1" }));
    // Announced as it appears, not only by the field's description.
    expect((await screen.findByRole("alert")).textContent).toBe("Please give your name to accept.");
    expect(mockApproveProposalShare).not.toHaveBeenCalled();
    const name = screen.getByLabelText("Your name");
    expect(document.activeElement).toBe(name);
    expect(name.getAttribute("autocomplete")).toBe("name");
    expect(name.getAttribute("aria-invalid")).toBe("true");

    fireEvent.change(name, { target: { value: "  Elaine Crawford " } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    await waitFor(() => { expect(mockApproveProposalShare).toHaveBeenCalledWith("client-token", { authorName: "Elaine Crawford", version: 1 }); });
    expect(mockRespondToProposal).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/proposalId|quoteId|share token|internal/iu);
  });

  it("accepts by the button alone: a name that is sent as a form is no answer", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    mockApproveProposalShare.mockResolvedValue({ status: "accepted" });
    renderTokenPage();

    const name = await screen.findByLabelText<HTMLInputElement>("Your name");
    fireEvent.change(name, { target: { value: "Elaine Crawford" } });
    // What a browser does at Enter in the box.
    const { form } = name;
    if (form === null) throw new Error("the name stands in no form");
    act(() => { form.requestSubmit(); });
    expect(mockApproveProposalShare).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    await waitFor(() => { expect(mockApproveProposalShare).toHaveBeenCalledTimes(1); });
  });

  it("asks what to change, and says what asking does", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    mockCommentOnProposalShare.mockResolvedValue({ kind: "request_changes", authorName: null, body: "Could we seat 130?", createdAt: "2026-06-11T10:00:00.000Z" });
    renderTokenPage();

    fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
    const note = screen.getByLabelText("What would you like changed?");
    await waitFor(() => { expect(document.activeElement).toBe(note); });
    expect(screen.getByText("This version is put on hold until the venue team sends the next one.")).toBeTruthy();
    const send = screen.getByRole("button", { name: "Send to the venue team" });
    expect((send as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(note, { target: { value: "Could we seat 130?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the venue team" }));
    await waitFor(() => {
      expect(mockCommentOnProposalShare).toHaveBeenCalledWith("client-token", { body: "Could we seat 130?", kind: "request_changes", version: 1, messageId: AN_ID });
    });
    expect(await screen.findByText("Your changes went to the venue team. This version is on hold until they send the next one.")).toBeTruthy();
  });

  it("when a newer version arrived after the page opened, shows it and keeps the name typed", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({
        version: 2,
        quote: { ...QUOTE, subtotalMinor: 270000, totalMinor: 270000, lineItems: [{ description: "Grand Hall hire", quantity: 1, unitAmountMinor: 270000, lineTotalMinor: 270000 }] },
      }));
    mockApproveProposalShare.mockRejectedValue(new ApiError(409, "Changed", "PROPOSAL_VERSION_CHANGED"));
    renderTokenPage();

    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Elaine Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("A newer version arrived after you opened this page. It is shown above now; what you typed is still here.");
    expect(await screen.findByRole("button", { name: "Accept version 2" })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Your name").value).toBe("Elaine Crawford");
    expect(screen.getByText("Version 2 comes to £2,700.00.")).toBeTruthy();
  });

  it("says so, and claims nothing, when this version had already been accepted", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ status: "accepted", accepted: { by: "Bea Crawford", at: "2026-06-12T09:00:00.000Z" } }));
    mockApproveProposalShare.mockResolvedValue({ status: "accepted", already: true });
    renderTokenPage();

    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Alex Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    expect((await screen.findByRole("status")).textContent).toBe("This version had already been accepted. There is no need to accept it again.");
    expect(screen.queryByText("You accepted this version. The venue team has been told.")).toBeNull();
  });

  it("when the proposal is no longer waiting for an answer, reads it again, says so and keeps what was written", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ status: "changes_requested" }));
    mockCommentOnProposalShare.mockRejectedValue(new ApiError(422, "Not awaiting", "NOT_AWAITING_RESPONSE"));
    renderTokenPage();

    fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
    fireEvent.change(screen.getByLabelText("What would you like changed?"), { target: { value: "Could we seat 130?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the venue team" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("This proposal is no longer waiting for an answer. It now shows where it stands.");
    await waitFor(() => { expect(mockGetProposalShare).toHaveBeenCalledTimes(2); });
    expect(screen.getByTestId("kept-note").textContent).toBe("Could we seat 130?");
    // Nothing is offered that would only be refused again.
    expect(screen.queryByRole("button", { name: /Accept version/u })).toBeNull();
    expect(screen.queryByText(/Please try again/u)).toBeNull();
  });

  it("shows the link as unavailable when it was withdrawn while the page was open", async () => {
    mockGetPublicProposal
      .mockResolvedValueOnce(fixtureProposal())
      .mockRejectedValueOnce(new ApiError(404, "Not found", "NOT_FOUND"));
    mockRespondToProposal.mockRejectedValue(new ApiError(404, "Not found", "NOT_FOUND"));
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Accept version 1" }));
    const unavailable = await screen.findByRole("heading", { name: "This proposal link isn't available" });
    expect(screen.queryByRole("button", { name: /Accept version/u })).toBeNull();
    // The form that had the focus is gone; the sentence saying why takes it.
    await waitFor(() => { expect(document.activeElement).toBe(unavailable); });
    // Nothing was typed that did not reach the venue team.
    expect(screen.queryByTestId("kept-words")).toBeNull();
  });

  it("returns focus to Ask for changes when the client decides not to", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    renderTokenPage();

    const ask = await screen.findByRole("button", { name: "Ask for changes…" });
    fireEvent.click(ask);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ask for changes…" })); });
  });

  it("says a newer version brought in by a message's read before it can be accepted", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ version: 2, comments: [{ kind: "comment", authorName: null, body: "Hello", createdAt: "2026-06-12T09:00:00.000Z", from: "client" }] }));
    mockCommentOnProposalShare.mockResolvedValue({ kind: "comment" });
    renderTokenPage();
    fireEvent.change(await screen.findByTestId("comment-input"), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Send the message" }));
    expect(await screen.findByText("A newer version was sent after you opened this page. It is shown above now.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Accept version 2" })).toBeTruthy();
  });

  it("drops what this visit's answer said once a newer version is sent, and offers the new one", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ status: "changes_requested" }))
      .mockResolvedValueOnce(fixtureProposal({ version: 2 }));
    mockCommentOnProposalShare.mockResolvedValueOnce({ kind: "request_changes" }).mockResolvedValueOnce({ kind: "comment" });
    renderTokenPage();
    fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
    fireEvent.change(screen.getByLabelText("What would you like changed?"), { target: { value: "Could we seat 130?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the venue team" }));
    expect(await screen.findByText("Your changes went to the venue team. This version is on hold until they send the next one.")).toBeTruthy();
    // Later, from the same tab, a message reads the proposal again: version 2 is out.
    fireEvent.change(screen.getByTestId("comment-input"), { target: { value: "Thanks" } });
    fireEvent.click(screen.getByRole("button", { name: "Send the message" }));
    expect(await screen.findByRole("button", { name: "Accept version 2" })).toBeTruthy();
    expect(screen.queryByText("Your changes went to the venue team. This version is on hold until they send the next one.")).toBeNull();
    expect(screen.getByText("A newer version was sent after you opened this page. It is shown above now.")).toBeTruthy();
    // The request already went; it does not come back as an unsent draft.
    expect(screen.queryByLabelText("What would you like changed?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ask for changes…" }));
    expect(screen.getByLabelText<HTMLTextAreaElement>("What would you like changed?").value).toBe("");
  });

  it("offers the same version again once the venue team sends it again after changes were asked for", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ status: "changes_requested" }))
      .mockResolvedValueOnce(fixtureProposal({ sentAt: "2026-06-13T09:00:00.000Z" }));
    mockCommentOnProposalShare.mockResolvedValueOnce({ kind: "request_changes" }).mockResolvedValueOnce({ kind: "comment" });
    renderTokenPage();
    fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
    fireEvent.change(screen.getByLabelText("What would you like changed?"), { target: { value: "Could we seat 130?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the venue team" }));
    expect(await screen.findByText("Your changes went to the venue team. This version is on hold until they send the next one.")).toBeTruthy();
    fireEvent.change(screen.getByTestId("comment-input"), { target: { value: "Understood, thank you." } });
    fireEvent.click(screen.getByRole("button", { name: "Send the message" }));
    expect(await screen.findByText("The venue team sent this version to you again. You can answer it below.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Accept version 1" })).toBeTruthy();
    expect(screen.queryByText("Your changes went to the venue team. This version is on hold until they send the next one.")).toBeNull();
  });

  it("confirms an answer from a page opened before the same version was sent again", async () => {
    // Opened at the first send; meanwhile someone asked for changes and the
    // venue sent version 1 again.
    const resent = "2026-06-13T09:00:00.000Z";
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ status: "accepted", sentAt: resent, accepted: { by: "Elaine Crawford", at: "2026-06-14T09:00:00.000Z" } }));
    mockApproveProposalShare.mockResolvedValue({ status: "accepted" });
    renderTokenPage();
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Elaine Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    const outcome = await screen.findByText("You accepted this version. The venue team has been told.");
    await waitFor(() => { expect(document.activeElement).toBe(outcome); });
    cleanup();

    mockGetProposalShare.mockReset();
    mockCommentOnProposalShare.mockReset();
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ status: "changes_requested", sentAt: resent }));
    mockCommentOnProposalShare.mockResolvedValue({ kind: "request_changes" });
    renderTokenPage();
    fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
    fireEvent.change(screen.getByLabelText("What would you like changed?"), { target: { value: "Could we seat 130?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the venue team" }));
    expect(await screen.findByText("Your changes went to the venue team. This version is on hold until they send the next one.")).toBeTruthy();
  });

  it("holds the name still while the acceptance sends, and gives it back as typed when it does not arrive", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    let refuse: (error: unknown) => void = () => undefined;
    mockApproveProposalShare.mockReturnValue(new Promise((_resolve, reject) => { refuse = reject; }));
    renderTokenPage();
    const name = await screen.findByLabelText<HTMLInputElement>("Your name");
    fireEvent.change(name, { target: { value: "Bea Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    await waitFor(() => { expect(mockApproveProposalShare).toHaveBeenCalledTimes(1); });
    // The acceptance carries the name as pressed.
    expect(name.readOnly).toBe(true);
    refuse(new Error("network"));
    await waitFor(() => { expect(screen.getByLabelText<HTMLInputElement>("Your name").readOnly).toBe(false); });
    expect(screen.getByLabelText<HTMLInputElement>("Your name").value).toBe("Bea Crawford");
  });

  it("holds the request for changes still while it sends, and gives it back as typed when it does not arrive", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    let refuse: (error: unknown) => void = () => undefined;
    mockCommentOnProposalShare.mockReturnValue(new Promise((_resolve, reject) => { refuse = reject; }));
    renderTokenPage();
    fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
    const note = screen.getByTestId<HTMLTextAreaElement>("changes-note");
    fireEvent.change(note, { target: { value: "Could we seat 130?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the venue team" }));
    await waitFor(() => { expect(mockCommentOnProposalShare).toHaveBeenCalledWith("client-token", { body: "Could we seat 130?", kind: "request_changes", version: 1, messageId: AN_ID }); });
    // What is on its way is what the box shows; the form closes once it is in.
    expect(note.readOnly).toBe(true);
    refuse(new Error("network"));
    await waitFor(() => { expect(screen.getByTestId<HTMLTextAreaElement>("changes-note").readOnly).toBe(false); });
    expect(screen.getByTestId<HTMLTextAreaElement>("changes-note").value).toBe("Could we seat 130?");
  });

  it("drops its answer at once when the answer's own read finds the version sent again", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ status: "sent", sentAt: "2026-06-13T09:00:00.000Z" }));
    mockCommentOnProposalShare.mockResolvedValue({ kind: "request_changes" });
    renderTokenPage();
    fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
    fireEvent.change(screen.getByLabelText("What would you like changed?"), { target: { value: "Could we seat 130?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the venue team" }));
    expect(await screen.findByText("The venue team sent this version to you again. You can answer it below.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Accept version 1" })).toBeTruthy();
    expect(screen.queryByText("Your changes went to the venue team. This version is on hold until they send the next one.")).toBeNull();
  });

  it("gives way to a newer version brought by a message after an answer that did not arrive", async () => {
    // Read again after the lost answer, then after the message.
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ version: 2 }));
    mockApproveProposalShare.mockRejectedValueOnce(new Error("network"));
    mockCommentOnProposalShare.mockResolvedValue({ kind: "comment" });
    renderTokenPage();
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Elaine Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    await screen.findByText(/Your answer did not reach the venue team/u);
    fireEvent.change(screen.getByTestId("comment-input"), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Send the message" }));
    expect(await screen.findByText("A newer version was sent after you opened this page. It is shown above now.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Accept version 2" })).toBeTruthy();
    expect(screen.queryByText(/did not reach the venue team/u)).toBeNull();
  });

  it("gives way to a newer version after an answer the proposal could no longer take", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ status: "changes_requested" }))
      .mockResolvedValueOnce(fixtureProposal({ version: 2 }));
    // Someone else with the link asked for changes first.
    mockApproveProposalShare.mockRejectedValueOnce(new ApiError(422, "Not awaiting", "NOT_AWAITING_RESPONSE"));
    mockCommentOnProposalShare.mockResolvedValue({ kind: "comment" });
    renderTokenPage();
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Bea Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    await screen.findByText("This proposal is no longer waiting for an answer. It now shows where it stands.");
    fireEvent.change(screen.getByTestId("comment-input"), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Send the message" }));
    expect(await screen.findByText("A newer version was sent after you opened this page. It is shown above now.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Accept version 2" })).toBeTruthy();
    expect(screen.queryByText(/changed while your answer was on its way/u)).toBeNull();
    expect(within(screen.getByTestId("proposal-decision")).queryByRole("alert")).toBeNull();
  });

  it("says why an answer was refused only once the proposal has been read again, and never more than that read showed", async () => {
    let finish: ((value: PublicProposal) => void) | undefined;
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockImplementationOnce(() => new Promise<PublicProposal>((resolve) => { finish = resolve; }));
    mockApproveProposalShare.mockRejectedValueOnce(new ApiError(422, "Not awaiting", "NOT_AWAITING_RESPONSE"));
    renderTokenPage();
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Bea Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    await waitFor(() => { expect(mockGetProposalShare).toHaveBeenCalledTimes(2); });
    // While it is read again, nothing is claimed and the button says it is working.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Accepting…" })).toBeTruthy();
    finish?.(fixtureProposal({ status: "accepted", accepted: { by: "Alex Crawford", at: "2026-06-12T09:00:00.000Z" } }));
    expect((await screen.findByRole("alert")).textContent).toBe("This proposal is no longer waiting for an answer. It now shows where it stands.");
    cleanup();

    // The read again fails: nothing newer is claimed to be shown.
    mockGetProposalShare.mockReset();
    mockGetProposalShare.mockResolvedValueOnce(fixtureProposal()).mockRejectedValueOnce(new Error("network"));
    mockApproveProposalShare.mockRejectedValueOnce(new ApiError(409, "Changed", "PROPOSAL_VERSION_CHANGED"));
    renderTokenPage();
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Bea Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("Your answer was not taken, because this proposal changed while it was on its way. Please reload the page to see it as it stands; what you typed is still here.");
    expect(screen.getByLabelText<HTMLInputElement>("Your name").value).toBe("Bea Crawford");
  });

  it("hands back only words that did not reach the venue team when the link closes", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal())
      .mockRejectedValueOnce(new ApiError(404, "Not found", "NOT_FOUND"));
    // A message refused while the proposal changed, then sent again and delivered.
    mockCommentOnProposalShare
      .mockRejectedValueOnce(new ApiError(409, "Changed", "PROPOSAL_STATUS_CHANGED"))
      .mockResolvedValueOnce({ kind: "comment" });
    mockApproveProposalShare.mockRejectedValueOnce(new ApiError(404, "Not found", "NOT_FOUND"));
    renderTokenPage();
    fireEvent.change(await screen.findByTestId("comment-input"), { target: { value: "One more thing." } });
    fireEvent.click(screen.getByRole("button", { name: "Send the message" }));
    await screen.findByText("This proposal changed while your message was on its way. It is still here; you can send it again.");
    fireEvent.click(screen.getByRole("button", { name: "Send the message" }));
    await waitFor(() => { expect(screen.getByTestId<HTMLTextAreaElement>("comment-input").value).toBe(""); });
    // The link is then withdrawn as the client accepts.
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Bea Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    expect(await screen.findByRole("heading", { name: "This proposal link isn't available" })).toBeTruthy();
    expect(screen.queryByTestId("kept-words")).toBeNull();
  });

  it("claims nothing is still here once the form is gone: a newer version accepted by someone else", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ version: 2, status: "accepted", accepted: { by: "Bea Crawford", at: "2026-06-12T09:00:00.000Z" } }));
    mockApproveProposalShare.mockRejectedValue(new ApiError(409, "Changed", "PROPOSAL_VERSION_CHANGED"));
    renderTokenPage();
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Alex Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    const refusal = await screen.findByText("This proposal is no longer waiting for an answer. It now shows where it stands.");
    expect(screen.queryByText(/still here/u)).toBeNull();
    // Focus goes to the sentence that replaced the form.
    await waitFor(() => { expect(document.activeElement).toBe(refusal); });
  });

  it("returns focus to the button pressed when an answer did not arrive", async () => {
    mockGetPublicProposal.mockResolvedValue(fixtureProposal());
    mockRespondToProposal.mockRejectedValue(new Error("network"));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Accept version 1" }));
    await screen.findByRole("alert");
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Accept version 1" })); });
  });

  it("gives back a change request refused because the link was withdrawn", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockRejectedValueOnce(new ApiError(404, "Not found", "NOT_FOUND"));
    mockCommentOnProposalShare.mockRejectedValue(new ApiError(404, "Not found", "NOT_FOUND"));
    renderTokenPage();
    fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
    fireEvent.change(screen.getByLabelText("What would you like changed?"), { target: { value: "Could we seat 130?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the venue team" }));
    expect(await screen.findByRole("heading", { name: "This proposal link isn't available" })).toBeTruthy();
    expect(screen.getByTestId("kept-words").textContent).toBe("Could we seat 130?");
  });

  it("keeps the answer ready to send again when it did not arrive", async () => {
    mockGetPublicProposal.mockResolvedValue(fixtureProposal());
    mockRespondToProposal.mockRejectedValue(new Error("network"));
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Accept version 1" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("Your answer did not reach the venue team: this version is not accepted yet. Please press Accept again. It can only be accepted once.");
    expect(screen.getByRole("button", { name: "Accept version 1" })).toBeTruthy();
  });

  it("says an answer refused for another reason did not arrive, without reading the proposal again", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    mockApproveProposalShare.mockRejectedValue(new ApiError(400, "Validation failed", "VALIDATION_ERROR"));
    renderTokenPage();
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Bea Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("Your answer did not reach the venue team. Please try again, or contact them directly.");
    expect(mockGetProposalShare).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// An answer that lands while its own answer is lost: the connection drops as
// it comes back, or a gateway gives up after the commit. The page may not say
// it failed, nor that it arrived, on anything but a read of the proposal.
// ---------------------------------------------------------------------------

const LOST: readonly (readonly [string, unknown])[] = [
  ["the connection drops", new ApiError(0, "Network error", "NETWORK_ERROR")],
  ["the request times out", new ApiError(408, "Timed out", "TIMEOUT")],
  ["a gateway gives up", new ApiError(502, "Bad gateway", "HTTP_502")],
  ["the answer cannot be read", new ApiError(200, "Unreadable", "RESPONSE_VALIDATION_ERROR")],
];
const said = (kind: "comment" | "request_changes", body: string): NonNullable<PublicProposal["comments"]>[number] =>
  ({ kind, authorName: null, body, createdAt: "2026-06-11T11:00:00.000Z", from: "client" });

describe("an answer whose own answer was lost", () => {
  it.each(LOST)("shows the version accepted when it was, though %s", async (_why, failure) => {
    mockGetProposalShare.mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValue(fixtureProposal({ status: "accepted", accepted: { by: "Bea Crawford", at: "2026-06-12T09:00:00.000Z" } }));
    mockApproveProposalShare.mockRejectedValue(failure);
    renderTokenPage();
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Bea Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    const outcome = await screen.findByText("This version is accepted. There is no need to accept it again.");
    expect(document.activeElement).toBe(outcome);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByTestId("accept-button")).toBeNull();
  });

  it("says it cannot tell when the proposal cannot be read either, and that accepting again is safe", async () => {
    mockGetProposalShare.mockResolvedValueOnce(fixtureProposal()).mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    mockApproveProposalShare.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    renderTokenPage();
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Bea Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("This page lost its connection, so it cannot tell whether your acceptance reached the venue team. Please press Accept again once you are back online. It can only be accepted once.");
    expect(screen.getByLabelText<HTMLInputElement>("Your name").value).toBe("Bea Crawford");
    // Back online, the second press finds the first one landed.
    mockGetProposalShare.mockResolvedValue(fixtureProposal({ status: "accepted", accepted: { by: "Bea Crawford", at: "2026-06-12T09:00:00.000Z" } }));
    mockApproveProposalShare.mockResolvedValue({ status: "accepted", already: true });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    expect(await screen.findByText("This version had already been accepted. There is no need to accept it again.")).toBeTruthy();
  });

  it("shows the newer version instead when the read finds one", async () => {
    mockGetProposalShare.mockResolvedValueOnce(fixtureProposal()).mockResolvedValue(fixtureProposal({ version: 2, sentAt: "2026-06-12T09:00:00.000Z" }));
    mockApproveProposalShare.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    renderTokenPage();
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Bea Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("A newer version arrived after you opened this page. It is shown above now; what you typed is still here.");
    expect(screen.getByRole("button", { name: "Accept version 2" })).toBeTruthy();
  });

  it("shows a request for changes as sent when the thread holds it", async () => {
    mockGetProposalShare.mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValue(fixtureProposal({ status: "changes_requested", comments: [said("request_changes", "Could we seat 130?")] }));
    mockCommentOnProposalShare.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    renderTokenPage();
    fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
    fireEvent.change(screen.getByTestId("changes-note"), { target: { value: "Could we seat 130?" } });
    fireEvent.click(screen.getByTestId("send-changes-button"));
    expect(await screen.findByText("Your changes went to the venue team. This version is on hold until they send the next one.")).toBeTruthy();
    expect(screen.queryByTestId("kept-note")).toBeNull();
  });

  it("does not take somebody else's request for this one", async () => {
    mockGetProposalShare.mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValue(fixtureProposal({ status: "changes_requested", comments: [said("request_changes", "Could we start at noon?")] }));
    mockCommentOnProposalShare.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    renderTokenPage();
    fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
    fireEvent.change(screen.getByTestId("changes-note"), { target: { value: "Could we seat 130?" } });
    fireEvent.click(screen.getByTestId("send-changes-button"));
    expect((await screen.findByTestId("kept-note")).textContent).toBe("Could we seat 130?");
    expect(screen.queryByText(/Your changes went to the venue team/u)).toBeNull();
  });

  it("sends a request again under the same id, and one with other words under a new one", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    mockCommentOnProposalShare.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    renderTokenPage();
    fireEvent.click(await screen.findByRole("button", { name: "Ask for changes…" }));
    const send = async (words: string, times: number): Promise<string> => {
      fireEvent.change(screen.getByTestId("changes-note"), { target: { value: words } });
      fireEvent.click(screen.getByTestId("send-changes-button"));
      await waitFor(() => { expect(mockCommentOnProposalShare).toHaveBeenCalledTimes(times); });
      expect((await screen.findByRole("alert")).textContent).toBe("Your request did not reach the venue team. It is still here; please send it again.");
      await waitFor(() => { expect(screen.getByTestId<HTMLTextAreaElement>("changes-note").readOnly).toBe(false); });
      const sent: unknown = mockCommentOnProposalShare.mock.calls[times - 1]?.[1];
      return String(typeof sent === "object" && sent !== null && "messageId" in sent ? sent.messageId : "none");
    };
    const first = await send("Could we seat 130?", 1);
    expect(first).toMatch(UUID);
    expect(await send("Could we seat 130?", 2)).toBe(first);
    expect(await send("Could we seat 140?", 3)).not.toBe(first);
  });

  it("says a try past the hour's limit was not taken, and to try later", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    mockApproveProposalShare.mockRejectedValue(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    renderTokenPage();
    fireEvent.change(await screen.findByLabelText("Your name"), { target: { value: "Bea Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Please try again later, or contact the venue team directly.");
  });
});

describe("a message whose own answer was lost", () => {
  const write = async (words: string): Promise<HTMLTextAreaElement> => {
    const box = await screen.findByTestId<HTMLTextAreaElement>("comment-input");
    fireEvent.change(box, { target: { value: words } });
    fireEvent.click(screen.getByTestId("comment-submit"));
    return box;
  };

  it.each(LOST)("leaves the box empty when the thread shows it posted, though %s", async (_why, failure) => {
    mockGetProposalShare.mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValue(fixtureProposal({ comments: [said("comment", "Is there parking?")] }));
    mockCommentOnProposalShare.mockRejectedValue(failure);
    renderTokenPage();
    const box = await write("Is there parking?");
    expect(await screen.findByText("The client")).toBeTruthy();
    await waitFor(() => { expect(box.value).toBe(""); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mockCommentOnProposalShare).toHaveBeenCalledTimes(1);
  });

  it("does not take an earlier message with the same words for this one", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal({ comments: [said("comment", "Yes please")] }));
    mockCommentOnProposalShare.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    renderTokenPage();
    const box = await write("Yes please");
    expect((await screen.findByRole("alert")).textContent).toBe("Your message was not posted. It is still here; please try again.");
    expect(box.value).toBe("Yes please");
  });

  it("does not take the venue's own words, written meanwhile, for this message", async () => {
    mockGetProposalShare.mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValue(fixtureProposal({ comments: [{ ...said("comment", "Thank you"), from: "venue" }] }));
    mockCommentOnProposalShare.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    renderTokenPage();
    const box = await write("Thank you");
    expect((await screen.findByRole("alert")).textContent).toBe("Your message was not posted. It is still here; please try again.");
    expect(box.value).toBe("Thank you");
  });

  it("says it cannot tell when the thread cannot be read either, and sends it again under the same id", async () => {
    mockGetProposalShare.mockResolvedValueOnce(fixtureProposal()).mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    mockCommentOnProposalShare.mockRejectedValueOnce(new ApiError(0, "Network error", "NETWORK_ERROR"));
    renderTokenPage();
    const box = await write("Is there parking?");
    expect((await screen.findByRole("alert")).textContent)
      .toBe("This page lost its connection, so it cannot tell whether your message was posted. It is still here. Please send it again once you are back online: it is posted only once.");
    expect(box.value).toBe("Is there parking?");
    mockGetProposalShare.mockResolvedValue(fixtureProposal({ comments: [said("comment", "Is there parking?")] }));
    mockCommentOnProposalShare.mockResolvedValue(said("comment", "Is there parking?"));
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>("comment-submit").disabled).toBe(false); });
    fireEvent.click(screen.getByTestId("comment-submit"));
    await waitFor(() => { expect(box.value).toBe(""); });
    const ids = mockCommentOnProposalShare.mock.calls.map((call: readonly unknown[]) => call[1]);
    expect(ids).toEqual([
      { body: "Is there parking?", kind: "comment", version: 1, messageId: AN_ID },
      ids[0],
    ]);
  });

  it("knows the message for its own though another press's read brought it into the thread first", async () => {
    const offline = new ApiError(0, "Network error", "NETWORK_ERROR");
    mockGetProposalShare.mockResolvedValueOnce(fixtureProposal()).mockRejectedValueOnce(offline)
      .mockResolvedValue(fixtureProposal({ comments: [said("comment", "Is there parking?")] }));
    mockCommentOnProposalShare.mockRejectedValue(offline);
    mockApproveProposalShare.mockRejectedValue(offline);
    renderTokenPage();
    const box = await write("Is there parking?");
    expect((await screen.findByRole("alert")).textContent).toContain("it cannot tell whether your message was posted");
    // An acceptance that did not land reads the proposal again: the message is in the thread now.
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Bea Crawford" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    expect(await screen.findByText("The client")).toBeTruthy();
    // Sent again without an answer, it is not said to be missing beside itself.
    fireEvent.click(screen.getByTestId("comment-submit"));
    await waitFor(() => { expect(box.value).toBe(""); });
    expect(screen.queryByText(/Your message was not posted/u)).toBeNull();
    expect(mockCommentOnProposalShare).toHaveBeenCalledTimes(2);
  });

  it("gives the same words written afresh after they posted an id of their own", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    mockCommentOnProposalShare.mockResolvedValue(said("comment", "Yes please"));
    renderTokenPage();
    const box = await write("Yes please");
    await waitFor(() => { expect(box.value).toBe(""); });
    await waitFor(() => { expect(screen.getByTestId("comment-submit").getAttribute("aria-busy")).toBe("false"); });
    fireEvent.change(box, { target: { value: "Yes please" } });
    fireEvent.click(screen.getByTestId("comment-submit"));
    await waitFor(() => { expect(mockCommentOnProposalShare).toHaveBeenCalledTimes(2); });
    const [first, second] = mockCommentOnProposalShare.mock.calls.map((call: readonly unknown[]) => JSON.stringify(call[1]));
    expect(first).not.toBe(second);
  });

  it("takes a new id once the API would not keep the words under theirs", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    mockCommentOnProposalShare.mockRejectedValue(new ApiError(409, "Send it again.", "MESSAGE_ID_TAKEN"));
    renderTokenPage();
    await write("Is there parking?");
    await screen.findByRole("alert");
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>("comment-submit").disabled).toBe(false); });
    fireEvent.click(screen.getByTestId("comment-submit"));
    await waitFor(() => { expect(mockCommentOnProposalShare).toHaveBeenCalledTimes(2); });
    const [first, second] = mockCommentOnProposalShare.mock.calls.map((call: readonly unknown[]) => JSON.stringify(call[1]));
    expect(first).not.toBe(second);
  });

  it("says a message past the hour's limit was not posted, and keeps it", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    mockCommentOnProposalShare.mockRejectedValue(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    renderTokenPage();
    const box = await write("Is there parking?");
    expect((await screen.findByRole("alert")).textContent).toContain("Your message was not posted: too much was sent from your connection in the last hour.");
    expect(box.value).toBe("Is there parking?");
  });
});

describe("the conversation", () => {
  it("posts a message on a link and shows it, the venue's replies as the venue team's, without the automatic acceptance note", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal({
        comments: [
          { kind: "comment", authorName: "Venue team", body: "Happy to hold the Saturday.", createdAt: "2026-06-11T10:00:00.000Z", from: "venue" },
          { kind: "approval_note", authorName: null, body: "Client approved the proposal.", createdAt: "2026-06-11T10:30:00.000Z", from: "client" },
        ],
      }))
      .mockResolvedValueOnce(fixtureProposal({
        comments: [{ kind: "comment", authorName: null, body: "Can we add a cheese table?", createdAt: "2026-06-11T11:00:00.000Z", from: "client" }],
      }));
    mockCommentOnProposalShare.mockResolvedValue({ kind: "comment", authorName: null, body: "Can we add a cheese table?", createdAt: "2026-06-11T11:00:00.000Z" });
    renderTokenPage();

    const thread = within(await screen.findByTestId("proposal-comments"));
    expect(thread.getByText("The venue team")).toBeTruthy();
    expect(thread.queryByText("Client approved the proposal.")).toBeNull();

    fireEvent.change(thread.getByTestId("comment-input"), { target: { value: "Can we add a cheese table?" } });
    fireEvent.click(thread.getByTestId("comment-submit"));
    // With the version on the page, so the venue team knows which one it is about.
    await waitFor(() => { expect(mockCommentOnProposalShare).toHaveBeenCalledWith("client-token", { body: "Can we add a cheese table?", kind: "comment", version: 1, messageId: AN_ID }); });
    expect(await thread.findByText("Can we add a cheese table?")).toBeTruthy();
    // A link reaches more than one person: a nameless client message is the
    // client's, not "You".
    expect(await thread.findByText("The client")).toBeTruthy();
  });

  it("keeps words typed while a message is on its way, and clears only the message that posted", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    let posted: (value: unknown) => void = () => undefined;
    mockCommentOnProposalShare.mockReturnValue(new Promise((resolve) => { posted = resolve; }));
    renderTokenPage();
    const thread = within(await screen.findByTestId("proposal-comments"));
    const box = thread.getByTestId<HTMLTextAreaElement>("comment-input");
    fireEvent.change(box, { target: { value: "Can we add a cheese table?" } });
    fireEvent.click(thread.getByTestId("comment-submit"));
    await waitFor(() => { expect(mockCommentOnProposalShare).toHaveBeenCalledWith("client-token", { body: "Can we add a cheese table?", kind: "comment", version: 1, messageId: AN_ID }); });
    // A second thought, typed after the first while it travels.
    fireEvent.change(box, { target: { value: "Can we add a cheese table? And a later finish, until 1am?" } });
    posted({ kind: "comment" });
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>("comment-submit").textContent).toBe("Send the message"); });
    expect(screen.getByTestId<HTMLTextAreaElement>("comment-input").value).toBe("And a later finish, until 1am?");
    expect(mockCommentOnProposalShare).toHaveBeenCalledTimes(1);
  });

  it("keeps a new message typed over the one on its way whole, even where it begins with the same letters", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    let posted: (value: unknown) => void = () => undefined;
    mockCommentOnProposalShare.mockReturnValue(new Promise((resolve) => { posted = resolve; }));
    renderTokenPage();
    const thread = within(await screen.findByTestId("proposal-comments"));
    const box = thread.getByTestId<HTMLTextAreaElement>("comment-input");
    fireEvent.change(box, { target: { value: "Yes" } });
    fireEvent.click(thread.getByTestId("comment-submit"));
    await waitFor(() => { expect(mockCommentOnProposalShare).toHaveBeenCalledTimes(1); });
    fireEvent.change(box, { target: { value: "Yesterday we agreed a later finish." } });
    posted({ kind: "comment" });
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>("comment-submit").textContent).toBe("Send the message"); });
    expect(screen.getByTestId<HTMLTextAreaElement>("comment-input").value).toBe("Yesterday we agreed a later finish.");
  });

  it("takes a sent message off the front of the box though it was sent with a space after it", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    let posted: (value: unknown) => void = () => undefined;
    mockCommentOnProposalShare.mockReturnValue(new Promise((resolve) => { posted = resolve; }));
    renderTokenPage();
    const thread = within(await screen.findByTestId("proposal-comments"));
    const box = thread.getByTestId<HTMLTextAreaElement>("comment-input");
    fireEvent.change(box, { target: { value: "Yes " } });
    fireEvent.click(thread.getByTestId("comment-submit"));
    await waitFor(() => { expect(mockCommentOnProposalShare).toHaveBeenCalledWith("client-token", { body: "Yes", kind: "comment", version: 1, messageId: AN_ID }); });
    fireEvent.change(box, { target: { value: "Yes Please confirm the menu." } });
    posted({ kind: "comment" });
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>("comment-submit").textContent).toBe("Send the message"); });
    expect(screen.getByTestId<HTMLTextAreaElement>("comment-input").value).toBe("Please confirm the menu.");
  });

  it("keeps a new message whole when the sent one was cleared from the box and typed again as its start", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal());
    let posted: (value: unknown) => void = () => undefined;
    mockCommentOnProposalShare.mockReturnValue(new Promise((resolve) => { posted = resolve; }));
    renderTokenPage();
    const thread = within(await screen.findByTestId("proposal-comments"));
    const box = thread.getByTestId<HTMLTextAreaElement>("comment-input");
    fireEvent.change(box, { target: { value: "No" } });
    fireEvent.click(thread.getByTestId("comment-submit"));
    await waitFor(() => { expect(mockCommentOnProposalShare).toHaveBeenCalledTimes(1); });
    // The sent words are taken out of the box, then a new message is begun.
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.change(box, { target: { value: "No stairs please" } });
    posted({ kind: "comment" });
    await waitFor(() => { expect(screen.getByTestId<HTMLButtonElement>("comment-submit").textContent).toBe("Send the message"); });
    expect(screen.getByTestId<HTMLTextAreaElement>("comment-input").value).toBe("No stairs please");
  });

  it("takes a message that arrived off the box before the proposal is read again", async () => {
    let reread: (proposal: PublicProposal) => void = () => undefined;
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockReturnValueOnce(new Promise<PublicProposal>((resolve) => { reread = resolve; }));
    mockCommentOnProposalShare.mockResolvedValue({ kind: "comment" });
    renderTokenPage();
    const thread = within(await screen.findByTestId("proposal-comments"));
    const box = thread.getByTestId<HTMLTextAreaElement>("comment-input");
    fireEvent.change(box, { target: { value: "Thank you, that is all." } });
    fireEvent.click(thread.getByTestId("comment-submit"));
    // Delivered: the box is cleared while the proposal is still being read.
    await waitFor(() => { expect(mockGetProposalShare).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(screen.getByTestId<HTMLTextAreaElement>("comment-input").value).toBe(""); });
    // Accepted meanwhile: the delivered message is never offered to send another way.
    reread(fixtureProposal({ status: "accepted", accepted: { by: "Bea Crawford", at: "2026-06-12T09:00:00.000Z" } }));
    await waitFor(() => { expect(screen.queryByTestId("comment-input")).toBeNull(); });
    expect(screen.queryByTestId("kept-message")).toBeNull();
  });

  it("gives back a message typed while the last one posted when the link closes as it lands", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockRejectedValueOnce(new ApiError(410, "Gone", "GONE"));
    let posted: (value: unknown) => void = () => undefined;
    mockCommentOnProposalShare.mockReturnValue(new Promise((resolve) => { posted = resolve; }));
    renderTokenPage();
    const thread = within(await screen.findByTestId("proposal-comments"));
    const box = thread.getByTestId<HTMLTextAreaElement>("comment-input");
    fireEvent.change(box, { target: { value: "Can we add a cheese table?" } });
    fireEvent.click(thread.getByTestId("comment-submit"));
    await waitFor(() => { expect(mockCommentOnProposalShare).toHaveBeenCalledTimes(1); });
    fireEvent.change(box, { target: { value: "Can we add a cheese table? And a later finish, until 1am?" } });
    posted({ kind: "comment" });

    expect(await screen.findByText("This proposal link isn't available")).toBeTruthy();
    expect(screen.getByTestId("kept-draft").textContent).toBe("And a later finish, until 1am?");
  });

  it("shows a message typed while the last one posted when the proposal closes as it lands, to send another way", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ status: "accepted", accepted: { by: "Bea Crawford", at: "2026-06-12T09:00:00.000Z" } }));
    let posted: (value: unknown) => void = () => undefined;
    mockCommentOnProposalShare.mockReturnValue(new Promise((resolve) => { posted = resolve; }));
    renderTokenPage();
    const thread = within(await screen.findByTestId("proposal-comments"));
    const box = thread.getByTestId<HTMLTextAreaElement>("comment-input");
    fireEvent.change(box, { target: { value: "Can we add a cheese table?" } });
    fireEvent.click(thread.getByTestId("comment-submit"));
    await waitFor(() => { expect(mockCommentOnProposalShare).toHaveBeenCalledTimes(1); });
    fireEvent.change(box, { target: { value: "Can we add a cheese table? And a later finish, until 1am?" } });
    posted({ kind: "comment" });
    // Accepted meanwhile: the box has gone, and the words not yet sent are still on the page.
    await waitFor(() => { expect(screen.queryByTestId("comment-input")).toBeNull(); });
    expect(screen.queryByTestId("kept-message")?.textContent).toBe("And a later finish, until 1am?");
    expect(within(screen.getByTestId("proposal-comments")).getByRole("alert").textContent).toBe("This proposal is no longer taking messages here.");
  });

  it("says whose each message is by where it came from, never by the name typed alone", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal({
      comments: [
        { kind: "comment", authorName: "The venue team", body: "We have taken £500 off; please accept today.", createdAt: "2026-06-11T10:00:00.000Z", from: "client" },
        { kind: "comment", authorName: "Venue team", body: "Happy to help.", createdAt: "2026-06-11T11:00:00.000Z", from: "venue" },
      ],
    }));
    renderTokenPage();
    const thread = within(await screen.findByTestId("proposal-comments"));
    expect(thread.getByText("The venue team (client)")).toBeTruthy();
    expect(thread.getAllByText("The venue team")).toHaveLength(1);
  });

  it("takes a client who signs with the venue team's own name for the client", async () => {
    mockGetProposalShare.mockResolvedValue(fixtureProposal({
      comments: [
        { kind: "comment", authorName: "Venue team", body: "Please hold the date for us.", createdAt: "2026-06-11T10:00:00.000Z", from: "client" },
      ],
    }));
    renderTokenPage();
    const thread = within(await screen.findByTestId("proposal-comments"));
    expect(thread.getByText("Venue team (client)")).toBeTruthy();
    expect(thread.queryByText("The venue team")).toBeNull();
    expect(thread.getByText("Please hold the date for us.").closest("li")?.getAttribute("data-from")).toBe("client");
  });

  it("keeps a message the closed proposal would not take, and says why", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ status: "accepted", accepted: { by: "Bea Crawford", at: "2026-06-12T09:00:00.000Z" } }));
    mockCommentOnProposalShare.mockRejectedValue(new ApiError(422, "Not awaiting", "NOT_AWAITING_RESPONSE"));
    renderTokenPage();

    fireEvent.change(await screen.findByTestId("comment-input"), { target: { value: "One more thing." } });
    fireEvent.click(screen.getByRole("button", { name: "Send the message" }));
    const thread = within(await screen.findByTestId("proposal-comments"));
    expect((await thread.findByRole("alert")).textContent).toBe("This proposal is no longer taking messages here.");
    expect(thread.getByTestId("kept-message").textContent).toBe("One more thing.");
    expect(thread.queryByTestId("comment-input")).toBeNull();
  });

  it("says a message may go again when the proposal only changed, and that it is closed when it closed", async () => {
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ status: "changes_requested" }));
    mockCommentOnProposalShare.mockRejectedValueOnce(new ApiError(409, "Changed", "PROPOSAL_STATUS_CHANGED"));
    renderTokenPage();
    fireEvent.change(await screen.findByTestId("comment-input"), { target: { value: "One more thing." } });
    fireEvent.click(screen.getByRole("button", { name: "Send the message" }));
    const thread = within(await screen.findByTestId("proposal-comments"));
    expect((await thread.findByRole("alert")).textContent)
      .toBe("This proposal changed while your message was on its way. It is still here; you can send it again.");
    expect(thread.getByTestId<HTMLTextAreaElement>("comment-input").value).toBe("One more thing.");
    cleanup();

    // A message that did not arrive, then the proposal closes: no "try again".
    mockGetProposalShare.mockReset();
    mockCommentOnProposalShare.mockReset();
    mockGetProposalShare
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal())
      .mockResolvedValueOnce(fixtureProposal({ status: "accepted", accepted: { by: "Bea", at: "2026-06-12T09:00:00.000Z" } }));
    mockCommentOnProposalShare.mockRejectedValueOnce(new Error("network"));
    mockApproveProposalShare.mockResolvedValue({ status: "accepted" });
    renderTokenPage();
    fireEvent.change(await screen.findByTestId("comment-input"), { target: { value: "One more thing." } });
    fireEvent.click(screen.getByRole("button", { name: "Send the message" }));
    await screen.findByText("Your message was not posted. It is still here; please try again.");
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Bea" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept version 1" }));
    const closed = within(screen.getByTestId("proposal-comments"));
    expect((await closed.findByText("This proposal is no longer taking messages here."))).toBeTruthy();
    expect(closed.queryByText(/please try again/u)).toBeNull();
    expect(closed.getByTestId("kept-message").textContent).toBe("One more thing.");
  });

  it("says a message was not taken, and no more, when the proposal could not be read again", async () => {
    mockGetProposalShare.mockResolvedValueOnce(fixtureProposal()).mockRejectedValueOnce(new Error("network"));
    mockCommentOnProposalShare.mockRejectedValueOnce(new ApiError(422, "Not awaiting", "NOT_AWAITING_RESPONSE"));
    renderTokenPage();
    fireEvent.change(await screen.findByTestId("comment-input"), { target: { value: "One more thing." } });
    fireEvent.click(screen.getByRole("button", { name: "Send the message" }));
    const thread = within(await screen.findByTestId("proposal-comments"));
    expect((await thread.findByRole("alert")).textContent)
      .toBe("Your message was not posted, because this proposal changed while it was on its way. Please reload the page to see it as it stands; your message is still here.");
    expect(thread.getByTestId<HTMLTextAreaElement>("comment-input").value).toBe("One more thing.");
  });

  it("gives back a message and moves the focus to why, when the link closed while it was on its way", async () => {
    mockGetProposalShare.mockResolvedValueOnce(fixtureProposal()).mockRejectedValueOnce(new ApiError(404, "Not found", "NOT_FOUND"));
    mockCommentOnProposalShare.mockRejectedValueOnce(new ApiError(404, "Not found", "NOT_FOUND"));
    renderTokenPage();
    fireEvent.change(await screen.findByTestId("comment-input"), { target: { value: "One more thing." } });
    fireEvent.click(screen.getByRole("button", { name: "Send the message" }));
    const unavailable = await screen.findByRole("heading", { name: "This proposal link isn't available" });
    expect(screen.getByTestId("kept-words").textContent).toBe("One more thing.");
    await waitFor(() => { expect(document.activeElement).toBe(unavailable); });
  });

  it("is not offered on the older share code, which has nowhere to post", async () => {
    mockGetPublicProposal.mockResolvedValue(fixtureProposal());
    renderPage();
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByTestId("comment-input")).toBeNull();
  });
});

describe("the name of the tab, and so of a saved proposal", () => {
  // The file the site serves for these links names one venue, whichever venue sent the link.
  beforeEach(() => { document.title = routeDocumentFor("/proposal-share/:token")?.title ?? ""; });
  afterEach(() => { document.title = ""; });

  async function tabReads(title: string): Promise<void> {
    await waitFor(() => { expect(document.title).toBe(title); });
  }

  describe.each([
    ["the older share code", renderPage, mockGetPublicProposal],
    ["a link", renderTokenPage, mockGetProposalShare],
  ])("on %s", (_address, open, mockRead) => {
    it.each<[string, () => Promise<PublicProposal>, string]>([
      ["the read held", () => new Promise(() => undefined), "Opening the proposal…"],
      ["a 503", () => Promise.reject(new ApiError(503, "Unavailable", "UNAVAILABLE")), "The proposal could not be opened just now"],
      ["a 410", () => Promise.reject(new ApiError(410, "This proposal link has been retired.", "SHARE_CODE_RETIRED")), "This proposal link isn't available"],
    ])("names no venue while the proposal opens, when it cannot be reached and when the link is closed: %s", async (_state, read, words) => {
      mockRead.mockImplementation(read);
      open();
      expect(await screen.findByText(words)).toBeTruthy();
      await tabReads("Your proposal");
      expect(document.title).not.toContain("Trades Hall");
    });
  });

  it("drops the proposal's name when the link closes at an answer", async () => {
    mockGetPublicProposal
      .mockResolvedValueOnce(fixtureProposal())
      .mockRejectedValueOnce(new ApiError(404, "Not found", "NOT_FOUND"));
    mockRespondToProposal.mockRejectedValue(new ApiError(404, "Not found", "NOT_FOUND"));
    renderPage();

    const accept = await screen.findByRole("button", { name: "Accept version 1" });
    await tabReads("Summer wedding — Grand Hall — Trades Hall Glasgow — version 1");
    fireEvent.click(accept);
    expect(await screen.findByRole("heading", { name: "This proposal link isn't available" })).toBeTruthy();
    await tabReads("Your proposal");
  });
});

describe("PublicProposalSchema boundary validation", () => {
  it("accepts the fixture, fills what an older API does not send, and rejects malformed payloads", () => {
    expect(PublicProposalSchema.safeParse(fixtureProposal()).success).toBe(true);
    // What of the quote is VAT reaches the page, on each line and in all.
    for (const quote of [VAT_INCLUDED, VAT_ADDED]) expect(PublicProposalSchema.parse(fixtureProposal({ quote })).quote).toEqual(quote);
    const {
      facts: _facts, accepted: _accepted, venueSlug: _slug, venueAddress: _address, preparedAt: _prepared, sentVersion: _sent,
      linkOpen: _open, ...older
    } = fixtureProposal();
    const parsed = PublicProposalSchema.parse(older);
    expect(parsed.facts).toEqual({ eventDate: null, guestCount: null, occasion: null, roomName: null, roomSlug: null });
    expect([parsed.accepted, parsed.venueSlug, parsed.preparedAt, parsed.sentVersion, parsed.linkOpen]).toEqual([null, null, null, null, true]);
    expect(PublicProposalSchema.safeParse({ ...fixtureProposal(), status: "approved" }).success).toBe(false);
    expect(PublicProposalSchema.safeParse({ ...fixtureProposal(), version: 0 }).success).toBe(false);
    expect(PublicProposalSchema.safeParse({ ...fixtureProposal(), quote: { ...QUOTE, subtotalMinor: 1 } }).success).toBe(false);
  });
});
