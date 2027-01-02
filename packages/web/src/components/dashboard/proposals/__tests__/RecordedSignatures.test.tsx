import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  CONTRACT_CONSENT_STATEMENT, agreementStands,
  type ProposalAgreement, type RecordSignature, type RecordedSignature, type SignatureWritten, type StaffContractVersion, type StaffContractView,
} from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { DeskProposalSchema, type DeskProposal } from "../../../../api/proposals.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import { ContractPanel } from "../ContractPanel.js";
import { forgetProposalMemory, proposalsWithWords } from "../proposal-memory.js";

const api = vi.hoisted(() => ({ contract: vi.fn(), prepare: vi.fn(), agreement: vi.fn(), record: vi.fn(), withdraw: vi.fn() }));
vi.mock("../../../../api/contracts.js", () => ({ getProposalContract: api.contract, prepareProposalContract: api.prepare }));
vi.mock("../../../../api/agreements.js", () => ({
  getProposalAgreement: api.agreement, recordProposalSignature: api.record, withdrawProposalSignature: api.withdraw,
}));

// ---------------------------------------------------------------------------
// A contract signed on paper, by email or by phone, on the Proposals desk: no
// typing for the usual one, the button says what will be written and what
// follows stands above it, the record binds the very version on the screen, a
// wrong one is taken back, and a lost answer is never called a failure.
// ---------------------------------------------------------------------------

const ADA: AuthUser = { id: "u1", email: "ada@example.test", role: "staff", platformRole: "none", venueId: "v1", name: "Ada Fraser" };
const PROPOSAL: DeskProposal = DeskProposalSchema.parse({
  id: "6e7c3b2a-0b4d-4a61-8f2e-1c9d8e7f6a5b", venueId: "2f1e0d9c-8b7a-4c6d-9e5f-4a3b2c1d0e9f", opportunityId: null, enquiryId: null,
  configurationId: null, title: "Autumn gala", status: "accepted", currentVersion: 1, shareCode: null, sentAt: "2026-12-20T10:00:00.000Z",
  createdBy: null, createdAt: "2026-12-19T10:00:00.000Z", updatedAt: "2026-12-21T10:00:00.000Z", deletedAt: null, sentVersion: 1,
});
const OTHER: DeskProposal = { ...PROPOSAL, id: "7e7c3b2a-0b4d-4a61-8f2e-1c9d8e7f6a5c", title: "Winter ball" };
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
const NEWER: StaffContractVersion = {
  ...VERSION, id: "1f2e3d4c-5b6a-4798-8a9b-0c1d2e3f4a5b", version: 2, documentHash: "d".repeat(64),
  document: { ...VERSION.document, contractVersion: 2, terms: "1. Deposit 30%." },
};
const SIGNED: StaffContractVersion = {
  ...VERSION,
  signature: {
    signerName: "Ada Client", signerEmail: "client@example.test", signedAt: "2026-12-26T11:00:00.000Z", documentHash: "c".repeat(64),
    consentStatement: CONTRACT_CONSENT_STATEMENT, userAgent: null, shareTokenPrefix: "abcdEFGH",
  },
};
const contract = (...versions: readonly StaffContractVersion[]): StaffContractView =>
  ({ acceptedVersion: 1, clientEmail: "client@example.test", versions: [...versions] });
const RECORDED: RecordedSignature = {
  id: "1a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", contractVersion: 1, signerName: "Ada Client", how: "paper", signedOn: TODAY, note: null, noteRemoved: false,
  recordedBy: "Ada Fraser", recordedAt: "2026-12-26T12:00:00.000Z", takenBack: null,
};
const TAKEN: RecordedSignature = { ...RECORDED, takenBack: { reason: "wrong_day", note: null, noteRemoved: false, by: "Ada Fraser", at: "2026-12-26T13:00:00.000Z" } };
/** What the API says beside the contract, from the one rule it says it by. */
function agreement(latest: StaffContractVersion, ...recorded: readonly RecordedSignature[]): ProposalAgreement {
  const stands = recorded.find((signature) => signature.contractVersion === latest.version && signature.takenBack === null);
  const signature = stands !== undefined ? { signerName: stands.signerName, signedOn: stands.signedOn, how: stands.how }
    : latest.signature !== null ? { signerName: latest.signature.signerName, signedOn: TODAY, how: null } : null;
  return {
    today: TODAY, venueTerms: null, recorded: [...recorded],
    agreement: agreementStands({ priced: true, termsKept: false, latest: { version: latest.version, forAcceptedVersion: true, onLink: true }, signature }),
    toRecord: signature !== null ? null : { contractVersion: latest.version, documentHash: latest.documentHash, signerName: "Ada Client" },
  };
}
const written = (...recorded: readonly RecordedSignature[]): SignatureWritten => {
  const [first] = recorded;
  if (first === undefined) throw new Error("a press writes one");
  return { signature: first, view: agreement(VERSION, ...recorded) };
};
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const USUAL: RecordSignature = { contractVersion: 1, documentHash: "c".repeat(64), signerName: "Ada Client", how: "paper", signedOn: TODAY, note: "" };
const PRESS = "Record it as signed on paper on 26 December by Ada Client";

const signatures = () => within(screen.getByTestId("recorded-signatures"));
const openForm = async (): Promise<void> => {
  fireEvent.click(await screen.findByTestId("record-signature"));
  await screen.findByTestId("signature-form");
};
const confirm = (): void => { fireEvent.click(screen.getByTestId("signature-confirm")); };

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  api.contract.mockResolvedValue(contract(VERSION));
  api.agreement.mockResolvedValue(agreement(VERSION));
  useAuthStore.getState().setUser(ADA);
});
afterEach(() => {
  cleanup();
  forgetProposalMemory();
  useToastStore.setState({ toasts: [] });
  useAuthStore.getState().setUser(null);
});

describe("writing down a signature given away from the link", () => {
  it("takes two presses and no typing, and the contract then reads signed, recorded by the venue", async () => {
    render(<ContractPanel proposal={PROPOSAL} />);
    await openForm();
    expect(screen.getByTestId("signature-confirm").textContent).toBe(PRESS);
    api.record.mockResolvedValue(written(RECORDED));
    api.agreement.mockResolvedValue(agreement(VERSION, RECORDED));
    confirm();
    await waitFor(() => { expect(screen.getByTestId("signature-said").textContent).toBe("It is on record."); });
    expect(api.record).toHaveBeenCalledExactlyOnceWith(PROPOSAL.id, USUAL, expect.stringMatching(/^[0-9a-f-]{36}$/u) as string);
    expect(screen.queryByTestId("signature-form")).toBeNull();
    expect(screen.queryByTestId("record-signature")).toBeNull();
    expect(screen.getByTestId("contract-signature").textContent).toBe("Signed on paper on 26 December by Ada Client, recorded by the venue.");
    expect(signatures().getByText("Written down by Ada Fraser, Sat 26 Dec, 12:00.")).toBeTruthy();
    expect(screen.queryByTestId("signature-record")).toBeNull();
  });

  it("counts as signed where the terms are changed: the next version is signed afresh, and the page says so", async () => {
    api.contract.mockResolvedValue(contract(NEWER, VERSION));
    api.agreement.mockResolvedValue(agreement(NEWER, { ...RECORDED, contractVersion: 2 }));
    render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByTestId("contract-change"));
    expect(screen.getByText("Version 2 is signed. Saving makes version 3, which the client signs afresh; the signature on version 2 stays on record.")).toBeTruthy();
    expect(screen.getByTestId("contract-save").textContent).toBe("Save as version 3");
  });

  it("stands what follows above the button: what the client is shown, what stays with the team, and that nothing is emailed", async () => {
    render(<ContractPanel proposal={PROPOSAL} />);
    await openForm();
    const consequence = screen.getByTestId("signature-consequence");
    expect(consequence.textContent).toBe(
      "Version 1 of the contract then counts as signed. The client’s link shows it as signed, with the name, the way and the day, and no longer asks them to sign. Who wrote it down and the note stay with the team. Nothing is emailed.",
    );
    expect(consequence.compareDocumentPosition(screen.getByTestId("signature-confirm")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the record from the press's own answer when nothing can be read again", async () => {
    render(<ContractPanel proposal={PROPOSAL} />);
    await openForm();
    api.record.mockResolvedValue(written(RECORDED));
    api.contract.mockRejectedValue(LOST);
    api.agreement.mockRejectedValue(LOST);
    confirm();
    await waitFor(() => { expect(screen.getByTestId("contract-signature").textContent).toContain("recorded by the venue"); });
    expect(await screen.findByText(/The contract could not be read again/u)).toBeTruthy();
  });

  it("puts the keyboard in the form as it opens, and on its heading once it is on record", async () => {
    render(<ContractPanel proposal={PROPOSAL} />);
    await openForm();
    await waitFor(() => { expect(document.activeElement?.textContent).toBe("Record a signature on version 1"); });
    api.record.mockResolvedValue(written(RECORDED));
    api.agreement.mockResolvedValue(agreement(VERSION, RECORDED));
    screen.getByTestId("signature-confirm").focus();
    confirm();
    await waitFor(() => { expect(document.activeElement?.textContent).toBe("Signed away from the client’s link"); });
  });

  it("sends what was typed, and the button says it before the press", async () => {
    render(<ContractPanel proposal={PROPOSAL} />);
    await openForm();
    fireEvent.click(signatures().getByRole("radio", { name: "By phone" }));
    fireEvent.change(screen.getByTestId("signature-day"), { target: { value: "2026-12-24" } });
    fireEvent.change(screen.getByTestId("signature-name"), { target: { value: "Bo Client" } });
    fireEvent.change(screen.getByTestId("signature-note"), { target: { value: "Rang at noon" } });
    expect(screen.getByTestId("signature-confirm").textContent).toBe("Record it as signed by phone on 24 December by Bo Client");
    api.record.mockResolvedValue(written(RECORDED));
    confirm();
    await waitFor(() => { expect(api.record).toHaveBeenCalledTimes(1); });
    expect(api.record.mock.calls[0]?.[1]).toEqual({ ...USUAL, how: "phone", signedOn: "2026-12-24", signerName: "Bo Client", note: "Rang at noon" });
  });

  it("stops at a missing name, beside the field, with the keyboard there", async () => {
    render(<ContractPanel proposal={PROPOSAL} />);
    await openForm();
    fireEvent.change(screen.getByTestId("signature-name"), { target: { value: " " } });
    confirm();
    expect(screen.getByRole("alert").textContent).toBe("Write the name of whoever signed.");
    expect(document.activeElement).toBe(screen.getByTestId("signature-name"));
    expect(api.record).not.toHaveBeenCalled();
  });

  it("is not offered on a contract the client signed on their link", async () => {
    api.contract.mockResolvedValue(contract(SIGNED));
    api.agreement.mockResolvedValue(agreement(SIGNED));
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("contract-signature")).textContent).toMatch(/^Signed as Ada Client through the link/u);
    expect(screen.queryByTestId("recorded-signatures")).toBeNull();
  });
});

describe("a contract that is only read, its proposal archived", () => {
  // Its client's link still opens, and shows what stands on the contract, but nothing can be signed there.
  const ARCHIVED: DeskProposal = { ...PROPOSAL, status: "archived" };

  it("says what the link then shows of a signature written down, and not that it stops asking for one", async () => {
    render(<ContractPanel proposal={ARCHIVED} readOnly />);
    await openForm();
    expect(screen.getByTestId("signature-consequence").textContent).toBe(
      "Version 1 of the contract then counts as signed. The client’s link shows it as signed, with the name, the way and the day. Who wrote it down and the note stay with the team. Nothing is emailed.",
    );
  });

  it("says that the link no longer shows one taken back, and offers no signing there", async () => {
    api.agreement.mockResolvedValue(agreement(VERSION, RECORDED));
    render(<ContractPanel proposal={ARCHIVED} readOnly />);
    fireEvent.click(await screen.findByRole("button", { name: /^Take this signature back/u }));
    expect(screen.getByTestId("signature-take-back-consequence").textContent).toBe(
      "It stays in the list, marked as taken back, and counts for nothing. The contract is then unsigned again, and the client’s link no longer shows it as signed: another signature can be recorded here. Nothing is emailed.",
    );
  });
});

describe("a form over a contract that changed meanwhile", () => {
  it("binds the version on the screen: a newer one is named, and an untouched form moves to it", async () => {
    render(<ContractPanel proposal={PROPOSAL} readKey={0} />);
    await openForm();
    await waitFor(() => { expect(api.agreement).toHaveBeenCalledTimes(2); });
    cleanup();
    api.contract.mockResolvedValue(contract(NEWER, VERSION));
    api.agreement.mockResolvedValue(agreement(NEWER));
    render(<ContractPanel proposal={PROPOSAL} readKey={1} />);
    expect(await screen.findByText("Record a signature on version 2")).toBeTruthy();
    expect(screen.queryByTestId("signature-version-moved")).toBeNull();
    api.record.mockReturnValue(new Promise(() => undefined));
    confirm();
    expect(api.record.mock.calls[0]?.[1]).toEqual({ ...USUAL, contractVersion: 2, documentHash: "d".repeat(64) });
  });

  it("says so over words somebody typed, and keeps them", async () => {
    const { rerender } = render(<ContractPanel proposal={PROPOSAL} readKey={0} />);
    await openForm();
    fireEvent.change(screen.getByTestId("signature-note"), { target: { value: "Rang at noon" } });
    api.contract.mockResolvedValue(contract(NEWER, VERSION));
    api.agreement.mockResolvedValue(agreement(NEWER));
    rerender(<ContractPanel proposal={PROPOSAL} readKey={1} />);
    expect((await screen.findByTestId("signature-version-moved")).textContent).toBe(
      "Version 2 of the contract was prepared after this form was opened on version 1. Read it above, and record the signature only if it is the one that was signed.",
    );
    expect(screen.getByTestId<HTMLTextAreaElement>("signature-note").value).toBe("Rang at noon");
  });

  it("offers no press on a version this page does not show", async () => {
    // The contract's second reading fails, so the page still shows version 1 while the signature would go on version 2.
    api.contract.mockResolvedValueOnce(contract(VERSION)).mockRejectedValue(LOST);
    api.agreement.mockResolvedValue(agreement(NEWER));
    render(<ContractPanel proposal={PROPOSAL} />);
    expect((await screen.findByTestId("contract-version")).textContent).toContain("Version 1");
    expect(screen.queryByTestId("record-signature")).toBeNull();
  });

  it("says what stands when the client signs on their link first, with nothing left to press but Close", async () => {
    render(<ContractPanel proposal={PROPOSAL} />);
    await openForm();
    api.record.mockRejectedValue(new ApiError(409, "Ada Client signed this on the client's link on 26 December 2026. Nothing more was recorded.", "SIGNATURE_ON_RECORD"));
    api.contract.mockResolvedValue(contract(SIGNED));
    api.agreement.mockResolvedValue(agreement(SIGNED));
    screen.getByTestId("signature-confirm").focus();
    confirm();
    await waitFor(() => { expect(screen.getByTestId("contract-signature").textContent).toMatch(/^Signed as Ada Client through the link/u); });
    // The form gave way to what stands, and the keyboard with it.
    await waitFor(() => { expect(document.activeElement?.textContent).toBe(
      "Ada Client signed this on the client's link on 26 December 2026. Nothing more was recorded. There is no signature to record here now: what stands on the contract is above.",
    ); });
    expect(screen.queryByTestId("signature-confirm")).toBeNull();
    fireEvent.click(signatures().getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("recorded-signatures")).toBeNull();
    expect(document.activeElement?.textContent).toBe("Contract");
  });
});

describe("a proposal opened to write its signature down", () => {
  it("has the form open and filled in, with the keyboard in it, and says so", async () => {
    const opened = vi.fn();
    render(<ContractPanel proposal={PROPOSAL} recordSignature onRecordSignatureOpened={opened} />);
    expect((await screen.findByTestId("signature-confirm")).textContent).toBe(PRESS);
    await waitFor(() => { expect(document.activeElement?.textContent).toBe("Record a signature on version 1"); });
    expect(opened).toHaveBeenCalled();
    // Nothing of the person's is in it yet, so leaving is not asked about.
    expect(proposalsWithWords(ADA.id)).toBe(0);
  });

  it("opens nothing where none can be recorded, or nothing could be read, and asks no more", async () => {
    const signed = vi.fn();
    api.contract.mockResolvedValue(contract(SIGNED));
    api.agreement.mockResolvedValue(agreement(SIGNED));
    const { unmount } = render(<ContractPanel proposal={PROPOSAL} recordSignature onRecordSignatureOpened={signed} />);
    await waitFor(() => { expect(signed).toHaveBeenCalled(); });
    expect(screen.queryByTestId("signature-form")).toBeNull();
    unmount();
    const unread = vi.fn();
    api.contract.mockResolvedValue(contract(VERSION));
    api.agreement.mockRejectedValue(LOST);
    render(<ContractPanel proposal={PROPOSAL} recordSignature onRecordSignatureOpened={unread} />);
    await waitFor(() => { expect(unread).toHaveBeenCalled(); });
    expect(screen.queryByTestId("signature-form")).toBeNull();
  });

  it("leaves the keyboard with somebody who is typing elsewhere by then", async () => {
    let answer: (view: StaffContractView) => void = () => undefined;
    api.contract.mockReturnValue(new Promise<StaffContractView>((resolve) => { answer = resolve; }));
    render(<><input aria-label="A reply to the client" /><ContractPanel proposal={PROPOSAL} recordSignature /></>);
    const reply = screen.getByRole("textbox", { name: "A reply to the client" });
    reply.focus();
    await act(async () => { answer(contract(VERSION)); await Promise.resolve(); });
    await screen.findByTestId("signature-form");
    await act(async () => { await Promise.resolve(); });
    expect(document.activeElement).toBe(reply);
  });

  it("has the desk read its list again after each press that ended", async () => {
    const changed = vi.fn();
    render(<ContractPanel proposal={PROPOSAL} onAgreementChanged={changed} />);
    await openForm();
    api.record.mockRejectedValueOnce(new ApiError(422, "That day is still to come. Nothing was recorded.", "SIGNED_ON_AHEAD"));
    confirm();
    expect((await screen.findByTestId("signature-refused")).textContent).toBe("That day is still to come. Nothing was recorded.");
    expect(changed).toHaveBeenCalledTimes(1);
    api.record.mockResolvedValue(written(RECORDED));
    confirm();
    await waitFor(() => { expect(changed).toHaveBeenCalledTimes(2); });
  });
});

describe("a signature whose answer is lost", () => {
  const lose = async (): Promise<void> => {
    render(<ContractPanel proposal={PROPOSAL} />);
    await openForm();
    api.record.mockRejectedValueOnce(LOST);
    confirm();
    await screen.findByTestId("signature-unheard");
  };

  it("claims neither, holds the form as it was sent, and sends the same press again", async () => {
    await lose();
    expect(screen.getByTestId("signature-unheard").textContent).toBe("No answer came back, so this page cannot tell whether it is on record. Send it again: unchanged, it goes once.");
    expect(screen.getByTestId<HTMLInputElement>("signature-name").readOnly).toBe(true);
    fireEvent.click(signatures().getByRole("radio", { name: "By email" }));
    expect(signatures().getByRole<HTMLInputElement>("radio", { name: "On paper" }).checked).toBe(true);
    api.record.mockResolvedValue(written(RECORDED));
    fireEvent.click(screen.getByTestId("signature-again"));
    await waitFor(() => { expect(screen.queryByTestId("signature-form")).toBeNull(); });
    expect(api.record.mock.calls[1]).toEqual(api.record.mock.calls[0]);
  });

  it("is looked for on the contract once its form is closed: read then, it stands there, and nothing is sent again", async () => {
    await lose();
    // Read as the page opened, as the form did, and when the press had ended: not on record yet by any of them.
    await waitFor(() => { expect(api.agreement).toHaveBeenCalledTimes(3); });
    expect(screen.getByTestId("contract-signature").textContent).toBe("Not signed yet. The client signs it on their link.");
    api.agreement.mockResolvedValue(agreement(VERSION, RECORDED));
    fireEvent.click(signatures().getByRole("button", { name: "Close it, and look at the contract" }));
    await waitFor(() => {
      expect(screen.getByTestId("contract-signature").textContent).toBe("Signed on paper on 26 December by Ada Client, recorded by the venue.");
    });
    expect(screen.queryByTestId("signature-form")).toBeNull();
    expect(api.record).toHaveBeenCalledTimes(1);
  });

  it("is still there though the contract reads signed by then, and after a look at another proposal", async () => {
    await lose();
    api.agreement.mockResolvedValue(agreement(VERSION, RECORDED));
    cleanup();
    render(<ContractPanel proposal={OTHER} />);
    await screen.findByTestId("contract-version");
    expect(screen.queryByTestId("signature-unheard")).toBeNull();
    cleanup();
    render(<ContractPanel proposal={PROPOSAL} />);
    expect(await screen.findByTestId("signature-unheard")).toBeTruthy();
    expect(proposalsWithWords(ADA.id)).toBe(1);
    api.record.mockResolvedValue(written(RECORDED));
    fireEvent.click(screen.getByTestId("signature-again"));
    await waitFor(() => { expect(proposalsWithWords(ADA.id)).toBe(0); });
    expect(api.record.mock.calls[1]).toEqual(api.record.mock.calls[0]);
  });
});

describe("a recorded signature that is wrong", () => {
  it("is taken back for a reason, stays in the list, and the contract is unsigned again", async () => {
    api.agreement.mockResolvedValue(agreement(VERSION, RECORDED));
    render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Take this signature back/u }));
    const form = screen.getByTestId("signature-take-back-form");
    expect(screen.getByTestId("signature-take-back-consequence").textContent).toBe(
      "It stays in the list, marked as taken back, and counts for nothing. The contract is then unsigned again, and the client’s link shows it so: they can sign it there, or another signature can be recorded here. Nothing is emailed.",
    );
    fireEvent.click(within(form).getByTestId("signature-confirm"));
    expect(screen.getByRole("alert").textContent).toBe("Choose why the signature is taken back.");
    expect(api.withdraw).not.toHaveBeenCalled();
    fireEvent.click(within(form).getByRole("radio", { name: "The day was wrong" }));
    api.withdraw.mockResolvedValue(written(TAKEN));
    api.agreement.mockResolvedValue(agreement(VERSION, TAKEN));
    fireEvent.click(within(form).getByTestId("signature-confirm"));
    await waitFor(() => { expect(screen.getByTestId("signature-said").textContent).toBe("The signature of Ada Client is taken back. The contract is unsigned again."); });
    expect(api.withdraw).toHaveBeenCalledExactlyOnceWith(PROPOSAL.id, RECORDED.id, { reason: "wrong_day", note: "" }, expect.any(String) as string);
    expect(screen.getByTestId("contract-signature").textContent).toBe("Not signed yet. The client signs it on their link.");
    expect(signatures().getByText("Taken back by Ada Fraser, Sat 26 Dec, 13:00. The day was wrong.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Take this signature back/u })).toBeNull();
    expect(screen.getByTestId("record-signature")).toBeTruthy();
  });

  it.each([
    ["waits to be signed", []],
    ["is signed too", [{ ...RECORDED, id: "2b7e5a8f-2e1c-4f48-8b49-8c2a3a1d0e22", contractVersion: 2 }]],
  ])("on an earlier version leaves the contract as it stands, where the newer one %s, and says no more than that", async (_how, newer) => {
    api.contract.mockResolvedValue(contract(NEWER, VERSION));
    api.agreement.mockResolvedValue(agreement(NEWER, RECORDED, ...newer));
    render(<ContractPanel proposal={PROPOSAL} />);
    const [earlier] = await screen.findAllByRole("button", { name: /^Take this signature back/u });
    if (earlier === undefined) throw new Error("the earlier signature cannot be taken back");
    fireEvent.click(earlier);
    expect(screen.getByTestId("signature-take-back-consequence").textContent).toBe(
      "It stays in the list, marked as taken back, and counts for nothing. Nothing is emailed.",
    );
  });

  it("says so when a colleague took the same one back first", async () => {
    api.agreement.mockResolvedValueOnce(agreement(VERSION, RECORDED)).mockResolvedValue(agreement(VERSION, TAKEN));
    render(<ContractPanel proposal={PROPOSAL} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Take this signature back/u }));
    expect(await signatures().findByText("This signature is taken back now, so there is nothing more to do here.")).toBeTruthy();
    fireEvent.click(signatures().getByRole("button", { name: "Close" }));
    expect(await screen.findByTestId("record-signature")).toBeTruthy();
  });

  it("shows a note, and says when one was taken out with a person's details", async () => {
    api.agreement.mockResolvedValue(agreement(VERSION, { ...RECORDED, noteRemoved: true }));
    render(<ContractPanel proposal={PROPOSAL} />);
    expect(await screen.findByText("Its note was removed with a person’s details.")).toBeTruthy();
  });
});
