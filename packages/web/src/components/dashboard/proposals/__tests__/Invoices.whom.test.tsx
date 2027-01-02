import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ProposalBillTo } from "@omnitwin/types";
import { DeskProposalSchema, type DeskProposal } from "../../../../api/proposals.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import { WEDDING, answerOf, came, invoiceOf } from "../../../../test/invoices.js";
import { forgetAllDeskWords } from "../../desk-words.js";
import { BillTo } from "../BillTo.js";
import { Invoices } from "../Invoices.js";

const api = vi.hoisted(() => ({ invoice: vi.fn(), read: vi.fn(), save: vi.fn() }));
vi.mock("../../../../api/invoices.js", () => ({ getInvoice: api.invoice }));
vi.mock("../../../../api/bill-to.js", () => ({ billToFromRefusal: () => null, getBillTo: api.read, saveBillTo: api.save }));

// ---------------------------------------------------------------------------
// A paper that asks whom it is made out to, beside the part of the page where
// that is said: the two as they are, and not one of them with a stand-in for
// the other. Where the event is off nobody is asked; a deposit that is kept
// is invoiced all the same, and its paper asks.
// ---------------------------------------------------------------------------

const PROPOSAL: DeskProposal = DeskProposalSchema.parse({
  id: "6e7c3b2a-0b4d-4a61-8f2e-1c9d8e7f6a5b", venueId: "2f1e0d9c-8b7a-4c6d-9e5f-4a3b2c1d0e9f", opportunityId: null, enquiryId: null,
  configurationId: null, title: "Anna and Tom's wedding", status: "accepted", currentVersion: 2, shareCode: null, sentAt: "2027-02-20T10:00:00.000Z",
  createdBy: null, createdAt: "2027-02-19T10:00:00.000Z", updatedAt: "2027-02-21T10:00:00.000Z", deletedAt: null,
  sentVersion: 2, latestTotalMinor: 1_288_980, latestCurrency: "GBP",
});
const NOBODY: ProposalBillTo = {
  name: null, address: null, reference: null, revision: 0, givenBy: null, updatedAt: null, acceptedName: null, asks: true, updatedBy: null, clearedAt: null, known: null, mayChange: true,
};
const settle = async (): Promise<void> => { await act(async () => { for (let turn = 0; turn < 6; turn += 1) await Promise.resolve(); }); };
const press = async (name: string | RegExp): Promise<void> => {
  // Half a second in which nothing under a finger is pressed, over.
  fireEvent.keyDown(screen.getByTestId("invoices"), { key: "Shift" });
  fireEvent.click(screen.getByRole("button", { name }));
  await settle();
};
async function open(view: ProposalBillTo, goingAhead: boolean): Promise<void> {
  api.read.mockResolvedValue(view);
  api.invoice.mockResolvedValue(answerOf(invoiceOf(WEDDING, { billTo: null, happened: [came(322_245)], event: { day: "2027-06-05", goingAhead } })));
  render(
    <MemoryRouter><div className="pr-panel">
      <Invoices proposal={PROPOSAL} invoices={[{ part: 1, name: "Deposit", amountMinor: 322_245 }]} billToKey={null} onReadAgain={() => undefined} onAnother={() => undefined}>
        <BillTo proposal={PROPOSAL} accepted history={null} readKey={0} waits={false} inSection />
      </Invoices>
    </div></MemoryRouter>,
  );
  await settle();
  await press("See the paper: Deposit");
}

beforeEach(() => {
  for (const one of Object.values(api)) one.mockReset();
  useAuthStore.getState().setUser({ id: "u1", email: "ada@example.test", role: "sales", platformRole: "none", venueId: PROPOSAL.venueId, name: "Ada Fraser" });
});
afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  useToastStore.setState({ toasts: [] });
  useAuthStore.getState().setUser(null);
});

it.each([["goes ahead", true], ["is off, and its deposit is kept", false]])("leads to the form of whom to invoice where the event %s", async (_words, goingAhead) => {
  await open({ ...NOBODY, asks: goingAhead }, goingAhead);
  expect(screen.getByTestId("invoice-refused").textContent).toContain("Nobody has said yet whom the invoice is made out to.");
  await press("Say whom to invoice");
  expect(document.activeElement?.textContent).toBe("Whom to invoice");
  await press("Add it");
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Name" }));
});

it("is not asked for while nobody may write it down", async () => {
  await open({ ...NOBODY, asks: false, mayChange: false }, false);
  expect(screen.queryByTestId("bill-to-panel")).toBeNull();
});
