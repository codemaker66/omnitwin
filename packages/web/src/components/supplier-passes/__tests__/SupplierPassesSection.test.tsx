import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupplierCoordinationPack, SupplierCoordinationPackBundle, SupplierCoordinationShareTokenResult } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import type { SupplierPassBoard, SupplierPassSummary } from "../../../api/supplier-coordination.js";
import { SupplierPassesSection } from "../SupplierPassesSection.js";

const { mockGetBoard, mockCreate, mockLink, mockWithdraw } = vi.hoisted(() => ({
  mockGetBoard: vi.fn(),
  mockCreate: vi.fn(),
  mockLink: vi.fn(),
  mockWithdraw: vi.fn(),
}));

vi.mock("../../../api/supplier-coordination.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../api/supplier-coordination.js")>();
  return {
    ...actual,
    getEventSupplierPasses: mockGetBoard,
    createSupplierPass: mockCreate,
    makeSupplierPassLink: mockLink,
    withdrawSupplierPass: mockWithdraw,
  };
});

// December, so the venue's clock (Europe/London) reads the same as UTC.
const EVENT_ID = "00000000-0000-4000-8000-00000000e001";
const VENUE_ID = "00000000-0000-4000-8000-00000000e002";
const HANDOFF_ID = "00000000-0000-4000-8000-00000000d001";
const FLORIST = "00000000-0000-4000-8000-000000005001";
const BAND = "00000000-0000-4000-8000-000000005002";
const HARBOUR = "00000000-0000-4000-8000-000000005003";
const INS_FLORIST = "00000000-0000-4000-8000-000000006001";
const INS_BAND = "00000000-0000-4000-8000-000000006002";
const INS_NOTE = "00000000-0000-4000-8000-000000006003";
const FLORIST_PASS = "00000000-0000-4000-8000-000000007001";
const NEW_PASS = "00000000-0000-4000-8000-000000007002";
const MADE = "2026-12-01T14:02:00.000Z";
const KERRY = { name: "Kerry Mackay", phone: "0141 496 0100" } as const;

function pass(overrides: Partial<SupplierPassSummary> = {}): SupplierPassSummary {
  return {
    id: FLORIST_PASS,
    title: "Bloom & Co",
    supplierId: FLORIST,
    supplierName: "Bloom & Co",
    contactName: "Sam",
    contactEmail: null,
    contactPhone: null,
    status: "issued",
    live: true,
    createdAt: MADE,
    issuedAt: MADE,
    expiresAt: "2026-12-12T23:00:00.000Z",
    expiryAssumed: false,
    revokedAt: null,
    builtFromCompiledAt: "2026-12-01T09:00:00.000Z",
    planChangedAt: null,
    madeBy: KERRY,
    items: [{ title: "Table centrepieces", arrivalWindow: "07:00-08:00" }],
    link: { tokenPrefix: "abcdefgh", createdAt: MADE, expiresAt: "2026-12-12T23:00:00.000Z", revokedAt: null, lastViewedAt: null },
    openedAt: null,
    acknowledgements: [],
    ...overrides,
  };
}

function board(overrides: Partial<SupplierPassBoard> = {}): SupplierPassBoard {
  return {
    eventId: EVENT_ID,
    venueName: "Trades Hall Glasgow",
    venueAddress: "85 Glassford Street, Glasgow G1 1UH",
    venueTimeZone: "Europe/London",
    eventStartsAt: "2026-12-05T13:00:00.000Z",
    eventLastMomentAt: "2026-12-05T23:00:00.000Z",
    rooms: ["Grand Hall"],
    defaultExpiresAt: "2026-12-12T23:00:00.000Z",
    latestExpiresAt: "2027-01-04T23:00:00.000Z",
    canIssue: true,
    handoff: { id: HANDOFF_ID, compiledAt: "2026-12-01T09:00:00.000Z" },
    issuer: KERRY,
    scope: [
      { instructionId: INS_FLORIST, supplierId: FLORIST, category: "florist", title: "Table centrepieces", detail: "Twelve low arrangements.", arrivalWindow: "07:00-08:00" },
      { instructionId: INS_BAND, supplierId: BAND, category: "music", title: "Band load-in", detail: "Use the service lift.", arrivalWindow: "15:00-15:30" },
      { instructionId: INS_NOTE, supplierId: null, category: "logistics", title: "Load-in access notes", detail: "Side door; clear the pavement by 08:30.", arrivalWindow: null },
    ],
    suppliers: [
      { id: FLORIST, name: "Bloom & Co", category: "florist", contactName: "Sam", email: null, phone: null },
      { id: HARBOUR, name: "Harbour Lights", category: "lighting", contactName: null, email: null, phone: null },
      { id: BAND, name: "The Ceilidh Collective", category: "music", contactName: "Ali", email: null, phone: null },
    ],
    passes: [pass()],
    ...overrides,
  };
}

function packFor(id: string, expiresAt = "2026-12-12T23:00:00.000Z"): SupplierCoordinationPack {
  return {
    id,
    venueId: VENUE_ID,
    handoffPackId: HANDOFF_ID,
    eventId: EVENT_ID,
    supplierId: BAND,
    title: "The Ceilidh Collective",
    contactName: "Ali",
    contactEmail: null,
    contactPhone: null,
    status: "issued",
    sourceSnapshotHash: "a".repeat(64),
    sourceDigest: "b".repeat(64),
    sourceLabel: "Approved snapshot v1",
    safeStatus: "supplier_safe_operations_handoff",
    createdBy: null,
    issuedAt: MADE,
    acknowledgedAt: null,
    expiresAt,
    revokedAt: null,
    createdAt: MADE,
    updatedAt: MADE,
  };
}

function bundleFor(id: string): SupplierCoordinationPackBundle {
  return { pack: { ...packFor(id), status: "draft", issuedAt: null }, items: [], shareTokens: [], acknowledgements: [] };
}

function linkFor(id: string, expiresAt?: string): SupplierCoordinationShareTokenResult {
  return { token: "t".repeat(43), shareUrl: `/supplier-share/${"t".repeat(43)}`, tokenPrefix: "tttttttt", pack: packFor(id, expiresAt) };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-20T10:00:00.000Z"));
  mockGetBoard.mockReset();
  mockCreate.mockReset();
  mockLink.mockReset();
  mockWithdraw.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function openReady(data: SupplierPassBoard = board()): Promise<void> {
  mockGetBoard.mockResolvedValue(data);
  render(<SupplierPassesSection eventId={EVENT_ID} />);
  await screen.findByRole("heading", { name: "Supplier passes" });
  await waitFor(() => { expect(screen.queryByText("Reading the supplier passes…")).toBeNull(); });
}

const LIVE_QUESTION = "Withdraw Bloom & Co's pass? Their link stops opening at once, and a withdrawn pass never gets a new link.";
const BAND_PASS = { id: NEW_PASS, title: "The Ceilidh Collective", supplierId: BAND, supplierName: "The Ceilidh Collective" } as const;
const WITHDRAWN = { status: "revoked", revokedAt: "2026-12-03T09:00:00.000Z", live: false } as const;
const ENDED = { live: false } as const;
const NEVER_LINKED = { status: "draft", live: false, issuedAt: null, link: null } as const;

/** Lets the minute's read set out, land and be drawn. */
async function minuteRead(data: SupplierPassBoard): Promise<void> {
  mockGetBoard.mockResolvedValue(data);
  await act(async () => {
    vi.advanceTimersByTime(60_000);
    await new Promise((done) => { setTimeout(done, 0); });
  });
}

/** The button of a pass's row that asks whether to withdraw it. */
function rowWithdraw(title = "Bloom & Co"): HTMLElement {
  return screen.getByRole("button", { name: `Withdraw ${title}'s pass` });
}

/** The question about a pass, once it stands. */
function questionFor(title = "Bloom & Co"): HTMLElement {
  return screen.getByRole("group", { name: new RegExp(`^Withdraw ${title}'s pass\\?`, "u") });
}

/** Withdraws a pass as staff do: its row's button, then Withdraw in the question that opens. */
function withdrawThroughQuestion(title = "Bloom & Co"): void {
  fireEvent.click(rowWithdraw(title));
  fireEvent.click(within(questionFor(title)).getByRole("button", { name: "Withdraw" }));
}

function boardHeading(): HTMLElement {
  return screen.getByRole("heading", { name: "Supplier passes" });
}

const NOBODY_CAN_TELL = "No answer came, so this page cannot tell whether the pass was withdrawn. If it still stands here as open, withdraw it again.";
const STILL_OPENS = "The pass could not be withdrawn, so its link still opens. Try again.";
const ASK_THE_EVENTS_TEAM = "Only the events team can change passes. Ask them to do it.";
const LOST = new ApiError(0, "Network error", "NETWORK_ERROR");

describe("the supplier passes board", () => {
  it("reads the event's passes with the shared activity status, then shows who has read what", async () => {
    let land: ((value: SupplierPassBoard) => void) | undefined;
    mockGetBoard.mockImplementation(() => new Promise<SupplierPassBoard>((resolve) => { land = resolve; }));
    render(<SupplierPassesSection eventId={EVENT_ID} />);
    expect(screen.getByText("Reading the supplier passes…")).toBeTruthy();
    expect(mockGetBoard).toHaveBeenCalledWith(EVENT_ID, expect.any(AbortSignal));

    const read = { status: "acknowledged" as const, acknowledgedByName: "Sam", note: null, createdAt: "2026-12-02T10:00:00.000Z" };
    const question = { status: "needs_clarification" as const, acknowledgedByName: "Ali", note: "Which lift?", createdAt: "2026-12-02T11:30:00.000Z" };
    await act(async () => {
      land?.(board({
        passes: [
          pass({ acknowledgements: [read], openedAt: "2026-12-02T09:58:00.000Z" }),
          pass({ id: NEW_PASS, title: "The Ceilidh Collective", supplierId: BAND, acknowledgements: [question] }),
        ],
      }));
      await Promise.resolve();
    });

    expect(screen.queryByText("Reading the supplier passes…")).toBeNull();
    expect(screen.getByText("2 passes · 1 read · 1 question waiting")).toBeTruthy();
    const items = screen.getAllByRole("listitem");
    const first = items[0] as HTMLElement;
    const second = items[1] as HTMLElement;
    expect(within(first).getByText("Read")).toBeTruthy();
    expect(within(first).getByText("Read Wed 2 Dec, 10:00. Name given: Sam.")).toBeTruthy();
    expect(within(first).getByText(/Made Tue 1 Dec, 14:02 by Kerry Mackay\. Works until Sat 12 Dec\./u)).toBeTruthy();
    expect(within(second).getByText("Question waiting")).toBeTruthy();
    expect(within(second).getByText("Which lift?")).toBeTruthy();
    expect(within(second).getByText(/Name given on the link: Ali\./u)).toBeTruthy();
  });

  it("says the passes could not be read, and reads them again on request", async () => {
    mockGetBoard.mockRejectedValueOnce(new ApiError(500, "boom", "INTERNAL")).mockResolvedValueOnce(board());
    render(<SupplierPassesSection eventId={EVENT_ID} />);
    expect(await screen.findByText("Couldn't read the supplier passes. Nothing about them has changed.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Read the passes again" }));
    expect(await screen.findByText("Bloom & Co")).toBeTruthy();
    expect(mockGetBoard).toHaveBeenCalledTimes(2);
  });

  it("says which line of a pass the event has moved on from, and offers a fresh one", async () => {
    const guests = { kind: "guests" as const, title: "How many guests", said: "About 120 guests expected.", now: "134 guests, guaranteed." };
    const gone = { kind: "arrival" as const, title: "Your arrival", said: "Arrive at 14:30.\nDoor: the side door.", now: null };
    await openReady(board({ passes: [
      pass({ eventLines: { changed: [guests, gone], arrivalId: null } }),
      pass({ ...BAND_PASS, eventLines: { changed: [], arrivalId: null } }),
      pass({ ...WITHDRAWN, id: "00000000-0000-4000-8000-000000007003", title: "Harbour Lights", supplierId: HARBOUR, eventLines: { changed: [guests], arrivalId: null } }),
    ] }));
    expect(screen.getAllByText(/^The event has changed since this pass was made\. Their page tells them to ask which to go by; a fresh pass says what stands now\.$/u)).toHaveLength(1);
    expect(screen.getByText("Guests: the pass says “About 120 guests expected.” Now: “134 guests, guaranteed.”")).toBeTruthy();
    expect(screen.getByText("Arrival: the pass says “Arrive at 14:30. Door: the side door.” It is no longer on the Day Board.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /fresh pass/iu })).toHaveLength(2);
  });

  it("says how many need what now, on a pass whose numbers the plan has moved on from, the needs that went away too", async () => {
    const dietary = (said: string, now: string) => ({ changed: [{ kind: "dietary" as const, title: "Dietary needs", said, now }], arrivalId: null });
    const none = "No dietary needs are recorded in this plan. Ask the venue whether there are any.";
    await openReady(board({ passes: [
      pass({ eventLines: dietary("6 vegetarian \u00b7 2 no nuts\nOne guest can be in more than one of these.", "7 vegetarian") }),
      pass({ ...BAND_PASS, eventLines: dietary("1 kosher", none) }),
    ] }));
    expect(screen.getByText("Dietary needs: the pass says “6 vegetarian · 2 no nuts.” Now: “7 vegetarian.”")).toBeTruthy();
    expect(screen.getByText(`Dietary needs: the pass says “1 kosher.” Now: “${none}”`)).toBeTruthy();
  });

  it("stays out of the way of someone who may not see the passes", async () => {
    mockGetBoard.mockRejectedValue(new ApiError(403, "Insufficient permissions", "FORBIDDEN"));
    const { container } = render(<SupplierPassesSection eventId={EVENT_ID} />);
    await waitFor(() => { expect(container.textContent).toBe(""); });
  });

  it("lets a hallkeeper read the board but offers nothing to issue or withdraw", async () => {
    await openReady(board({ canIssue: false, issuer: null }));
    expect(screen.getByText("Bloom & Co")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Issue pass" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Withdraw/u })).toBeNull();
    expect(screen.getByText("The events team issue and withdraw passes. Ask them for a change.")).toBeTruthy();
  });

  it("says passes wait for the approved layout, and why Issue pass cannot be pressed yet", async () => {
    await openReady(board({ handoff: null, scope: [], passes: [] }));
    expect(screen.getByText("Passes open once the layout is approved and compiled for this event.")).toBeTruthy();
    const issue = screen.getByRole("button", { name: "Issue pass" });
    expect(issue).toHaveProperty("disabled", true);
    expect(document.getElementById(issue.getAttribute("aria-describedby") ?? "")?.textContent)
      .toBe("A pass shows a supplier their part of the approved layout, so there is nothing to send until it is approved and compiled.");
  });

  it("withdraws a pass only once it has been asked about, says the link no longer opens, and reads the board again", async () => {
    await openReady();
    mockWithdraw.mockResolvedValue({ ...packFor(FLORIST_PASS), status: "revoked", revokedAt: MADE });
    mockGetBoard.mockResolvedValue(board({ passes: [pass(WITHDRAWN)] }));
    fireEvent.click(rowWithdraw());

    expect(mockWithdraw).not.toHaveBeenCalled();
    expect(rowWithdraw().getAttribute("aria-expanded")).toBe("true");
    const question = screen.getByRole("group", { name: LIVE_QUESTION });
    expect(within(question).getByText(LIVE_QUESTION)).toBeTruthy();
    expect(within(question).getAllByRole("button").map((button) => button.textContent)).toEqual(["Keep", "Withdraw"]);
    fireEvent.click(within(question).getByRole("button", { name: "Withdraw" }));

    expect(mockWithdraw.mock.calls).toEqual([[FLORIST_PASS]]);
    expect((await screen.findByRole("status")).textContent)
      .toBe("Bloom & Co: pass withdrawn. The link no longer opens; what they confirmed stays on record.");
    expect(await screen.findByText(/Withdrawn Thu 3 Dec, 09:00\. The link no longer opens\./u)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "No longer open" })).toBeTruthy();
    // The row's buttons went with the pass, so the focus is on the section's name.
    expect(screen.queryByRole("group")).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(boardHeading()); });
  });

  it("shows the withdrawal on its way in the question, where it was asked for", async () => {
    await openReady();
    let land: ((value: SupplierCoordinationPack) => void) | undefined;
    mockWithdraw.mockImplementation(() => new Promise<SupplierCoordinationPack>((resolve) => { land = resolve; }));
    withdrawThroughQuestion();

    const sending = await within(questionFor()).findByRole("button", { name: "Withdrawing…" });
    expect(sending.getAttribute("aria-busy")).toBe("true");
    expect(sending.querySelector("[data-activity-indicator]")).not.toBeNull();
    expect(sending).toHaveProperty("disabled", true);
    expect(within(questionFor()).getByRole("button", { name: "Keep" })).toHaveProperty("disabled", true);
    // The row's own button keeps its words, and nothing closes the question while the answer is out.
    expect(rowWithdraw().textContent).toBe("Withdraw");
    expect(rowWithdraw()).toHaveProperty("disabled", true);
    fireEvent.keyDown(sending, { key: "Escape" });
    expect(questionFor()).toBeTruthy();

    // Somebody who has gone on to something else meanwhile is left there.
    screen.getByRole("button", { name: "Issue pass" }).focus();
    mockGetBoard.mockResolvedValue(board({ passes: [pass(WITHDRAWN)] }));
    await act(async () => { land?.({ ...packFor(FLORIST_PASS), status: "revoked", revokedAt: MADE }); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: "No longer open" })).toBeTruthy();
    expect(screen.queryByRole("group")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Issue pass" }));
  });

  it("keeps the pass when asked to, and puts the focus back", async () => {
    await openReady(board({ passes: [pass(), pass(BAND_PASS)] }));

    fireEvent.click(rowWithdraw());
    const keep = within(questionFor()).getByRole("button", { name: "Keep" });
    keep.focus();
    fireEvent.click(keep);
    await waitFor(() => { expect(document.activeElement).toBe(rowWithdraw()); });
    expect(screen.queryByRole("group")).toBeNull();
    expect(rowWithdraw().getAttribute("aria-expanded")).toBe("false");

    const band = "The Ceilidh Collective";
    fireEvent.click(rowWithdraw(band));
    const send = within(questionFor(band)).getByRole("button", { name: "Withdraw" });
    send.focus();
    fireEvent.keyDown(send, { key: "Escape" });
    await waitFor(() => { expect(document.activeElement).toBe(rowWithdraw(band)); });
    expect(screen.queryByRole("group")).toBeNull();
    expect(rowWithdraw(band).getAttribute("aria-expanded")).toBe("false");

    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it("asks about a pass with no link in words that are true of it", async () => {
    await openReady(board({ passes: [pass(NEVER_LINKED)] }));
    fireEvent.click(rowWithdraw());
    const words = "Withdraw Bloom & Co's pass? No link was made for it, so nobody can open it. A withdrawn pass never gets one.";
    expect(within(screen.getByRole("group", { name: words })).getByText(words)).toBeTruthy();

    // And so are the words of a refusal, and of the withdrawal itself.
    mockWithdraw.mockRejectedValueOnce(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    fireEvent.click(within(questionFor()).getByRole("button", { name: "Withdraw" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The pass could not be withdrawn. Try again.");
    mockWithdraw.mockResolvedValue({ ...packFor(FLORIST_PASS), status: "revoked", revokedAt: MADE });
    mockGetBoard.mockResolvedValue(board({ passes: [pass({ ...NEVER_LINKED, ...WITHDRAWN })] }));
    withdrawThroughQuestion();
    expect((await screen.findByRole("status")).textContent).toBe("Bloom & Co: pass withdrawn. No link to it opens.");
    expect(await screen.findByText(/Withdrawn Thu 3 Dec, 09:00\. No link was ever made for it\./u)).toBeTruthy();
  });

  it("shows a pass as withdrawn once it is known, also when the read that follows does not come", async () => {
    await openReady(board({ passes: [pass(), pass(BAND_PASS)] }));
    mockWithdraw.mockResolvedValue({ ...packFor(FLORIST_PASS), status: "revoked", revokedAt: MADE });
    mockGetBoard.mockRejectedValue(LOST);
    withdrawThroughQuestion();
    expect(await screen.findByText(/Withdrawn Tue 1 Dec, 14:02\. The link no longer opens\./u)).toBeTruthy();
    await waitFor(() => { expect(mockGetBoard).toHaveBeenCalledTimes(2); });
    expect(screen.queryByRole("button", { name: "Withdraw Bloom & Co's pass" })).toBeNull();
    // That pass, and no other.
    expect(rowWithdraw("The Ceilidh Collective")).toHaveProperty("disabled", false);
    await waitFor(() => { expect(document.activeElement).toBe(boardHeading()); });
  });

  it("leaves no question open behind the sheet, and takes no focus from it", async () => {
    await openReady(board({ passes: [pass({ planChangedAt: "2026-12-02T09:00:00.000Z" })] }));
    fireEvent.click(rowWithdraw());
    fireEvent.click(screen.getByRole("button", { name: "Make a fresh pass" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(document.querySelector(".supplier-passes-ask")).toBeNull();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^(?:Close|Cancel)/u }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });

    // An answer that comes while the sheet is open is said on the board, and the focus is not drawn there.
    let land: ((value: SupplierCoordinationPack) => void) | undefined;
    mockWithdraw.mockImplementation(() => new Promise<SupplierCoordinationPack>((resolve) => { land = resolve; }));
    withdrawThroughQuestion();
    fireEvent.click(screen.getByRole("button", { name: "Issue pass" }));
    await screen.findByRole("dialog");
    // The answer is still out, so the row still says what is being done.
    expect(document.querySelector(".supplier-passes-ask")).not.toBeNull();
    const stray = vi.spyOn(boardHeading(), "focus");
    (document.activeElement as HTMLElement).blur();
    await act(async () => {
      land?.({ ...packFor(FLORIST_PASS), status: "revoked", revokedAt: MADE });
      await new Promise((done) => { setTimeout(done, 0); });
    });
    expect(screen.getByText(/pass withdrawn\. The link no longer opens/u)).toBeTruthy();
    expect(stray).not.toHaveBeenCalled();
  });

  it("asks about one pass at a time, and pressing Withdraw again closes the question", async () => {
    await openReady(board({ passes: [pass(), pass(BAND_PASS)] }));
    fireEvent.click(rowWithdraw());
    expect(questionFor()).toBeTruthy();

    fireEvent.click(rowWithdraw("The Ceilidh Collective"));
    expect(screen.getAllByRole("group")).toEqual([questionFor("The Ceilidh Collective")]);
    expect(rowWithdraw().getAttribute("aria-expanded")).toBe("false");
    expect(rowWithdraw("The Ceilidh Collective").getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(rowWithdraw("The Ceilidh Collective"));
    expect(screen.queryByRole("group")).toBeNull();
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it("leaves the question open when the minute's read lands", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-20T10:00:00.000Z"));
    await openReady();
    fireEvent.click(rowWithdraw());
    const keep = within(questionFor()).getByRole("button", { name: "Keep" });
    keep.focus();

    mockGetBoard.mockResolvedValue(board({ passes: [pass({ openedAt: "2026-12-02T09:58:00.000Z" })] }));
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(await screen.findByText("Opened Wed 2 Dec, 09:58; not marked as read yet.")).toBeTruthy();
    expect(screen.getByRole("group", { name: LIVE_QUESTION })).toBeTruthy();
    expect(rowWithdraw().getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(keep);
  });

  it.each([
    ["that a colleague withdraws", WITHDRAWN, /Withdrawn Thu 3 Dec, 09:00\./u],
    ["that ends", ENDED, /Stopped working Sat 12 Dec\./u],
  ] as const)("takes the question away with a pass %s meanwhile", async (_case, change, words) => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-20T10:00:00.000Z"));
    await openReady();
    fireEvent.click(rowWithdraw());
    within(questionFor()).getByRole("button", { name: "Withdraw" }).focus();

    await minuteRead(board({ passes: [pass(change)] }));
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.queryByRole("group")).toBeNull();
    // What held the focus is gone, so the section's name has it.
    expect(document.activeElement).toBe(boardHeading());
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it("draws no focus behind the sheet when a colleague withdraws the pass whose withdrawal is still out", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-20T10:00:00.000Z"));
    await openReady();
    mockWithdraw.mockImplementation(() => new Promise<SupplierCoordinationPack>(() => undefined));
    withdrawThroughQuestion();
    fireEvent.click(screen.getByRole("button", { name: "Issue pass" }));
    await screen.findByRole("dialog");
    const stray = vi.spyOn(boardHeading(), "focus");
    (document.activeElement as HTMLElement).blur();
    await minuteRead(board({ passes: [pass(WITHDRAWN)] }));
    expect(screen.getByText(/Withdrawn Thu 3 Dec, 09:00\./u)).toBeTruthy();
    expect(stray).not.toHaveBeenCalled();
  });

  it("leaves somebody who is elsewhere where they are when a colleague withdraws the pass", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-20T10:00:00.000Z"));
    await openReady();
    fireEvent.click(rowWithdraw());
    screen.getByRole("button", { name: "Issue pass" }).focus();
    await minuteRead(board({ passes: [pass(WITHDRAWN)] }));
    expect(screen.queryByRole("group")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Issue pass" }));
  });

  it("lets a refusal go with a pass that ends: nothing is left to try again", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-20T10:00:00.000Z"));
    await openReady();
    mockWithdraw.mockRejectedValueOnce(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    withdrawThroughQuestion();
    expect((await screen.findByRole("alert")).textContent).toBe(STILL_OPENS);
    await minuteRead(board({ passes: [pass(ENDED)] }));
    expect(screen.getByText(/Stopped working Sat 12 Dec\./u)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reads the board again after a withdrawal even while the minute's read is still out, and keeps the newer answer", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-20T10:00:00.000Z"));
    await openReady();
    let landPoll: ((value: SupplierPassBoard) => void) | undefined;
    mockGetBoard.mockImplementationOnce(() => new Promise<SupplierPassBoard>((resolve) => { landPoll = resolve; }));
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(mockGetBoard).toHaveBeenCalledTimes(2);

    mockWithdraw.mockResolvedValue({ ...packFor(FLORIST_PASS), status: "revoked", revokedAt: MADE });
    mockGetBoard.mockResolvedValueOnce(board({ passes: [pass(WITHDRAWN)] }));
    withdrawThroughQuestion();
    await waitFor(() => { expect(mockGetBoard).toHaveBeenCalledTimes(3); });
    expect(await screen.findByRole("heading", { name: "No longer open" })).toBeTruthy();

    // The older read, answering late with the pass still open, changes nothing.
    await act(async () => { landPoll?.(board()); await Promise.resolve(); });
    expect(screen.getByRole("heading", { name: "No longer open" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Withdraw Bloom & Co's pass" })).toBeNull();
  });

  it("says that nobody can tell when a withdrawal's answer is lost, and reads the board again: the pass still open", async () => {
    await openReady(board({ passes: [pass(), pass(BAND_PASS)] }));
    mockWithdraw.mockRejectedValue(LOST);
    withdrawThroughQuestion();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(NOBODY_CAN_TELL);
    expect(within(alert.closest("li") as HTMLElement).getByRole("heading", { name: "Bloom & Co" })).toBeTruthy();
    await waitFor(() => { expect(mockGetBoard).toHaveBeenCalledTimes(2); });
    // The row may be about to move, so the focus is on the section's name.
    await waitFor(() => { expect(document.activeElement).toBe(boardHeading()); });
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();

    // The board still has it open: it is asked about again, and sent again.
    mockWithdraw.mockResolvedValue({ ...packFor(FLORIST_PASS), status: "revoked", revokedAt: MADE });
    mockGetBoard.mockResolvedValue(board({ passes: [pass(WITHDRAWN), pass(BAND_PASS)] }));
    fireEvent.click(rowWithdraw());
    expect(mockWithdraw).toHaveBeenCalledTimes(1);
    fireEvent.click(within(questionFor()).getByRole("button", { name: "Withdraw" }));
    expect(mockWithdraw.mock.calls).toEqual([[FLORIST_PASS], [FLORIST_PASS]]);
    // The doubt is about the press before, so it goes while this one is on its way.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(await screen.findByRole("heading", { name: "No longer open" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says that nobody can tell when a withdrawal's answer is lost, and reads the board again: the pass withdrawn", async () => {
    await openReady();
    mockWithdraw.mockRejectedValue(LOST);
    mockGetBoard.mockResolvedValue(board({ passes: [pass(WITHDRAWN)] }));
    withdrawThroughQuestion();

    // The row says it, with its time, so nothing is in doubt any more.
    expect(await screen.findByText(/Withdrawn Thu 3 Dec, 09:00\. The link no longer opens\./u)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(boardHeading()); });
  });

  const failed = (status: number): ApiError => status === 0 ? LOST : new ApiError(status, `The API's words for ${String(status)}.`, "REFUSED");
  it.each<[string, readonly number[], string, "heading" | "row"]>([
    ["a server's failure is a lost answer", [500], NOBODY_CAN_TELL, "heading"],
    ["too many requests, on a first press", [429], STILL_OPENS, "row"],
    ["too many requests, after a lost answer", [0, 429], NOBODY_CAN_TELL, "heading"],
    ["not allowed, on a first press", [403], ASK_THE_EVENTS_TEAM, "row"],
    ["not allowed, after a lost answer", [0, 403], ASK_THE_EVENTS_TEAM, "heading"],
    ["too many requests, after a lost answer and a refusal that says nothing of it", [0, 403, 429], NOBODY_CAN_TELL, "heading"],
    ["a refusal in the API's own words", [0, 409], "The API's words for 409.", "row"],
    ["too many requests, after a refusal that settled it", [0, 409, 429], STILL_OPENS, "row"],
  ])("says a refusal is a refusal, unless the press before it was lost: %s", async (_case, answers, words, focus) => {
    await openReady();
    for (const [index, status] of answers.entries()) {
      mockWithdraw.mockRejectedValueOnce(failed(status));
      withdrawThroughQuestion();
      await waitFor(() => {
        expect(mockWithdraw).toHaveBeenCalledTimes(index + 1);
        expect(screen.queryByRole("group")).toBeNull();
        expect(screen.getByRole("alert")).toBeTruthy();
      });
    }
    expect(screen.getByRole("alert").textContent).toBe(words);
    await waitFor(() => { expect(document.activeElement).toBe(focus === "heading" ? boardHeading() : rowWithdraw()); });
  });

  it("keeps what is not known of one pass while another is withdrawn", async () => {
    await openReady(board({ passes: [pass(), pass(BAND_PASS)] }));
    mockWithdraw.mockRejectedValueOnce(LOST);
    withdrawThroughQuestion();
    expect((await screen.findByRole("alert")).textContent).toBe(NOBODY_CAN_TELL);

    mockWithdraw.mockResolvedValueOnce({ ...packFor(NEW_PASS), status: "revoked", revokedAt: MADE });
    mockGetBoard.mockResolvedValue(board({ passes: [pass(), pass({ ...BAND_PASS, ...WITHDRAWN })] }));
    withdrawThroughQuestion("The Ceilidh Collective");
    expect(await screen.findByRole("heading", { name: "No longer open" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe(NOBODY_CAN_TELL);

    mockWithdraw.mockRejectedValueOnce(failed(429));
    withdrawThroughQuestion();
    await waitFor(() => {
      expect(mockWithdraw).toHaveBeenCalledTimes(3);
      expect(screen.queryByRole("group")).toBeNull();
      expect(screen.getByRole("alert").textContent).toBe(NOBODY_CAN_TELL);
    });
  });

  it("says when the plan changed after a pass was made, and offers a fresh pass for that supplier", async () => {
    await openReady(board({ passes: [pass({ planChangedAt: "2026-12-03T16:10:00.000Z" })] }));
    expect(screen.getByText("The plan changed on Thu 3 Dec at 16:10, after this pass was made. Make a fresh pass so they see it.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Make a fresh pass" }));
    const dialog = await screen.findByRole("dialog", { name: "Fresh pass for Bloom & Co" });
    expect(within(dialog).getByLabelText<HTMLSelectElement>("Supplier").value).toBe(`supplier:${FLORIST}`);
    expect(within(dialog).getByRole<HTMLInputElement>("checkbox", { name: /Table centrepieces/u }).checked).toBe(true);
  });
});

describe("the Issue pass sheet", () => {
  async function openSheet(data: SupplierPassBoard = board()): Promise<HTMLElement> {
    await openReady(data);
    fireEvent.click(screen.getByRole("button", { name: "Issue pass" }));
    return screen.findByRole("dialog", { name: "Issue pass" });
  }

  it("opens on the supplier on the plan who has no pass yet, with their part ticked and what they will see said", async () => {
    const dialog = await openSheet();
    expect(within(dialog).getByLabelText<HTMLSelectElement>("Supplier").value).toBe(`supplier:${BAND}`);
    expect(within(dialog).getByLabelText<HTMLInputElement>("Addressed to").value).toBe("Ali");
    expect(within(dialog).getByRole<HTMLInputElement>("checkbox", { name: /Band load-in/u }).checked).toBe(true);
    expect(within(dialog).getByRole<HTMLInputElement>("checkbox", { name: /Load-in access notes/u }).checked).toBe(false);
    // Another supplier's part is never offered.
    expect(within(dialog).queryByRole("checkbox", { name: /Table centrepieces/u })).toBeNull();
    expect(within(dialog).getByLabelText<HTMLInputElement>("Last day the link opens").value).toBe("2026-12-12");
    expect(within(dialog).getByText("The Ceilidh Collective will see Saturday 5 December, Grand Hall, the 1 part you ticked, with any arrival times, the venue's address and you as their contact (Kerry Mackay, 0141 496 0100).")).toBeTruthy();
    expect(within(dialog).getByText("Each part goes word for word, so read it first: a price or a client's details written in one goes too. "
      + "Nothing else shows them prices, the client's details, other suppliers' parts or anything you did not tick.")).toBeTruthy();
  });

  // The note goes on the pass whole, so whoever makes the pass reads it whole
  // here, to its last line.
  it("shows all of a part before it goes on a pass, however long its note", async () => {
    const note = `${"Use the service lift. ".repeat(60)}\nMrs Fraser pays the balance on the night: ring 0141 496 0199.`;
    const dialog = await openSheet({
      ...board(),
      scope: [{ instructionId: INS_BAND, supplierId: BAND, category: "music", title: "Band load-in", detail: note, arrivalWindow: null }],
    });
    const shown = within(dialog).getByText(/Use the service lift\./u);
    expect(shown.textContent).toBe(note);
    // happy-dom lays nothing out, so the rule that would cut it is read.
    const rule = new RegExp(String.raw`\.${shown.className} \{([^}]*)\}`, "u").exec(await readFile(resolve("src/components/supplier-passes/supplier-passes.css"), "utf8"))?.[1];
    expect(rule).toBeDefined();
    expect(rule).not.toMatch(/line-clamp|overflow:|max-height|text-overflow/u);
  });

  it("makes the pass and its link, hands back a message that carries the essentials, and copies it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const dialog = await openSheet();
    mockCreate.mockResolvedValue(bundleFor(NEW_PASS));
    mockLink.mockResolvedValue(linkFor(NEW_PASS));
    fireEvent.click(within(dialog).getByRole("button", { name: "Make the pass" }));

    await waitFor(() => { expect(mockLink).toHaveBeenCalledWith(NEW_PASS, {}); });
    expect(mockCreate).toHaveBeenCalledWith({
      handoffPackId: HANDOFF_ID,
      supplierInstructionIds: [INS_BAND],
      supplierId: BAND,
      title: "The Ceilidh Collective",
      contactName: "Ali",
    });
    expect(await screen.findByRole("heading", { name: "Pass ready for The Ceilidh Collective" })).toBeTruthy();
    const message = screen.getByLabelText<HTMLTextAreaElement>("Message to send").value;
    expect(message).toBe([
      "Trades Hall Glasgow: your brief for Saturday 5 December, Grand Hall.",
      "Arrive 15:00-15:30 (Band load-in).",
      "Address: 85 Glassford Street, Glasgow G1 1UH.",
      "Questions: Kerry Mackay, 0141 496 0100.",
      `Your brief: ${window.location.origin}/supplier-share/${"t".repeat(43)}`,
      "The link works until Sat 12 Dec.",
    ].join("\n"));

    fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
    expect(await screen.findByText("Message copied.")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(message);

    mockGetBoard.mockResolvedValue(board());
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    await waitFor(() => { expect(mockGetBoard).toHaveBeenCalledTimes(2); });
  });

  it.each<[string, string | null, string, string]>([
    ["no arrival time", null, "the 1 part you ticked (no arrival time is written on it)",
      "It carries the day, the address and who to ask for, so it still helps with no signal. No arrival time is written on these parts, so the message gives none: tell them when to arrive."],
    ["an arrival time", "15:00-15:30", "the 1 part you ticked, with any arrival times",
      "It carries the day, the arrival time, the address and who to ask for, so it still helps with no signal."],
  ])("says before and after the pass is made only what it and its message hold: %s", async (_case, arrivalWindow, parts, carries) => {
    const dialog = await openSheet(board({
      scope: [
        { instructionId: INS_BAND, supplierId: BAND, category: "music", title: "Band load-in", detail: "Use the service lift.", arrivalWindow },
        // Offered, and not ticked: its time is on neither the pass nor the message.
        { instructionId: INS_NOTE, supplierId: null, category: "logistics", title: "Load-in access notes", detail: "Side door.", arrivalWindow: "08:00-08:30" },
      ],
    }));
    expect(within(dialog).getByText(/^The Ceilidh Collective will see/u).textContent)
      .toBe(`The Ceilidh Collective will see Saturday 5 December, Grand Hall, ${parts}, the venue's address and you as their contact (Kerry Mackay, 0141 496 0100).`);
    mockCreate.mockResolvedValue(bundleFor(NEW_PASS));
    mockLink.mockResolvedValue(linkFor(NEW_PASS));
    fireEvent.click(within(dialog).getByRole("button", { name: "Make the pass" }));

    expect((await screen.findByText(/^Copy the message and send it/u)).textContent)
      .toBe(`Copy the message and send it by text, WhatsApp or email. ${carries}`);
    const message = screen.getByLabelText<HTMLTextAreaElement>("Message to send").value;
    expect(message.includes("Arrive ")).toBe(arrivalWindow !== null);
  });

  it("replaces the supplier's open pass, saying so first, so one supplier never holds two", async () => {
    const dialog = await openSheet();
    fireEvent.change(within(dialog).getByLabelText("Supplier"), { target: { value: `supplier:${FLORIST}` } });
    expect(within(dialog).getByText("Their earlier pass, made Tue 1 Dec, 14:02, stops working when this one is made. What they confirmed on it stays on record, and their page will say what changed for them.")).toBeTruthy();
    mockCreate.mockResolvedValue(bundleFor(NEW_PASS));
    mockLink.mockResolvedValue(linkFor(NEW_PASS));
    fireEvent.click(within(dialog).getByRole("button", { name: "Make the pass" }));
    await waitFor(() => { expect(mockLink).toHaveBeenCalledWith(NEW_PASS, { supersedesPackId: FLORIST_PASS }); });
  });

  it("sends a chosen stop date as the end of that day on the venue's clock", async () => {
    const dialog = await openSheet();
    fireEvent.change(within(dialog).getByLabelText("Last day the link opens"), { target: { value: "2026-12-08" } });
    mockCreate.mockResolvedValue(bundleFor(NEW_PASS));
    mockLink.mockResolvedValue(linkFor(NEW_PASS, "2026-12-08T23:59:00.000Z"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Make the pass" }));
    await waitFor(() => { expect(mockCreate).toHaveBeenCalled(); });
    expect(mockCreate.mock.calls[0]?.[0]).toMatchObject({ expiresAt: "2026-12-08T23:59:00.000Z" });
  });

  it("will not make a pass with nothing on it, or past the latest stop date, and says why", async () => {
    const dialog = await openSheet();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Band load-in/u }));
    expect(within(dialog).getByRole("button", { name: "Make the pass" })).toHaveProperty("disabled", true);
    expect(within(dialog).getByText("Tick at least one part to put on the pass.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Band load-in/u }));
    fireEvent.change(within(dialog).getByLabelText("Last day the link opens"), { target: { value: "2027-02-01" } });
    expect(within(dialog).getByText("A pass can stay open until Mon 4 Jan at the latest.")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Make the pass" })).toHaveProperty("disabled", true);
  });

  it("asks for a stop date when the event has no date in the Diary", async () => {
    const dialog = await openSheet(board({ eventStartsAt: null, eventLastMomentAt: null, defaultExpiresAt: null, latestExpiresAt: "2026-12-20T10:00:00.000Z", rooms: [] }));
    expect(within(dialog).getByText("The event has no date in the Diary yet, so choose the day this pass stops working.")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Make the pass" })).toHaveProperty("disabled", true);
  });

  it("keeps the form and says the refusal in the API's own plain words", async () => {
    const dialog = await openSheet();
    mockCreate.mockRejectedValue(new ApiError(422, "That day has already passed. Choose a later day for the pass to stop working.", "PASS_EXPIRY_PAST"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Make the pass" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("That day has already passed. Choose a later day for the pass to stop working.");
    expect(within(dialog).getByRole("button", { name: "Make the pass" })).toBeTruthy();
    expect(mockLink).not.toHaveBeenCalled();
  });

  it("says a pass whose link was refused waits as Not sent, and makes the link on request", async () => {
    const dialog = await openSheet();
    mockCreate.mockResolvedValue(bundleFor(NEW_PASS));
    mockLink.mockRejectedValueOnce(new ApiError(429, "Too many requests", "RATE_LIMITED")).mockResolvedValueOnce(linkFor(NEW_PASS));
    fireEvent.click(within(dialog).getByRole("button", { name: "Make the pass" }));
    expect((await within(dialog).findByRole("alert")).textContent)
      .toBe("The pass for The Ceilidh Collective was made, but its link was not. Nothing was sent.");
    expect(within(dialog).getByText("It waits on the board as “Not sent” until its link is made.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Make the link" }));
    expect(await screen.findByRole("heading", { name: "Pass ready for The Ceilidh Collective" })).toBeTruthy();
    expect(mockLink).toHaveBeenCalledTimes(2);
  });

  it("selects the message when the device will not copy", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) }, configurable: true });
    const dialog = await openSheet();
    mockCreate.mockResolvedValue(bundleFor(NEW_PASS));
    mockLink.mockResolvedValue(linkFor(NEW_PASS));
    fireEvent.click(within(dialog).getByRole("button", { name: "Make the pass" }));
    fireEvent.click(await screen.findByRole("button", { name: "Copy link only" }));
    expect(await screen.findByText("This device would not copy. The message is selected: copy it with your keyboard, or press and hold.")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText("Message to send"));
  });

  it("closes on Escape before anything is made, and changes nothing", async () => {
    const dialog = await openSheet();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockGetBoard).toHaveBeenCalledTimes(1);
  });

  it("makes a new link to an existing pass after saying the old link stops, naming the pass's own maker", async () => {
    await openReady(board({ issuer: { name: "Rory Bell", phone: null } }));
    fireEvent.click(screen.getByRole("button", { name: "New link" }));
    const dialog = await screen.findByRole("dialog", { name: "New link for Bloom & Co" });
    expect(within(dialog).getByText("This makes a new link to Bloom & Co's pass. The link sent before stops working as soon as this one is made.")).toBeTruthy();
    mockLink.mockResolvedValue(linkFor(FLORIST_PASS));
    fireEvent.click(within(dialog).getByRole("button", { name: "Make the new link" }));
    await waitFor(() => { expect(mockLink).toHaveBeenCalledWith(FLORIST_PASS, {}); });
    const message = (await screen.findByLabelText<HTMLTextAreaElement>("Message to send")).value;
    expect(message).toContain("Questions: Kerry Mackay, 0141 496 0100.");
    expect(message).toContain("Arrive 07:00-08:00 (Table centrepieces).");
  });
});
