import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  agreementStands,
  type DeskAgreement, type DeskDeposit, type ProposalAgreement, type RecordedSignature, type StaffContractVersion, type StaffContractView,
} from "@omnitwin/types";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { ProposalsDesk } from "../ProposalsDesk.js";
import { openedSignature } from "../proposals/signature-press.js";
import { startSignature } from "../proposals/agreement-format.js";
import { forgetProposalMemory, rememberSignatureWork } from "../proposals/proposal-memory.js";

// ---------------------------------------------------------------------------
// The accepted proposals whose agreement nobody has signed: listed by
// themselves, and one chosen there opens with the form to record its signature
// filled in, so that the usual one is written down with one more press.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  listProposalDesk: vi.fn(), getDeskProposal: vi.fn(), getProposalContract: vi.fn(), getProposalAgreement: vi.fn(), recordProposalSignature: vi.fn(),
}));

vi.mock("../../../api/proposals.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/proposals.js")>(),
  listProposalDesk: mocks.listProposalDesk,
  getDeskProposal: mocks.getDeskProposal,
  getLatestProposalVersion: () => Promise.resolve({
    id: "version-1", proposalId: "p1", version: 1, sourceHash: "a".repeat(64), createdBy: "u1", createdAt: "2026-12-10T09:00:00.000Z",
    payload: {
      schemaVersion: "venviewer.proposal-version.v1", title: "Autumn gala", clientMessage: null, configurationId: null,
      layoutRevision: null, capacityNote: null, quote: null,
    },
  }),
  getProposalHistory: () => Promise.resolve([]),
  getProposalComments: () => Promise.resolve([]),
}));
vi.mock("../../../api/spaces.js", () => ({ listSpaces: () => Promise.resolve([]), getVenue: () => Promise.reject(new Error("not asked here")) }));
// The proposal's emails have a suite of their own (ProposalsDesk.emailed.test.tsx): this API has none.
vi.mock("../../../api/proposal-emails.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/proposal-emails.js")>(),
  getProposalEmails: () => Promise.reject(new Error("not asked here")),
}));
vi.mock("../../../api/deposits.js", () => ({
  getProposalDeposit: () => Promise.resolve({ availability: "test", requests: [] }), requestProposalDeposit: vi.fn(), cancelProposalDeposit: vi.fn(),
}));
vi.mock("../../../api/payments.js", () => ({
  getProposalPayments: () => Promise.resolve({
    today: "2026-12-26", open: true, acceptedTotalMinor: 250_000, currency: "GBP", receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [],
  }), recordProposalPayment: vi.fn(), reverseProposalPayment: vi.fn(),
}));
vi.mock("../../../api/contracts.js", () => ({ getProposalContract: mocks.getProposalContract, prepareProposalContract: vi.fn() }));
vi.mock("../../../api/agreements.js", () => ({
  getProposalAgreement: mocks.getProposalAgreement, recordProposalSignature: mocks.recordProposalSignature, withdrawProposalSignature: vi.fn(),
}));

const ADA: AuthUser = { id: "u1", email: "ada@example.test", role: "staff", platformRole: "none", venueId: "v1", name: "Ada Fraser" };
const TODAY = "2026-12-26";
const VERSION: StaffContractVersion = {
  id: "9d1c0b2a-3e4f-4a5b-8c6d-7e8f9a0b1c2d", version: 1, proposalVersion: 1, documentHash: "c".repeat(64),
  createdAt: "2026-12-22T10:00:00.000Z", createdByLabel: null, signature: null,
  document: {
    schemaVersion: "venviewer.contract.v1", contractVersion: 1, preparedAt: "2026-12-22T10:00:00.000Z",
    venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street" }, client: { name: "Ada Client", email: "client@example.test" },
    proposal: { title: "Autumn gala", version: 1, versionHash: "b".repeat(64) },
    event: { eventDate: null, guestCount: null, occasion: null, roomName: null, roomSlug: null }, quote: null, terms: "1. Deposit 25%.",
  },
};
const CONTRACT: StaffContractView = { acceptedVersion: 1, clientEmail: "client@example.test", versions: [VERSION] };
const latest = { version: 1, forAcceptedVersion: true, onLink: true };
/** Where each stands, from the one rule the API says it by. */
const WAITING: DeskAgreement = agreementStands({ priced: true, termsKept: true, latest, signature: null });
const ON_PAPER: DeskAgreement = agreementStands({ priced: true, termsKept: true, latest, signature: { signerName: "Ada Client", signedOn: TODAY, how: "paper" } });
const ON_LINK: DeskAgreement = agreementStands({ priced: true, termsKept: true, latest, signature: { signerName: "Bo Li", signedOn: TODAY, how: null } });
const NO_TERMS: DeskAgreement = agreementStands({ priced: true, termsKept: false, latest: null, signature: null });
const NOT_YET: DeskAgreement = agreementStands({ priced: true, termsKept: true, latest: null, signature: null });
const RECORDED: RecordedSignature = {
  id: "1a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", contractVersion: 1, signerName: "Ada Client", how: "paper", signedOn: TODAY, note: null, noteRemoved: false,
  recordedBy: "Ada Fraser", recordedAt: "2026-12-26T12:00:00.000Z", takenBack: null,
};
const TO_RECORD = { contractVersion: 1, documentHash: VERSION.documentHash, signerName: "Ada Client" };
const BEFORE: ProposalAgreement = { today: TODAY, agreement: WAITING, toRecord: TO_RECORD, venueTerms: "1. Deposit 25%.", recorded: [] };
const AFTER: ProposalAgreement = { ...BEFORE, agreement: ON_PAPER, toRecord: null, recorded: [RECORDED] };
const DUE: DeskDeposit = { state: "requested", amountMinor: 62_500, heldMinor: 0, currency: "GBP", toCome: true };

interface Row {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly agreement: DeskAgreement | null;
  readonly deposit?: DeskDeposit | null;
}

/** The proposals that exist; the stand-in lists them as the API does. */
let existing: readonly Row[] = [];
/** An API from before the list said anything of agreements: it takes no notice of being asked for them. */
let older = false;

const whole = (row: Row): Record<string, unknown> => ({
  venueId: "v1", opportunityId: null, enquiryId: null, configurationId: null, currentVersion: 1, shareCode: null, sentAt: "2026-12-20T10:00:00.000Z",
  createdBy: "u1", createdAt: "2026-12-19T09:00:00.000Z", updatedAt: "2026-12-21T09:00:00.000Z", deletedAt: null, dealTitle: null, clientName: null,
  eventDate: "2027-11-20", guestCount: 120, eventType: "wedding", latestTotalMinor: 250_000, latestCurrency: "GBP", linkOpenedAt: null, sentVersion: 1,
  linkOpen: true, deposit: null, ...row,
});

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  older = false;
  existing = [
    { id: "p1", title: "Autumn gala", status: "accepted", agreement: WAITING, deposit: DUE },
    { id: "p2", title: "Winter ball", status: "accepted", agreement: ON_LINK },
    { id: "p3", title: "Spring supper", status: "sent", agreement: null },
  ];
  mocks.listProposalDesk.mockImplementation((query: { readonly deposit?: string; readonly agreement?: string }) => {
    const listed = existing.filter((row) =>
      (query.agreement === undefined || older || row.agreement?.toSign === true) && (query.deposit === undefined || row.deposit?.toCome === true));
    return Promise.resolve({
      rows: listed.map((row) => { const { agreement, ...rest } = whole(row); return older ? rest : { ...rest, agreement }; }),
      total: listed.length, statusCounts: { accepted: 2, sent: 1 }, depositsToCome: existing.filter((row) => row.deposit?.toCome === true).length,
      agreementsUnsigned: older ? null : existing.filter((row) => row.agreement?.toSign === true).length,
    });
  });
  mocks.getDeskProposal.mockImplementation((id: string) => {
    const found = existing.find((row) => row.id === id);
    return found === undefined ? Promise.reject(new Error("no such proposal")) : Promise.resolve(whole(found));
  });
  mocks.getProposalContract.mockResolvedValue(CONTRACT);
  mocks.getProposalAgreement.mockResolvedValue(BEFORE);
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

const chooseThem = async (count = 1): Promise<void> => {
  fireEvent.click(await screen.findByRole("button", { name: `Agreement not signed, ${String(count)}` }));
  await waitFor(() => { expect(mocks.listProposalDesk).toHaveBeenLastCalledWith({ limit: 50, offset: 0, agreement: "unsigned" }); });
  await waitFor(() => { expect(screen.queryByTestId("proposal-row-p2")).toBeNull(); });
};

describe("the accepted proposals whose agreement nobody has signed", () => {
  it("says on each accepted row where its agreement stands, and why there is none", async () => {
    existing = [...existing, { id: "p4", title: "Harvest dance", status: "accepted", agreement: NO_TERMS }, { id: "p5", title: "Burns supper", status: "accepted", agreement: ON_PAPER }];
    render(<ProposalsDesk />);
    expect((await screen.findByTestId("proposal-row-p1")).textContent).toContain("agreement waiting for the client");
    expect(screen.getByTestId("proposal-row-p2").textContent).toContain("agreement signed on their link");
    expect(screen.getByTestId("proposal-row-p3").textContent).not.toContain("agreement");
    expect(screen.getByTestId("proposal-row-p4").textContent).toContain("no agreement prepared, the venue keeps no terms");
    expect(screen.getByTestId("proposal-row-p5").textContent).toContain("agreement signed on paper, recorded here");
    // Its own name says it too, for whoever hears the row.
    expect(screen.getByTestId("proposal-row-p1").getAttribute("aria-label")).toContain("agreement waiting for the client");
  });

  it("lists them by themselves, and writes the usual signature down with the row and one more press", async () => {
    // No deposit is due on it, so that nothing but its agreement can open the form.
    existing = existing.map((row) => row.id === "p1" ? { ...row, deposit: null } : row);
    const shown = vi.fn();
    render(<ProposalsDesk onAgreementsShown={shown} />);
    await chooseThem();
    expect(shown).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByTestId("proposal-row-p1"));
    const confirm = await screen.findByTestId("signature-confirm");
    expect(confirm.textContent).toBe("Record it as signed on paper on 26 December by Ada Client");
    await waitFor(() => { expect(document.activeElement?.textContent).toBe("Record a signature on version 1"); });

    existing = existing.map((row) => row.id === "p1" ? { ...row, agreement: ON_PAPER } : row);
    mocks.recordProposalSignature.mockResolvedValue({ signature: RECORDED, view: AFTER });
    mocks.getProposalAgreement.mockResolvedValue(AFTER);
    fireEvent.click(confirm);
    await waitFor(() => { expect(screen.getByTestId("signature-said").textContent).toBe("It is on record."); });
    expect(mocks.recordProposalSignature).toHaveBeenCalledTimes(1);
    // It leaves the list, which says that none is waiting; the proposal stays open.
    expect(await screen.findByRole("heading", { name: "No agreement is waiting to be signed" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Autumn gala" })).toBeTruthy();
    expect(screen.queryByTestId("signature-form")).toBeNull();
  });

  it("opens the form only from that list, and only where there is an agreement to sign", async () => {
    existing = [
      { id: "p1", title: "Autumn gala", status: "accepted", agreement: WAITING, deposit: DUE },
      { id: "p4", title: "Harvest dance", status: "accepted", agreement: NOT_YET },
    ];
    render(<ProposalsDesk />);
    // From every proposal, or from the deposits: the contract is read, and no form of its own opens.
    fireEvent.click(await screen.findByTestId("proposal-row-p1"));
    await screen.findByTestId("record-signature");
    expect(screen.queryByTestId("signature-form")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close proposal" }));
    fireEvent.click(screen.getByRole("button", { name: "Deposit not on record, 1" }));
    fireEvent.click(await screen.findByTestId("proposal-row-p1"));
    await screen.findByTestId("payment-form");
    expect(screen.queryByTestId("signature-form")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close proposal" }));

    await chooseThem(2);
    expect(screen.getByText("Choose one. Where its signature can be written down, the form opens with it.")).toBeTruthy();
    mocks.getProposalContract.mockResolvedValue({ ...CONTRACT, versions: [] });
    mocks.getProposalAgreement.mockResolvedValue({ ...BEFORE, agreement: NOT_YET, toRecord: null });
    fireEvent.click(await screen.findByTestId("proposal-row-p4"));
    expect((await screen.findByTestId("contract-why")).textContent).toContain("No contract has been prepared for this one yet.");
    expect(screen.queryByTestId("signature-form")).toBeNull();
  });

  it("keeps what was typed for that signature before, and opens no second form", async () => {
    rememberSignatureWork(ADA.id, "p1", { ...openedSignature({ ...startSignature(TO_RECORD, TODAY), signerName: "Cy Dee" }), unsaved: true });
    render(<ProposalsDesk />);
    await chooseThem();
    fireEvent.click(screen.getByTestId("proposal-row-p1"));
    expect((await screen.findByTestId<HTMLInputElement>("signature-name")).value).toBe("Cy Dee");
    expect(screen.getAllByTestId("signature-form")).toHaveLength(1);
  });

  it("follows the address, goes back to every proposal with the same button, and tells one list at a time", async () => {
    const agreements = vi.fn();
    const deposits = vi.fn();
    const props = { onAgreementsShown: agreements, onDepositsShown: deposits };
    const { rerender } = render(<ProposalsDesk agreementsAsked {...props} />);
    const button = await screen.findByTestId("agreements-unsigned");
    await waitFor(() => { expect(button.getAttribute("aria-label")).toBe("Agreement not signed, 1"); });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button);
    expect(agreements).toHaveBeenLastCalledWith(false);
    rerender(<ProposalsDesk {...props} />);
    expect(await screen.findByTestId("proposal-row-p3")).toBeTruthy();
    // The browser's Back brings the address back, and the list with it.
    rerender(<ProposalsDesk agreementsAsked {...props} />);
    await waitFor(() => { expect(screen.queryByTestId("proposal-row-p3")).toBeNull(); });
    // From one list straight to the other: the address changes once, not twice over itself.
    expect(deposits).not.toHaveBeenCalled();
    agreements.mockClear();
    fireEvent.click(screen.getByTestId("deposits-to-come"));
    expect(deposits).toHaveBeenLastCalledWith(true);
    expect(agreements).not.toHaveBeenCalled();
    await waitFor(() => { expect(mocks.listProposalDesk).toHaveBeenLastCalledWith({ limit: 50, offset: 0, deposit: "to_come" }); });
  });

  it("claims nothing where the list does not say, and never shows every proposal as not signed", async () => {
    older = true;
    render(<ProposalsDesk />);
    expect((await screen.findByTestId("proposal-row-p1")).textContent).not.toContain("agreement");
    expect(screen.queryByTestId("agreements-unsigned")).toBeNull();
    cleanup();
    render(<ProposalsDesk agreementsAsked />);
    expect((await screen.findByTestId("proposal-list-error")).textContent).toContain("The proposals could not be read.");
    expect(screen.queryByTestId("proposal-row-p2")).toBeNull();
  });
});
