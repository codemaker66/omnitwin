import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client.js";
import type { SupplierPassBoard, SupplierPassSummary } from "../../../api/supplier-coordination.js";
import { IssuePassSheet, type IssuePassRequest } from "../IssuePassSheet.js";
import { passKicker } from "../SupplierPassesSection.js";

const { mockCreate, mockLink } = vi.hoisted(() => ({ mockCreate: vi.fn(), mockLink: vi.fn() }));
vi.mock("../../../api/supplier-coordination.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/supplier-coordination.js")>(),
  createSupplierPass: mockCreate, makeSupplierPassLink: mockLink,
}));

const FLORIST = "00000000-0000-4000-8000-000000005001";
const EARLIER = "00000000-0000-4000-8000-000000007001";
const DRAFT = "00000000-0000-4000-8000-000000007002";
const NEWER = "00000000-0000-4000-8000-000000007003";
const OLDER = "00000000-0000-4000-8000-000000007004";
const HANDOFF = "00000000-0000-4000-8000-00000000d001";

function pass(overrides: Partial<SupplierPassSummary>): SupplierPassSummary {
  return {
    id: EARLIER, title: "Bloom & Co", supplierId: FLORIST, supplierName: "Bloom & Co", contactName: "Sam", contactEmail: null, contactPhone: null,
    status: "issued", live: true, createdAt: "2026-12-01T14:02:00.000Z", issuedAt: "2026-12-01T14:02:00.000Z", expiresAt: "2026-12-12T23:00:00.000Z",
    expiryAssumed: false, revokedAt: null, builtFromCompiledAt: "2026-12-01T09:00:00.000Z", planChangedAt: null, madeBy: null,
    items: [{ title: "Table centrepieces", arrivalWindow: "07:00-08:00" }],
    link: { tokenPrefix: "abcdefgh", createdAt: "2026-12-01T14:02:00.000Z", expiresAt: "2026-12-12T23:00:00.000Z", revokedAt: null, lastViewedAt: null },
    openedAt: null, acknowledgements: [], ...overrides,
  };
}
const draft = pass({ id: DRAFT, status: "draft", live: false, createdAt: "2026-12-02T09:00:00.000Z", issuedAt: null, link: null });
const withdrawn = pass({ status: "revoked", live: false, revokedAt: "2026-12-02T08:00:00.000Z" });
const newer = pass({ id: NEWER, createdAt: "2026-12-02T10:00:00.000Z" });
const older = pass({ id: OLDER, status: "revoked", live: false, createdAt: "2026-11-30T09:00:00.000Z", revokedAt: "2026-12-01T14:02:00.000Z" });

function board(passes: readonly SupplierPassSummary[]): SupplierPassBoard {
  return {
    eventId: "00000000-0000-4000-8000-00000000e001", venueName: "Trades Hall Glasgow", venueAddress: "85 Glassford Street, Glasgow G1 1UH",
    venueTimeZone: "Europe/London", eventStartsAt: "2026-12-05T13:00:00.000Z", eventLastMomentAt: "2026-12-05T23:00:00.000Z", rooms: ["Grand Hall"],
    defaultExpiresAt: "2026-12-12T23:00:00.000Z", latestExpiresAt: "2027-01-04T23:00:00.000Z", canIssue: true,
    handoff: { id: HANDOFF, compiledAt: "2026-12-01T09:00:00.000Z" }, issuer: null,
    scope: [{ instructionId: "00000000-0000-4000-8000-000000006001", supplierId: FLORIST, category: "florist", title: "Table centrepieces", detail: "Twelve low arrangements.", arrivalWindow: "07:00-08:00" }],
    suppliers: [{ id: FLORIST, name: "Bloom & Co", category: "florist", contactName: "Sam", email: null, phone: null }],
    passes: [...passes],
  };
}

function open(passes: readonly SupplierPassSummary[], request: IssuePassRequest): { readonly now: (next: readonly SupplierPassSummary[]) => void } {
  const view = render(<IssuePassSheet board={board(passes)} request={request} onClose={vi.fn()} />);
  return { now: (next) => { view.rerender(<IssuePassSheet board={board(next)} request={request} onClose={vi.fn()} />); } };
}

// The passes below are made and stop on set days: the sheet asks for a day that has not passed.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-02T12:00:00.000Z") });
  mockCreate.mockReset().mockResolvedValue({ pack: { id: DRAFT }, items: [], shareTokens: [], acknowledgements: [] });
  mockLink.mockReset().mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("one supplier, one pass that opens", () => {
  it("withdraws the earlier pass when a fresh one is finished later from the board, and says so first", async () => {
    open([pass({}), draft], { mode: "link", pass: draft });
    expect(screen.getByText(/^Their earlier pass, made .* stops working when this one is made\./u)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Make the link" }));
    await waitFor(() => { expect(mockLink).toHaveBeenCalledWith(DRAFT, { supersedesPackId: EARLIER }); });
  });

  it("leaves other passes alone when it only makes a new link to one that has gone out", async () => {
    open([pass({}), newer], { mode: "link", pass: newer });
    expect(screen.queryByText(/^Their earlier pass/u)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Make the new link" }));
    await waitFor(() => { expect(mockLink).toHaveBeenCalledWith(NEWER, {}); });
  });

  it("takes the place of the pass that opens now, not of the withdrawn one it was started from", async () => {
    open([withdrawn, newer], { mode: "issue", replace: withdrawn });
    expect(screen.getByText(/^Their earlier pass, made Wed 2 Dec/u)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Make the pass" }));
    await waitFor(() => { expect(mockLink).toHaveBeenCalledWith(DRAFT, { supersedesPackId: NEWER }); });
  });

  it.each<readonly [string, IssuePassRequest]>([
    ["Issue pass", { mode: "issue", replace: null }],
    ["a withdrawn pass", { mode: "issue", replace: older }],
    ["the draft itself", { mode: "issue", replace: draft }],
  ])("takes the place of an open pass beside a newer draft, started from %s", async (_from, request) => {
    mockCreate.mockResolvedValue({ pack: { id: NEWER }, items: [], shareTokens: [], acknowledgements: [] });
    open([older, pass({}), draft], request);
    expect(screen.getByText(/^Their earlier pass, made Tue 1 Dec, 14:02, stops working when this one is made\./u)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Make the pass" }));
    await waitFor(() => { expect(mockLink).toHaveBeenCalledWith(NEWER, { supersedesPackId: EARLIER }); });
  });

  it("takes the place of the pass it was started from while that one opens, also beside a newer open one", () => {
    open([pass({}), newer], { mode: "issue", replace: pass({}) });
    expect(screen.getByText(/^Their earlier pass, made Tue 1 Dec, 14:02, stops working when this one is made\./u)).toBeTruthy();
  });

  it("tries again against the board as it is by then: a colleague's newer pass, named before it goes, and never itself", async () => {
    const sheet = open([pass({})], { mode: "issue", replace: pass({}) });
    fireEvent.click(screen.getByRole("button", { name: "Make the pass" }));
    await screen.findByRole("alert");
    expect(mockLink).toHaveBeenLastCalledWith(DRAFT, { supersedesPackId: EARLIER });

    expect(screen.queryByText(/^Their earlier pass, made/u)).toBeNull();
    sheet.now([withdrawn, newer, draft]);
    expect(screen.getByText(/^Their earlier pass, made Wed 2 Dec, 10:00, stops working when this one is made\./u)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Make the link" }));
    await waitFor(() => { expect(mockLink).toHaveBeenLastCalledWith(DRAFT, { supersedesPackId: NEWER }); });
  });

  it("does not call another draft of theirs a pass that worked", () => {
    open([draft, pass({ id: NEWER, status: "draft", live: false, issuedAt: null, link: null })], { mode: "link", pass: draft });
    expect(screen.getByText("Another pass for them, made Tue 1 Dec, 14:02, has no link yet. It is withdrawn when this one is made.")).toBeTruthy();
  });
});

describe("a link whose answer was lost", () => {
  const mayHaveStopped = "The pass for Bloom & Co was made, but no answer came about its link. Nothing was sent. "
    + "If the link was made after all, their earlier pass has already stopped working. Make the link again before you close this.";

  it.each([0, 502])("says that the earlier pass may have stopped, and has the board read again (status %i)", async (status) => {
    mockLink.mockRejectedValue(new ApiError(status, "No answer", "UNKNOWN"));
    const onClose = vi.fn();
    const request: IssuePassRequest = { mode: "link", pass: draft };
    const view = render(<IssuePassSheet board={board([pass({}), draft])} request={request} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Make the link" }));
    expect((await screen.findByRole("alert")).textContent).toBe(mayHaveStopped);

    // The link was made: the board shows it by now, and the answer to a second try is lost too.
    view.rerender(<IssuePassSheet board={board([withdrawn, pass({ id: DRAFT })])} request={request} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Make the link" }));
    await waitFor(() => { expect(mockLink).toHaveBeenCalledTimes(2); });
    expect((await screen.findByRole("alert")).textContent).toBe(mayHaveStopped);

    fireEvent.click(screen.getByText("Close"));
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it("says that the link they have may have stopped, when it was a new link to a pass that has gone out", async () => {
    const onClose = vi.fn();
    render(<IssuePassSheet board={board([pass({})])} request={{ mode: "link", pass: pass({}) }} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Make the new link" }));
    expect((await screen.findByRole("alert")).textContent).toBe("No answer came about the new link for Bloom & Co. Nothing was sent. "
      + "If the link was made after all, the link they have has already stopped working. Make the link again before you close this.");
    expect(screen.queryByText(/Not sent|as it was/u)).toBeNull();
    fireEvent.click(screen.getByText("Close"));
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it("does not call a first link not made", async () => {
    open([draft], { mode: "link", pass: draft });
    fireEvent.click(screen.getByRole("button", { name: "Make the link" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("The pass for Bloom & Co was made, but no answer came about its link. Nothing was sent. Make the link again before you close this.");
    expect(screen.queryByText(/Not sent/u)).toBeNull();
  });

  it.each<readonly [string, ApiError, string]>([
    ["the sign-in has ended", new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"),
      "The last try for Bloom & Co was refused. Your sign-in has ended. Sign in again, then make it from the board. "
      + "No answer came to the try before: if that link was made after all, their earlier pass has already stopped working. Make them a link that works, here or from the board."],
    ["a colleague has withdrawn it", new ApiError(409, "This pass was withdrawn. Make a fresh pass to send the supplier a new link.", "SUPPLIER_PACK_NOT_SHAREABLE"),
      "The last try for Bloom & Co was refused. This pass was withdrawn. Make a fresh pass to send the supplier a new link. "
      + "No answer came to the try before: if that link was made after all, their earlier pass has already stopped working."],
  ])("still says so when the next press is refused because %s", async (_why, refusal, words) => {
    open([pass({}), draft], { mode: "link", pass: draft });
    fireEvent.click(screen.getByRole("button", { name: "Make the link" }));
    await screen.findByRole("alert");
    mockLink.mockRejectedValue(refusal);
    fireEvent.click(screen.getByRole("button", { name: "Make the link" }));
    await waitFor(() => { expect(screen.getByRole("alert").textContent).toBe(words); });
    expect(screen.queryByText(/waits on the board/u)).toBeNull();
  });

  it("does not say that a pass whose own answer was lost could not be made, and has the board read again", async () => {
    mockCreate.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    const onClose = vi.fn();
    render(<IssuePassSheet board={board([pass({})])} request={{ mode: "issue", replace: pass({}) }} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Make the pass" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("No answer came, so the pass may have been made. Nothing was sent. Close this and look on the board for one marked “Not sent” before you make it again.");
    expect(mockLink).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it("says only why when the link was refused: then nothing has stopped", async () => {
    mockLink.mockRejectedValue(new ApiError(409, "This pass was withdrawn. Make a fresh pass to send the supplier a new link.", "SUPPLIER_PACK_NOT_SHAREABLE"));
    open([pass({}), draft], { mode: "link", pass: draft });
    fireEvent.click(screen.getByRole("button", { name: "Make the link" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("The pass for Bloom & Co was made, but its link was not. This pass was withdrawn. Make a fresh pass to send the supplier a new link.");
  });
});

describe("what the board says of a pass", () => {
  it("says a link is ready, not that it was sent, until the supplier has opened it", () => {
    expect(passKicker(pass({}))).toBe("Link ready");
    expect(passKicker(draft)).toBe("Not sent");
    expect(passKicker(pass({ openedAt: "2026-12-02T10:00:00.000Z" }))).toBe("Opened");
  });
});
