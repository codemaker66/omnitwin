import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  CONTRACT_CONSENT_STATEMENT, agreementStands,
  type AgreementMissingReason, type ProposalAgreement, type RecordedSignature, type StaffContractVersion, type StaffContractView,
} from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { DeskProposalSchema, type DeskProposal } from "../../../../api/proposals.js";
import { ContractPanel } from "../ContractPanel.js";
import { forgetProposalMemory, proposalsWithWords } from "../proposal-memory.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { PRICE, THREE_PAYMENTS } from "../../../../test/agreed-payments.js";
import { VAT_ADDED } from "../../../../test/quote-with-vat.js";

const { mockGet, mockPrepare, mockAgreement } = vi.hoisted(() => ({ mockGet: vi.fn(), mockPrepare: vi.fn(), mockAgreement: vi.fn() }));
vi.mock("../../../../api/contracts.js", () => ({ getProposalContract: mockGet, prepareProposalContract: mockPrepare }));
// What the venue wrote down itself has its own tests (RecordedSignatures.test.tsx).
vi.mock("../../../../api/agreements.js", () => ({
  getProposalAgreement: mockAgreement, recordProposalSignature: vi.fn(), withdrawProposalSignature: vi.fn(),
}));

// ---------------------------------------------------------------------------
// The contract on the Proposals desk (Plan 19 L5): prepared from the venue's
// terms against the accepted version; who signed what and when, with the
// record; changing signed terms says a new version is signed afresh.
// ---------------------------------------------------------------------------

const PROPOSAL: DeskProposal = DeskProposalSchema.parse({
  id: "6e7c3b2a-0b4d-4a61-8f2e-1c9d8e7f6a5b", venueId: "2f1e0d9c-8b7a-4c6d-9e5f-4a3b2c1d0e9f", opportunityId: null, enquiryId: null,
  configurationId: null, title: "Autumn gala", status: "accepted", currentVersion: 1, shareCode: null, sentAt: "2026-10-20T10:00:00.000Z",
  createdBy: null, createdAt: "2026-10-19T10:00:00.000Z", updatedAt: "2026-10-21T10:00:00.000Z", deletedAt: null, sentVersion: 1,
});

const VERSION: StaffContractVersion = {
  id: "9d1c0b2a-3e4f-4a5b-8c6d-7e8f9a0b1c2d", version: 1, proposalVersion: 1, documentHash: "c".repeat(64),
  createdAt: "2026-10-27T10:00:00.000Z", createdByLabel: "catherine@trades.test", signature: null,
  document: {
    schemaVersion: "venviewer.contract.v1", contractVersion: 1, preparedAt: "2026-10-27T10:00:00.000Z",
    venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street" }, client: { name: "Ada Client", email: "ada@example.test" },
    proposal: { title: "Autumn gala", version: 1, versionHash: "b".repeat(64) },
    event: { eventDate: null, guestCount: null, occasion: null, roomName: null, roomSlug: null }, quote: null, terms: "1. Deposit 25%.",
  },
};
const SIGNED: StaffContractVersion = {
  ...VERSION,
  signature: {
    signerName: "Ada Client", signerEmail: "ada@example.test", signedAt: "2026-10-27T11:00:00.000Z", documentHash: "c".repeat(64),
    consentStatement: CONTRACT_CONSENT_STATEMENT, userAgent: "Mozilla/5.0 Safari", shareTokenPrefix: "abcdEFGH",
  },
};
/** Prepared once the client guaranteed 150 of the 180 they expect. */
const GUARANTEED: StaffContractVersion = {
  ...VERSION,
  document: {
    ...VERSION.document, event: { ...VERSION.document.event, guestCount: 180, guestsGuaranteed: 150 },
    quote: { quoteId: null, currency: "GBP", subtotalMinor: 975_000, totalMinor: 975_000,
      lineItems: [{ description: "Dinner", quantity: 150, unitAmountMinor: 6_500, lineTotalMinor: 975_000 }] },
  },
};
const view = (versions: StaffContractVersion[], extra: Partial<StaffContractView> = {}): StaffContractView => ({ acceptedVersion: 1, clientEmail: "ada@example.test", versions, ...extra });

/** Nothing signed away from the link, and no terms of the venue's own. */
const NOTHING_MORE: ProposalAgreement = { today: "2026-10-28", agreement: null, toRecord: null, venueTerms: null, recorded: [] };
/** No contract for what was accepted, and why. */
const missing = (why: AgreementMissingReason, venueTerms: string | null = null): ProposalAgreement => ({
  ...NOTHING_MORE, venueTerms,
  agreement: { ...agreementStands({ priced: true, termsKept: venueTerms !== null, latest: null, signature: null }), why },
});
const termsBox = (): string => screen.getByTestId<HTMLTextAreaElement>("contract-terms").value;

// Terms being written live for the page; each test is a fresh page.
beforeEach(() => { mockGet.mockReset(); mockPrepare.mockReset(); mockAgreement.mockReset(); mockAgreement.mockResolvedValue(NOTHING_MORE); forgetProposalMemory(); });
afterEach(() => { cleanup(); });

describe("the contract where every link the client had is closed", () => {
  it("says what would let them sign, on what is prepared and beside the terms", async () => {
    const closed = { ...PROPOSAL, openLinks: 0, closedLinks: 2 };
    mockGet.mockResolvedValue(view([VERSION]));
    const { container } = render(<ContractPanel proposal={closed} />);
    expect((await screen.findByTestId("contract-signature")).textContent).toBe("Not signed yet. The client has no link that opens. Issue a new one so that they can sign.");
    fireEvent.click(screen.getByTestId("contract-change"));
    expect(screen.getByText("The client has no link that opens. Issue a new one so that they can read and sign it. Nothing is emailed.")).toBeTruthy();
    expect(container.textContent).not.toContain("their link");
  });
});

describe("the contract on the desk", () => {
  it("is prepared from the venue's terms against the accepted version", async () => {
    mockGet.mockResolvedValueOnce(view([])).mockResolvedValue(view([VERSION]));
    mockPrepare.mockResolvedValue(VERSION);
    render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.change(await screen.findByTestId("contract-terms"), { target: { value: "  1. Deposit 25%. " } });
    fireEvent.click(screen.getByTestId("contract-save"));
    await waitFor(() => { expect(mockPrepare).toHaveBeenCalledWith(PROPOSAL.id, { terms: "1. Deposit 25%.", version: 1, basedOn: 0 }); });
    expect((await screen.findByTestId("contract-version")).textContent).toContain("Version 1, prepared");
    expect(screen.getByTestId("contract-signature").textContent).toBe("Not signed yet. The client signs it on their link.");
  });

  it("shows who signed which version and when, with the record, and says a change is signed afresh", async () => {
    mockGet.mockResolvedValue(view([SIGNED]));
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("contract-signature")).textContent).toMatch(/^Signed as Ada Client through the link sent to ada@example\.test, /u);
    const record = screen.getByTestId("signature-record");
    expect(record.textContent).toContain("c".repeat(64));
    expect(record.textContent).toContain(CONTRACT_CONSENT_STATEMENT);
    expect(record.textContent).toContain("Mozilla/5.0 Safari");
    expect(record.textContent).toContain("abcdEFGH…");
    fireEvent.click(screen.getByTestId("contract-change"));
    const terms = screen.getByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 25%.");
    expect(screen.getByText("Version 1 is signed. Saving makes version 2, which the client signs afresh; the signature on version 1 stays on record.")).toBeTruthy();
    expect(screen.getByTestId("contract-save").textContent).toBe("Save as version 2");
  });

  it("holds the terms still while a version is being prepared, and gives them back as typed when it does not save", async () => {
    mockGet.mockResolvedValue(view([VERSION]));
    let refuse: (error: unknown) => void = () => undefined;
    mockPrepare.mockReturnValue(new Promise((_resolve, reject) => { refuse = reject; }));
    render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("contract-change"));
    const terms = screen.getByTestId("contract-terms");
    if (!(terms instanceof HTMLTextAreaElement)) throw new Error("the terms are a text area");
    fireEvent.change(terms, { target: { value: "1. Deposit 30%." } });
    fireEvent.click(screen.getByTestId("contract-save"));
    await waitFor(() => { expect(mockPrepare).toHaveBeenCalledWith(PROPOSAL.id, { terms: "1. Deposit 30%.", version: 1, basedOn: 1 }); });
    // What is on its way is what the field shows: nothing can be added that the version would not carry.
    expect(terms.disabled).toBe(true);
    refuse(new Error("offline"));
    await waitFor(() => { expect(terms.disabled).toBe(false); });
    expect(terms.value).toBe("1. Deposit 30%.");
    expect(screen.getByRole("alert").textContent).toBe("No answer came back, and no new version has these terms. Please save them again.");
  });

  it("shows the first version as soon as it is prepared, leaving no form open to type into", async () => {
    // The contract's own read afterwards is slow to answer.
    mockGet.mockResolvedValueOnce(view([])).mockReturnValue(new Promise(() => undefined));
    mockPrepare.mockResolvedValue(VERSION);
    render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.change(await screen.findByTestId("contract-terms"), { target: { value: "1. Deposit 25%." } });
    fireEvent.click(screen.getByTestId("contract-save"));
    expect((await screen.findByTestId("contract-version")).textContent).toContain("Version 1, prepared");
    expect(screen.queryByTestId("contract-terms")).toBeNull();
    expect(screen.getByTestId("contract-change")).toBeTruthy();
  });

  it("keeps terms being written, and terms refused, for the proposal when the panel is left and opened again", async () => {
    mockGet.mockResolvedValue(view([VERSION]));
    mockPrepare.mockRejectedValue(new Error("offline"));
    const first = render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("contract-change"));
    fireEvent.change(screen.getByTestId("contract-terms"), { target: { value: "1. Deposit 30%." } });
    fireEvent.click(screen.getByTestId("contract-save"));
    expect((await screen.findByRole("alert")).textContent).toBe("No answer came back, and no new version has these terms. Please save them again.");
    // Another proposal opened, and this one again.
    first.unmount();
    render(<ContractPanel proposal={PROPOSAL} />);
    const terms = await screen.findByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 30%.");
    // Kept on purpose: the version on record is kept, and the words go.
    fireEvent.click(screen.getByRole("button", { name: "Keep version 1" }));
    cleanup();
    render(<ContractPanel proposal={PROPOSAL} />);
    await screen.findByTestId("contract-change");
    expect(screen.queryByTestId("contract-terms")).toBeNull();
  });

  it("is prepared for a client the venue has no email for too, and says how such a contract is signed", async () => {
    mockGet.mockResolvedValue(view([], { clientEmail: null }));
    mockPrepare.mockReturnValue(new Promise(() => undefined));
    render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.change(await screen.findByTestId("contract-terms"), { target: { value: "1. Deposit 25%." } });
    expect(screen.getByTestId("contract-no-email").textContent).toContain("so they cannot sign it on their link. Once they have signed on paper or said yes by phone, record it here");
    fireEvent.click(screen.getByTestId("contract-save"));
    expect(mockPrepare).toHaveBeenCalledWith(PROPOSAL.id, { terms: "1. Deposit 25%.", version: 1, basedOn: 0 });
  });

  it("does not say that a client without an email signs on their link, and names them alone", async () => {
    const nameOnly: StaffContractVersion = { ...VERSION, document: { ...VERSION.document, client: { name: "Ada Client", email: null } } };
    mockGet.mockResolvedValue(view([nameOnly], { clientEmail: null }));
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("contract-signature")).textContent).toBe("Not signed yet. The venue has no email for the client, so they cannot sign it on their link.");
    expect(screen.getByTestId("contract-text-1").textContent).toContain("AndAda ClientTerms");
  });

  it.each([{ opportunityId: "d1" }, { enquiryId: "e1" }])("asks for a name or an email first, when the venue has neither", async (on) => {
    mockGet.mockResolvedValue(view([], { clientEmail: null }));
    mockAgreement.mockResolvedValue(missing("no_client"));
    render(<ContractPanel proposal={{ ...PROPOSAL, ...on }} />);
    expect((await screen.findByTestId("contract-blocked")).textContent).toBe(
      "No contract can be prepared yet: the venue has no name and no email for this client. Add one to the deal or the enquiry first.",
    );
    expect(screen.queryByTestId("contract-prepare")).toBeNull();
  });

  it("sends nobody to a deal or an enquiry that the proposal does not have, and says what can be done", async () => {
    mockGet.mockResolvedValue(view([], { clientEmail: null }));
    mockAgreement.mockResolvedValue(missing("no_client"));
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("contract-blocked")).textContent).toBe(
      "No contract can be prepared for this one: the venue has no name and no email for this client, and the proposal is on no deal or enquiry to add one to. "
      + "Nothing on this page changes that. A new proposal, started from their deal in the pipeline, can have a contract.",
    );
    expect(screen.queryByTestId("contract-prepare")).toBeNull();
  });
});

describe("an accepted proposal with no contract for what was accepted", () => {
  afterEach(() => { useAuthStore.getState().setUser(null); });
  const MANAGER: AuthUser = { id: "u1", email: "manager@trades.test", role: "manager", platformRole: "none", venueId: PROPOSAL.venueId, name: "Catherine Tait" };

  it("says why, and takes one press where the venue keeps its terms", async () => {
    mockGet.mockResolvedValueOnce(view([])).mockResolvedValue(view([VERSION]));
    mockAgreement.mockResolvedValue(missing("not_yet", "1. The venue's own terms."));
    mockPrepare.mockResolvedValue(VERSION);
    const changed = vi.fn();
    render(<ContractPanel proposal={PROPOSAL} onAgreementChanged={changed} />);
    expect((await screen.findByTestId("contract-why")).textContent).toBe(
      "No contract has been prepared for this one yet. The form below starts from the venue's own terms: read them, and one press prepares it.",
    );
    expect(termsBox()).toBe("1. The venue's own terms.");
    // Nothing of the person's is in the form yet.
    expect(proposalsWithWords("")).toBe(0);
    fireEvent.click(screen.getByTestId("contract-save"));
    expect(mockPrepare).toHaveBeenCalledExactlyOnceWith(PROPOSAL.id, { terms: "1. The venue's own terms.", version: 1, basedOn: 0 });
    expect((await screen.findByTestId("contract-version")).textContent).toContain("Version 1, prepared");
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("says plainly that the accepted version has no price, and prepares one all the same for whoever wants it", async () => {
    mockAgreement.mockResolvedValue({ ...missing("no_price", "1. The venue's own terms."), contract: view([]) });
    mockPrepare.mockReturnValue(new Promise(() => undefined));
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("contract-why")).textContent).toBe("No contract prepared itself, because the accepted version has no price. The form below prepares one if you want it.");
    fireEvent.click(screen.getByTestId("contract-save"));
    expect(mockPrepare).toHaveBeenCalledExactlyOnceWith(PROPOSAL.id, { terms: "1. The venue's own terms.", version: 1, basedOn: 0 });
  });

  it("points a manager to where the terms are kept once, and anybody else to whoever may keep them", async () => {
    mockGet.mockResolvedValue(view([]));
    mockAgreement.mockResolvedValue(missing("no_terms"));
    useAuthStore.getState().setUser(MANAGER);
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("contract-why")).textContent).toContain("Kept once in Venue settings, the next one prepares itself.");
    cleanup();
    useAuthStore.getState().setUser({ ...MANAGER, role: "staff" });
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("contract-why")).textContent).toContain("Once an administrator or manager keeps them in Venue settings");
    expect(termsBox()).toBe("");
  });

  it("follows the venue's terms as they are read again, and never over words somebody has typed", async () => {
    mockGet.mockResolvedValue(view([]));
    mockAgreement.mockResolvedValueOnce(missing("not_yet", "Old")).mockResolvedValueOnce(missing("not_yet", "New")).mockResolvedValue(missing("not_yet", "Newest"));
    const { rerender } = render(<ContractPanel proposal={PROPOSAL} readKey={0} />);
    await screen.findByTestId("contract-terms");
    expect(termsBox()).toBe("Old");
    rerender(<ContractPanel proposal={PROPOSAL} readKey={1} />);
    await waitFor(() => { expect(termsBox()).toBe("New"); });
    fireEvent.change(screen.getByTestId("contract-terms"), { target: { value: "New, and mine" } });
    rerender(<ContractPanel proposal={PROPOSAL} readKey={2} />);
    await waitFor(() => { expect(mockAgreement).toHaveBeenCalledTimes(3); });
    await act(async () => { await Promise.resolve(); });
    expect(termsBox()).toBe("New, and mine");
  });

  it("has the form open at once for a contract of an earlier version than the one accepted, with that one's terms", async () => {
    mockGet.mockResolvedValue(view([SIGNED], { acceptedVersion: 3 }));
    mockAgreement.mockResolvedValue(missing("older_version", "Another set"));
    mockPrepare.mockReturnValue(new Promise(() => undefined));
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("contract-why")).textContent).toContain("for an earlier version of the proposal than the one accepted now");
    expect(termsBox()).toBe("1. Deposit 25%.");
    // There is no keeping a contract that is not for what was accepted.
    expect(screen.queryByRole("button", { name: "Keep version 1" })).toBeNull();
    fireEvent.click(screen.getByTestId("contract-save"));
    expect(mockPrepare).toHaveBeenCalledWith(PROPOSAL.id, { terms: "1. Deposit 25%.", version: 3, basedOn: 1 });
  });
});

describe("one question for the contract and what the venue recorded", () => {
  const LIMITED = new ApiError(429, "Too many requests — please slow down.", "RATE_LIMITED", undefined, { retryAfterSeconds: 42 });

  it("is asked where the answer has both", async () => {
    mockAgreement.mockResolvedValue({ ...NOTHING_MORE, contract: view([VERSION]) });
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("contract-version")).textContent).toContain("Version 1, prepared");
    expect(mockAgreement).toHaveBeenCalledTimes(1);
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("is followed by the contract's own only where the answer is without it", async () => {
    mockAgreement.mockResolvedValue(NOTHING_MORE);
    mockGet.mockResolvedValue(view([VERSION]));
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("contract-version")).textContent).toContain("Version 1, prepared");
    expect(mockGet).toHaveBeenCalledExactlyOnceWith(PROPOSAL.id);
  });

  it("is not followed by another where too much was asked already", async () => {
    mockAgreement.mockRejectedValue(LIMITED);
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Too much was asked of Venviewer in a short time, so the contract could not be read. This page tries again by itself in a minute.",
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("is not asked while the proposal is passed by, and is asked once when it is stopped at", async () => {
    mockAgreement.mockResolvedValue({ ...NOTHING_MORE, contract: view([VERSION]) });
    const { rerender } = render(<ContractPanel proposal={PROPOSAL} waits />);
    rerender(<ContractPanel proposal={PROPOSAL} waits readKey={1} />);
    expect(screen.getByText("Reading the contract…")).toBeTruthy();
    expect(mockAgreement).not.toHaveBeenCalled();
    rerender(<ContractPanel proposal={PROPOSAL} readKey={1} />);
    expect(await screen.findByTestId("contract-version")).toBeTruthy();
    expect(mockAgreement).toHaveBeenCalledTimes(1);
  });
});

describe("what the venue recorded, when it cannot be read", () => {
  const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
  const RECORDED: RecordedSignature = {
    id: "1a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", contractVersion: 1, signerName: "Ada Client", how: "paper", signedOn: "2026-10-28", note: null, noteRemoved: false,
    recordedBy: "Ada Fraser", recordedAt: "2026-10-28T12:00:00.000Z", takenBack: null,
  };

  it("is not called unsigned: only the link is spoken for, nothing is owed, and it can be read again", async () => {
    mockGet.mockResolvedValue(view([VERSION]));
    // An API from before it kept such records answers that there is no such page.
    mockAgreement.mockRejectedValueOnce(new ApiError(404, "Not Found", "UNKNOWN")).mockResolvedValue({ ...NOTHING_MORE, recorded: [RECORDED] });
    const told = vi.fn();
    render(<ContractPanel proposal={PROPOSAL} onDue={told} />);
    expect((await screen.findByTestId("contract-signature")).textContent).toBe("The client has not signed it on their link.");
    expect(screen.getByTestId("agreement-unread").textContent).toContain("Whether it was signed on paper, by email or by phone could not be read.");
    expect(told).not.toHaveBeenCalled();
    expect(screen.queryByTestId("recorded-signatures")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(screen.getByTestId("contract-signature").textContent).toBe("Signed on paper on 28 October by Ada Client, recorded by the venue."); });
    expect(told).toHaveBeenLastCalledWith(null, 0, 1);
  });

  it("changes nothing for one the client signed on their link", async () => {
    mockGet.mockResolvedValue(view([SIGNED]));
    mockAgreement.mockRejectedValue(LOST);
    const told = vi.fn();
    render(<ContractPanel proposal={PROPOSAL} onDue={told} />);
    expect((await screen.findByTestId("contract-signature")).textContent).toMatch(/^Signed as Ada Client/u);
    expect(screen.queryByTestId("agreement-unread")).toBeNull();
    expect(told).toHaveBeenLastCalledWith(null, 0, 1);
  });

  it("keeps what was read before, and says that it may be out of date", async () => {
    mockGet.mockResolvedValue(view([VERSION]));
    mockAgreement.mockResolvedValueOnce({ ...NOTHING_MORE, recorded: [RECORDED] }).mockRejectedValue(LOST);
    const told = vi.fn();
    const { rerender } = render(<ContractPanel proposal={PROPOSAL} readKey={0} onDue={told} />);
    await screen.findByTestId("recorded-signatures");
    rerender(<ContractPanel proposal={PROPOSAL} readKey={1} onDue={told} />);
    expect((await screen.findByRole("alert")).textContent).toBe("Whether it was signed on paper, by email or by phone could not be read again just now, so what shows here may be out of date.");
    expect(screen.getByTestId("contract-signature").textContent).toContain("recorded by the venue");
    // An older answer settles nothing for a step refused since.
    expect(told).not.toHaveBeenCalledWith(null, 1, 1);
  });

  it("goes on asking for the client's email first, as nobody can say here how such a contract is signed", async () => {
    mockGet.mockResolvedValue(view([SIGNED], { clientEmail: null }));
    mockAgreement.mockRejectedValue(LOST);
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("contract-blocked")).textContent).toContain("Add the client's email to the deal or the enquiry first");
    expect(screen.getByTestId("signature-record")).toBeTruthy();
    expect(screen.queryByTestId("contract-change")).toBeNull();
  });

  it("does not fill in terms it could not read, and says so", async () => {
    mockGet.mockResolvedValue(view([]));
    mockAgreement.mockRejectedValueOnce(LOST).mockResolvedValue(missing("not_yet", "1. The venue's own terms."));
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("agreement-unread")).textContent).toContain("The venue’s own terms could not be read, so they are not filled in here.");
    expect(termsBox()).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(termsBox()).toBe("1. The venue's own terms."); });
  });
});

describe("terms begun before a newer version was prepared", () => {
  // Version 2, prepared by a colleague with other terms.
  const NEWER: StaffContractVersion = {
    ...VERSION, id: "1f3e2d4c-5b6a-4c7d-8e9f-0a1b2c3d4e5f", version: 2,
    document: { ...VERSION.document, contractVersion: 2, terms: "1. Deposit 20%." },
  };
  const SAID = "Version 2 is on record now, and these terms were not begun from it, so what it says may be missing from them. Save yours as version 3, or keep version 2.";

  /** Terms written over version 1, and the proposal left. */
  async function writeOverVersionOneAndLeave(): Promise<void> {
    const first = render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("contract-change"));
    fireEvent.change(screen.getByTestId("contract-terms"), { target: { value: "1. Deposit 30%." } });
    first.unmount();
  }

  it("says by the form that the newer version's terms are not in them, names it, and lets them go for it", async () => {
    mockGet.mockResolvedValueOnce(view([VERSION])).mockResolvedValue(view([NEWER, VERSION]));
    await writeOverVersionOneAndLeave();
    // Version 2 was prepared meanwhile; the proposal is opened again.
    render(<ContractPanel proposal={PROPOSAL} />);
    const terms = await screen.findByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 30%.");
    expect(screen.getByTestId("contract-version").textContent).toContain("Version 2, prepared");
    // Said where a screen reader hears it as it appears.
    expect(screen.queryByRole("alert")?.textContent).toBe(SAID);
    expect(screen.getByTestId("contract-save").textContent).toBe("Save as version 3");
    fireEvent.click(screen.getByRole("button", { name: "Keep version 2" }));
    // Version 2 stands as it is: no form, nothing said, and its own terms when the form is opened.
    expect(screen.queryByTestId("contract-terms")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByTestId("contract-change"));
    const fresh = screen.getByTestId("contract-terms");
    expect(fresh instanceof HTMLTextAreaElement && fresh.value).toBe("1. Deposit 20%.");
    expect(screen.queryByRole("alert")).toBeNull();
    // The kept terms are forgotten: the proposal opened again offers no form.
    cleanup();
    render(<ContractPanel proposal={PROPOSAL} />);
    await screen.findByTestId("contract-change");
    expect(screen.queryByTestId("contract-terms")).toBeNull();
  });

  it("says no such thing when no version was prepared since", async () => {
    mockGet.mockResolvedValue(view([VERSION]));
    await writeOverVersionOneAndLeave();
    render(<ContractPanel proposal={PROPOSAL} />);
    const terms = await screen.findByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 30%.");
    expect(screen.getByTestId("contract-save").textContent).toBe("Save as version 2");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says so when the newer version is read while the form is open", async () => {
    mockGet.mockResolvedValueOnce(view([VERSION])).mockResolvedValue(view([NEWER, VERSION]));
    const { rerender } = render(<ContractPanel proposal={PROPOSAL} readKey={0} />);
    fireEvent.click(await screen.findByTestId("contract-change"));
    fireEvent.change(screen.getByTestId("contract-terms"), { target: { value: "1. Deposit 30%." } });
    expect(screen.queryByRole("alert")).toBeNull();
    rerender(<ContractPanel proposal={PROPOSAL} readKey={1} />);
    await waitFor(() => { expect(screen.getByTestId("contract-version").textContent).toContain("Version 2, prepared"); });
    expect(screen.queryByRole("alert")?.textContent).toBe(SAID);
    const terms = screen.getByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 30%.");
    // Written on, they were still begun before version 2: it goes on being said.
    fireEvent.change(terms, { target: { value: "1. Deposit 30%, due in 14 days." } });
    expect(screen.queryByRole("alert")?.textContent).toBe(SAID);
  });

  it("says so of a first version, for terms begun when there was none, and lets them go for it", async () => {
    mockGet.mockResolvedValueOnce(view([])).mockResolvedValue(view([VERSION]));
    const first = render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.change(await screen.findByTestId("contract-terms"), { target: { value: "1. Deposit 30%." } });
    first.unmount();
    // A colleague prepared version 1 meanwhile; the proposal is opened again.
    render(<ContractPanel proposal={PROPOSAL} />);
    const terms = await screen.findByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 30%.");
    expect(screen.queryByRole("alert")?.textContent).toBe(
      "Version 1 is on record now, and these terms were not begun from it, so what it says may be missing from them. Save yours as version 2, or keep version 1.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Keep version 1" }));
    cleanup();
    render(<ContractPanel proposal={PROPOSAL} />);
    await screen.findByTestId("contract-change");
    expect(screen.queryByTestId("contract-terms")).toBeNull();
  });

  it("says nothing of a newer version whose terms are the very words kept, nor once they are written on from it", async () => {
    // As after a save whose answer was lost: version 2 holds these words.
    const SAME: StaffContractVersion = { ...NEWER, document: { ...NEWER.document, terms: "1. Deposit 30%." } };
    mockGet.mockResolvedValueOnce(view([VERSION])).mockResolvedValue(view([SAME, VERSION]));
    await writeOverVersionOneAndLeave();
    const second = render(<ContractPanel proposal={PROPOSAL} />);
    const terms = await screen.findByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 30%.");
    expect(screen.queryByRole("alert")).toBeNull();
    // Written on from there, the words hold version 2's terms: they are kept as begun from it.
    fireEvent.change(terms, { target: { value: "1. Deposit 30%, due in 14 days." } });
    expect(screen.queryByRole("alert")).toBeNull();
    second.unmount();
    render(<ContractPanel proposal={PROPOSAL} />);
    const again = await screen.findByTestId("contract-terms");
    expect(again instanceof HTMLTextAreaElement && again.value).toBe("1. Deposit 30%, due in 14 days.");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("a save over a version this page has not read", () => {
  const NEWER: StaffContractVersion = {
    ...VERSION, id: "3b5a4f6e-7d8c-4e9f-8ab1-2c3d4e5f6a7b", version: 2,
    document: { ...VERSION.document, contractVersion: 2, terms: "1. Deposit 20%." },
  };
  const refusal = (version: number): ApiError => new ApiError(409,
    `Nothing was saved. Version ${String(version)} is on record now, and these terms were not begun from it, so what it says may be missing from them.`, "NEWER_CONTRACT_VERSION");
  const alerts = (): (string | null)[] => screen.queryAllByRole("alert").map((alert) => alert.textContent);
  const words = (): string | null => { const box = screen.getByTestId("contract-terms"); return box instanceof HTMLTextAreaElement ? box.value : null; };

  it("is refused, keeps the words, shows the newer version's terms, and saves over it at a second press", async () => {
    let answer: (view: StaffContractView) => void = () => undefined;
    mockGet.mockResolvedValueOnce(view([VERSION])).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    mockPrepare.mockRejectedValueOnce(refusal(2));
    render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("contract-change"));
    fireEvent.change(screen.getByTestId("contract-terms"), { target: { value: "1. Deposit 30%." } });
    fireEvent.click(screen.getByTestId("contract-save"));
    await waitFor(() => { expect(alerts()).toEqual([refusal(2).message]); });
    expect(mockPrepare).toHaveBeenLastCalledWith(PROPOSAL.id, { terms: "1. Deposit 30%.", version: 1, basedOn: 1 });
    // The contract is read again: version 2 is named once, with its own terms to read, and the words stay.
    await act(async () => { answer(view([NEWER, VERSION])); await Promise.resolve(); });
    expect(alerts()).toEqual(["Version 2 is on record now, and these terms were not begun from it, so what it says may be missing from them. Save yours as version 3, or keep version 2."]);
    expect(screen.getByTestId("contract-newer-terms").textContent).toBe("Terms of version 21. Deposit 20%.");
    expect(words()).toBe("1. Deposit 30%.");
    mockPrepare.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByTestId("contract-save"));
    expect(mockPrepare).toHaveBeenLastCalledWith(PROPOSAL.id, { terms: "1. Deposit 30%.", version: 1, basedOn: 2 });
  });

  it("keeps a first version's form open over the one a colleague prepared first", async () => {
    mockGet.mockResolvedValueOnce(view([])).mockResolvedValue(view([VERSION]));
    mockPrepare.mockRejectedValueOnce(refusal(1));
    render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.change(await screen.findByTestId("contract-terms"), { target: { value: "1. Deposit 30%." } });
    fireEvent.click(screen.getByTestId("contract-save"));
    expect(mockPrepare).toHaveBeenLastCalledWith(PROPOSAL.id, { terms: "1. Deposit 30%.", version: 1, basedOn: 0 });
    await waitFor(() => { expect(screen.getByTestId("contract-version").textContent).toContain("Version 1, prepared"); });
    expect(words()).toBe("1. Deposit 30%.");
    expect(alerts()).toEqual(["Version 1 is on record now, and these terms were not begun from it, so what it says may be missing from them. Save yours as version 2, or keep version 1."]);
  });

  it("goes on saying nothing was saved when the contract cannot be read again", async () => {
    mockGet.mockResolvedValueOnce(view([VERSION])).mockRejectedValue(new Error("offline"));
    mockPrepare.mockRejectedValueOnce(refusal(2));
    render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("contract-change"));
    fireEvent.change(screen.getByTestId("contract-terms"), { target: { value: "1. Deposit 30%." } });
    fireEvent.click(screen.getByTestId("contract-save"));
    await waitFor(() => { expect(mockGet).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(alerts()).toEqual(["The contract could not be read again just now, so what shows here may be out of date.", refusal(2).message]); });
    expect(words()).toBe("1. Deposit 30%.");
  });
});

describe("a save whose answer was lost", () => {
  const MADE: StaffContractVersion = { ...VERSION, id: "1f2e3d4c-5b6a-4798-8a9b-0c1d2e3f4a5b", version: 2, document: { ...VERSION.document, contractVersion: 2, terms: "1. Deposit 30%." } };
  const alerts = (): readonly (string | null)[] => screen.queryAllByRole("alert").map((alert) => alert.textContent);
  const STALE = "The contract could not be read again just now, so what shows here may be out of date.";
  const CANNOT_TELL = "No answer came back, so this page cannot tell whether these terms were saved. They are still here, and saving them again never makes a second version of the same terms.";

  async function save(terms: string): Promise<void> {
    fireEvent.click(await screen.findByTestId("contract-change"));
    fireEvent.change(screen.getByTestId("contract-terms"), { target: { value: terms } });
    fireEvent.click(screen.getByTestId("contract-save"));
  }

  it("shows the version it made, closes the form and forgets the words, when the contract read again has it", async () => {
    mockGet.mockResolvedValueOnce(view([VERSION])).mockResolvedValue(view([MADE, VERSION]));
    mockPrepare.mockRejectedValue(new ApiError(504, "Gateway timeout", "UPSTREAM"));
    render(<ContractPanel proposal={PROPOSAL} />);
    await save("  1. Deposit 30%. ");
    await waitFor(() => { expect(screen.queryByTestId("contract-terms")).toBeNull(); });
    expect(screen.getByTestId("contract-version").textContent).toContain("Version 2, prepared");
    expect(alerts()).toEqual([]);
    cleanup();
    render(<ContractPanel proposal={PROPOSAL} />);
    await screen.findByTestId("contract-change");
    expect(screen.queryByTestId("contract-terms")).toBeNull();
  });

  it("says it cannot tell while the contract cannot be read, and settles once it can", async () => {
    mockGet.mockResolvedValueOnce(view([VERSION])).mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(view([MADE, VERSION]));
    mockPrepare.mockRejectedValue(new Error("offline"));
    render(<ContractPanel proposal={PROPOSAL} />);
    await save("1. Deposit 30%.");
    await waitFor(() => { expect(alerts()).toEqual([STALE, CANNOT_TELL]); });
    fireEvent.click(screen.getByRole("button", { name: "Read it again" }));
    await waitFor(() => { expect(mockGet).toHaveBeenCalledTimes(3); });
    await waitFor(() => { expect(screen.getByRole("button", { name: "Read it again" }).getAttribute("aria-disabled")).toBe("false"); });
    expect(alerts()).toEqual([STALE, CANNOT_TELL]);
    fireEvent.click(screen.getByRole("button", { name: "Read it again" }));
    // The form goes a moment after the version is drawn, so the wait is for that.
    await waitFor(() => { expect(screen.queryByTestId("contract-terms")).toBeNull(); });
    expect(screen.getByTestId("contract-version").textContent).toContain("Version 2, prepared");
    expect(alerts()).toEqual([]);
  });

  it("does not take a colleague's newer version for the one it sent", async () => {
    const theirs: StaffContractVersion = { ...MADE, document: { ...MADE.document, terms: "1. Deposit 20%." } };
    mockGet.mockResolvedValueOnce(view([VERSION])).mockResolvedValue(view([theirs, VERSION]));
    mockPrepare.mockRejectedValue(new Error("offline"));
    render(<ContractPanel proposal={PROPOSAL} />);
    await save("1. Deposit 30%.");
    await waitFor(() => { expect(alerts()).toContain("No answer came back, and no new version has these terms. Please save them again."); });
    const terms = screen.getByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 30%.");
  });

  it("keeps a first version's form and words, and says they are not on record, when a colleague prepared one meanwhile", async () => {
    mockGet.mockResolvedValueOnce(view([])).mockResolvedValue(view([VERSION]));
    mockPrepare.mockRejectedValue(new Error("offline"));
    render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.change(await screen.findByTestId("contract-terms"), { target: { value: "1. Deposit 30%." } });
    fireEvent.click(screen.getByTestId("contract-save"));
    await waitFor(() => { expect(screen.getByTestId("contract-version").textContent).toContain("Version 1, prepared"); });
    await waitFor(() => {
      expect(alerts()).toEqual([
        "Version 1 is on record now, and these terms were not begun from it, so what it says may be missing from them. Save yours as version 2, or keep version 1.",
        "No answer came back, and no new version has these terms. Please save them again.",
      ]);
    });
    const terms = screen.getByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 30%.");
  });

  it("closes a first version's form when the version found is the one it made", async () => {
    mockGet.mockResolvedValueOnce(view([])).mockResolvedValue(view([VERSION]));
    mockPrepare.mockRejectedValue(new Error("offline"));
    render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.change(await screen.findByTestId("contract-terms"), { target: { value: VERSION.document.terms } });
    fireEvent.click(screen.getByTestId("contract-save"));
    await waitFor(() => { expect(screen.getByTestId("contract-change")).toBeTruthy(); });
    expect(screen.getByTestId("contract-version").textContent).toContain("Version 1, prepared");
    expect(screen.queryByTestId("contract-terms")).toBeNull();
    expect(alerts()).toEqual([]);
  });

  const THEIRS: StaffContractVersion = { ...VERSION, id: "4c5d6e7f-8a9b-4c0d-9e1f-2a3b4c5d6e7f", version: 3, document: { ...VERSION.document, contractVersion: 3, terms: "1. Deposit 20%." } };

  it("says which version it made when a colleague has prepared a newer one after it, and asks for no other save", async () => {
    mockGet.mockResolvedValueOnce(view([VERSION])).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(view([THEIRS, MADE, VERSION]));
    mockPrepare.mockRejectedValue(new Error("offline"));
    render(<ContractPanel proposal={PROPOSAL} />);
    await save("1. Deposit 30%.");
    await waitFor(() => { expect(alerts()).toEqual([STALE, CANNOT_TELL]); });
    // Everything the sentence beside the form says from here on, however briefly: an alert is read out as it changes.
    const said: (string | null)[] = [];
    const listening = new MutationObserver((changes) => { said.push(...changes.map((change) => change.target.textContent)); });
    listening.observe(screen.getByTestId("contract-prepare"), { characterData: true, childList: true, subtree: true });
    fireEvent.click(screen.getByRole("button", { name: "Read it again" }));
    await waitFor(() => { expect(alerts()).toEqual(["No answer came back, but the terms you sent are on record as version 2. Version 3 was prepared after it."]); });
    listening.disconnect();
    expect(said.join(" ")).not.toContain("no new version has these terms");
    expect(screen.getByTestId("contract-version").textContent).toContain("Version 3, prepared");
    expect(screen.queryByTestId("contract-terms")).toBeNull();
    // The form opened again starts from the version in force, and the words sent are kept nowhere else.
    fireEvent.click(screen.getByTestId("contract-change"));
    const terms = screen.getByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 20%.");
  });

  it.each([
    ["the latest", [MADE, VERSION]],
    ["behind a colleague's newer one", [THEIRS, MADE, VERSION]],
  ])("keeps words written on after the save when the version it made is found %s", async (_where, versions) => {
    mockGet.mockResolvedValueOnce(view([VERSION])).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(view(versions));
    mockPrepare.mockRejectedValue(new Error("offline"));
    render(<ContractPanel proposal={PROPOSAL} />);
    await save("1. Deposit 30%.");
    await waitFor(() => { expect(alerts()).toEqual([STALE, CANNOT_TELL]); });
    fireEvent.change(screen.getByTestId("contract-terms"), { target: { value: "1. Deposit 30%, due in 14 days." } });
    fireEvent.click(screen.getByRole("button", { name: "Read it again" }));
    // The version is named beside the words written on, so it is not taken for a colleague's. It is said a moment after
    // the reading is drawn, so the wait is for that.
    expect((await screen.findByTestId("contract-landed")).textContent).toContain("the terms you sent are on record as version 2.");
    expect(screen.queryByTestId("out-of-date")).toBeNull();
    const terms = screen.getByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 30%, due in 14 days.");
    expect(alerts().join(" ")).not.toContain("no new version has these terms");
  });

  it("is still looked for after a second press: refused for a colleague's newer version, the one it made is named", async () => {
    mockGet.mockResolvedValueOnce(view([VERSION])).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(view([THEIRS, MADE, VERSION]));
    mockPrepare.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new ApiError(409, "Nothing was saved. Version 3 is on record now.", "NEWER_CONTRACT_VERSION"));
    render(<ContractPanel proposal={PROPOSAL} />);
    await save("1. Deposit 30%.");
    await waitFor(() => { expect(alerts()).toEqual([STALE, CANNOT_TELL]); });
    fireEvent.click(screen.getByTestId("contract-save"));
    await waitFor(() => { expect(alerts()).toEqual(["No answer came back, but the terms you sent are on record as version 2. Version 3 was prepared after it."]); });
    expect(mockPrepare).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("contract-terms")).toBeNull();
  });

  it("is still looked for after other words were sent and refused, which stay in the form", async () => {
    mockGet.mockResolvedValueOnce(view([VERSION])).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(view([MADE, VERSION]));
    mockPrepare.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new ApiError(409, "Nothing was saved. Version 2 is on record now.", "NEWER_CONTRACT_VERSION"));
    render(<ContractPanel proposal={PROPOSAL} />);
    await save("1. Deposit 30%.");
    await waitFor(() => { expect(alerts()).toEqual([STALE, CANNOT_TELL]); });
    fireEvent.change(screen.getByTestId("contract-terms"), { target: { value: "1. Deposit 35%." } });
    fireEvent.click(screen.getByTestId("contract-save"));
    expect((await screen.findByTestId("contract-landed")).textContent).toBe("No answer came back, but the terms you sent are on record as version 2.");
    const terms = screen.getByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 35%.");
  });

  it("is still looked for after other words were sent and went unanswered too, which stay in the form", async () => {
    mockGet.mockResolvedValueOnce(view([VERSION])).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(view([MADE, VERSION]));
    mockPrepare.mockRejectedValue(new Error("offline"));
    render(<ContractPanel proposal={PROPOSAL} />);
    await save("1. Deposit 30%.");
    await waitFor(() => { expect(alerts()).toEqual([STALE, CANNOT_TELL]); });
    fireEvent.change(screen.getByTestId("contract-terms"), { target: { value: "1. Deposit 35%." } });
    fireEvent.click(screen.getByTestId("contract-save"));
    expect((await screen.findByTestId("contract-landed")).textContent).toBe("No answer came back, but the terms you sent are on record as version 2.");
    const terms = screen.getByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 35%.");
    expect(alerts()).toContain("No answer came back, and no new version has these terms. Please save them again.");
  });

  it("is no longer spoken of once the person keeps the version on record", async () => {
    mockGet.mockResolvedValue(view([VERSION]));
    mockPrepare.mockRejectedValue(new Error("offline"));
    render(<ContractPanel proposal={PROPOSAL} />);
    await save("1. Deposit 30%.");
    await waitFor(() => { expect(alerts()).toEqual(["No answer came back, and no new version has these terms. Please save them again."]); });
    fireEvent.click(screen.getByRole("button", { name: "Keep version 1" }));
    fireEvent.click(screen.getByTestId("contract-change"));
    expect(screen.getByTestId("contract-terms")).toBeTruthy();
    expect(alerts()).toEqual([]);
  });
});

describe("a version read whole", () => {
  const QUOTED: StaffContractVersion = {
    ...SIGNED,
    document: {
      ...SIGNED.document, terms: "1. Deposit 25%.\n2. Cancel by 1 March.",
      event: { eventDate: "2027-06-12", guestCount: 120, occasion: null, roomName: "Grand Hall", roomSlug: "grand-hall" },
      quote: {
        quoteId: null, currency: "GBP", subtotalMinor: 250_000, totalMinor: 250_000,
        lineItems: [
          { description: "Grand Hall hire", quantity: 1, unitAmountMinor: 190_000, lineTotalMinor: 190_000 },
          { description: "Chairs", quantity: 120, unitAmountMinor: 500, lineTotalMinor: 60_000 },
        ],
      },
    },
  };
  const NEWER: StaffContractVersion = { ...VERSION, id: "1f2e3d4c-5b6a-4798-8a9b-0c1d2e3f4a5b", version: 2, document: { ...VERSION.document, contractVersion: 2, terms: "1. Deposit 30%." } };

  it("gives an earlier signed version's own words, parties, event and price beside the newer one", async () => {
    mockGet.mockResolvedValue(view([NEWER, QUOTED]));
    render(<ContractPanel proposal={PROPOSAL} />);
    const earlier = await screen.findByTestId("contract-text-1");
    expect(earlier.querySelector("summary")?.textContent).toBe("Read version 1, as signed");
    expect([...earlier.querySelectorAll("dl > div")].map((row) => `${row.querySelector("dt")?.textContent ?? ""}: ${row.querySelector("dd")?.textContent ?? ""}`)).toEqual([
      "Between: Trades Hall Glasgow, 85 Glassford Street", "And: Ada Client (ada@example.test)", "Date: Saturday 12 June 2027", "Guests: 120", "Room: Grand Hall",
      "Price: £2,500.00, as quoted in version 1Grand Hall hire: £1,900.00Chairs × 120: £600.00", "Terms: 1. Deposit 25%.\n2. Cancel by 1 March.",
    ]);
    const latest = screen.getByTestId("contract-text-2");
    expect(latest.querySelector("summary")?.textContent).toBe("Read version 2");
    expect(latest.textContent).toContain("1. Deposit 30%.");
  });

  it("says for how many guests each line of the price is, in the words the client's own copy has", async () => {
    mockGet.mockResolvedValue(view([GUARANTEED]));
    render(<ContractPanel proposal={PROPOSAL} />);
    const text = (await screen.findByTestId("contract-text-1")).textContent;
    expect(text).toContain("180 expected, 150 guaranteed");
    expect(text).toContain("£9,750.00, as quoted in version 1Dinner × 150: £9,750.00Terms");
  });

  it("says what of the price is VAT in the words the client's own copy has", async () => {
    mockGet.mockResolvedValue(view([{ ...VERSION, document: { ...VERSION.document, quote: VAT_ADDED } }]));
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("contract-text-1")).textContent)
      .toContain("£1,506.00, including £176.00 VAT, as quoted in version 1Meeting room: £450.00 (no\u00a0VAT)Lunch × 40: £888.00Technician × 4: £168.00Terms");
  });

  it("says when the price is to be paid in the words the client's own copy has", async () => {
    mockGet.mockResolvedValue(view([{ ...VERSION, document: { ...VERSION.document, quote: PRICE, schedule: THREE_PAYMENTS } }]));
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("contract-text-1")).textContent).toContain("Dinner × 110: £8,489.80"
      + "PaymentsDeposit, on acceptance: £3,222.45Second payment, by 6 April 2027: £6,444.90Balance, by 22 May 2027: £3,222.45Terms");
  });

  it("says what a payment's day that had passed means only on the version of the proposal that was accepted, and only once its day is known", async () => {
    const paid = (id: string, version: number, proposalVersion: number): StaffContractVersion => ({
      ...VERSION, id, version, proposalVersion,
      document: { ...VERSION.document, contractVersion: version, proposal: { ...VERSION.document.proposal, version: proposalVersion }, quote: PRICE, schedule: THREE_PAYMENTS },
    });
    mockGet.mockResolvedValue(view([paid("9d1c0b2a-3e4f-4a5b-8c6d-7e8f9a0b1c2e", 2, 2), paid(VERSION.id, 1, 1)], { acceptedVersion: 2 }));
    const { rerender } = render(<ContractPanel proposal={PROPOSAL} />);
    const reads = async (version: number): Promise<string> => (await screen.findByTestId(`contract-text-${String(version)}`)).textContent ?? "";
    for (const version of [1, 2]) expect(await reads(version)).not.toContain("passed");
    rerender(<ContractPanel proposal={PROPOSAL} acceptance={{ version: 2, byVenue: false, on: "2027-04-08" }} />);
    expect(await reads(2)).toContain("£3,222.45A payment whose day had passed when the proposal was accepted, on 8 April 2027, became due that day.Terms");
    expect(await reads(1)).not.toContain("passed");
  });

  it("can be read on an archived proposal too, where nothing can be changed", async () => {
    mockGet.mockResolvedValue(view([QUOTED], { acceptedVersion: null }));
    render(<ContractPanel proposal={{ ...PROPOSAL, status: "archived" }} readOnly />);
    expect((await screen.findByTestId("contract-text-1")).textContent).toContain("2. Cancel by 1 March.");
  });
});

describe("terms being written are their writer's, until they are saved", () => {
  const WRITER: AuthUser = { id: "u1", email: "writer@trades.test", role: "staff", platformRole: "none", venueId: PROPOSAL.venueId, name: "First booker" };
  const COLLEAGUE: AuthUser = { ...WRITER, id: "u2", email: "colleague@trades.test", name: "Second booker" };
  afterEach(() => { useAuthStore.getState().setUser(null); });

  it("opens no form of them for a colleague who signs in afterwards, and gives the writer them back", async () => {
    mockGet.mockResolvedValue(view([VERSION]));
    useAuthStore.getState().setUser(WRITER);
    const first = render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("contract-change"));
    fireEvent.change(screen.getByTestId("contract-terms"), { target: { value: "1. Deposit 30%." } });
    first.unmount();
    // A colleague signs in on the same page and opens the proposal.
    useAuthStore.getState().setUser(COLLEAGUE);
    const second = render(<ContractPanel proposal={PROPOSAL} />);
    await screen.findByTestId("contract-version");
    expect(screen.queryByTestId("contract-terms")).toBeNull();
    // The form they open holds the terms on record, none of the writer's.
    fireEvent.click(screen.getByTestId("contract-change"));
    const theirs = screen.getByTestId("contract-terms");
    expect(theirs instanceof HTMLTextAreaElement && theirs.value).toBe("1. Deposit 25%.");
    second.unmount();
    // The writer, signed in again, finds the words as written.
    useAuthStore.getState().setUser(WRITER);
    render(<ContractPanel proposal={PROPOSAL} />);
    const terms = await screen.findByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 30%.");
  });

  it("are forgotten once saved as a version: sign-out has nothing of them to ask about, and the proposal opened again offers no form", async () => {
    const SAVED: StaffContractVersion = {
      ...VERSION, id: "2a4f3e5d-6c7b-4d8e-9fa0-1b2c3d4e5f6a", version: 2,
      document: { ...VERSION.document, contractVersion: 2, terms: "1. Deposit 30%." },
    };
    mockGet.mockResolvedValueOnce(view([VERSION])).mockResolvedValue(view([SAVED, VERSION]));
    mockPrepare.mockResolvedValue(SAVED);
    useAuthStore.getState().setUser(WRITER);
    const first = render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("contract-change"));
    fireEvent.change(screen.getByTestId("contract-terms"), { target: { value: "1. Deposit 30%." } });
    // Not yet saved, they are words a sign-out asks about.
    expect(proposalsWithWords(WRITER.id)).toBe(1);
    fireEvent.click(screen.getByTestId("contract-save"));
    await waitFor(() => { expect(screen.getByTestId("contract-version").textContent).toContain("Version 2, prepared"); });
    expect(proposalsWithWords(WRITER.id)).toBe(0);
    first.unmount();
    render(<ContractPanel proposal={PROPOSAL} />);
    await screen.findByTestId("contract-version");
    expect(screen.queryByTestId("contract-terms")).toBeNull();
    expect(screen.getByTestId("contract-change")).toBeTruthy();
  });
});

describe("the contract on a proposal archived from acceptance", () => {
  const ARCHIVED: DeskProposal = { ...PROPOSAL, status: "archived" };

  it("shows the signed version and its record, read only: nothing to change or prepare", async () => {
    mockGet.mockResolvedValue(view([SIGNED], { acceptedVersion: null }));
    render(<ContractPanel proposal={ARCHIVED} readOnly />);
    expect((await screen.findByTestId("contract-signature")).textContent).toMatch(/^Signed as Ada Client/u);
    expect(screen.getByTestId("signature-record").textContent).toContain("c".repeat(64));
    expect(screen.queryByTestId("contract-change")).toBeNull();
    expect(screen.queryByTestId("contract-prepare")).toBeNull();
    expect(screen.queryByTestId("contract-blocked")).toBeNull();
  });

  it("says a version on record was not signed, and when none was prepared", async () => {
    mockGet.mockResolvedValue(view([VERSION], { acceptedVersion: null }));
    render(<ContractPanel proposal={ARCHIVED} readOnly />);
    expect((await screen.findByTestId("contract-signature")).textContent).toBe("Not signed.");
    cleanup();

    mockGet.mockResolvedValue(view([], { acceptedVersion: null }));
    render(<ContractPanel proposal={ARCHIVED} readOnly />);
    expect((await screen.findByTestId("contract-none")).textContent).toBe("No contract was prepared.");
    expect(screen.queryByTestId("contract-prepare")).toBeNull();
  });

  it("reads the contract again when asked, keeping terms being written", async () => {
    mockGet.mockResolvedValueOnce(view([VERSION])).mockResolvedValue(view([SIGNED]));
    const { rerender } = render(<ContractPanel proposal={PROPOSAL} readKey={0} />);
    fireEvent.click(await screen.findByTestId("contract-change"));
    fireEvent.change(screen.getByTestId("contract-terms"), { target: { value: "1. Deposit 30%." } });
    rerender(<ContractPanel proposal={PROPOSAL} readKey={1} />);
    await waitFor(() => { expect(screen.getByTestId("contract-signature").textContent).toMatch(/^Signed as Ada Client/u); });
    const terms = screen.getByTestId("contract-terms");
    expect(terms instanceof HTMLTextAreaElement && terms.value).toBe("1. Deposit 30%.");
  });
});

describe("what the contract tells the next step", () => {
  it("tells whether the latest version is still to be signed, and never owes an earlier one", async () => {
    const told = vi.fn();
    const replacing: StaffContractVersion = { ...SIGNED, id: "0e2d1c3b-4f5a-4b6c-9d7e-8f9a0b1c2d3e", version: 2 };
    mockGet.mockResolvedValueOnce(view([VERSION])).mockResolvedValue(view([replacing, VERSION]));
    const { rerender } = render(<ContractPanel proposal={PROPOSAL} readKey={2} onDue={told} />);
    await waitFor(() => { expect(told).toHaveBeenLastCalledWith("unsigned", 2, 1); });
    // Version 2 replaced the unsigned version 1 and was signed: nothing is owed.
    rerender(<ContractPanel proposal={PROPOSAL} readKey={3} onDue={told} />);
    await waitFor(() => { expect(told).toHaveBeenLastCalledWith(null, 3, 2); });
  });
});
