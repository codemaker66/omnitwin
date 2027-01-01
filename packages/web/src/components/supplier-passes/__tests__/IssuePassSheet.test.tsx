import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

describe("how many guests, when they eat and when to come", () => {
  const CATERING = "00000000-0000-4000-8000-000000006009";
  const HERS = "00000000-0000-4000-8000-000000009001";
  const OTHER_ONE = "00000000-0000-4000-8000-000000009002";
  const CLYDE = "00000000-0000-4000-8000-000000005009";
  const lines = [
    { kind: "guests" as const, title: "How many guests", detail: "About 120 guests expected." },
    { kind: "meals" as const, title: "When they eat and drink", detail: "Dinner at 18:30.\nCake at 21:00." },
    { kind: "dietary" as const, title: "Dietary needs", detail: "They are not on this page: ask for the numbers before you order." },
  ];
  const due = (id: string, supplierName: string, arrivalWindow: string) => ({ id, supplierName, category: null, arrivalWindow });

  function catererBoard(over: {
    readonly passes?: readonly SupplierPassSummary[]; readonly arrivals?: readonly ReturnType<typeof due>[]; readonly trade?: string;
  } = {}): SupplierPassBoard {
    const base = board(over.passes ?? []);
    return {
      ...base,
      scope: [...base.scope, { instructionId: CATERING, supplierId: null, category: "catering", title: "Catering notes", detail: "Catering should review the hallkeeper sheet.", arrivalWindow: null }],
      suppliers: [...base.suppliers, { id: CLYDE, name: "Clyde Catering", category: over.trade ?? "catering", contactName: null, email: null, phone: null }],
      eventLines: {
        catering: [{ instructionId: CATERING, lines, inPlaceOfItsWords: true }],
        arrivals: [...over.arrivals ?? [due(HERS, "Clyde Catering", "14:30, the side door"), due(OTHER_ONE, "Bloom & Co", "09:00")]],
      },
    };
  }
  const issued = (id = DRAFT) => ({
    pack: { id }, shareTokens: [], acknowledgements: [],
    items: [{ title: "How many guests", arrivalWindow: null }, { title: "Your arrival", arrivalWindow: "15:00, the front door" }],
  });
  function openFor(data: SupplierPassBoard, request: IssuePassRequest = { mode: "issue", replace: null }): { readonly now: (next: SupplierPassBoard) => void } {
    const view = render(<IssuePassSheet board={data} request={request} onClose={vi.fn()} />);
    return { now: (next) => { view.rerender(<IssuePassSheet board={next} request={request} onClose={vi.fn()} />); } };
  }
  const chooseCaterer = (): void => {
    fireEvent.change(screen.getByLabelText("Supplier"), { target: { value: screen.getByRole<HTMLOptionElement>("option", { name: "Clyde Catering" }).value } });
  };
  const arrivalField = (): HTMLSelectElement => screen.getByLabelText("On the Day Board");
  const sentInput = (): unknown => mockCreate.mock.calls.at(-1)?.[0];

  it("shows the lines in place of the plan's words for the kitchen, and sends the arrival under their name", async () => {
    mockCreate.mockResolvedValue(issued());
    openFor(catererBoard());
    chooseCaterer();
    const part = screen.getByRole("checkbox", { name: /Catering notes/u });
    fireEvent.click(part);
    const label = part.closest("label")?.textContent ?? "";
    expect(label).toContain("How many guests\nAbout 120 guests expected.");
    expect(label).toContain("Dinner at 18:30.\nCake at 21:00.");
    expect(label).toContain("ask for the numbers before you order");
    expect(label).not.toContain("hallkeeper sheet");

    expect(arrivalField().value).toBe(HERS);
    expect(screen.getByText(/^Chosen because it is the only one there under this name\./u)).toBeTruthy();
    expect(screen.getByText(/when to arrive \(14:30, the side door\)/u)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Make the pass" }));
    await waitFor(() => { expect(mockCreate).toHaveBeenCalledTimes(1); });
    expect(sentInput()).toMatchObject({ supplierInstructionIds: [CATERING], eventLines: { arrivalId: HERS } });
  });

  describe("how many guests need what", () => {
    const LAST = "These numbers may not be everything: ask the office about allergies before you order.";
    const FROM = "From the plan for the Grand Hall, approved on Tue 24 November.";
    const NEEDS = `6 vegetarian · 2 no nuts\nOne guest can be in more than one of these.\n${FROM}\n${LAST}`;
    /** The board as an API that knows the numbers answers it. */
    function withNumbers(detail: string, look: readonly string[] = [], over: Parameters<typeof catererBoard>[0] = {}): SupplierPassBoard {
      const base = catererBoard(over);
      if (base.eventLines === undefined) throw new Error("the board has no lines");
      return { ...base, eventLines: {
        ...base.eventLines,
        catering: base.eventLines.catering.map((part) => ({ ...part, lines: part.lines.map((line) => line.kind === "dietary" ? { ...line, detail } : line) })),
        dietary: { look: [...look] },
      } };
    }
    const partOf = (name: RegExp): string => screen.getByRole("checkbox", { name }).closest("li")?.textContent ?? "";
    const tickCatering = (): void => { fireEvent.click(screen.getByRole("checkbox", { name: /Catering notes/u })); };
    const makeIt = async (): Promise<void> => {
      fireEvent.click(screen.getByRole("button", { name: "Make the pass" }));
      await waitFor(() => { expect(mockCreate).toHaveBeenCalledTimes(1); });
    };

    it("shows the line as the pass will say it, and only then has it written", async () => {
      openFor(withNumbers(NEEDS));
      chooseCaterer();
      expect(partOf(/Catering notes/u)).toContain(`Dietary needs\n6\u00a0vegetarian\u00a0· 2\u00a0no\u00a0nuts\nOne guest can be in more than one of these.\n${FROM}\n${LAST}`);
      // The guests and the times are the event's; the needs are as old as the plan they are from.
      expect(partOf(/Catering notes/u)).toContain("guests and times as the event has them now");
      expect(screen.queryByRole("group", { name: /the caterer\?$/u })).toBeNull();
      tickCatering();
      await makeIt();
      expect((sentInput() as { readonly eventLines: unknown }).eventLines).toEqual({ arrivalId: HERS, dietaryNumbers: true });
    });

    it("shows it on the kitchen's part alone", () => {
      openFor(withNumbers(NEEDS, ["120 vegetarian is more than the 80 guests recorded."]));
      expect(partOf(/Table centrepieces/u)).not.toMatch(/vegetarian|Dietary/u);
    });

    it("says before the press what there is to look at, and tells it to whoever cannot see the page", () => {
      const look = ["120 vegetarian is more than the 80 guests recorded.", "Look at the plan's access notes too: an allergy written there is not on the pass."];
      openFor(withNumbers("120 vegetarian", look));
      chooseCaterer();
      const part = screen.getByRole("checkbox", { name: /Catering notes/u });
      const list = document.getElementById(part.getAttribute("aria-describedby") ?? "");
      // A number and its word stay on one line there.
      expect([...list?.querySelectorAll("li") ?? []].map((entry) => entry.textContent)).toEqual(["120\u00a0vegetarian is more than the 80 guests recorded.", look[1]]);
    });

    it("gives a florist the guests and the times alone, and says why", async () => {
      openFor(withNumbers(NEEDS, ["Something to look at."], { trade: "Florist" }));
      chooseCaterer();
      const part = partOf(/Catering notes/u);
      expect(part).toContain("About 120 guests expected.");
      expect(part).not.toMatch(/vegetarian|no\u00a0nuts|Something to look at/u);
      expect(part).toContain("Dietary needs go to a caterer only, and Clyde Catering is on file as Florist.");
      tickCatering();
      expect(screen.queryByRole("group", { name: /the caterer\?$/u })).toBeNull();
      await makeIt();
      expect((sentInput() as { readonly eventLines: unknown }).eventLines).toEqual({ arrivalId: HERS, dietaryNumbers: true });
    });

    const question = (): HTMLElement => screen.getByRole("group", { name: "Is Clyde Catering the caterer?" });

    it.each([["Yes, they feed the guests", true], ["No", false]] as const)("asks whether somebody the file cannot tell is the caterer, and goes by the answer: %s", async (answer, holderIsCaterer) => {
      openFor(withNumbers(NEEDS, ["Something to look at."], { trade: "cakes" }));
      chooseCaterer();
      expect(screen.queryByRole("group", { name: /the caterer\?$/u })).toBeNull();
      tickCatering();
      // Nobody has said it: no need is shown, and no pass is made.
      expect(partOf(/Catering notes/u)).not.toMatch(/vegetarian|look at/u);
      expect(question().textContent).toContain("They are on file as cakes, which does not say.");
      expect(within(question()).getAllByRole<HTMLInputElement>("radio").map((radio) => radio.checked)).toEqual([false, false]);
      expect(screen.getByText("Say whether Clyde Catering is the caterer.")).toBeTruthy();
      expect(screen.getByRole<HTMLButtonElement>("button", { name: "Make the pass" }).disabled).toBe(true);
      fireEvent.click(within(question()).getByRole("radio", { name: answer }));
      expect(/6\u00a0vegetarian/u.test(partOf(/Catering notes/u))).toBe(holderIsCaterer);
      expect(partOf(/Catering notes/u).includes("Something to look at.")).toBe(holderIsCaterer);
      await makeIt();
      expect((sentInput() as { readonly eventLines: unknown }).eventLines).toEqual({ arrivalId: HERS, dietaryNumbers: true, holderIsCaterer });
    });

    it("asks again of another name, and of somebody who is not on file", () => {
      openFor(withNumbers(NEEDS));
      fireEvent.change(screen.getByLabelText("Supplier"), { target: { value: screen.getByRole<HTMLOptionElement>("option", { name: "Someone not on file" }).value } });
      const name = screen.getByLabelText("Their name or firm");
      fireEvent.change(name, { target: { value: "Lomond Kitchens" } });
      tickCatering();
      fireEvent.click(within(screen.getByRole("group", { name: "Is Lomond Kitchens the caterer?" })).getByRole("radio", { name: /^Yes/u }));
      fireEvent.change(name, { target: { value: "Lomond Flowers" } });
      const again = screen.getByRole("group", { name: "Is Lomond Flowers the caterer?" });
      expect(within(again).getAllByRole<HTMLInputElement>("radio").map((radio) => radio.checked)).toEqual([false, false]);
    });

    describe("on a fresh pass", () => {
      const earlier = (given: boolean, otherPlanNow: string | null = null): SupplierPassSummary => pass({
        title: "Clyde Catering", supplierId: CLYDE, supplierName: "Clyde Catering", items: [{ title: "How many guests", arrivalWindow: null }],
        eventLines: { changed: [], arrivalId: null, dietary: { given, rooms: null, look: [], otherPlanNow } },
      });
      const again = (replace: SupplierPassSummary, trade: string): void => {
        openFor(withNumbers(NEEDS, [], { passes: [replace], trade }), { mode: "issue", replace });
      };

      it("keeps the yes that the earlier pass was made with, and asks where there was none", () => {
        again(earlier(true), "");
        expect(within(question()).getByRole<HTMLInputElement>("radio", { name: /^Yes/u }).checked).toBe(true);
        expect(question().textContent).not.toContain("on file as");
        expect(partOf(/Catering notes/u)).toContain("6\u00a0vegetarian");
        cleanup();
        again(earlier(false), "");
        expect(within(question()).getAllByRole<HTMLInputElement>("radio").map((radio) => radio.checked)).toEqual([false, false]);
      });

      it("does not carry the needs to a holder who is on file with another trade by now", () => {
        again(earlier(true), "photographer");
        expect(screen.queryByRole("group", { name: /the caterer\?$/u })).toBeNull();
        expect(partOf(/Catering notes/u)).not.toContain("vegetarian");
      });

      it("says that it would give another room's needs in the place of theirs", () => {
        const other = "Their earlier pass has the needs of the Grand Hall, and this one gives those of the Saloon in their place.";
        again(earlier(true, other), "caterer");
        expect(partOf(/Catering notes/u)).toContain(other);
        tickCatering();
        expect(partOf(/Catering notes/u)).not.toContain(other);
      });
    });

    it("leaves the numbers out of the message to send", async () => {
      mockCreate.mockResolvedValue({ ...issued(), items: [...issued().items, { title: "Dietary needs", detail: NEEDS, arrivalWindow: null }] });
      mockLink.mockResolvedValue({ token: "t".repeat(43), shareUrl: `/supplier-share/${"t".repeat(43)}`, tokenPrefix: "tttttttt", pack: { id: DRAFT, expiresAt: "2026-12-12T23:00:00.000Z" } });
      openFor(withNumbers(NEEDS));
      chooseCaterer();
      fireEvent.click(screen.getByRole("checkbox", { name: /Catering notes/u }));
      fireEvent.click(screen.getByRole("button", { name: "Make the pass" }));
      const message = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: /message/iu });
      expect(message.value).toContain("Arrive 15:00");
      expect(message.value).not.toMatch(/vegetarian|no nuts|dietary/iu);
    });

    it("asks an API from before them for nothing it does not know, and shows its words", async () => {
      openFor(catererBoard());
      chooseCaterer();
      expect(partOf(/Catering notes/u)).toContain("ask for the numbers before you order");
      expect(partOf(/Catering notes/u)).toMatch(/as the event has it now$/u);
      fireEvent.click(screen.getByRole("checkbox", { name: /Catering notes/u }));
      fireEvent.click(screen.getByRole("button", { name: "Make the pass" }));
      await waitFor(() => { expect(mockCreate).toHaveBeenCalledTimes(1); });
      expect((sentInput() as { readonly eventLines: unknown }).eventLines).toEqual({ arrivalId: HERS });
    });
  });

  it("chooses nothing for them where two stand under their name, and lets the office choose or leave it off", async () => {
    openFor(catererBoard({ arrivals: [due(HERS, "Clyde Catering", "14:30"), due(OTHER_ONE, "clyde catering", "17:00")] }));
    chooseCaterer();
    fireEvent.click(screen.getByRole("checkbox", { name: /Catering notes/u }));
    expect(arrivalField().value).toBe("");
    expect(screen.getByText("None there is clearly theirs. Choose theirs, or leave it off.")).toBeTruthy();
    fireEvent.change(arrivalField(), { target: { value: OTHER_ONE } });
    expect(arrivalField().value).toBe(OTHER_ONE);
    fireEvent.change(arrivalField(), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Make the pass" }));
    await waitFor(() => { expect(sentInput()).toMatchObject({ eventLines: { arrivalId: null } }); });
  });

  it("says that a chosen arrival has gone from the Day Board, and never sends another in its place", async () => {
    const sheet = openFor(catererBoard());
    chooseCaterer();
    fireEvent.click(screen.getByRole("checkbox", { name: /Catering notes/u }));
    fireEvent.change(arrivalField(), { target: { value: OTHER_ONE } });
    sheet.now(catererBoard({ arrivals: [due(HERS, "Clyde Catering", "14:30, the side door")] }));
    expect(arrivalField().value).toBe("");
    expect(screen.getByText("The one you chose is no longer on the Day Board. Choose again, or leave it off.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Make the pass" }));
    await waitFor(() => { expect(sentInput()).toMatchObject({ eventLines: { arrivalId: null } }); });
  });

  it("starts a fresh pass with the kitchen's part and the arrival that the earlier one had, though its name is another", () => {
    const earlier = pass({
      title: "Clyde Catering", supplierId: CLYDE, supplierName: "Clyde Catering",
      items: [{ title: "How many guests", arrivalWindow: null }, { title: "Your arrival", arrivalWindow: "14:30" }],
      eventLines: { changed: [], arrivalId: OTHER_ONE },
    });
    openFor(catererBoard({ passes: [earlier], arrivals: [due(OTHER_ONE, "Clyde kitchen van", "14:30")] }), { mode: "issue", replace: earlier });
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Catering notes/u }).checked).toBe(true);
    expect(arrivalField().value).toBe(OTHER_ONE);
    expect(screen.getByText(/^The one their earlier pass was made with\./u)).toBeTruthy();
  });

  it("writes the message from the pass as it was made, not from the sheet as it was read", async () => {
    mockCreate.mockResolvedValue(issued());
    mockLink.mockResolvedValue({ token: "t".repeat(43), shareUrl: `/supplier-share/${"t".repeat(43)}`, tokenPrefix: "tttttttt", pack: { id: DRAFT, expiresAt: "2026-12-12T23:00:00.000Z" } });
    openFor(catererBoard());
    chooseCaterer();
    fireEvent.click(screen.getByRole("checkbox", { name: /Catering notes/u }));
    fireEvent.click(screen.getByRole("button", { name: "Make the pass" }));
    const message = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: /message/iu });
    expect(message.value).toContain("Arrive 15:00, the front door.");
    expect(message.value).not.toContain("14:30");
  });

  it("keeps to the sheet as it was with an API from before the lines", async () => {
    const { eventLines: _lines, ...older } = catererBoard();
    openFor(older);
    chooseCaterer();
    fireEvent.click(screen.getByRole("checkbox", { name: /Catering notes/u }));
    expect(screen.getByText("Catering should review the hallkeeper sheet.")).toBeTruthy();
    expect(screen.queryByText("When they arrive")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Make the pass" }));
    await waitFor(() => { expect(mockCreate).toHaveBeenCalledTimes(1); });
    expect(sentInput()).not.toHaveProperty("eventLines");
  });

  it("says where an arrival would come from when the Day Board has none", () => {
    openFor(catererBoard({ arrivals: [] }));
    expect(screen.getByText("No supplier is on the Day Board for this event yet. Once they are, their time and door can go on the pass.")).toBeTruthy();
    expect(screen.queryByLabelText("On the Day Board")).toBeNull();
  });
});

describe("what the board says of a pass", () => {
  it("says a link is ready, not that it was sent, until the supplier has opened it", () => {
    expect(passKicker(pass({}))).toBe("Link ready");
    expect(passKicker(draft)).toBe("Not sent");
    expect(passKicker(pass({ openedAt: "2026-12-02T10:00:00.000Z" }))).toBe("Opened");
  });
});
