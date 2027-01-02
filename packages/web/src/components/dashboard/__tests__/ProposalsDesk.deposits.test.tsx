import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DepositRequestView, DeskDeposit, ProposalPayments, RecordedPayment } from "@omnitwin/types";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { NOBODY_YET } from "../../../test/whom-to-invoice.js";
import { ProposalsDesk } from "../ProposalsDesk.js";
import { startPayment, withPayment } from "../proposals/payment-format.js";
import { forgetProposalMemory, rememberPaymentWork } from "../proposals/proposal-memory.js";
import { openedWork } from "../proposals/payment-press.js";

// ---------------------------------------------------------------------------
// The accepted proposals with no whole deposit on record: listed by
// themselves, and one chosen there opens with the form to record its payment
// filled in, so that the usual one is written down with one more press.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  listProposalDesk: vi.fn(), getDeskProposal: vi.fn(), getProposalDeposit: vi.fn(), getProposalPayments: vi.fn(), recordProposalPayment: vi.fn(), getBillTo: vi.fn(),
}));

vi.mock("../../../api/proposals.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/proposals.js")>(),
  listProposalDesk: mocks.listProposalDesk,
  getDeskProposal: mocks.getDeskProposal,
  getLatestProposalVersion: () => Promise.resolve({
    id: "version-1", proposalId: "p1", version: 1, sourceHash: "a".repeat(64), createdBy: "u1", createdAt: "2026-09-30T09:00:00.000Z",
    payload: {
      schemaVersion: "venviewer.proposal-version.v1", title: "Autumn gala", clientMessage: null, configurationId: null,
      layoutRevision: null, capacityNote: null, quote: null,
    },
  }),
  getProposalHistory: () => Promise.resolve([]),
  getProposalComments: () => Promise.resolve([]),
}));
vi.mock("../../../api/spaces.js", () => ({ listSpaces: () => Promise.resolve([]), getVenue: () => Promise.reject(new Error("not asked here")) }));
vi.mock("../../../api/bill-to.js", async () => ({ ...(await import("../../../test/whom-to-invoice.js")).NOT_ABOUT_IT, getBillTo: mocks.getBillTo }));
vi.mock("../../../api/deposits.js", () => ({
  getProposalDeposit: mocks.getProposalDeposit, requestProposalDeposit: vi.fn(), cancelProposalDeposit: vi.fn(),
}));
vi.mock("../../../api/payments.js", () => ({
  getProposalPayments: mocks.getProposalPayments, recordProposalPayment: mocks.recordProposalPayment, reverseProposalPayment: vi.fn(),
}));
vi.mock("../../../api/contracts.js", () => ({
  getProposalContract: () => Promise.resolve({ acceptedVersion: null, clientEmail: null, versions: [] }), prepareProposalContract: vi.fn(),
}));
vi.mock("../../../api/agreements.js", () => ({
  getProposalAgreement: () => Promise.resolve({ today: "2026-10-28", agreement: null, toRecord: null, venueTerms: null, recorded: [] }),
  recordProposalSignature: vi.fn(), withdrawProposalSignature: vi.fn(),
}));

const ADA: AuthUser = { id: "u1", email: "ada@example.test", role: "staff", platformRole: "none", venueId: "v1", name: "Ada Fraser" };
const DUE: DeskDeposit = { state: "requested", amountMinor: 62_500, heldMinor: 0, currency: "GBP", toCome: true };
const PAID: DeskDeposit = { ...DUE, state: "paid", heldMinor: 62_500, toCome: false };
const REQUEST: DepositRequestView = {
  id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "requested", basis: "percent", percentBasisPoints: 2_500, amountMinor: 62_500,
  currency: "GBP", quoteTotalMinor: 250_000, proposalVersion: 1, createdAt: "2026-10-27T10:00:00.000Z", cancelledAt: null, payments: [],
};
const EMPTY: ProposalPayments = {
  today: "2026-10-28", open: true, acceptedTotalMinor: 250_000, currency: "GBP", receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [],
};
const RECORD: RecordedPayment = {
  id: "1a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", direction: "received", amountMinor: 62_500, currency: "GBP", method: "bank_transfer", paidOn: "2026-10-28",
  depositRequestId: REQUEST.id, reference: null, note: null, wordsRemoved: false, recordedBy: "Ada Fraser", recordedAt: "2026-10-28T12:00:00.000Z", takenBack: null,
};

interface Row {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly deposit: DeskDeposit | null;
}

/** The proposals that exist; the stand-in lists them as the API does. */
let existing: readonly Row[] = [];
/** An API from before the list said anything of deposits. */
let older = false;

const whole = (row: Row): Record<string, unknown> => ({
  venueId: "v1", opportunityId: null, enquiryId: null, configurationId: null, currentVersion: 1, shareCode: null, sentAt: "2026-10-20T10:00:00.000Z",
  createdBy: "u1", createdAt: "2026-10-19T09:00:00.000Z", updatedAt: "2026-10-21T09:00:00.000Z", deletedAt: null, dealTitle: null, clientName: null,
  eventDate: "2026-11-20", guestCount: 120, eventType: "wedding", latestTotalMinor: 250_000, latestCurrency: "GBP", linkOpenedAt: null, sentVersion: 1,
  linkOpen: true, ...row,
});

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  older = false;
  existing = [
    { id: "p1", title: "Autumn gala", status: "accepted", deposit: DUE },
    { id: "p2", title: "Winter ball", status: "accepted", deposit: PAID },
    { id: "p3", title: "Spring supper", status: "sent", deposit: null },
  ];
  mocks.listProposalDesk.mockImplementation((query: { readonly group?: string; readonly deposit?: string }) => {
    const listed = existing.filter((row) => query.deposit === undefined || row.deposit?.toCome === true);
    return Promise.resolve({
      rows: listed.map((row) => { const { deposit, ...rest } = whole(row); return older ? rest : { ...rest, deposit }; }),
      total: listed.length, statusCounts: { accepted: 2, sent: 1 }, depositsToCome: older ? null : existing.filter((row) => row.deposit?.toCome === true).length,
    });
  });
  mocks.getDeskProposal.mockImplementation((id: string) => {
    const found = existing.find((row) => row.id === id);
    return found === undefined ? Promise.reject(new Error("no such proposal")) : Promise.resolve(whole(found));
  });
  mocks.getProposalDeposit.mockResolvedValue({ availability: "test", requests: [REQUEST] });
  mocks.getProposalPayments.mockResolvedValue(EMPTY);
  mocks.getBillTo.mockResolvedValue(NOBODY_YET);
  useAuthStore.getState().setUser(ADA);
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(min-width: 1180px)" || query === "(pointer: fine)", media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined,
    addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false,
  }));
});
afterEach(() => {
  cleanup();
  forgetProposalMemory();
  useAuthStore.getState().setUser(null);
  vi.restoreAllMocks();
});

const chooseThem = async (): Promise<void> => {
  fireEvent.click(await screen.findByRole("button", { name: "Deposit not on record, 1" }));
  await waitFor(() => { expect(screen.queryByTestId("proposal-row-p2")).toBeNull(); });
};

describe("the accepted proposals with no deposit on record", () => {
  it("says on each accepted row where its deposit stands, and nothing where there is no quote to take one from", async () => {
    existing = [...existing, { id: "p6", title: "A room plan", status: "accepted", deposit: null }];
    render(<ProposalsDesk />);
    expect((await screen.findByTestId("proposal-row-p1")).textContent).toContain("£625 deposit due");
    expect(screen.getByTestId("proposal-row-p2").textContent).toContain("£625 deposit paid");
    for (const id of ["p3", "p6"]) expect(screen.getByTestId(`proposal-row-${id}`).textContent).not.toContain("deposit");
    expect(screen.getByRole("button", { name: "Deposit not on record, 1" })).toBeTruthy();
  });

  it("lists them by themselves, and writes the usual payment down with the row and one more press", async () => {
    const shown = vi.fn();
    render(<ProposalsDesk onDepositsShown={shown} />);
    await chooseThem();
    expect(shown).toHaveBeenLastCalledWith(true);
    expect(mocks.listProposalDesk).toHaveBeenLastCalledWith({ limit: 50, offset: 0, deposit: "to_come" });

    fireEvent.click(screen.getByTestId("proposal-row-p1"));
    const confirm = await screen.findByTestId("payment-confirm");
    expect(confirm.textContent).toBe("Record £625.00 received");
    await waitFor(() => { expect(document.activeElement?.textContent).toBe("Record a payment"); });

    existing = existing.map((row) => row.id === "p1" ? { ...row, deposit: PAID } : row);
    mocks.recordProposalPayment.mockResolvedValue({ payment: RECORD, cardPage: "none" });
    mocks.getProposalPayments.mockResolvedValue(withPayment(EMPTY, RECORD));
    fireEvent.click(confirm);
    await waitFor(() => { expect(screen.getByTestId("payment-said").textContent).toBe("£625.00 received is on record."); });
    // It leaves the list, which says that none is missing; the proposal stays open.
    expect(await screen.findByRole("heading", { name: "No deposit is missing" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Autumn gala" })).toBeTruthy();
    expect(screen.queryByTestId("payment-form")).toBeNull();
    // Closed, it has no row to go back to: the keyboard goes to the desk's own heading.
    fireEvent.click(screen.getByRole("button", { name: "Close proposal" }));
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Proposals" })); });
  });

  it("opens the form only from that list, and only where one can be written down", async () => {
    existing = [
      { id: "p1", title: "Autumn gala", status: "accepted", deposit: { ...DUE, state: "processing" } },
      { id: "p4", title: "Harvest dance", status: "accepted", deposit: DUE },
    ];
    render(<ProposalsDesk />);
    fireEvent.click(await screen.findByTestId("proposal-row-p4"));
    await screen.findByTestId("record-payment");
    expect(screen.queryByTestId("payment-form")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Deposit not on record, 2" }));
    await waitFor(() => { expect(mocks.listProposalDesk).toHaveBeenLastCalledWith({ limit: 50, offset: 0, deposit: "to_come" }); });
    expect(screen.getByText("Choose one. Where its deposit can be written down, the form opens with it.")).toBeTruthy();
    fireEvent.click(await screen.findByTestId("proposal-row-p1"));
    await screen.findByRole("heading", { level: 2, name: "Autumn gala" });
    await screen.findByTestId("record-payment");
    expect(screen.queryByTestId("payment-form")).toBeNull();
  });

  it("keeps what was typed for that payment before, and opens no second form", async () => {
    rememberPaymentWork(ADA.id, "p1", {
      ...openedWork({ ...startPayment("received", [{ requestId: REQUEST.id, words: "", likelyMinor: 62_500 }], "2026-10-28"), amount: "200" }), unsaved: true,
    });
    render(<ProposalsDesk />);
    await chooseThem();
    fireEvent.click(screen.getByTestId("proposal-row-p1"));
    expect((await screen.findByTestId<HTMLInputElement>("payment-amount")).value).toBe("200");
  });

  it("follows the address, and goes back to every proposal with the same button", async () => {
    const shown = vi.fn();
    const { rerender } = render(<ProposalsDesk depositsAsked onDepositsShown={shown} />);
    const button = await screen.findByTestId("deposits-to-come");
    await waitFor(() => { expect(button.getAttribute("aria-label")).toBe("Deposit not on record, 1"); });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button);
    expect(shown).toHaveBeenLastCalledWith(false);
    rerender(<ProposalsDesk depositsAsked={false} onDepositsShown={shown} />);
    expect(await screen.findByTestId("proposal-row-p3")).toBeTruthy();
    // The browser's Back brings the address back, and the list with it.
    rerender(<ProposalsDesk depositsAsked onDepositsShown={shown} />);
    await waitFor(() => { expect(screen.queryByTestId("proposal-row-p3")).toBeNull(); });
  });

  it("asks whom to invoice under the money of an accepted proposal, and nothing of one that nobody accepted", async () => {
    render(<ProposalsDesk />);
    fireEvent.click(await screen.findByTestId("proposal-row-p3"));
    await screen.findByRole("heading", { level: 2, name: "Spring supper" });
    fireEvent.click(await screen.findByTestId("proposal-row-p2"));
    const payment = await screen.findByTestId("record-payment");
    const whom = await screen.findByRole("heading", { level: 3, name: "Whom to invoice" });
    expect(payment.compareDocumentPosition(whom) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(mocks.getBillTo.mock.calls).toEqual([["p2"]]);
  });

  it("claims nothing where the list does not say, and shows no button for none", async () => {
    older = true;
    render(<ProposalsDesk />);
    expect((await screen.findByTestId("proposal-row-p1")).textContent).not.toContain("deposit");
    expect(screen.queryByTestId("deposits-to-come")).toBeNull();
    cleanup();
    older = false;
    existing = [{ id: "p2", title: "Winter ball", status: "accepted", deposit: PAID }];
    render(<ProposalsDesk />);
    await screen.findByTestId("proposal-row-p2");
    expect(screen.queryByTestId("deposits-to-come")).toBeNull();
  });
});
