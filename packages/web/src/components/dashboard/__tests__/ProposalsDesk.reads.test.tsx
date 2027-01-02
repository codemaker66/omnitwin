import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { WEDDING, answerOf, came, invoiceOf } from "../../../test/invoices.js";
import type { AuthUser } from "../../../stores/auth-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ProposalsDesk, STEP_SETTLE_MS } from "../ProposalsDesk.js";
import { forgetProposalMemory } from "../proposals/proposal-memory.js";
import { LIMIT_SPREAD_MS } from "../proposals/use-after-limit.js";

// ---------------------------------------------------------------------------
// What the Proposals desk asks of the API. It answers two hundred questions a
// minute for each member of staff, so stepping through the list with Next must
// cost next to nothing, and a question that was refused for being one too many
// is asked again by itself, once, when it can be answered.
//
// The stand-in is the network itself: every request is counted, whichever part
// of the page makes it, and each is answered after a hundred milliseconds. The
// clock is the test's own.
// ---------------------------------------------------------------------------

const ANSWERED_AFTER_MS = 100;
const ADA: AuthUser = { id: "u1", email: "ada@example.test", role: "staff", platformRole: "none", venueId: "v1", name: "Ada Fraser" };
const NOW = "2026-12-26T12:00:00.000Z";
const HASH = "c".repeat(64);
/** Everything an accepted proposal is shown with, besides itself; the contract comes with the agreement. Its invoices are asked for as one is opened. */
const PARTS = ["agreement", "bill-to", "comments", "deposit", "history", "payments", "versions/latest"] as const;

type Row = Readonly<Record<string, unknown>>;

const proposalRow = (n: number, overrides: Row = {}): Row => ({
  id: `p${String(n)}`, venueId: "v1", opportunityId: null, enquiryId: null, configurationId: null, title: `Dinner ${String(n)}`, status: "accepted",
  currentVersion: 1, shareCode: null, sentAt: "2026-12-20T10:00:00.000Z", createdBy: "u1", createdAt: "2026-12-19T09:00:00.000Z",
  updatedAt: "2026-12-21T09:00:00.000Z", deletedAt: null, dealTitle: null, clientName: "Ada Client", eventDate: "2027-11-20", guestCount: 120,
  eventType: "wedding", latestTotalMinor: 250_000, latestCurrency: "GBP", linkOpenedAt: null, sentVersion: 1, linkOpen: true, deposit: null, agreement: null,
  ...overrides,
});

const CONTRACT = {
  acceptedVersion: 1, clientEmail: "client@example.test",
  versions: [{
    id: "9d1c0b2a-3e4f-4a5b-8c6d-7e8f9a0b1c2d", version: 1, proposalVersion: 1, documentHash: HASH, createdAt: "2026-12-22T10:00:00.000Z",
    createdByLabel: null, signature: null,
    document: {
      schemaVersion: "venviewer.contract.v1", contractVersion: 1, preparedAt: "2026-12-22T10:00:00.000Z",
      venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street" }, client: { name: "Ada Client", email: "client@example.test" },
      proposal: { title: "Dinner", version: 1, versionHash: "b".repeat(64) },
      event: { eventDate: null, guestCount: null, occasion: null, roomName: null, roomSlug: null }, quote: null, terms: "1. Deposit 25%.",
    },
  }],
};
const AGREEMENT = {
  today: "2026-12-26", toRecord: { contractVersion: 1, documentHash: HASH, signerName: "Ada Client" }, venueTerms: "1. Deposit 25%.", recorded: [],
  agreement: { state: "to_sign", why: null, version: 1, onLink: true, signerName: null, signedOn: null, how: null, toSign: true },
};
const ANSWERS: Readonly<Record<string, unknown>> = {
  invoices: answerOf(invoiceOf(WEDDING)),
  history: [], comments: [], contract: CONTRACT, agreement: { ...AGREEMENT, contract: CONTRACT }, deposit: { availability: "off", requests: [] },
  payments: {
    today: "2026-12-26", open: true, acceptedTotalMinor: 250_000, currency: "GBP", receivedMinor: 0, givenBackMinor: 0, heldMinor: 0, payments: [],
    invoices: [{ part: 1, name: "Deposit", amountMinor: 62_500 }, { part: 2, name: "Balance", amountMinor: 187_500 }],
  },
  "versions/latest": {
    id: "version-1", proposalId: "p1", version: 1, sourceHash: "a".repeat(64), createdBy: "u1", createdAt: "2026-12-19T09:00:00.000Z",
    payload: {
      schemaVersion: "venviewer.proposal-version.v1", title: "Dinner", clientMessage: null, configurationId: null, layoutRevision: null, capacityNote: null, quote: null,
    },
  },
};

/** What is answered otherwise than at first. */
let since: Readonly<Record<string, unknown>> = {};
/** The proposals that exist, in the order they are listed. */
let existing: readonly Row[] = [];
/** Every request made, by its path, oldest first. */
let asked: string[] = [];
/** The requests refused for being too many in the minute, while this says so. */
let refused: (path: string) => boolean = () => false;
let seen: "visible" | "hidden" = "visible";

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function answer(path: string): Response {
  if (refused(path)) return json(429, { error: "Too many requests — please slow down.", code: "RATE_LIMITED", retryAfterSeconds: 42 });
  if (path === "/proposals/desk") return json(200, { data: existing, meta: { total: existing.length, limit: 50, offset: 0 }, statusCounts: { accepted: existing.length } });
  if (/^\/venues\/[^/]+\/spaces$/u.test(path)) return json(200, { data: [] });
  const [, id = "", part = ""] = /^\/proposals\/([^/]+)\/?(.*)$/u.exec(path) ?? [];
  const found = existing.find((row) => row["id"] === id);
  if (found !== undefined && part === "") return json(200, { data: found });
  const said = since[part] ?? ANSWERS[part];
  return found === undefined || said === undefined ? json(404, { error: "Not found", code: "NOT_FOUND" }) : json(200, { data: said });
}

/** The parts of one proposal that were asked for, in the order of their names. */
const partsOf = (id: string): readonly string[] =>
  asked.filter((path) => path.startsWith(`/proposals/${id}/`)).map((path) => path.slice(`/proposals/${id}/`.length)).sort();
/** Time goes by in small steps, as the page draws, and asks for what it needs next, only between them; a long wait goes faster until its end. */
async function pass(ms: number): Promise<void> {
  for (let left = ms; left > 0;) {
    const step = left > 10_000 ? 5_000 : Math.min(left, 50);
    await act(async () => { await vi.advanceTimersByTimeAsync(step); });
    left -= step;
  }
}
const rooms = (): readonly string[] => asked.filter((path) => path.endsWith("/spaces"));
/** One tick of the clock, and one for what the page then asks to have left it. */
const moment = async (): Promise<void> => { await pass(1); await pass(1); };
/** Long enough for whatever has been asked to be answered, and what that asks for in turn. */
const settle = (): Promise<void> => pass(ANSWERED_AFTER_MS * 5);

async function openFirst(strict = false): Promise<void> {
  render(strict ? <StrictMode><ProposalsDesk /></StrictMode> : <ProposalsDesk />);
  await settle();
  fireEvent.click(screen.getByTestId(`proposal-row-${String(existing[0]?.["id"])}`));
}
/** Next, `times` times, each press `everyMs` after the last. */
async function stepOn(times: number, everyMs: number): Promise<void> {
  for (let step = 0; step < times; step += 1) {
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await pass(everyMs);
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  vi.setSystemTime(NOW);
  forgetProposalMemory();
  existing = Array.from({ length: 12 }, (_, index) => proposalRow(index + 1));
  asked = [];
  since = {};
  refused = () => false;
  seen = "visible";
  vi.stubGlobal("fetch", (input: string) => {
    const path = new URL(input, "http://api.test").pathname;
    asked.push(path);
    const said = answer(path);
    return new Promise<Response>((resolve) => { setTimeout(() => { resolve(said); }, ANSWERED_AFTER_MS); });
  });
  useAuthStore.getState().setUser(ADA);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => seen);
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
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("what stepping through the proposals asks of the API", () => {
  it("asks for the one opened from the list at once, each part of it once, and the contract with its agreement", async () => {
    await openFirst();
    // Its own answer, and then everything that stands with it: nothing waits here.
    await pass(ANSWERED_AFTER_MS - 1);
    await moment();
    expect(partsOf("p1")).toEqual(PARTS);
    await settle();
    expect(asked.filter((path) => path.startsWith("/proposals/p1"))).toHaveLength(PARTS.length + 1);
    expect(screen.getByTestId("contract-version").textContent).toContain("Version 1, prepared");
  });

  it("asks nothing for its invoices until one of them is opened, and then for that one alone", async () => {
    await openFirst();
    await settle();
    // No press is taken in the half second after the section has come: it moved what stood there.
    await settle();
    expect([partsOf("p1"), screen.getAllByRole("button", { name: /^See the paper/u }).length]).toEqual([PARTS, 2]);
    asked = [];
    fireEvent.click(screen.getByRole("button", { name: "See the paper: Balance" }));
    await settle();
    expect([asked, screen.queryByTestId("invoice-paper") !== null]).toEqual([["/proposals/p1/invoices"], true]);
  });

  it("asks for an open invoice alone every forty seconds, and for the payments and whom it is for once where it has become another one", async () => {
    await openFirst();
    await settle();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "See the paper: Deposit" }));
    await settle();
    asked = [];
    await pass(40_000);
    await settle();
    expect(asked).toEqual(["/proposals/p1/invoices"]);
    asked = [];
    since = { invoices: answerOf(invoiceOf(WEDDING, { happened: [came(100_000)] })) };
    await pass(39_000);
    await settle();
    // The paper, what stands round it, and the paper once more as the payments have come.
    expect([...asked].sort()).toEqual(["/proposals/p1/bill-to", "/proposals/p1/invoices", "/proposals/p1/invoices", "/proposals/p1/payments"]);
    asked = [];
    await pass(40_000);
    expect(asked).toEqual(["/proposals/p1/invoices"]);
  });

  // A development build asks for some of it twice as a page is first drawn, and never as the reader steps on.
  it.each([[150, false], [300, false], [450, false], [300, true]])("asks for each proposal alone while Next is pressed every %i ms, and for what stands with the last one once (development build: %s)", async (everyMs, strict) => {
    await openFirst(strict);
    await settle();
    asked = [];
    await stepOn(10, everyMs);
    await settle();
    const passed = Array.from({ length: 9 }, (_, index) => `/proposals/p${String(index + 2)}`);
    expect(asked.slice(0, 10)).toEqual([...passed, "/proposals/p11"]);
    expect(partsOf("p11")).toEqual(PARTS);
    expect(asked).toHaveLength(10 + PARTS.length);
    expect(screen.getByTestId("contract-version").textContent).toContain("Version 1, prepared");
  });

  it("asks once the person has stopped there, whether they came with Next or the keyboard, and says meanwhile that it is reading", async () => {
    await openFirst();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await pass(ANSWERED_AFTER_MS + STEP_SETTLE_MS - 1);
    expect(partsOf("p2")).toEqual([]);
    const panel = within(screen.getByTestId("contract-panel"));
    expect(panel.getByText("Reading the contract…")).toBeTruthy();
    await moment();
    expect(partsOf("p2")).toEqual(PARTS);
    await settle();
    fireEvent.keyDown(screen.getByRole("heading", { level: 2, name: "Dinner 2" }), { key: "j" });
    await pass(ANSWERED_AFTER_MS + STEP_SETTLE_MS - 1);
    expect(partsOf("p3")).toEqual([]);
    await moment();
    expect(partsOf("p3")).toEqual(PARTS);
  });

  it("asks at once for the one that is passed by when its row is pressed", async () => {
    await openFirst();
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await pass(ANSWERED_AFTER_MS + 1);
    expect(partsOf("p2")).toEqual([]);
    fireEvent.click(screen.getByTestId("proposal-row-p2"));
    await moment();
    expect(partsOf("p2")).toEqual(PARTS);
    await settle();
    await pass(STEP_SETTLE_MS);
    expect(partsOf("p2")).toEqual(PARTS);
  });

  it("asks for a venue's rooms once a visit, and only where a version can be written", async () => {
    existing = [
      proposalRow(1), proposalRow(2, { status: "draft", sentVersion: null }), proposalRow(3, { status: "draft", sentVersion: null }),
      proposalRow(4, { status: "draft", sentVersion: null, venueId: "v2" }),
    ];
    await openFirst();
    await settle();
    // The desk keeps its own order: each is opened by its row.
    const open = async (id: string): Promise<void> => {
      fireEvent.click(screen.getByTestId(`proposal-row-${id}`));
      await settle();
    };
    expect(rooms()).toEqual([]);
    for (const id of ["p2", "p3", "p2", "p1", "p3"]) await open(id);
    expect(rooms()).toEqual(["/venues/v1/spaces"]);
    await open("p4");
    expect(rooms()).toEqual(["/venues/v1/spaces", "/venues/v2/spaces"]);
  });

  it("asks for the rooms again with the next one opened, where they could not be read", async () => {
    existing = [proposalRow(1, { status: "draft", sentVersion: null }), proposalRow(2, { status: "draft", sentVersion: null })];
    refused = (path) => path.endsWith("/spaces");
    await openFirst();
    await settle();
    refused = () => false;
    fireEvent.click(screen.getByTestId("proposal-row-p2"));
    await settle();
    await pass(120_000);
    expect(rooms()).toEqual(["/venues/v1/spaces", "/venues/v1/spaces"]);
  });
});

describe("a part refused because too much was asked in one minute", () => {
  /** What the refusal says is left of the minute. */
  const LEFT_MS = 42_000;
  const partOfTheFirst = (path: string): boolean => path.startsWith("/proposals/p1/");
  const soon = (so: string): string => `Too much was asked of Venviewer in a short time, so ${so}. This page tries again by itself in a minute.`;
  const later = (so: string, press = "Try again"): string => `Too much was asked of Venviewer in a short time, so ${so}. Wait a minute, then press ${press}.`;

  it("says so in each part, and asks for each once more by itself when the minute is over, not all at once", async () => {
    let draws = 0;
    vi.spyOn(Math, "random").mockImplementation(() => { draws += 1; return (draws % 7) / 7; });
    refused = partOfTheFirst;
    await openFirst();
    await settle();
    // Nothing that is refused is asked for a second time meanwhile, by another address or by the same.
    expect(partsOf("p1")).toEqual(PARTS);
    for (const so of [
      "the contract could not be read", "the deposit could not be read", "the payments the venue wrote down could not be read",
      "the client conversation could not be read", "this proposal's history could not be read", "version 1 could not be read",
    ]) expect(screen.getByText(soon(so)), so).toBeTruthy();
    refused = () => false;
    asked = [];
    // The last of them was refused within half a second of now.
    await pass(LEFT_MS - ANSWERED_AFTER_MS * 5);
    expect(asked).toEqual([]);
    await pass(LIMIT_SPREAD_MS[0] + (LIMIT_SPREAD_MS[1] - LIMIT_SPREAD_MS[0]) / 2);
    expect(partsOf("p1").length).toBeGreaterThan(0);
    expect(partsOf("p1").length).toBeLessThan(PARTS.length);
    await pass(LIMIT_SPREAD_MS[1]);
    expect(partsOf("p1")).toEqual(PARTS);
    expect(screen.queryByText(/Too much was asked/u)).toBeNull();
    expect(screen.getByTestId("contract-version").textContent).toContain("Version 1, prepared");
    await pass(600_000);
    expect(partsOf("p1")).toEqual(PARTS);
  });

  it("is left to the person when it is refused once more, and Try again still asks", async () => {
    refused = (path) => path === "/proposals/p1/agreement";
    await openFirst();
    await settle();
    await pass(LEFT_MS + LIMIT_SPREAD_MS[1]);
    await settle();
    expect(partsOf("p1").filter((part) => part === "agreement")).toHaveLength(2);
    const panel = within(screen.getByTestId("contract-panel"));
    expect(panel.getByRole("alert").textContent).toBe(later("the contract could not be read"));
    await pass(600_000);
    expect(partsOf("p1").filter((part) => part === "agreement")).toHaveLength(2);
    expect(partsOf("p1")).not.toContain("contract");
    refused = () => false;
    fireEvent.click(panel.getByRole("button", { name: "Try again" }));
    await settle();
    expect(partsOf("p1").filter((part) => part === "agreement")).toHaveLength(3);
    expect(panel.queryByRole("alert")).toBeNull();
  });

  it("waits while nobody is looking at the page, and is asked for once when somebody is", async () => {
    refused = partOfTheFirst;
    await openFirst();
    await settle();
    refused = () => false;
    asked = [];
    seen = "hidden";
    await pass(600_000);
    expect(asked).toEqual([]);
    seen = "visible";
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await pass(LIMIT_SPREAD_MS[1]);
    await settle();
    expect(partsOf("p1")).toEqual(PARTS);
    expect(screen.queryByText(/Too much was asked/u)).toBeNull();
  });

  it("is not asked for once the person has gone on to another proposal", async () => {
    refused = partOfTheFirst;
    await openFirst();
    await settle();
    fireEvent.click(screen.getByTestId("proposal-row-p2"));
    await settle();
    asked = [];
    await pass(600_000);
    expect(asked).toEqual([]);
  });

  it("keeps what is on screen, and says that it may be out of date, where only the reading again was refused", async () => {
    await openFirst();
    await settle();
    refused = (path) => /\/(?:agreement|deposit|payments)$/u.test(path);
    await pass(60_000);
    act(() => { window.dispatchEvent(new Event("focus")); });
    await settle();
    for (const so of ["the contract", "the deposit", "the list of payments"]) {
      expect(screen.getByText(soon(`${so} could not be read again, and what shows here may be out of date`)), so).toBeTruthy();
    }
    expect(screen.getByTestId("contract-version").textContent).toContain("Version 1, prepared");
    refused = () => false;
    await pass(LEFT_MS + LIMIT_SPREAD_MS[1]);
    await settle();
    expect(screen.queryByText(/Too much was asked/u)).toBeNull();
  });

  it("says it of the proposal itself, which then opens by itself", async () => {
    refused = (path) => path === "/proposals/p1";
    await openFirst();
    await settle();
    expect(screen.getByTestId("proposal-link-failure").textContent).toBe(soon("the proposal could not be opened"));
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    refused = () => false;
    await pass(LEFT_MS + LIMIT_SPREAD_MS[1]);
    await settle();
    expect(screen.queryByTestId("proposal-link-failure")).toBeNull();
    expect(screen.getByTestId("contract-version").textContent).toContain("Version 1, prepared");
  });
});
