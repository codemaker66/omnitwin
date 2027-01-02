import { readFileSync } from "node:fs";
import { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within, type BoundFunctions, type queries } from "@testing-library/react";
import { ApiError } from "../../../api/client.js";
import { resetTradesHallVenueReads } from "../../../hooks/use-trades-hall-venue.js";
import { noticesBelongTo, useToastStore } from "../../../stores/toast-store.js";
import { ProposalsDesk } from "../ProposalsDesk.js";
import { acceptanceMemory, forgetProposalMemory } from "../proposals/proposal-memory.js";

// ---------------------------------------------------------------------------
// The Proposals desk when a step does not end as it should: an answer that
// never comes, a proposal left before its answer, a client who answers while
// the page stands open, and an answer given by phone. What is known is said
// where the person is, and no more than is known.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  listProposalDesk: vi.fn(), getDeskProposal: vi.fn(), getLatestProposalVersion: vi.fn(), getProposalNextVersion: vi.fn(),
  getProposalHistory: vi.fn(), getProposalComments: vi.fn(), postProposalComment: vi.fn(), createProposal: vi.fn(),
  createProposalShareToken: vi.fn(), createProposalVersion: vi.fn(), createQuote: vi.fn(), deleteQuote: vi.fn(),
  transitionProposal: vi.fn(), updateProposalTitle: vi.fn(), listSpaces: vi.fn(), getVenue: vi.fn(), listPricingRules: vi.fn(),
  getProposalEvent: vi.fn(), listProposalTemplates: vi.fn(), getProposalDeposit: vi.fn(), getProposalContract: vi.fn(), recordProposalAcceptance: vi.fn(),
  getBillingDetails: vi.fn(), closeProposalLinks: vi.fn(),
}));

vi.mock("../../../api/proposals.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/proposals.js")>(),
  listProposalDesk: mocks.listProposalDesk, getDeskProposal: mocks.getDeskProposal, getLatestProposalVersion: mocks.getLatestProposalVersion,
  getProposalNextVersion: mocks.getProposalNextVersion, getProposalHistory: mocks.getProposalHistory, getProposalComments: mocks.getProposalComments,
  postProposalComment: mocks.postProposalComment, createProposal: mocks.createProposal, createProposalShareToken: mocks.createProposalShareToken,
  createProposalVersion: mocks.createProposalVersion, createQuote: mocks.createQuote, deleteQuote: mocks.deleteQuote,
  transitionProposal: mocks.transitionProposal, updateProposalTitle: mocks.updateProposalTitle, recordProposalAcceptance: mocks.recordProposalAcceptance,
  closeProposalLinks: mocks.closeProposalLinks,
}));
vi.mock("../../../api/spaces.js", () => ({ listSpaces: mocks.listSpaces, getVenue: mocks.getVenue }));
vi.mock("../../../api/billing-details.js", () => ({ getBillingDetails: mocks.getBillingDetails }));
vi.mock("../../../api/payment-plan.js", () => ({ getPaymentPlan: () => Promise.resolve({ parts: null, revision: 0, updatedAt: null, updatedBy: null }) }));
vi.mock("../../../api/bill-to.js", async () => (await import("../../../test/whom-to-invoice.js")).NOT_ABOUT_IT);
vi.mock("../../../api/deposits.js", () => ({ getProposalDeposit: mocks.getProposalDeposit, requestProposalDeposit: vi.fn(), cancelProposalDeposit: vi.fn() }));
vi.mock("../../../api/payments.js", () => ({
  getProposalPayments: vi.fn(() => Promise.resolve({
    today: "2026-10-28", open: true, acceptedTotalMinor: 250_000, currency: "GBP", receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [],
  })), recordProposalPayment: vi.fn(), reverseProposalPayment: vi.fn(),
}));
vi.mock("../../../api/contracts.js", () => ({ getProposalContract: mocks.getProposalContract, prepareProposalContract: vi.fn() }));
vi.mock("../../../api/agreements.js", () => ({
  getProposalAgreement: vi.fn(() => Promise.resolve({ today: "2026-10-28", agreement: null, toRecord: null, venueTerms: null, recorded: [] })),
  recordProposalSignature: vi.fn(), withdrawProposalSignature: vi.fn(),
}));
vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({ useAIDraftsAvailable: (): boolean => false, markAIDraftsUnavailable: vi.fn() }));
vi.mock("../../../api/pricing.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/pricing.js")>(), listPricingRules: mocks.listPricingRules,
}));
vi.mock("../../../api/proposal-templates.js", () => ({
  listProposalTemplates: mocks.listProposalTemplates, createProposalTemplate: vi.fn(), replaceProposalTemplate: vi.fn(),
  removeProposalTemplate: vi.fn(), restoreProposalTemplate: vi.fn(), getProposalEvent: mocks.getProposalEvent,
}));

const authState = vi.hoisted(() => ({
  user: { id: "u1", role: "staff", platformRole: "none" as const, venueId: "v1" as string | null, email: "staff@example.test", name: "Catherine Tait" },
}));
vi.mock("../../../stores/auth-store.js", () => ({
  useAuthStore: Object.assign(
    (selector: (state: { user: typeof authState.user }) => unknown): unknown => selector({ user: authState.user }),
    { getState: (): { user: typeof authState.user } => ({ user: authState.user }) },
  ),
}));

type Row = Record<string, unknown>;
type Panel = BoundFunctions<typeof queries>;

/** 11:00 in Glasgow on Friday 2 October 2026. */
const NOW = "2026-10-02T10:00:00.000Z";
const LATER = "2026-10-02T10:05:00.000Z";
/** No answer came back: the request may have been done. */
const lost = (): Error => new TypeError("Failed to fetch");
/** As an API from before the acceptance's own route answers it. */
const NO_SUCH_ROUTE = new ApiError(404, "Route POST /proposals/p1/acceptance not found.", "NOT_FOUND");

function proposal(overrides: Row = {}): Row {
  return {
    id: "p1", venueId: "v1", opportunityId: null, enquiryId: null, configurationId: null, title: "Autumn gala", status: "draft",
    currentVersion: 0, shareCode: null, sentAt: null, createdBy: "u1", createdAt: "2026-09-20T09:00:00.000Z",
    updatedAt: "2026-09-30T09:00:00.000Z", deletedAt: null, dealTitle: null, clientName: "Elaine Crawford", eventDate: "2026-11-20",
    guestCount: 120, eventType: "wedding", latestTotalMinor: null, latestCurrency: null, sentVersion: null, linkOpen: false, ...overrides,
  };
}

function sent(overrides: Row = {}): Row {
  return proposal({ status: "sent", currentVersion: 2, sentVersion: 2, sentAt: NOW, linkOpen: true, ...overrides });
}

function version(n: number, payload: Row = {}): Row {
  return {
    id: `version-${String(n)}`, proposalId: "p1", version: n, sourceHash: "a".repeat(64), createdBy: "u1", createdAt: "2026-09-30T09:00:00.000Z",
    payload: {
      schemaVersion: "venviewer.proposal-version.v1", title: "Autumn gala", clientMessage: null, configurationId: null,
      layoutRevision: null, capacityNote: null, quote: null, ...payload,
    },
  };
}

let existing: Row[] = [];
const change = (id: string, to: Row): Row => {
  existing = existing.map((row) => row["id"] === id ? { ...row, updatedAt: LATER, ...to } : row);
  const changed = existing.find((row) => row["id"] === id);
  if (changed === undefined) throw new Error(`No proposal ${id}`);
  return changed;
};

const GROUP_OF: Readonly<Record<string, string>> = { draft: "drafts", changes_requested: "waiting", sent: "with_client", accepted: "accepted" };

async function open(id = "p1", title = "Autumn gala"): Promise<Panel> {
  fireEvent.click(await screen.findByTestId(`proposal-row-${id}`));
  const heading = await screen.findByRole("heading", { level: 2, name: title });
  await waitFor(() => { expect(document.activeElement).toBe(heading); });
  const panel = heading.closest("section");
  if (panel === null) throw new Error("No panel");
  return within(panel);
}

const chip = (panel: Panel, words: string): Promise<HTMLElement> => panel.findByText(words, { selector: ".enq-chip" });
const words = (element: HTMLElement): string => element.textContent ?? "";
/** Coming back to the page from another tab. */
const comeBack = (): void => { act(() => { window.dispatchEvent(new Event("focus")); }); };

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (reason: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset();
  resetTradesHallVenueReads();
  forgetProposalMemory();
  authState.user = { ...authState.user, id: "u1" };
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  existing = [proposal()];
  mocks.listProposalDesk.mockImplementation((query: { readonly limit: number; readonly offset: number; readonly group?: string }) => {
    const listed = query.group === undefined ? existing : existing.filter((row) => GROUP_OF[String(row["status"])] === query.group);
    const statusCounts: Record<string, number> = {};
    for (const row of existing) statusCounts[String(row["status"])] = (statusCounts[String(row["status"])] ?? 0) + 1;
    return Promise.resolve({ rows: listed.slice(query.offset, query.offset + query.limit), total: listed.length, statusCounts });
  });
  mocks.getDeskProposal.mockImplementation((id: string) => {
    const found = existing.find((row) => row["id"] === id);
    return found === undefined ? Promise.reject(new ApiError(404, "Proposal not found", "NOT_FOUND")) : Promise.resolve(found);
  });
  mocks.getLatestProposalVersion.mockImplementation((id: string) =>
    Promise.resolve(version(Number(existing.find((row) => row["id"] === id)?.["currentVersion"] ?? 1))));
  mocks.getProposalNextVersion.mockRejectedValue(new ApiError(404, "Not found", "NOT_FOUND"));
  mocks.getProposalEvent.mockRejectedValue(new ApiError(404, "Not found", "NOT_FOUND"));
  mocks.getProposalHistory.mockResolvedValue([]);
  mocks.getProposalComments.mockResolvedValue([]);
  mocks.listSpaces.mockResolvedValue([]);
  mocks.getBillingDetails.mockResolvedValue({ vat: null });
  mocks.listPricingRules.mockResolvedValue([]);
  mocks.listProposalTemplates.mockResolvedValue([]);
  mocks.deleteQuote.mockResolvedValue(undefined);
  mocks.getVenue.mockResolvedValue({ id: "v1", slug: "trades-hall-glasgow", name: "Trades Hall" });
  mocks.getProposalDeposit.mockResolvedValue({ availability: "off", requests: [] });
  mocks.getProposalContract.mockResolvedValue({ acceptedVersion: null, clientEmail: null, versions: [] });
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(min-width: 1180px)" || query === "(pointer: fine)", media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined,
    addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false,
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const withdraw = (panel: Panel): void => {
  fireEvent.click(panel.getByTestId("withdraw-button"));
  fireEvent.click(panel.getByTestId("withdraw-confirm-button"));
};

describe("a step whose answer never came", () => {
  it("is shown as made when the proposal, read again, stands where it was sent", async () => {
    existing = [sent()];
    mocks.transitionProposal.mockImplementation(() => { change("p1", { status: "withdrawn", linkOpen: false }); return Promise.reject(lost()); });
    render(<ProposalsDesk />);
    const panel = await open();
    withdraw(panel);
    expect(await chip(panel, "Withdrawn")).toBeDefined();
    expect(screen.getByText("The proposal is withdrawn.")).toBeDefined();
    expect(panel.queryByRole("alert")).toBeNull();
  });

  it("can be pressed again when the proposal has not moved", async () => {
    existing = [sent()];
    mocks.transitionProposal.mockRejectedValueOnce(lost()).mockImplementation(() => Promise.resolve(change("p1", { status: "withdrawn", linkOpen: false })));
    render(<ProposalsDesk />);
    const panel = await open();
    withdraw(panel);
    expect(words(await panel.findByRole("alert"))).toBe(
      "We could not confirm whether that went through. The proposal, read again just now, has not moved, so you can press it again.");
    fireEvent.click(panel.getByTestId("withdraw-confirm-button"));
    expect(await chip(panel, "Withdrawn")).toBeDefined();
    expect(mocks.transitionProposal).toHaveBeenCalledTimes(2);
  });

  it("is said to be unknown when the proposal cannot be read either, and the server's own failure is no refusal", async () => {
    existing = [sent()];
    render(<ProposalsDesk />);
    const panel = await open();
    mocks.transitionProposal.mockRejectedValue(new ApiError(502, "Bad gateway", "HTTP_502"));
    mocks.getDeskProposal.mockRejectedValue(lost());
    withdraw(panel);
    expect(words(await panel.findByRole("alert"))).toBe(
      "We could not confirm whether that went through, and the proposal could not be read again. Look at where it stands before pressing it again.");
  });

  it("says where the proposal stands when the client answered meanwhile", async () => {
    existing = [sent()];
    mocks.transitionProposal.mockImplementation(() => { change("p1", { status: "accepted" }); return Promise.reject(lost()); });
    render(<ProposalsDesk />);
    const panel = await open();
    withdraw(panel);
    expect(words(await panel.findByRole("alert"))).toBe(
      "We could not confirm whether that went through. The proposal has moved since, and now shows where it stands.");
    expect(await chip(panel, "Accepted")).toBeDefined();
  });
});

describe("the client's link when its answer never came", () => {
  const send = (panel: Panel): void => {
    fireEvent.click(panel.getByTestId("send-open"));
    fireEvent.click(panel.getByRole("button", { name: /^(?:Make|Issue) the link$/u }));
  };

  it("says a send that was made was made, and that its link cannot be shown", async () => {
    existing = [proposal({ currentVersion: 1 })];
    mocks.createProposalShareToken.mockImplementation(() => {
      change("p1", { status: "sent", sentAt: NOW, sentVersion: 1, linkOpen: true });
      return Promise.reject(lost());
    });
    render(<ProposalsDesk />);
    const panel = await open();
    send(panel);
    expect(words(await panel.findByRole("alert"))).toBe(
      "The proposal is marked Sent, but its link did not come back and cannot be shown. Issue a new link to send to the client.");
    expect(await chip(panel, "With the client")).toBeDefined();
    expect(panel.queryByTestId("share-link")).toBeNull();
  });

  it("says one that was not made can be pressed again", async () => {
    existing = [proposal({ currentVersion: 1 })];
    mocks.createProposalShareToken.mockRejectedValue(lost());
    render(<ProposalsDesk />);
    const panel = await open();
    send(panel);
    expect(words(await panel.findByRole("alert"))).toBe(
      "We could not confirm whether the link was made. The proposal, read again just now, has not moved, so you can press it again.");
    expect(await chip(panel, "Draft")).toBeDefined();
  });

  it("tells a second send that was made from one that was not, when the client had asked for changes", async () => {
    const asked = { status: "changes_requested", currentVersion: 2, sentVersion: 1, sentAt: "2026-09-28T10:00:00.000Z", lastSentAt: "2026-09-28T10:00:00.000Z", linkOpen: true };
    existing = [proposal(asked)];
    mocks.createProposalShareToken.mockRejectedValueOnce(lost());
    const view = render(<ProposalsDesk />);
    const panel = await open();
    send(panel);
    expect(words(await panel.findByRole("alert"))).toBe(
      "We could not confirm whether the link was made. The proposal, read again just now, has not moved, so you can press it again.");
    view.unmount();
    // Sent, and asked to be changed again before it was read: it stands as before, but it was sent.
    existing = [proposal(asked)];
    mocks.createProposalShareToken.mockImplementationOnce(() => { change("p1", { sentVersion: 2, lastSentAt: LATER }); return Promise.reject(lost()); });
    render(<ProposalsDesk />);
    const again = await open();
    send(again);
    expect(words(await again.findByRole("alert"))).toBe(
      "We could not confirm whether that went through. The proposal has moved since, and now shows where it stands.");
  });

  it("says of a further link only that it did not come back, and that those the client has still work", async () => {
    existing = [sent()];
    mocks.createProposalShareToken.mockRejectedValue(lost());
    render(<ProposalsDesk />);
    const panel = await open();
    send(panel);
    expect(words(await panel.findByRole("alert"))).toBe(
      "The new link did not come back, so it cannot be shown. Issue another to send to the client: links they already have keep working.");
  });
});

describe("the links sent so far, closed by the office", () => {
  const CLOSED = "The links sent so far are closed, so nobody can open this proposal by one. Issue a new link if the client should read it.";
  const out = (overrides: Row = {}): Row => sent({ openLinks: 2, closedLinks: 0, madeLinks: 2, ...overrides });
  const opener = (panel: Panel): HTMLElement => panel.getByRole("button", { name: "Close the links sent so far…" });
  const ask = async (panel: Panel): Promise<Panel> => {
    const from = opener(panel);
    from.focus();
    fireEvent.click(from);
    return within(await screen.findByRole("dialog"));
  };
  const press = (question: Panel): void => { fireEvent.click(question.getByRole("button", { name: "Close the links" })); };
  /** As the API does it: every link that opens, and the row as it then reads. */
  const shut = (): Row => {
    const row = existing.find(({ id }) => id === "p1") ?? {};
    const open = Number(row["openLinks"]);
    return { closed: open, proposal: change("p1", { openLinks: 0, closedLinks: Number(row["closedLinks"]) + open }) };
  };

  it("asks first, in words of what it ends, and closes nothing when it is not confirmed", async () => {
    existing = [out()];
    render(<ProposalsDesk />);
    const panel = await open();
    const question = await ask(panel);
    expect(question.getByRole("heading", { name: "Close the links sent so far?" })).toBeDefined();
    expect(question.getByText("Nobody can open this proposal by a link you have sent, the client included, until you send a new one.")).toBeDefined();
    fireEvent.click(question.getByRole("button", { name: "Not yet" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.closeProposalLinks).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(opener(panel));
  });

  it("keeps the keys pressed in its question from the proposal behind it", async () => {
    existing = [out(), sent({ id: "p2", title: "Winter ball" })];
    render(<ProposalsDesk />);
    const question = await ask(await open());
    fireEvent.keyDown(question.getByRole("button", { name: "Not yet" }), { key: "j" });
    expect(screen.getByRole("heading", { level: 2, name: "Autumn gala" })).toBeDefined();
    fireEvent.keyDown(question.getByRole("button", { name: "Not yet" }), { key: "Escape" });
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(screen.getByRole("heading", { level: 2, name: "Autumn gala" })).toBeDefined();
  });

  it("says that they are closed, in the place of its button, and what a new link then does", async () => {
    existing = [out()];
    mocks.closeProposalLinks.mockImplementation(() => Promise.resolve(shut()));
    render(<ProposalsDesk />);
    const panel = await open();
    expect(words(screen.getByTestId("proposal-row-p1"))).toContain("not opened yet");
    press(await ask(panel));
    const line = await panel.findByTestId("links-closed");
    expect(words(line)).toBe(CLOSED);
    await waitFor(() => { expect(document.activeElement).toBe(line); });
    // A browser counts a line under the staff header as seen, and brings it out only for this margin.
    const sheet = document.createElement("style");
    sheet.textContent = readFileSync("src/components/dashboard/proposals/ProposalsDesk.css", "utf8");
    document.head.append(sheet);
    expect(Number.parseFloat(getComputedStyle(line).getPropertyValue("scroll-margin-top"))).toBeGreaterThan(166);
    sheet.remove();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(panel.queryByText("Close the links sent so far…")).toBeNull();
    expect(panel.queryByTestId("share-link-unavailable")).toBeNull();
    // The line has the keyboard, and so is read out: said a second time beside it, a screen reader has it twice.
    expect(screen.queryByText("The links are closed.")).toBeNull();
    expect(line.closest("[role='status'], [role='alert'], [aria-live]")).toBeNull();
    // Whether a link was opened is said of one that opens.
    expect(panel.queryByTestId("link-opened")).toBeNull();
    await waitFor(() => { expect(words(screen.getByTestId("proposal-row-p1"))).toContain("links closed"); });
    fireEvent.click(panel.getByTestId("send-open"));
    expect(words(panel.getByTestId("send-consequence"))).toBe("The links closed before stay closed. Nothing is emailed; you send the link.");
    expect(mocks.closeProposalLinks.mock.calls).toEqual([["p1", 2]]);
  });

  /** An agreement on record with this proposal, and £625 paid. */
  const signedAndPaid = (): void => {
    mocks.getProposalContract.mockResolvedValue({ acceptedVersion: 1, clientEmail: "client@example.test", versions: [{
      id: "9d1c0b2a-3e4f-4a5b-8c6d-7e8f9a0b1c2d", version: 1, proposalVersion: 1, documentHash: "c".repeat(64), createdAt: NOW, createdByLabel: null, signature: null,
      document: {
        schemaVersion: "venviewer.contract.v1", contractVersion: 1, preparedAt: NOW, venue: { name: "The Example Rooms", address: "1 Example Street" }, client: { name: "Ada Client", email: "client@example.test" },
        proposal: { title: "Autumn gala", version: 1, versionHash: "b".repeat(64) }, event: { eventDate: null, guestCount: null, occasion: null, roomName: null, roomSlug: null }, quote: null, terms: "1. Deposit 25%.",
      },
    }] });
    mocks.getProposalDeposit.mockResolvedValue({ availability: "test", requests: [{
      id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "paid", basis: "amount", percentBasisPoints: null, amountMinor: 62_500, currency: "GBP", quoteTotalMinor: 250_000, proposalVersion: 1, createdAt: NOW, cancelledAt: null,
      payments: [{ id: "2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "paid", amountMinor: 62_500, currency: "GBP", amountReceivedMinor: 62_500, amountRefundedMinor: 0, failureMessage: null, createdAt: NOW, paidAt: NOW, lastEventAt: null }],
    }] });
  };

  it.each([
    ["archived", " The client can no longer read the agreement or their payments there."], ["declined", ""], ["expired", ""],
  ])("says that it is for good on a proposal that is %s, for which no new link can be made", async (status, behind) => {
    existing = [out({ status, openLinks: 1, madeLinks: 1 })];
    signedAndPaid();
    mocks.closeProposalLinks.mockImplementation(() => Promise.resolve(shut()));
    render(<ProposalsDesk />);
    const panel = await open();
    if (status === "archived") {
      await panel.findByTestId("contract-version");
      await panel.findByTestId("deposit-state");
    }
    const question = await ask(panel);
    const asked = `Nobody can open this proposal by a link you have sent, the client included, and no new link can be made for it.${behind}`;
    await waitFor(() => { expect(question.getByText(asked)).toBeDefined(); });
    press(question);
    expect(words(await panel.findByTestId("links-closed"))).toBe("The links sent so far are closed, so nobody can open this proposal by one, and no new link can be made for it.");
    expect(panel.queryByTestId("send-open")).toBeNull();
  });

  it("closes no link that a colleague has made since it was asked, says so with how many open now, and closes them all at the next press", async () => {
    existing = [out()];
    mocks.closeProposalLinks.mockRejectedValueOnce(new ApiError(409, "A new link to this proposal has been made since. Nothing was closed.", "LINK_MADE_SINCE")).mockImplementation(() => Promise.resolve(shut()));
    render(<ProposalsDesk />);
    const panel = await open();
    const question = await ask(panel);
    change("p1", { openLinks: 3, madeLinks: 3 });
    // Read again quietly meanwhile, the question still stands for what the person saw.
    comeBack();
    await waitFor(() => { expect(mocks.getDeskProposal.mock.calls.length).toBeGreaterThan(1); });
    press(question);
    expect(words(await question.findByRole("alert"))).toBe("A new link has been made since. Nothing was closed. 3 links open this proposal now.");
    press(question);
    expect(words(await panel.findByTestId("links-closed"))).toBe(CLOSED);
    expect(mocks.closeProposalLinks.mock.calls).toEqual([["p1", 2], ["p1", 3]]);
  });

  it("says one where one opens, that it could not be read again where it could not, and closes nothing twice where all are closed by then", async () => {
    existing = [out({ openLinks: 1, madeLinks: 1 })];
    const since = new ApiError(409, "A new link to this proposal has been made since. Nothing was closed.", "LINK_MADE_SINCE");
    mocks.closeProposalLinks.mockRejectedValue(since);
    render(<ProposalsDesk />);
    const panel = await open();
    const question = await ask(panel);
    change("p1", { openLinks: 1, closedLinks: 1, madeLinks: 2 });
    press(question);
    expect(words(await question.findByRole("alert"))).toBe("A new link has been made since. Nothing was closed. One link opens this proposal now.");
    mocks.getDeskProposal.mockRejectedValueOnce(lost());
    press(question);
    await waitFor(() => {
      expect(words(question.getByRole("alert"))).toBe("A new link has been made since. Nothing was closed. The proposal could not be read again, so look at where it stands before pressing it again.");
    });
    change("p1", { openLinks: 0, closedLinks: 3, madeLinks: 3 });
    press(question);
    expect(words(await panel.findByTestId("links-closed"))).toBe(CLOSED);
  });

  it("does not say that nothing was closed when an earlier answer was lost and a link has been made since", async () => {
    existing = [out()];
    mocks.closeProposalLinks.mockRejectedValue(lost());
    render(<ProposalsDesk />);
    const panel = await open();
    const question = await ask(panel);
    change("p1", { openLinks: 1, closedLinks: 2, madeLinks: 3 });
    press(question);
    const unknown = "We could not confirm whether that went through. A new link has been made since, and the proposal still has one that opens. Press it again only if that one should be closed too.";
    expect(words(await question.findByRole("alert"))).toBe(unknown);
    // Pressed again it is about that one too, and a refusal for yet another still says nothing of the first press.
    mocks.closeProposalLinks.mockRejectedValue(new ApiError(409, "A new link to this proposal has been made since. Nothing was closed.", "LINK_MADE_SINCE"));
    change("p1", { openLinks: 2, madeLinks: 4 });
    press(question);
    await waitFor(() => { expect(mocks.closeProposalLinks.mock.calls).toEqual([["p1", 2], ["p1", 3]]); });
    await waitFor(() => { expect(question.getByRole("button", { name: "Close the links" }).getAttribute("aria-busy")).not.toBe("true"); });
    expect(words(question.getByRole("alert"))).toBe(unknown);
  });

  it("asks an API that does not count what was made to close them all, as before", async () => {
    existing = [out({ madeLinks: undefined })];
    mocks.closeProposalLinks.mockImplementation(() => Promise.resolve(shut()));
    render(<ProposalsDesk />);
    const panel = await open();
    press(await ask(panel));
    await panel.findByTestId("links-closed");
    expect(mocks.closeProposalLinks.mock.calls).toEqual([["p1", undefined]]);
  });

  it("speaks of no link that opens once every one is closed: before it is withdrawn, of an answer, and in the conversation", async () => {
    existing = [out({ openLinks: 0, closedLinks: 2 })];
    render(<ProposalsDesk />);
    const panel = await open();
    expect(await panel.findByText("No messages yet. The client has no link that opens. Issue a new one so that they can write.")).toBeDefined();
    fireEvent.click(panel.getByTestId("withdraw-button"));
    expect(panel.getByText("Withdraw this proposal? The links sent so far are closed already.")).toBeDefined();
    fireEvent.click(panel.getByTestId("answer-open"));
    fireEvent.click(panel.getByRole("radio", { name: "They want changes" }));
    expect(words(panel.getByTestId("answer-consequence"))).toBe("You can write the next version here, and send it in a new link.");
  });

  it("keeps that line in sight while the proposal is read again behind it, until the person has the page", async () => {
    existing = [out()];
    mocks.closeProposalLinks.mockImplementation(() => Promise.resolve(shut()));
    render(<ProposalsDesk />);
    const panel = await open();
    const again = deferred<Row>();
    const question = await ask(panel);
    mocks.getDeskProposal.mockReturnValueOnce(again.promise);
    press(question);
    const line = await panel.findByTestId("links-closed");
    await waitFor(() => { expect(document.activeElement).toBe(line); });
    expect(panel.getByText("Refreshing the proposal…")).toBeDefined();
    const brought = vi.spyOn(line, "scrollIntoView");
    // What was said above the line goes, and the line moves with it.
    again.resolve(existing[0] ?? {});
    await waitFor(() => { expect(panel.queryByText("Refreshing the proposal…")).toBeNull(); });
    expect(brought).toHaveBeenCalled();
    fireEvent.wheel(window);
    brought.mockClear();
    fireEvent.click(panel.getByTestId("send-open"));
    expect(panel.getByTestId("send-consequence")).toBeDefined();
    expect(brought).not.toHaveBeenCalled();
  });

  it("is offered only while a link opens, and only by an API that counts them", async () => {
    const offered: [string, Row, boolean][] = [
      ["one that opens", out({ openLinks: 1 }), true],
      ["accepted", out({ status: "accepted" }), true],
      ["declined", out({ status: "declined" }), true],
      ["none counted", sent(), false],
      ["none left open", out({ openLinks: 0, closedLinks: 1 }), false],
      ["withdrawn, so that none opens it", out({ status: "withdrawn", linkOpen: false }), false],
    ];
    for (const [what, row, is] of offered) {
      existing = [row];
      const view = render(<ProposalsDesk />);
      const panel = await open();
      expect([what, panel.queryByTestId("close-links-open") !== null]).toEqual([what, is]);
      view.unmount();
    }
  });

  it("no longer offers to copy a link made here once it is closed, also by a colleague who has sent another since", async () => {
    existing = [proposal({ currentVersion: 1, openLinks: 0, closedLinks: 0 })];
    const issue = (n: number): void => {
      mocks.createProposalShareToken.mockImplementationOnce(() => Promise.resolve({
        token: `t${String(n)}`, shareUrl: `/proposal-share/t${String(n)}`, tokenPrefix: "t",
        proposal: change("p1", { status: "sent", sentAt: NOW, sentVersion: 1, linkOpen: true, openLinks: 1 }),
      }));
    };
    mocks.closeProposalLinks.mockImplementation(() => Promise.resolve(shut()));
    render(<ProposalsDesk />);
    const panel = await open();
    issue(1);
    fireEvent.click(panel.getByTestId("send-open"));
    fireEvent.click(panel.getByTestId("send-button"));
    expect(words(await panel.findByTestId("share-link"))).toContain("/proposal-share/t1");
    press(await ask(panel));
    await panel.findByTestId("links-closed");
    expect(panel.queryByTestId("share-link")).toBeNull();
    issue(2);
    fireEvent.click(panel.getByTestId("send-open"));
    fireEvent.click(panel.getByTestId("send-button"));
    expect(words(await panel.findByTestId("share-link"))).toContain("/proposal-share/t2");
    expect(panel.queryByTestId("links-closed")).toBeNull();
    // A colleague closes that one, and sends one of their own.
    change("p1", { openLinks: 1, closedLinks: 2 });
    comeBack();
    await waitFor(() => { expect(panel.queryByTestId("share-link")).toBeNull(); });
    expect(words(panel.getByTestId("share-link-unavailable"))).toBe(
      "It is with the client. Their link cannot be shown again here; issue a new one if they need it. Links made since the others were closed keep working.");
  });

  it("says a refusal in its question, and that nothing was done", async () => {
    existing = [out()];
    mocks.closeProposalLinks.mockRejectedValueOnce(new ApiError(409, "Someone else changed this at the same moment. Please try again.", "RETRY")).mockImplementation(() => Promise.resolve(shut()));
    render(<ProposalsDesk />);
    const panel = await open();
    const question = await ask(panel);
    press(question);
    expect(words(await question.findByRole("alert"))).toBe("That did not go through. The links are as they were.");
    press(question);
    expect(words(await panel.findByTestId("links-closed"))).toBe(CLOSED);
  });

  it("is done when its answer is lost and no link opens any more", async () => {
    existing = [out()];
    mocks.closeProposalLinks.mockImplementation(() => { shut(); return Promise.reject(lost()); });
    render(<ProposalsDesk />);
    const panel = await open();
    press(await ask(panel));
    expect(words(await panel.findByTestId("links-closed"))).toBe(CLOSED);
    expect(panel.queryByRole("alert")).toBeNull();
  });

  it("says that nobody can tell when its answer is lost, with what the proposal says when it can be read", async () => {
    existing = [out()];
    mocks.closeProposalLinks.mockRejectedValue(lost());
    render(<ProposalsDesk />);
    const panel = await open();
    const question = await ask(panel);
    press(question);
    expect(words(await question.findByRole("alert"))).toBe(
      "We could not confirm whether that went through. The proposal, read again just now, still has a link that opens, so you can press it again.");
    mocks.getDeskProposal.mockRejectedValue(lost());
    const unread = "We could not confirm whether the links were closed, and the proposal could not be read again. Press it again once you are connected: closing them twice does no harm.";
    press(question);
    await waitFor(() => { expect(words(question.getByRole("alert"))).toBe(unread); });
    // Signed out meanwhile: a refusal now says nothing of the press before it.
    mocks.closeProposalLinks.mockRejectedValue(new ApiError(401, "Unauthorized", "UNAUTHORIZED"));
    press(question);
    await waitFor(() => { expect(mocks.closeProposalLinks).toHaveBeenCalledTimes(3); });
    await waitFor(() => { expect(words(question.getByRole("alert"))).toBe(unread); });
    // Put away, it still says so, where its button is.
    fireEvent.click(question.getByRole("button", { name: "Not yet" }));
    expect(words(panel.getByTestId("links-failed"))).toBe(unread);
  });

  it("puts its question away when a colleague has closed them meanwhile", async () => {
    existing = [out()];
    render(<ProposalsDesk />);
    const panel = await open();
    await ask(panel);
    change("p1", { openLinks: 0, closedLinks: 2 });
    comeBack();
    const line = await panel.findByTestId("links-closed");
    await waitFor(() => { expect(document.activeElement).toBe(line); });
    expect(screen.queryByRole("dialog")).toBeNull();
    change("p1", { openLinks: 1 });
    vi.spyOn(performance, "now").mockReturnValue(performance.now() + 5000);
    comeBack();
    await waitFor(() => { expect(panel.queryByTestId("links-closed")).toBeNull(); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says that Venviewer is being updated where the API cannot do it yet, and that a proposal is gone where it is", async () => {
    existing = [out()];
    mocks.closeProposalLinks.mockRejectedValueOnce(new ApiError(404, "Route POST /proposals/p1/close-links not found.", "NOT_FOUND"))
      .mockRejectedValueOnce(new ApiError(404, "Proposal not found", "PROPOSAL_NOT_FOUND"));
    render(<ProposalsDesk />);
    const question = await ask(await open());
    press(question);
    expect(words(await question.findByRole("alert"))).toBe("The links cannot be closed just yet, because Venviewer is being updated. They are as they were. Try again in a few minutes.");
    press(question);
    await waitFor(() => { expect(words(question.getByRole("alert"))).toBe("This proposal is not there any more, so no link opens it."); });
  });

  it("says what became of it where the person has gone, by the proposal's name", async () => {
    existing = [out()];
    const answer = deferred<Row>();
    mocks.closeProposalLinks.mockReturnValue(answer.promise);
    const view = render(<ProposalsDesk proposalId="p1" />);
    const panel = within(await screen.findByRole("region", { name: "Autumn gala" }));
    await panel.findByTestId("close-links-open");
    press(await ask(panel));
    view.rerender(<ProposalsDesk proposalId={null} />);
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    await act(async () => { answer.reject(new ApiError(403, "Insufficient permissions", "FORBIDDEN")); await Promise.resolve(); });
    expect(await screen.findByText("The links to “Autumn gala” were not closed. Open it to see why.")).toBeDefined();
  });

  it("does not say of links that were closed that they keep working, when a further one is lost", async () => {
    existing = [out({ openLinks: 0, closedLinks: 1 })];
    mocks.createProposalShareToken.mockRejectedValue(lost());
    render(<ProposalsDesk />);
    const panel = await open();
    fireEvent.click(panel.getByTestId("send-open"));
    fireEvent.click(panel.getByTestId("send-button"));
    expect(words(await panel.findByRole("alert"))).toBe("The new link did not come back, so it cannot be shown. Issue another to send to the client.");
  });
});

describe("the client's link once made", () => {
  const make = async (): Promise<Panel> => {
    mocks.createProposalShareToken.mockImplementation(() => Promise.resolve({
      token: "client-token", shareUrl: "/proposal-share/client-token", tokenPrefix: "client-t",
      proposal: change("p1", { status: "sent", sentAt: NOW, sentVersion: 1, linkOpen: true }),
    }));
    const panel = await open();
    fireEvent.click(panel.getByTestId("send-open"));
    fireEvent.click(panel.getByRole("button", { name: "Make the link" }));
    await panel.findByTestId("share-link");
    return panel;
  };

  it("is still there to copy after another proposal was opened, and after the desk was left and opened again", async () => {
    existing = [proposal({ currentVersion: 1 }), proposal({ id: "p2", title: "Winter dinner" })];
    const view = render(<ProposalsDesk />);
    await make();
    expect((await open("p2", "Winter dinner")).queryByTestId("share-link")).toBeNull();
    expect(words(await (await open()).findByTestId("share-link"))).toContain("/proposal-share/client-token");
    view.unmount();
    render(<ProposalsDesk />);
    expect(words(await (await open()).findByTestId("share-link"))).toContain("/proposal-share/client-token");
  });

  it("is never shown to the next person at this screen", async () => {
    existing = [proposal({ currentVersion: 1 })];
    const view = render(<ProposalsDesk />);
    await make();
    view.unmount();
    authState.user = { ...authState.user, id: "u2" };
    render(<ProposalsDesk />);
    const panel = await open();
    expect(panel.queryByTestId("share-link")).toBeNull();
    expect(panel.getByTestId("share-link-unavailable")).toBeDefined();
  });

  it("is not offered to copy once it no longer opens", async () => {
    existing = [proposal({ currentVersion: 1 })];
    mocks.transitionProposal.mockImplementation(() => Promise.resolve(change("p1", { status: "withdrawn", linkOpen: false })));
    render(<ProposalsDesk />);
    const panel = await make();
    withdraw(panel);
    expect(words(await panel.findByTestId("share-link-gone"))).toBe("The client's link no longer opens.");
    expect(panel.queryByTestId("share-link")).toBeNull();
    expect(panel.queryByRole("button", { name: "Copy the link" })).toBeNull();
  });
});

describe("what the booker is told before a send", () => {
  it("says that words not yet saved do not go with the link, and nothing of the kind once they are gone", async () => {
    existing = [proposal({ currentVersion: 1 })];
    render(<ProposalsDesk />);
    const panel = await open();
    const message = await panel.findByTestId<HTMLTextAreaElement>("composer-message");
    fireEvent.click(panel.getByTestId("send-open"));
    expect(panel.queryByTestId("send-unsaved")).toBeNull();
    fireEvent.change(message, { target: { value: "A later finish, as asked." } });
    expect(words(await panel.findByTestId("send-unsaved"))).toBe(
      "What you are writing below is not saved, so it does not go with this link. To send it, save it as version 2 first.");
    fireEvent.change(message, { target: { value: "" } });
    await waitFor(() => { expect(panel.queryByTestId("send-unsaved")).toBeNull(); });
  });

  it("says when the version going out is the one they asked to have changed", async () => {
    existing = [proposal({ status: "changes_requested", currentVersion: 2, sentVersion: 2, sentAt: NOW, linkOpen: true })];
    render(<ProposalsDesk />);
    const panel = await open();
    fireEvent.click(panel.getByTestId("send-open"));
    expect(words(panel.getByTestId("send-consequence"))).toBe(
      "No version has been saved since the one they asked you to change, so they will see version 2 again. "
      + "Making the link marks the proposal Sent. Nothing is emailed; you send the link.");
  });
});

describe("two proposals at once", () => {
  const two = (): void => { existing = [sent(), proposal({ id: "p2", title: "Winter dinner", currentVersion: 1 })]; };

  it("does not hold one while the other is still answering", async () => {
    two();
    const slow = deferred<Row>();
    mocks.transitionProposal.mockReturnValue(slow.promise);
    mocks.postProposalComment.mockResolvedValue({ id: "c1", kind: "comment", authorType: "staff", authorName: "Venue team", body: "x", isClientVisible: true, createdAt: NOW });
    render(<ProposalsDesk />);
    withdraw(await open());
    const other = await open("p2", "Winter dinner");
    fireEvent.change(other.getByTestId("reply-input"), { target: { value: "The date is held until Friday." } });
    fireEvent.click(other.getByTestId("reply-submit"));
    await waitFor(() => { expect(mocks.postProposalComment).toHaveBeenCalledWith("p2", "The date is held until Friday."); });
    await act(async () => { slow.resolve(change("p1", { status: "withdrawn", linkOpen: false })); await slow.promise; });
    expect(await chip(await open(), "Withdrawn")).toBeDefined();
  });

  it("says a failure on the one left behind where the person now is, by name, with the way back to it", async () => {
    two();
    const slow = deferred<Row>();
    mocks.transitionProposal.mockReturnValue(slow.promise);
    render(<ProposalsDesk />);
    withdraw(await open());
    const other = await open("p2", "Winter dinner");
    await act(async () => { slow.reject(new ApiError(403, "Insufficient permissions", "FORBIDDEN")); await slow.promise.catch(() => undefined); });
    const notice = within(screen.getByTestId("failed-elsewhere"));
    expect(screen.getByTestId("failed-elsewhere").getAttribute("role")).toBe("alert");
    expect(notice.getByText(/“Autumn gala” did not go through/u)).toBeDefined();
    // Nothing of it is said of the proposal that is open.
    expect(other.queryByRole("alert")).toBeNull();
    fireEvent.click(notice.getByRole("button", { name: "Open it" }));
    const heading = await screen.findByRole("heading", { level: 2, name: "Autumn gala" });
    const back = heading.closest("section");
    if (back === null) throw new Error("No panel");
    expect(words(await within(back).findByRole("alert"))).toBe("That did not go through. The proposal is as it was.");
    expect(screen.queryByText(/“Autumn gala” did not go through/u)).toBeNull();
  });

  it("lets the notice be put away", async () => {
    two();
    const slow = deferred<Row>();
    mocks.transitionProposal.mockReturnValue(slow.promise);
    render(<ProposalsDesk />);
    withdraw(await open());
    await open("p2", "Winter dinner");
    await act(async () => { slow.reject(new ApiError(403, "Insufficient permissions", "FORBIDDEN")); await slow.promise.catch(() => undefined); });
    // Pressed as a person does: the button has the focus when it goes.
    const close = within(screen.getByTestId("failed-elsewhere")).getByRole("button", { name: "Close" });
    close.focus();
    expect(document.activeElement).toBe(close);
    fireEvent.click(close);
    expect(screen.queryByText(/“Autumn gala” did not go through/u)).toBeNull();
    // Its button has gone with it: the focus goes to the proposal that is open.
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Winter dinner" }));
  });
});

describe("a proposal, or the desk, left before a step has its answer", () => {
  const refused = (): ApiError => new ApiError(403, "Insufficient permissions", "FORBIDDEN");
  const fail = (slow: { readonly promise: Promise<Row>; readonly reject: (reason: unknown) => void }): Promise<void> =>
    act(async () => { slow.reject(refused()); await slow.promise.catch(() => undefined); });
  const rename = async (panel: Panel, name: string): Promise<void> => {
    fireEvent.click(panel.getByTestId("rename-open"));
    fireEvent.change(await panel.findByTestId("rename-input"), { target: { value: name } });
    fireEvent.click(panel.getByTestId("rename-save"));
  };
  const answer = async (panel: Panel): Promise<void> => {
    fireEvent.click(panel.getByTestId("answer-open"));
    const form = within(await panel.findByTestId("answer-form"));
    fireEvent.click(form.getByLabelText("They accept it"));
    fireEvent.click(form.getByLabelText("By phone"));
    fireEvent.change(form.getByTestId("answer-note"), { target: { value: "Rang on Friday morning." } });
    fireEvent.click(form.getByTestId("answer-save"));
  };
  const notices = (): readonly unknown[] => useToastStore.getState().toasts.map(({ message, type, stays }) => ({ message, type, stays: stays === true }));

  beforeEach(() => { noticesBelongTo("u1"); });
  afterEach(() => { noticesBelongTo(null); });

  it("shows a name still being saved, and keeps it as typed when it is then refused", async () => {
    existing = [proposal(), proposal({ id: "p2", title: "Winter dinner" })];
    const slow = deferred<Row>();
    mocks.updateProposalTitle.mockReturnValue(slow.promise);
    render(<ProposalsDesk />);
    await rename(await open(), "Spring gala");
    await open("p2", "Winter dinner");
    const back = await open();
    expect(back.getByTestId<HTMLInputElement>("rename-input").value).toBe("Spring gala");
    expect(words(back.getByTestId("rename-save"))).toBe("Saving the name…");
    // A press on Rename does not take the words away while they are being saved.
    fireEvent.click(back.getByTestId("rename-open"));
    await fail(slow);
    expect(words(back.getByTestId("rename-error"))).toBe("The name did not change. What you typed is still here.");
    expect(back.getByTestId<HTMLInputElement>("rename-input").value).toBe("Spring gala");
    // The focus stays with the person, who did not open the form this time.
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Autumn gala" }));
    // Let go of with the form, the words are no longer said to be here.
    fireEvent.click(back.getByRole("button", { name: "Keep it as it is" }));
    expect(back.queryByTestId("rename-error")).toBeNull();
  });

  it("puts the name's form away once the name it was opened again over has changed", async () => {
    existing = [proposal(), proposal({ id: "p2", title: "Winter dinner" })];
    const slow = deferred<Row>();
    mocks.updateProposalTitle.mockReturnValue(slow.promise);
    render(<ProposalsDesk />);
    await rename(await open(), "Spring gala");
    await open("p2", "Winter dinner");
    const back = await open();
    expect(back.getByTestId("rename-form")).toBeDefined();
    await act(async () => { slow.resolve(change("p1", { title: "Spring gala" })); await slow.promise; });
    expect(await screen.findByRole("heading", { level: 2, name: "Spring gala" })).toBeDefined();
    expect(back.queryByTestId("rename-form")).toBeNull();
  });

  it("shows an answer still being recorded, and keeps it with its note when it is then refused", async () => {
    existing = [sent(), proposal({ id: "p2", title: "Winter dinner" })];
    const slow = deferred<Row>();
    mocks.recordProposalAcceptance.mockReturnValue(slow.promise);
    render(<ProposalsDesk />);
    await answer(await open());
    await open("p2", "Winter dinner");
    const back = await open();
    expect(words(back.getByTestId("answer-save"))).toBe("Recording…");
    await fail(slow);
    expect(words(await back.findByRole("alert"))).toBe("That did not go through. The proposal is as it was.");
    expect(back.getByTestId<HTMLTextAreaElement>("answer-note").value).toBe("Rang on Friday morning.");
    expect(back.getByLabelText<HTMLInputElement>("They accept it").checked).toBe(true);
    // What the button says it writes down is what was typed, ready to press again.
    expect(back.getByLabelText<HTMLInputElement>("By phone").checked).toBe(true);
    expect(words(back.getByTestId("answer-save"))).toBe("Record that Elaine Crawford accepted version 2 by phone on 2 October");
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Autumn gala" })); });
  });

  it("puts the question away once the step it was opened again over is made", async () => {
    existing = [proposal({ status: "changes_requested", currentVersion: 1, sentVersion: 1 }), proposal({ id: "p2", title: "Winter dinner" })];
    const slow = deferred<Row>();
    mocks.createProposalShareToken.mockReturnValue(slow.promise);
    render(<ProposalsDesk />);
    const panel = await open();
    fireEvent.click(panel.getByTestId("send-open"));
    fireEvent.click(panel.getByTestId("send-button"));
    await open("p2", "Winter dinner");
    const back = await open();
    expect(words(back.getByTestId("send-button"))).toBe("Making the link…");
    await act(async () => {
      slow.resolve({ shareUrl: "/p/abc", proposal: change("p1", { status: "sent", sentVersion: 1, linkOpen: true }) });
      await slow.promise;
    });
    expect(words(await back.findByTestId("share-link"))).toContain("/p/abc");
    expect(back.queryByTestId("send-button")).toBeNull();
  });

  it("says it wherever the person has gone in the dashboard, until they put it away, and in its place when the desk is opened again", async () => {
    existing = [sent()];
    const slow = deferred<Row>();
    mocks.recordProposalAcceptance.mockReturnValue(slow.promise);
    const view = render(<ProposalsDesk />);
    await answer(await open());
    view.unmount();
    await fail(slow);
    expect(notices()).toEqual([{ message: "The last step on “Autumn gala” did not go through. Open it to see why.", type: "error", stays: true }]);
    render(<ProposalsDesk />);
    const again = await open();
    expect(words(await again.findByRole("alert"))).toBe("That did not go through. The proposal is as it was.");
    expect(again.getByTestId<HTMLTextAreaElement>("answer-note").value).toBe("Rang on Friday morning.");
  });

  // Opened by its address the desk moves the focus nowhere, and what was kept does not take it either.
  it.each([
    { what: "a name", mock: mocks.updateProposalTitle, leave: async (panel: Panel) => { await rename(panel, "Spring gala"); }, kept: "rename-input", value: "Spring gala" },
    { what: "an answer", mock: mocks.recordProposalAcceptance, leave: answer, kept: "answer-note", value: "Rang on Friday morning." },
  ])("leaves the keyboard where it is when the desk is opened at that proposal with $what kept for it", async ({ what, mock, leave, kept, value }) => {
    existing = [what === "a name" ? proposal() : sent()];
    const slow = deferred<Row>();
    mock.mockReturnValue(slow.promise);
    const view = render(<ProposalsDesk />);
    await leave(await open());
    view.unmount();
    await fail(slow);
    render(<ProposalsDesk proposalId="p1" />);
    expect((await screen.findByTestId<HTMLInputElement>(kept)).value).toBe(value);
    await act(async () => { await Promise.resolve(); });
    expect(document.activeElement).toBe(document.body);
  });

  it("offers no second press when the desk is opened again meanwhile, and shows what the first one did", async () => {
    existing = [sent()];
    const slow = deferred<Row>();
    mocks.recordProposalAcceptance.mockReturnValue(slow.promise);
    const view = render(<ProposalsDesk />);
    await answer(await open());
    view.unmount();
    render(<ProposalsDesk />);
    const again = await open();
    expect(again.getByTestId<HTMLButtonElement>("answer-save").disabled).toBe(true);
    expect(again.getByTestId<HTMLButtonElement>("withdraw-button").disabled).toBe(true);
    await act(async () => { slow.resolve(change("p1", { status: "accepted" })); await slow.promise; });
    expect(await chip(again, "Accepted")).toBeDefined();
    expect(mocks.recordProposalAcceptance).toHaveBeenCalledTimes(1);
    expect(notices()).toEqual([]);
  });

  it("says it in its place alone when the desk opened again has that proposal open", async () => {
    existing = [sent()];
    const slow = deferred<Row>();
    mocks.transitionProposal.mockReturnValue(slow.promise);
    const view = render(<ProposalsDesk />);
    withdraw(await open());
    view.unmount();
    render(<ProposalsDesk />);
    const again = await open();
    await fail(slow);
    expect(words(await again.findByRole("alert"))).toBe("That did not go through. The proposal is as it was.");
    expect(again.getByTestId<HTMLButtonElement>("withdraw-confirm-button").disabled).toBe(false);
    expect(notices()).toEqual([]);
  });

  it("is not said to the next person at this screen", async () => {
    existing = [sent()];
    const slow = deferred<Row>();
    mocks.transitionProposal.mockReturnValue(slow.promise);
    const view = render(<ProposalsDesk />);
    withdraw(await open());
    view.unmount();
    noticesBelongTo("u2");
    authState.user = { ...authState.user, id: "u2" };
    await fail(slow);
    expect(notices()).toEqual([]);
    render(<ProposalsDesk />);
    expect((await open()).queryByRole("alert")).toBeNull();
  });
});

describe("an answer the client gave away from their link", () => {
  const record = async (panel: Panel, label: string, note?: string): Promise<void> => {
    fireEvent.click(panel.getByTestId("answer-open"));
    const form = within(await panel.findByTestId("answer-form"));
    fireEvent.click(form.getByLabelText(label));
    if (note !== undefined) fireEvent.change(form.getByTestId("answer-note"), { target: { value: note } });
    fireEvent.click(form.getByTestId("answer-save"));
  };

  it("is recorded against the version they were sent, with who accepted it, how and when, after saying what it does", async () => {
    existing = [sent({ currentVersion: 3, sentVersion: 2, opportunityId: "deal-1" })];
    mocks.recordProposalAcceptance.mockImplementation(() => Promise.resolve(change("p1", { status: "accepted" })));
    render(<ProposalsDesk />);
    const panel = await open();
    fireEvent.click(panel.getByTestId("answer-open"));
    const form = within(await panel.findByTestId("answer-form"));
    expect(form.getByText("What did Elaine Crawford say to version 2?")).toBeDefined();
    // Nothing is chosen for the person, and nothing recorded until it is.
    expect(form.getByTestId<HTMLButtonElement>("answer-save").disabled).toBe(true);
    fireEvent.click(form.getByLabelText("They accept it"));
    expect(words(form.getByTestId("answer-consequence"))).toBe(
      "Version 2 is marked accepted, and their link says that the venue recorded it, with this name, way and day. Its deal, if still open, is marked won. "
      + "The contract is prepared from the venue's own terms, or here by you while it keeps none, and you can ask for the deposit. It cannot be taken back here.");
    // The name and the day are filled in; how they told the venue is not guessed.
    expect(form.getByTestId<HTMLInputElement>("acceptance-name").value).toBe("Elaine Crawford");
    expect(form.getByTestId<HTMLInputElement>("acceptance-day").value).toBe("2026-10-02");
    fireEvent.click(form.getByLabelText("By phone"));
    expect(words(form.getByTestId("answer-save"))).toBe("Record that Elaine Crawford accepted version 2 by phone on 2 October");
    fireEvent.change(form.getByTestId("acceptance-name"), { target: { value: " Fergus Crawford " } });
    fireEvent.change(form.getByTestId("acceptance-day"), { target: { value: "2026-10-01" } });
    fireEvent.change(form.getByTestId("answer-note"), { target: { value: "  Rang on Friday morning.  " } });
    expect(words(form.getByTestId("answer-save"))).toBe("Record that Fergus Crawford accepted version 2 by phone on 1 October");
    expect(mocks.recordProposalAcceptance).not.toHaveBeenCalled();
    fireEvent.click(form.getByTestId("answer-save"));
    await waitFor(() => {
      expect(mocks.recordProposalAcceptance).toHaveBeenCalledWith("p1", {
        version: 2, clientRecordId: null, acceptedBy: "Fergus Crawford", how: "phone", acceptedOn: "2026-10-01", note: "Rang on Friday morning.",
      });
    });
    // Never by the step that would leave out who said it.
    expect(mocks.transitionProposal).not.toHaveBeenCalled();
    expect(await chip(panel, "Accepted")).toBeDefined();
    expect(screen.getByText("The proposal is marked accepted.")).toBeDefined();
    // The question goes with its button; the focus goes to the proposal's name.
    expect(panel.queryByTestId("answer-form")).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Autumn gala" })); });
  });

  it("opens on the yes itself when that is what is pressed, and either button puts its own question away", async () => {
    existing = [sent()];
    render(<ProposalsDesk />);
    const panel = await open();
    const opener = panel.getByTestId("accept-open");
    fireEvent.click(opener);
    expect(panel.getByLabelText<HTMLInputElement>("They accept it").checked).toBe(true);
    expect(opener.getAttribute("aria-expanded")).toBe("true");
    expect(panel.getByTestId("answer-open").getAttribute("aria-expanded")).toBe("false");
    // The other button asks which answer it was.
    fireEvent.click(panel.getByTestId("answer-open"));
    expect(panel.getByLabelText<HTMLInputElement>("They accept it").checked).toBe(false);
    expect(panel.getByTestId<HTMLButtonElement>("answer-save").disabled).toBe(true);
    fireEvent.click(opener);
    fireEvent.keyDown(panel.getByTestId("answer-form"), { key: "Escape" });
    expect(panel.queryByTestId("answer-form")).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(opener); });
  });

  it("is not sent without a name, a way or a day that has come, and says which at its field", async () => {
    existing = [sent()];
    render(<ProposalsDesk />);
    const panel = await open();
    fireEvent.click(panel.getByTestId("accept-open"));
    fireEvent.click(panel.getByTestId("answer-save"));
    expect(words(panel.getByTestId("acceptance-fault"))).toBe("Choose how they told you.");
    fireEvent.click(panel.getByLabelText("In person"));
    expect(panel.queryByTestId("acceptance-fault")).toBeNull();
    const name = panel.getByTestId<HTMLInputElement>("acceptance-name");
    fireEvent.change(name, { target: { value: "  " } });
    fireEvent.click(panel.getByTestId("answer-save"));
    expect(words(panel.getByTestId("acceptance-fault"))).toBe("Write the name of whoever accepted it.");
    expect(document.activeElement).toBe(name);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(name, { target: { value: "Elaine Crawford" } });
    fireEvent.change(panel.getByTestId("acceptance-day"), { target: { value: "2026-10-03" } });
    fireEvent.click(panel.getByTestId("answer-save"));
    expect(words(panel.getByTestId("acceptance-fault"))).toBe("That day is still to come. Choose the day they accepted.");
    expect(mocks.recordProposalAcceptance).not.toHaveBeenCalled();
  });

  it("opens with nobody's name for somebody filed under their number, who is listed under it, and takes no number for one", async () => {
    existing = [sent({ clientName: null, clientFiledUnder: "07700 900123" })];
    render(<ProposalsDesk />);
    const panel = await open();
    // The row and the facts say whom to find; no question calls them by it.
    expect(words(screen.getByTestId("proposal-row-p1"))).toContain("07700 900123");
    expect(panel.getByText("07700 900123")).toBeDefined();
    fireEvent.click(panel.getByTestId("accept-open"));
    expect(panel.getByText("What did the client say to version 2?")).toBeDefined();
    const name = panel.getByTestId<HTMLInputElement>("acceptance-name");
    expect(name.value).toBe("");
    fireEvent.click(panel.getByLabelText("By phone"));
    expect(words(panel.getByTestId("answer-save"))).toBe("Record that the client accepted version 2 by phone on 2 October");
    for (const written of ["", "07700 900123"]) {
      fireEvent.change(name, { target: { value: written } });
      fireEvent.click(panel.getByTestId("answer-save"));
      expect(words(panel.getByTestId("acceptance-fault"))).toBe("Write the name of whoever accepted it.");
      expect(document.activeElement).toBe(name);
    }
    expect(mocks.recordProposalAcceptance).not.toHaveBeenCalled();
  });

  describe("about the client it was opened on", () => {
    const ELAINE = { clientName: "Elaine Crawford", clientRecordId: "0b9c5a3e-6f1d-4c8a-9b1e-2d7f4a6c8e10" };
    const BO = { clientName: "Bo Li", clientRecordId: "1c8d6b4f-7a2e-4d9b-8c2f-3e8a5b7d9f21" };
    const NOBODY = { clientName: null, clientRecordId: null };
    /** The form with another name typed over the client's, and the way chosen. */
    const typed = async (): Promise<Panel> => {
      existing = [sent(ELAINE)];
      render(<ProposalsDesk />);
      const panel = await open();
      fireEvent.click(panel.getByTestId("accept-open"));
      fireEvent.change(panel.getByTestId("acceptance-name"), { target: { value: "Fergus Crawford" } });
      fireEvent.click(panel.getByLabelText("By phone"));
      return panel;
    };

    it.each([{ who: "another", now: BO, asks: "What did Bo Li say to version 2?", name: "Bo Li" }, { who: "nobody", now: NOBODY, asks: "What did the client say to version 2?", name: "" }])(
      "is refused in words once the proposal is for $who, and starts from who it is for now", async ({ now, asks, name }) => {
        mocks.recordProposalAcceptance.mockImplementationOnce(() => { change("p1", now); return Promise.reject(new ApiError(409, "Changed", "PROPOSAL_CLIENT_CHANGED")); });
        const panel = await typed();
        fireEvent.click(panel.getByTestId("answer-save"));
        expect(words(await panel.findByRole("alert"))).toBe("Who this proposal is for has changed since this was opened, so nothing was recorded. Look at it again.");
        expect(mocks.recordProposalAcceptance.mock.calls[0]?.[1]).toMatchObject({ clientRecordId: ELAINE.clientRecordId, acceptedBy: "Fergus Crawford" });
        expect(await panel.findByText(asks)).toBeDefined();
        expect(panel.getByTestId<HTMLInputElement>("acceptance-name").value).toBe(name);
        expect(panel.getByLabelText<HTMLInputElement>("By phone").checked).toBe(false);
        // Said once.
        expect(panel.queryByTestId("acceptance-client-changed")).toBeNull();
        fireEvent.change(panel.getByTestId("acceptance-name"), { target: { value: "Bo Li" } });
        fireEvent.click(panel.getByLabelText("By phone"));
        mocks.recordProposalAcceptance.mockImplementationOnce(() => Promise.resolve(change("p1", { status: "accepted" })));
        fireEvent.click(panel.getByTestId("answer-save"));
        expect(await chip(panel, "Accepted")).toBeDefined();
        expect(mocks.recordProposalAcceptance.mock.calls[1]?.[1]).toMatchObject({ clientRecordId: now.clientRecordId, acceptedBy: "Bo Li" });
      });

    it("says so where that is seen before the press, and fills in nothing from the earlier reading", async () => {
      const panel = await typed();
      change("p1", BO);
      comeBack();
      expect(words(await panel.findByTestId("acceptance-client-changed"))).toBe("Who this proposal is for has changed since this was opened. Look at it again.");
      expect(panel.getByTestId<HTMLInputElement>("acceptance-name").value).toBe("Bo Li");
      expect(panel.getByLabelText<HTMLInputElement>("By phone").checked).toBe(false);
      fireEvent.click(panel.getByLabelText("By phone"));
      expect(panel.queryByTestId("acceptance-client-changed")).toBeNull();
    });

    it("keeps what was typed where the proposal could not be read again, to be refused again and not recorded", async () => {
      const panel = await typed();
      mocks.recordProposalAcceptance.mockRejectedValue(new ApiError(409, "Changed", "PROPOSAL_CLIENT_CHANGED"));
      mocks.getDeskProposal.mockRejectedValue(lost());
      fireEvent.click(panel.getByTestId("answer-save"));
      expect(words(await panel.findByRole("alert"))).toBe("Who this proposal is for has changed since this was opened, so nothing was recorded. Look at it again.");
      expect(panel.getByTestId<HTMLInputElement>("acceptance-name").value).toBe("Fergus Crawford");
      await waitFor(() => { expect(panel.getByTestId<HTMLButtonElement>("answer-save").disabled).toBe(false); });
      fireEvent.click(panel.getByTestId("answer-save"));
      await waitFor(() => { expect(mocks.recordProposalAcceptance).toHaveBeenCalledTimes(2); });
      expect(mocks.recordProposalAcceptance.mock.calls[1]?.[1]).toMatchObject({ clientRecordId: ELAINE.clientRecordId });
    });
  });

  const accept = async (panel: Panel): Promise<void> => {
    fireEvent.click(panel.getByTestId("accept-open"));
    fireEvent.click(await panel.findByLabelText("By phone"));
    fireEvent.click(panel.getByTestId("answer-save"));
  };

  it("is asked for again when its answer was lost, and is this person's own when the server says so", async () => {
    existing = [sent()];
    mocks.recordProposalAcceptance
      .mockImplementationOnce(() => { change("p1", { status: "accepted" }); return Promise.reject(lost()); })
      .mockImplementationOnce(() => Promise.resolve(existing[0]));
    render(<ProposalsDesk />);
    const panel = await open();
    await accept(panel);
    expect(await screen.findByText("The proposal is marked accepted.")).toBeDefined();
    expect(panel.queryByRole("alert")).toBeNull();
    expect(mocks.recordProposalAcceptance).toHaveBeenCalledTimes(2);
    expect(mocks.recordProposalAcceptance.mock.calls[1]).toEqual(mocks.recordProposalAcceptance.mock.calls[0]);
  });

  it("is never said to be recorded when the client had accepted on their link in the same moment", async () => {
    existing = [sent()];
    mocks.recordProposalAcceptance
      .mockImplementationOnce(() => { change("p1", { status: "accepted" }); return Promise.reject(lost()); })
      .mockRejectedValueOnce(new ApiError(409, "The proposal has changed", "PROPOSAL_STATUS_CHANGED"));
    render(<ProposalsDesk />);
    const panel = await open();
    await accept(panel);
    expect(words(await panel.findByRole("alert"))).toBe("It changed before that arrived, so nothing was done. It now shows where it stands.");
    expect(screen.queryByText("The proposal is marked accepted.")).toBeNull();
    expect(await chip(panel, "Accepted")).toBeDefined();
  });

  it.each([
    { why: "an API that has no such step", error: NO_SUCH_ROUTE },
    { why: "a proposal gone since", error: new ApiError(404, "Proposal not found", "PROPOSAL_NOT_FOUND") },
  ])("claims neither when its answer was lost and it is asked for again of $why", async ({ error }) => {
    existing = [sent()];
    mocks.recordProposalAcceptance
      .mockImplementationOnce(() => { change("p1", { status: "accepted" }); return Promise.reject(lost()); })
      .mockRejectedValueOnce(error);
    render(<ProposalsDesk />);
    const panel = await open();
    await accept(panel);
    expect(words(await panel.findByRole("alert"))).toBe(
      "We could not confirm whether that went through. The proposal has moved since, and now shows where it stands.");
    expect(await chip(panel, "Accepted")).toBeDefined();
  });

  it("is not pressed twice for the person when it was lost and the proposal has not moved", async () => {
    existing = [sent()];
    mocks.recordProposalAcceptance.mockRejectedValue(lost());
    render(<ProposalsDesk />);
    const panel = await open();
    await accept(panel);
    expect(words(await panel.findByRole("alert"))).toBe(
      "We could not confirm whether that went through. The proposal, read again just now, has not moved, so you can press it again.");
    expect(mocks.recordProposalAcceptance).toHaveBeenCalledTimes(1);
    expect(panel.getByLabelText<HTMLInputElement>("By phone").checked).toBe(true);
  });

  it.each([
    { why: "an API that cannot write one down yet", error: NO_SUCH_ROUTE,
      said: "It cannot be recorded just yet, because Venviewer is being updated. Nothing was recorded, and what you wrote is still here. Try again in a few minutes." },
    { why: "a day the server knows is still to come", error: new ApiError(422, "That day is still to come. Nothing was recorded.", "ACCEPTED_ON_AHEAD"),
      said: "That day is still to come. Nothing was recorded." },
    { why: "a proposal that is gone", error: new ApiError(404, "Proposal not found", "PROPOSAL_NOT_FOUND"),
      said: "This proposal is not there any more, so nothing was recorded. What you wrote is still here to copy." },
  ])("is refused in words by $why, never marked without its name", async ({ error, said }) => {
    existing = [sent()];
    mocks.recordProposalAcceptance.mockRejectedValue(error);
    render(<ProposalsDesk />);
    const panel = await open();
    await accept(panel);
    expect(words(await panel.findByRole("alert"))).toBe(said);
    expect(mocks.recordProposalAcceptance).toHaveBeenCalledTimes(1);
    expect(mocks.transitionProposal).not.toHaveBeenCalled();
    expect(await chip(panel, "With the client")).toBeDefined();
  });

  it("asks again, with the name kept, when another version has gone to them since", async () => {
    existing = [sent()];
    mocks.recordProposalAcceptance.mockImplementation(() => {
      change("p1", { currentVersion: 3, sentVersion: 3 });
      return Promise.reject(new ApiError(409, "Another version has been sent since", "PROPOSAL_VERSION_CHANGED"));
    });
    render(<ProposalsDesk />);
    const panel = await open();
    fireEvent.click(panel.getByTestId("accept-open"));
    fireEvent.change(panel.getByTestId("acceptance-name"), { target: { value: "Fergus Crawford" } });
    fireEvent.click(panel.getByLabelText("On paper"));
    fireEvent.click(panel.getByTestId("answer-save"));
    expect(await panel.findByText("What did Elaine Crawford say to version 3?")).toBeDefined();
    expect(panel.getByLabelText<HTMLInputElement>("They accept it").checked).toBe(false);
    fireEvent.click(panel.getByLabelText("They accept it"));
    expect(panel.getByTestId<HTMLInputElement>("acceptance-name").value).toBe("Fergus Crawford");
    expect(panel.getByLabelText<HTMLInputElement>("On paper").checked).toBe(false);
  });

  it("opens the composer again when they want changes", async () => {
    existing = [sent()];
    mocks.transitionProposal.mockImplementation(() => Promise.resolve(change("p1", { status: "changes_requested" })));
    render(<ProposalsDesk />);
    const panel = await open();
    await record(panel, "They want changes");
    await waitFor(() => { expect(mocks.transitionProposal).toHaveBeenCalledWith("p1", "changes_requested", { version: 2 }); });
    expect(await panel.findByTestId("composer-message")).toBeDefined();
  });

  it("is not recorded against a version sent since, and keeps the note", async () => {
    existing = [sent()];
    mocks.transitionProposal.mockImplementation(() => {
      change("p1", { currentVersion: 3, sentVersion: 3 });
      return Promise.reject(new ApiError(409, "Another version has been sent since", "PROPOSAL_VERSION_CHANGED"));
    });
    render(<ProposalsDesk />);
    const panel = await open();
    await record(panel, "They decline it", "By letter.");
    expect(words(await panel.findByRole("alert"))).toBe("It changed before that arrived, so nothing was done. It now shows where it stands.");
    expect(await panel.findByText("What did Elaine Crawford say to version 3?")).toBeDefined();
    expect(panel.getByTestId<HTMLTextAreaElement>("answer-note").value).toBe("By letter.");
    // They declined version 2: of version 3 nothing is known until it is asked again.
    expect(panel.getByLabelText<HTMLInputElement>("They decline it").checked).toBe(false);
    expect(panel.getByTestId<HTMLButtonElement>("answer-save").disabled).toBe(true);
    expect(await chip(panel, "With the client")).toBeDefined();
  });

  it("is offered only while the proposal is with the client", async () => {
    for (const status of ["draft", "changes_requested", "accepted", "declined", "withdrawn", "expired"]) {
      existing = [proposal({ status, currentVersion: 1, sentVersion: 1 })];
      const view = render(<ProposalsDesk />);
      const panel = await open();
      expect(panel.queryByTestId("answer-open")).toBeNull();
      expect(panel.queryByTestId("accept-open")).toBeNull();
      view.unmount();
    }
  });

  it("is put away by Escape or Not yet, giving the focus back to its button", async () => {
    existing = [sent()];
    render(<ProposalsDesk />);
    const panel = await open();
    const opener = panel.getByTestId("answer-open");
    fireEvent.click(opener);
    fireEvent.keyDown(await panel.findByTestId("answer-form"), { key: "Escape" });
    expect(panel.queryByTestId("answer-form")).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(opener); });
    // Escape put the question away, not the proposal behind it.
    expect(screen.getByRole("heading", { level: 2, name: "Autumn gala" })).toBeDefined();
    fireEvent.click(opener);
    fireEvent.click(within(await panel.findByTestId("answer-form")).getByRole("button", { name: "Not yet" }));
    await waitFor(() => { expect(document.activeElement).toBe(opener); });
  });
});

describe("its name", () => {
  const rename = async (panel: Panel, name: string): Promise<void> => {
    fireEvent.click(panel.getByTestId("rename-open"));
    fireEvent.change(await panel.findByTestId("rename-input"), { target: { value: name } });
    fireEvent.click(panel.getByTestId("rename-save"));
  };

  it("is changed while the proposal is in hand, and the next version says it takes the new one", async () => {
    existing = [proposal({ currentVersion: 1 })];
    mocks.updateProposalTitle.mockImplementation((id: string, title: string) => Promise.resolve(change(id, { title })));
    render(<ProposalsDesk />);
    const panel = await open();
    await panel.findByTestId("composer-start");
    await rename(panel, "  Winter gala  ");
    await waitFor(() => { expect(mocks.updateProposalTitle).toHaveBeenCalledWith("p1", "Winter gala", "draft"); });
    expect(await screen.findByRole("heading", { level: 2, name: "Winter gala" })).toBeDefined();
    await waitFor(() => { expect(words(panel.getByTestId("composer-start"))).toContain("the name from “Autumn gala” to “Winter gala”"); });
    expect(panel.queryByTestId("rename-form")).toBeNull();
    expect(document.activeElement).toBe(panel.getByTestId("rename-open"));
  });

  it("is not offered once the client has it, and nothing is sent for a name unchanged or empty", async () => {
    existing = [sent()];
    const view = render(<ProposalsDesk />);
    expect((await open()).queryByTestId("rename-open")).toBeNull();
    view.unmount();
    existing = [proposal()];
    render(<ProposalsDesk />);
    const panel = await open();
    fireEvent.click(panel.getByTestId("rename-open"));
    const save = panel.getByTestId<HTMLButtonElement>("rename-save");
    expect(save.disabled).toBe(true);
    fireEvent.change(panel.getByTestId("rename-input"), { target: { value: "   " } });
    expect(save.disabled).toBe(true);
  });

  it("is refused in words when it claims what the venue cannot show, and nothing is sent", async () => {
    render(<ProposalsDesk />);
    const panel = await open();
    await rename(panel, "Legally compliant gala");
    expect(words(await panel.findByTestId("rename-error"))).toMatch(/^The name says ".+", a certainty the venue cannot show a client\. Reword it and save again\.$/u);
    expect(mocks.updateProposalTitle).not.toHaveBeenCalled();
    expect(panel.getByTestId<HTMLInputElement>("rename-input").value).toBe("Legally compliant gala");
  });

  it("is looked for when the answer never came: changed, not changed, or not to be told", async () => {
    mocks.updateProposalTitle.mockImplementationOnce((id: string, title: string) => { change(id, { title }); return Promise.reject(lost()); })
      .mockRejectedValue(lost());
    render(<ProposalsDesk />);
    const panel = await open();
    await rename(panel, "Winter gala");
    expect(await screen.findByRole("heading", { level: 2, name: "Winter gala" })).toBeDefined();
    expect(panel.queryByTestId("rename-error")).toBeNull();
    await rename(panel, "Spring gala");
    expect(words(await panel.findByTestId("rename-error"))).toBe(
      "We could not confirm whether the name changed. The proposal, read again just now, has the name it had, so you can save it again.");
    mocks.getDeskProposal.mockRejectedValue(lost());
    fireEvent.click(panel.getByTestId("rename-save"));
    await waitFor(() => {
      expect(words(panel.getByTestId("rename-error"))).toBe(
        "We could not confirm whether the name changed, and the proposal could not be read again. What you typed is still here.");
    });
    expect(panel.getByTestId<HTMLInputElement>("rename-input").value).toBe("Spring gala");
  });
});

describe("a name whose answer came after the proposal was left, or changed elsewhere", () => {
  const rename = async (panel: Panel, name: string): Promise<void> => {
    fireEvent.click(panel.getByTestId("rename-open"));
    fireEvent.change(await panel.findByTestId("rename-input"), { target: { value: name } });
    fireEvent.click(panel.getByTestId("rename-save"));
  };

  it("is still there as typed when the proposal is opened again, with the focus on the proposal's name", async () => {
    existing = [proposal(), proposal({ id: "p2", title: "Winter dinner" })];
    const slow = deferred<Row>();
    mocks.updateProposalTitle.mockReturnValue(slow.promise);
    render(<ProposalsDesk />);
    await rename(await open(), "Spring gala");
    await open("p2", "Winter dinner");
    await act(async () => { slow.reject(new ApiError(403, "Insufficient permissions", "FORBIDDEN")); await slow.promise.catch(() => undefined); });
    expect(words(screen.getByTestId("failed-elsewhere"))).toContain("The name of “Autumn gala” did not change. Open it to see why.");
    const back = await open();
    expect(words(back.getByTestId("rename-error"))).toBe("The name did not change. What you typed is still here.");
    expect(back.getByTestId<HTMLInputElement>("rename-input").value).toBe("Spring gala");
  });

  it("is not said to be the name it had when a colleague has given it another, or sent it", async () => {
    const said = "We could not confirm whether the name changed. The proposal has changed since, and now shows its name and where it stands.";
    mocks.updateProposalTitle.mockImplementationOnce(() => { change("p1", { title: "Harvest gala" }); return Promise.reject(lost()); });
    const view = render(<ProposalsDesk />);
    const panel = await open();
    await rename(panel, "Spring gala");
    expect(words(await panel.findByTestId("rename-error"))).toBe(said);
    expect(await screen.findByRole("heading", { level: 2, name: "Harvest gala" })).toBeDefined();
    expect(panel.getByTestId<HTMLInputElement>("rename-input").value).toBe("Spring gala");
    view.unmount();
    // Another day, with nothing typed before.
    forgetProposalMemory();
    existing = [proposal({ currentVersion: 1 })];
    mocks.updateProposalTitle.mockImplementationOnce(() => { change("p1", { status: "sent", sentVersion: 1, linkOpen: true }); return Promise.reject(lost()); });
    render(<ProposalsDesk />);
    const again = await open();
    await rename(again, "Spring gala");
    expect(words(await again.findByTestId("rename-error"))).toBe(said);
    expect(await chip(again, "With the client")).toBeDefined();
    expect(within(await again.findByTestId("name-left")).getByText("Spring gala")).toBeDefined();
  });
});

describe("how they told you, and a new name, while they are typed", () => {
  const both = (first: Row): void => { existing = [first, proposal({ id: "p2", title: "Winter dinner" })]; };
  const NOTE = "Rang on Friday morning.";
  const typeNote = async (panel: Panel): Promise<void> => {
    fireEvent.click(panel.getByTestId("answer-open"));
    fireEvent.change(await panel.findByTestId("answer-note"), { target: { value: NOTE } });
  };
  const typeName = async (panel: Panel): Promise<void> => {
    fireEvent.click(panel.getByTestId("rename-open"));
    fireEvent.change(await panel.findByTestId("rename-input"), { target: { value: "Spring gala" } });
  };
  const noteIn = (panel: Panel): string => panel.getByTestId<HTMLTextAreaElement>("answer-note").value;
  const nameIn = (panel: Panel): string => panel.getByTestId<HTMLInputElement>("rename-input").value;

  it("keeps the note whatever is pressed or opened meanwhile, and records it once the answer is given", async () => {
    both(sent());
    mocks.transitionProposal.mockImplementation(() => Promise.resolve(change("p1", { status: "declined" })));
    const view = render(<ProposalsDesk />);
    const panel = await open();
    await typeNote(panel);
    // Another question takes the form's place, and Not yet puts it away.
    fireEvent.click(panel.getByTestId("withdraw-button"));
    expect(panel.queryByTestId("answer-form")).toBeNull();
    fireEvent.click(panel.getByTestId("answer-open"));
    expect(noteIn(panel)).toBe(NOTE);
    fireEvent.click(panel.getByRole("button", { name: "Not yet" }));
    await open("p2", "Winter dinner");
    // Back on the proposal the question is there with it, and the focus is not taken into it.
    expect(noteIn(await open())).toBe(NOTE);
    view.unmount();
    render(<ProposalsDesk />);
    const again = await open();
    expect(noteIn(again)).toBe(NOTE);
    fireEvent.click(again.getByLabelText("They decline it"));
    fireEvent.click(again.getByTestId("answer-save"));
    await waitFor(() => { expect(mocks.transitionProposal).toHaveBeenCalledWith("p1", "declined", { note: NOTE, version: 2 }); });
    expect(await chip(again, "Declined")).toBeDefined();
    expect(again.queryByTestId("note-left")).toBeNull();
  });

  it("keeps who accepted it, how and when, until it is recorded, another answer is chosen or the client has answered", async () => {
    both(sent());
    render(<ProposalsDesk />);
    const panel = await open();
    fireEvent.click(panel.getByTestId("accept-open"));
    fireEvent.change(panel.getByTestId("acceptance-name"), { target: { value: "Fergus Crawford" } });
    fireEvent.click(panel.getByLabelText("By email"));
    await open("p2", "Winter dinner");
    const back = await open();
    expect(back.getByLabelText<HTMLInputElement>("They accept it").checked).toBe(true);
    expect(words(back.getByTestId("answer-save"))).toBe("Record that Fergus Crawford accepted version 2 by email on 2 October");
    // Another answer chosen: opened again, nothing says that they accepted.
    fireEvent.click(back.getByLabelText("They want changes"));
    await open("p2", "Winter dinner");
    const third = await open();
    expect(third.queryByTestId("answer-form")).toBeNull();
    fireEvent.click(third.getByTestId("accept-open"));
    fireEvent.click(third.getByLabelText("By email"));
    change("p1", { status: "accepted" });
    comeBack();
    expect(await chip(third, "Accepted")).toBeDefined();
    expect(third.queryByTestId("answer-form")).toBeNull();
    // Of a proposal the client has answered, nothing half written is kept: it goes once the answer has been drawn.
    await waitFor(() => { expect(acceptanceMemory("u1", "p1").recall()).toBeNull(); });
  });

  it("keeps the note after a refusal was read and the proposal left", async () => {
    both(sent());
    mocks.recordProposalAcceptance.mockRejectedValue(new ApiError(403, "Insufficient permissions", "FORBIDDEN"));
    render(<ProposalsDesk />);
    const panel = await open();
    await typeNote(panel);
    fireEvent.click(panel.getByLabelText("They accept it"));
    fireEvent.click(panel.getByLabelText("By phone"));
    fireEvent.click(panel.getByTestId("answer-save"));
    await panel.findByRole("alert");
    await open("p2", "Winter dinner");
    const back = await open();
    expect(back.queryByRole("alert")).toBeNull();
    expect(noteIn(back)).toBe(NOTE);
  });

  it("leaves the note in sight to copy once the client has answered themselves, until it is cleared", async () => {
    both(sent());
    render(<ProposalsDesk />);
    const panel = await open();
    await typeNote(panel);
    change("p1", { status: "accepted" });
    comeBack();
    const left = await panel.findByTestId("note-left");
    expect(within(left).getByText(NOTE)).toBeDefined();
    expect(words(left)).toContain("The proposal is no longer with the client, so an answer cannot be recorded now.");
    expect(panel.queryByTestId("answer-form")).toBeNull();
    await open("p2", "Winter dinner");
    const back = await open();
    fireEvent.click(within(back.getByTestId("note-left")).getByRole("button", { name: "Clear this copy" }));
    expect(back.queryByTestId("note-left")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Autumn gala" }));
    await open("p2", "Winter dinner");
    expect((await open()).queryByTestId("note-left")).toBeNull();
  });

  it("keeps a new name when another proposal is opened or the desk is left, until it is let go of", async () => {
    both(proposal());
    const view = render(<ProposalsDesk />);
    await typeName(await open());
    await open("p2", "Winter dinner");
    expect(nameIn(await open())).toBe("Spring gala");
    view.unmount();
    render(<ProposalsDesk />);
    const again = await open();
    expect(nameIn(again)).toBe("Spring gala");
    fireEvent.click(again.getByRole("button", { name: "Keep it as it is" }));
    await open("p2", "Winter dinner");
    expect((await open()).queryByTestId("rename-form")).toBeNull();
  });

  it("leaves a new name in sight to copy once a colleague has sent the proposal, until it is cleared", async () => {
    both(proposal({ currentVersion: 1 }));
    render(<ProposalsDesk />);
    const panel = await open();
    await typeName(panel);
    change("p1", { status: "sent", sentVersion: 1, linkOpen: true });
    comeBack();
    const left = await panel.findByTestId("name-left");
    expect(within(left).getByText("Spring gala")).toBeDefined();
    expect(panel.queryByTestId("rename-form")).toBeNull();
    fireEvent.click(within(left).getByRole("button", { name: "Clear this copy" }));
    expect(panel.queryByTestId("name-left")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Autumn gala" }));
    await open("p2", "Winter dinner");
    expect((await open()).queryByTestId("name-left")).toBeNull();
  });

  it("forgets them once recorded or saved, though the desk was left before the answer came", async () => {
    both(sent());
    const answered = deferred<Row>();
    mocks.transitionProposal.mockReturnValue(answered.promise);
    const view = render(<ProposalsDesk />);
    const panel = await open();
    await typeNote(panel);
    fireEvent.click(panel.getByLabelText("They want changes"));
    fireEvent.click(panel.getByTestId("answer-save"));
    view.unmount();
    await act(async () => { answered.resolve(change("p1", { status: "changes_requested" })); await answered.promise; });
    const second = render(<ProposalsDesk />);
    const again = await open();
    expect(again.queryByTestId("note-left")).toBeNull();
    const named = deferred<Row>();
    mocks.updateProposalTitle.mockReturnValue(named.promise);
    await typeName(again);
    fireEvent.click(again.getByTestId("rename-save"));
    second.unmount();
    await act(async () => { named.resolve(change("p1", { title: "Spring gala" })); await named.promise; });
    render(<ProposalsDesk />);
    expect((await open("p1", "Spring gala")).queryByTestId("rename-form")).toBeNull();
  });
});

describe("a version whose answer never came", () => {
  const write = async (panel: Panel): Promise<void> => {
    fireEvent.change(await panel.findByTestId("composer-message"), { target: { value: "A later finish, as asked." } });
    fireEvent.click(panel.getByTestId("composer-save"));
  };

  it("is shown as saved when the latest version holds these very words", async () => {
    existing = [proposal({ currentVersion: 1 })];
    render(<ProposalsDesk />);
    const panel = await open();
    mocks.createProposalVersion.mockImplementation(() => {
      change("p1", { currentVersion: 2 });
      mocks.getLatestProposalVersion.mockResolvedValue(version(2, { clientMessage: "A later finish, as asked." }));
      return Promise.reject(lost());
    });
    await write(panel);
    expect(await screen.findByText("Version 2 is saved.")).toBeDefined();
    expect(panel.queryByRole("alert")).toBeNull();
    await waitFor(() => { expect(words(panel.getByTestId("composer-start"))).toMatch(/^Starts from version 2\./u); });
  });

  it("says it is not there to be seen, or that another was saved, and keeps the words", async () => {
    existing = [proposal({ currentVersion: 1 })];
    render(<ProposalsDesk />);
    const panel = await open();
    mocks.createProposalVersion.mockRejectedValue(lost());
    await write(panel);
    expect(words(await panel.findByTestId("composer-error"))).toContain(
      "We could not confirm whether the version saved. The proposal, read again just now, has no newer version, so your changes are still here to save again.");
    expect(panel.getByTestId<HTMLTextAreaElement>("composer-message").value).toBe("A later finish, as asked.");
    // A colleague's version was saved meanwhile: it is not taken for this one.
    mocks.getLatestProposalVersion.mockResolvedValue(version(2, { clientMessage: "Another's words." }));
    change("p1", { currentVersion: 2 });
    fireEvent.click(panel.getByTestId("composer-save"));
    expect(await screen.findByText(/We could not confirm whether the version saved\. Another has been saved since/u)).toBeDefined();
    expect(screen.queryByText("Version 2 is saved.")).toBeNull();
  });
});

describe("coming back to the page", () => {
  it("shows an answer the client gave meanwhile, says so, and reads what they wrote", async () => {
    existing = [sent()];
    render(<ProposalsDesk />);
    const panel = await open();
    change("p1", { status: "accepted" });
    mocks.getProposalComments.mockResolvedValue([
      { id: "c9", kind: "comment", authorType: "client", authorName: "Elaine", body: "We are delighted.", isClientVisible: true, createdAt: LATER },
    ]);
    comeBack();
    expect(await chip(panel, "Accepted")).toBeDefined();
    expect(screen.getByText("This proposal now reads “Accepted”.")).toBeDefined();
    expect(await panel.findByText("We are delighted.")).toBeDefined();
  });

  it("says nothing of where the proposal stands when, read again, it stands where it did", async () => {
    existing = [sent()];
    render(<ProposalsDesk />);
    const panel = await open();
    // Another fact of it has changed, so the case knows when the read is on the page.
    change("p1", { guestCount: 140 });
    comeBack();
    expect(await panel.findByText("140")).toBeDefined();
    expect(await chip(panel, "With the client")).toBeDefined();
    expect(screen.queryByText(/This proposal now reads/u)).toBeNull();
  });

  it("keeps what is shown when a read fails", async () => {
    existing = [sent()];
    mocks.getProposalComments.mockResolvedValue([
      { id: "c1", kind: "comment", authorType: "client", authorName: "Elaine", body: "Could we finish later?", isClientVisible: true, createdAt: NOW },
    ]);
    render(<ProposalsDesk />);
    const panel = await open();
    await panel.findByText("Could we finish later?");
    mocks.getProposalComments.mockRejectedValue(lost());
    mocks.getDeskProposal.mockRejectedValue(lost());
    const reads = mocks.getProposalComments.mock.calls.length;
    comeBack();
    await waitFor(() => { expect(mocks.getProposalComments.mock.calls.length).toBe(reads + 1); });
    await act(async () => { await Promise.resolve(); });
    expect(panel.getByText("Could we finish later?")).toBeDefined();
    expect(await chip(panel, "With the client")).toBeDefined();
    expect(panel.queryByRole("alert")).toBeNull();
  });
});

describe("the keyboard's place when another proposal is pressed", () => {
  it("is on the one pressed, though the one being left is read again in the same instant", async () => {
    existing = [proposal(), proposal({ id: "p2", title: "Winter dinner" })];
    // The row is pressed once the page shows the answer, and before the effects of showing it have run.
    let presses = 0;
    const pressAtOnce = (): void => {
      if (presses > 0 || document.querySelector(".pr-panel .enq-chip")?.textContent !== "With the client") return;
      presses += 1;
      screen.getByTestId("proposal-row-p2").click();
    };
    render(<Profiler id="desk" onRender={pressAtOnce}><ProposalsDesk /></Profiler>);
    await open();
    change("p1", { status: "sent", currentVersion: 1, sentVersion: 1, linkOpen: true });
    window.dispatchEvent(new Event("focus"));
    const heading = await screen.findByRole("heading", { level: 2, name: "Winter dinner" });
    expect(presses).toBe(1);
    await waitFor(() => { expect(document.activeElement).toBe(heading); });
  });
});

describe("a reply posted while the page was being read again", () => {
  it("is not taken away by the slower read that began before it", async () => {
    existing = [sent()];
    render(<ProposalsDesk />);
    const panel = await open();
    await waitFor(() => { expect(mocks.getProposalComments).toHaveBeenCalled(); });
    const reads = mocks.getProposalComments.mock.calls.length;
    const slow = deferred<Row[]>();
    mocks.getProposalComments.mockReturnValueOnce(slow.promise).mockResolvedValue([
      { id: "c2", kind: "comment", authorType: "staff", authorName: "Catherine", body: "Friday at ten suits us.", isClientVisible: true, createdAt: LATER },
    ]);
    mocks.postProposalComment.mockResolvedValue(undefined);
    comeBack();
    await waitFor(() => { expect(mocks.getProposalComments.mock.calls.length).toBe(reads + 1); });
    fireEvent.change(panel.getByTestId("reply-input"), { target: { value: "Friday at ten suits us." } });
    fireEvent.click(panel.getByTestId("reply-submit"));
    const posted = (): HTMLElement | null => panel.queryByText("Friday at ten suits us.", { ignore: "textarea" });
    await waitFor(() => { expect(posted()).not.toBeNull(); });
    await act(async () => { slow.resolve([]); await slow.promise; });
    expect(posted()).not.toBeNull();
  });
});

describe("a quote line from the price list", () => {
  const RULE = "44444444-4444-4444-8444-444444444444";
  const HOURLY = {
    id: RULE, venueId: "v1", spaceId: null, name: "Sound engineer", type: "per_hour", amount: "120.00", currency: "GBP", minHours: null, minGuests: null,
    tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null, isActive: true, validFrom: null, validTo: null,
  };
  type Line = { readonly description: string; readonly quantity: number; readonly unitAmountMinor: number; readonly pricingRuleId?: string };
  const made = (input: { readonly name: string; readonly lineItems: readonly Line[] }): Row => {
    const lineItems = input.lineItems.map((line, index) => ({ ...line, id: `line-${String(index)}`, quoteId: "q1", pricingRuleId: line.pricingRuleId ?? null,
      lineTotalMinor: line.quantity * line.unitAmountMinor, sortOrder: index }));
    const total = lineItems.reduce((sum, line) => sum + line.lineTotalMinor, 0);
    return { id: "33333333-3333-4333-8333-333333333333", venueId: "v1", opportunityId: null, proposalId: "p1", enquiryId: null, spaceId: null, name: input.name,
      status: "draft", currency: "GBP", subtotalMinor: total, totalMinor: total, validUntil: null, supersededByQuoteId: null, notes: null, createdBy: "u1",
      createdAt: NOW, updatedAt: NOW, deletedAt: null, lineItems };
  };
  /** Adds the entry, whose hours are left for the booker to give. */
  const addHours = async (panel: Panel, hours: string): Promise<void> => {
    fireEvent.click(await panel.findByTestId("price-list-toggle"));
    fireEvent.click(await panel.findByTestId(`price-${RULE}`));
    const quantity = panel.getByLabelText<HTMLInputElement>("Line 1 hours");
    expect(quantity.value).toBe("");
    expect(quantity.inputMode).toBe("decimal");
    fireEvent.change(quantity, { target: { value: hours } });
  };

  beforeEach(() => {
    mocks.listPricingRules.mockResolvedValue([HOURLY]);
    mocks.createProposalVersion.mockImplementation(() => { change("p1", { currentVersion: 1 }); return Promise.resolve(version(1)); });
  });

  it("is counted in hours, half hours too, as one charge that names no price of the list", async () => {
    mocks.createQuote.mockImplementation((input: Parameters<typeof made>[0]) => Promise.resolve(made(input)));
    render(<ProposalsDesk />);
    const panel = await open();
    await addHours(panel, "2.5");
    fireEvent.click(panel.getByTestId("composer-save"));
    await waitFor(() => { expect(mocks.createQuote).toHaveBeenCalledTimes(1); });
    expect(mocks.createQuote).toHaveBeenCalledWith(expect.objectContaining({ name: "Autumn gala quote", lineItems: [
      { description: "Sound engineer (2.5 hours at £120 an hour)", quantity: 1, unitAmountMinor: 30_000 },
    ] }));
    expect(await screen.findByText("Version 1 is saved.")).toBeDefined();
  });

  it("names the price it came from when its hours are whole", async () => {
    mocks.createQuote.mockImplementation((input: Parameters<typeof made>[0]) => Promise.resolve(made(input)));
    render(<ProposalsDesk />);
    const panel = await open();
    await addHours(panel, "3");
    fireEvent.click(panel.getByTestId("composer-save"));
    await waitFor(() => { expect(mocks.createQuote).toHaveBeenCalledTimes(1); });
    expect(mocks.createQuote).toHaveBeenCalledWith(expect.objectContaining({ lineItems: [
      { description: "Sound engineer", quantity: 3, unitAmountMinor: 12_000, pricingRuleId: RULE },
    ] }));
    expect(await screen.findByText("Version 1 is saved.")).toBeDefined();
  });

  it("still saves, as typed, when its price has been removed from the list since", async () => {
    mocks.createQuote.mockRejectedValueOnce(new ApiError(404, "Price list entry not found", "NOT_FOUND"))
      .mockImplementation((input: Parameters<typeof made>[0]) => Promise.resolve(made(input)));
    render(<ProposalsDesk />);
    const panel = await open();
    await addHours(panel, "4");
    fireEvent.click(panel.getByTestId("composer-save"));
    expect(await screen.findByText("Version 1 is saved.")).toBeDefined();
    expect(mocks.createQuote).toHaveBeenLastCalledWith(expect.objectContaining({ lineItems: [
      { description: "Sound engineer", quantity: 4, unitAmountMinor: 12_000 },
    ] }));
  });

  it("is refused before anything is sent when its words claim what the venue cannot show, naming the line", async () => {
    render(<ProposalsDesk />);
    const panel = await open();
    fireEvent.click(await panel.findByTestId("add-quote-line"));
    fireEvent.change(panel.getByTestId("quote-desc-0"), { target: { value: "Legally compliant stage" } });
    fireEvent.change(panel.getByTestId("quote-price-0"), { target: { value: "100" } });
    fireEvent.click(panel.getByTestId("composer-save"));
    expect(words(await panel.findByTestId("composer-error"))).toMatch(/^Quote line 1 says ".+", a certainty the venue cannot show a client/u);
    expect(mocks.createQuote).not.toHaveBeenCalled();
  });
});

describe("the capacity guidance", () => {
  const room = (id: string, name: string, slug: string): Row => ({
    id, venueId: "v1", name, slug, description: "", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [], meshUrl: null, thumbnailUrl: null,
    sortOrder: 0, createdAt: NOW, updatedAt: NOW,
  });
  const ROOMS = [room("room-gh", "Grand Hall", "grand-hall"), room("room-sal", "Saloon", "saloon")];

  it("starts from the event's own room and guests", async () => {
    existing = [proposal({ currentVersion: 1 })];
    mocks.listSpaces.mockResolvedValue(ROOMS);
    const facts = { eventDate: "2026-11-20", guestCount: 90, occasion: "wedding", roomName: "Saloon", roomSlug: "saloon" };
    mocks.getProposalNextVersion.mockResolvedValue({ basedOn: 1, layout: "none", facts: { saved: facts, now: facts }, basis: "b".repeat(64) });
    render(<ProposalsDesk />);
    const panel = await open();
    await waitFor(() => { expect(panel.getByTestId<HTMLSelectElement>("capacity-space").value).toBe("room-sal"); });
    expect(panel.getByTestId<HTMLInputElement>("capacity-guests").value).toBe("90");
  });

  it("picks no room for a proposal that names none, and offers no figures until one is chosen", async () => {
    mocks.listSpaces.mockResolvedValue(ROOMS);
    render(<ProposalsDesk />);
    const panel = await open();
    const select = await panel.findByTestId<HTMLSelectElement>("capacity-space");
    expect(select.value).toBe("");
    expect(words(panel.getByTestId("capacity-no-room"))).toBe("This proposal names no room yet. Choose one to see its figures.");
    expect(panel.queryByTestId("capacity-result")).toBeNull();
    fireEvent.change(select, { target: { value: "room-gh" } });
    expect(panel.queryByTestId("capacity-no-room")).toBeNull();
    expect(words(await panel.findByTestId("capacity-result"))).toContain("around");
  });
});

describe("the list and a new proposal", () => {
  it("reads a long list again a hundred at a time, as much as was on screen", async () => {
    existing = Array.from({ length: 160 }, (_unused, index) => proposal({ id: `p${String(index + 1)}`, title: `Proposal ${String(index + 1)}`, status: "sent", currentVersion: 1, sentVersion: 1 }));
    mocks.transitionProposal.mockImplementation(() => Promise.resolve(change("p1", { status: "withdrawn", linkOpen: false })));
    render(<ProposalsDesk />);
    await screen.findByTestId("proposal-row-p50");
    fireEvent.click(screen.getByRole("button", { name: /^Show more/u }));
    await screen.findByTestId("proposal-row-p100");
    fireEvent.click(screen.getByRole("button", { name: /^Show more/u }));
    await screen.findByTestId("proposal-row-p150");
    mocks.listProposalDesk.mockClear();
    withdraw(await open("p1", "Proposal 1"));
    await waitFor(() => { expect(mocks.listProposalDesk).toHaveBeenCalledTimes(2); });
    expect(mocks.listProposalDesk.mock.calls.map(([query]) => query as unknown)).toEqual([{ limit: 100, offset: 0 }, { limit: 50, offset: 100 }]);
    await waitFor(() => { expect(screen.queryByText("Reading the proposals again…")).toBeNull(); });
    expect(screen.getByTestId("proposal-row-p150")).toBeDefined();
  });

  const start = async (): Promise<void> => {
    await screen.findByTestId("proposal-row-p1");
    fireEvent.click(screen.getByRole("button", { name: "New proposal" }));
    fireEvent.change(screen.getByTestId("create-title"), { target: { value: "Winter ball" } });
    fireEvent.click(screen.getByTestId("create-submit"));
  };

  it("opens the proposal that was started although its answer never came, never a colleague's of the same name", async () => {
    existing = [proposal(), proposal({ id: "p8", title: "Winter ball", createdBy: "u2" })];
    mocks.createProposal.mockImplementation(() => { existing = [...existing, proposal({ id: "p9", title: "Winter ball" })]; return Promise.reject(lost()); });
    const shown = vi.fn();
    render(<ProposalsDesk onProposalShown={shown} />);
    await start();
    await waitFor(() => { expect(shown).toHaveBeenLastCalledWith("p9"); });
    expect(screen.queryByTestId("create-error")).toBeNull();
  });

  it("says when it is not among the drafts, or the drafts cannot be read", async () => {
    mocks.createProposal.mockRejectedValue(lost());
    render(<ProposalsDesk />);
    await start();
    expect(words(await screen.findByTestId("create-error"))).toBe(
      "We could not confirm whether the proposal was started. Your drafts, read again just now, do not show it, so you can press it again.");
    mocks.listProposalDesk.mockRejectedValue(lost());
    fireEvent.click(screen.getByTestId("create-submit"));
    await waitFor(() => {
      expect(words(screen.getByTestId("create-error"))).toBe(
        "We could not confirm whether the proposal was started, and your drafts could not be read. Look under Drafts before starting it again.");
    });
    expect(screen.getByTestId<HTMLInputElement>("create-title").value).toBe("Winter ball");
  });
});
