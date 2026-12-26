import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { PricingRule } from "../../../api/pricing.js";
import type { CreateSpaceInput, Space, Venue, VenueDetail } from "../../../api/spaces.js";
import { ApiError } from "../../../api/client.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { AdminPanel } from "../AdminPanel.js";

const VENUE_ID = "00000000-0000-4000-8000-000000006001";
const SPACE_ID = "00000000-0000-4000-8000-000000006002";
const RULE_ID = "00000000-0000-4000-8000-000000006003";

/** The person managing the venues: what a notice naming a room or a rule is stamped with. */
const MANAGER = { id: "u1", email: "", role: "staff", platformRole: "none" as const, venueId: VENUE_ID, name: "Catherine Tait" };

const mocks = vi.hoisted(() => ({
  listVenues: vi.fn(),
  getVenue: vi.fn(),
  createVenue: vi.fn(),
  createSpace: vi.fn(),
  updateSpace: vi.fn(),
  deleteSpace: vi.fn(),
  restoreSpace: vi.fn(),
  deleteVenue: vi.fn(),
  listPricingRules: vi.fn(),
  createPricingRule: vi.fn(),
  updatePricingRule: vi.fn(),
  deletePricingRule: vi.fn(),
  restorePricingRule: vi.fn(),
  addToast: vi.fn(),
}));

vi.mock("../../../api/spaces.js", async (importOriginal) => {
  // What a refusal carries is read by the page's own readers.
  const { deletedRoomHoldingSlug, spaceFromRefusal } = await importOriginal<typeof import("../../../api/spaces.js")>();
  return {
  deletedRoomHoldingSlug,
  spaceFromRefusal,
  listVenues: mocks.listVenues,
  getVenue: mocks.getVenue,
  createVenue: mocks.createVenue,
  createSpace: mocks.createSpace,
  updateSpace: mocks.updateSpace,
  deleteSpace: mocks.deleteSpace,
  restoreSpace: mocks.restoreSpace,
  deleteVenue: mocks.deleteVenue,
  };
});

vi.mock("../../../api/pricing.js", async (importOriginal) => ({
  // How a refusal for a colleague's change is read is the module's own.
  rateChangedSinceSeen: (await importOriginal<typeof import("../../../api/pricing.js")>()).rateChangedSinceSeen,
  listPricingRules: mocks.listPricingRules,
  createPricingRule: mocks.createPricingRule,
  updatePricingRule: mocks.updatePricingRule,
  deletePricingRule: mocks.deletePricingRule,
  restorePricingRule: mocks.restorePricingRule,
}));

// Only the store's hook is stood in for; everything else it exports (the auth store calls noticesBelongTo on a
// sign-in) is the store's own, so this stand-in cannot fall behind the store's surface.
vi.mock("../../../stores/toast-store.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../stores/toast-store.js")>(),
  useToastStore: (selector: (state: { readonly addToast: typeof mocks.addToast }) => unknown): unknown =>
    selector({ addToast: mocks.addToast }),
}));

function spaceFixture(overrides: Partial<Space> = {}): Space {
  return {
    id: SPACE_ID,
    venueId: VENUE_ID,
    name: "Grand Hall",
    slug: "grand-hall",
    widthM: "21",
    lengthM: "10.5",
    heightM: "7",
    floorPlanOutline: [
      { x: -10.5, y: -5.25 },
      { x: 10.5, y: -5.25 },
      { x: 10.5, y: 5.25 },
      { x: -10.5, y: 5.25 },
    ],
    ...overrides,
  };
}

function venueFixture(overrides: Partial<Venue> = {}): Venue {
  return {
    id: VENUE_ID,
    name: "Trades Hall Glasgow",
    slug: "trades-hall",
    address: "85 Glassford Street, Glasgow G1 1UH",
    logoUrl: null,
    brandColour: "#c9a96a",
    ...overrides,
  };
}

function venueDetailFixture(overrides: Partial<VenueDetail> = {}): VenueDetail {
  return {
    ...venueFixture(),
    spaces: [spaceFixture()],
    ...overrides,
  };
}

function pricingRuleFixture(overrides: Partial<PricingRule> = {}): PricingRule {
  return {
    id: RULE_ID,
    venueId: VENUE_ID,
    spaceId: SPACE_ID,
    name: "Grand Hall Half Day",
    type: "flat_rate",
    amount: "950.00",
    currency: "GBP",
    minHours: null,
    minGuests: null,
    isActive: true,
    validFrom: null,
    validTo: null,
    ...overrides,
  };
}

async function renderOpenedVenue(): Promise<void> {
  render(<AdminPanel />);
  fireEvent.click(await screen.findByRole("button", { name: /Trades Hall Glasgow/u }));
  expect(await screen.findByRole("heading", { name: "Trades Hall Glasgow" })).toBeTruthy();
}

function openNewVenue(): void {
  fireEvent.click(screen.getByRole("button", { name: "New Venue" }));
  fireEvent.change(screen.getByLabelText("Venue Name"), { target: { value: "New Venue" } });
  fireEvent.change(screen.getByLabelText("Address"), { target: { value: "1 Test Street" } });
}

async function openNewSpace(): Promise<void> {
  await renderOpenedVenue();
  fillNewSpace();
}
function fillNewSpace(): void {
  fireEvent.click(screen.getByRole("button", { name: "New Space" }));
  fireEvent.change(screen.getByLabelText("Space Name"), { target: { value: "Reception Room" } });
  fireEvent.change(screen.getByLabelText("Height (m)"), { target: { value: "4.2" } });
  fireEvent.click(screen.getByRole("button", { name: "Reset to rectangle" }));
}

/** The words of every notice of a refusal: one that is said in its form raises none. */
const refusalNotices = (): readonly unknown[] => mocks.addToast.mock.calls.filter((call) => call[1] === "error").map((call) => call[0] as unknown);

/** The alert is the last thing in the form: after its last field, and before the button that was pressed. */
function expectAboveTheButtons(alert: HTMLElement, lastField: HTMLElement, pressed: HTMLElement): void {
  expect(lastField.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  expect(alert.compareDocumentPosition(pressed) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
}

beforeEach(() => {
  mocks.listVenues.mockReset();
  mocks.getVenue.mockReset();
  mocks.createVenue.mockReset();
  mocks.createSpace.mockReset();
  mocks.updateSpace.mockReset();
  mocks.deleteSpace.mockReset();
  mocks.restoreSpace.mockReset();
  mocks.deleteVenue.mockReset();
  mocks.listPricingRules.mockReset();
  mocks.createPricingRule.mockReset();
  mocks.updatePricingRule.mockReset();
  mocks.deletePricingRule.mockReset();
  mocks.restorePricingRule.mockReset();
  mocks.addToast.mockReset();

  mocks.listVenues.mockResolvedValue([venueFixture()]);
  mocks.getVenue.mockResolvedValue(venueDetailFixture());
  mocks.createVenue.mockResolvedValue(venueFixture({ id: "00000000-0000-4000-8000-000000006004", name: "New Venue" }));
  mocks.createSpace.mockResolvedValue(spaceFixture({ id: "00000000-0000-4000-8000-000000006005", name: "Reception Room" }));
  mocks.updateSpace.mockResolvedValue(spaceFixture({ name: "Grand Hall Updated", heightM: "7.5" }));
  mocks.deleteSpace.mockResolvedValue(undefined);
  mocks.deleteVenue.mockResolvedValue(undefined);
  mocks.listPricingRules.mockResolvedValue([pricingRuleFixture()]);
  mocks.createPricingRule.mockResolvedValue(pricingRuleFixture({ id: "00000000-0000-4000-8000-000000006006", name: "Reception Room Evening" }));
  mocks.updatePricingRule.mockResolvedValue(pricingRuleFixture());
  mocks.deletePricingRule.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  act(() => { useAuthStore.getState().logout(); });
});

describe("AdminPanel", () => {
  it.each(["resolve", "reject"] as const)("shows detail refresh after a room save until the request %ss", async (settlement) => {
    let resolveRefresh: ((value: VenueDetail) => void) | undefined;
    let rejectRefresh: ((reason: Error) => void) | undefined;
    const response = new Promise<VenueDetail>((resolve, reject) => { resolveRefresh = resolve; rejectRefresh = reject; });
    mocks.getVenue.mockResolvedValueOnce(venueDetailFixture()).mockReturnValueOnce(response);
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit space Grand Hall" }));
    fireEvent.change(screen.getByLabelText("Height (m)"), { target: { value: "7.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    const activity = await screen.findByText("Refreshing venue details…");
    expect(activity.closest("[role='status']")?.querySelector("[data-activity-indicator]")).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Trades Hall Glasgow" })).toBeTruthy();
    await act(async () => {
      if (settlement === "resolve") resolveRefresh?.(venueDetailFixture());
      else rejectRefresh?.(new Error("Refresh unavailable"));
      await response.catch(() => undefined);
    });
    expect(screen.queryByText("Refreshing venue details…")).toBeNull();
    if (settlement === "reject") expect(mocks.addToast).toHaveBeenCalledWith("Refresh unavailable", "error");
  });
  it.each(["resolve", "reject"] as const)("does not reopen a deleted venue or report stale errors when its earlier refresh %ss", async (settlement) => {
    let resolveRefresh: ((value: VenueDetail) => void) | undefined;
    let rejectRefresh: ((reason: Error) => void) | undefined;
    let rejectPricing: ((reason: Error) => void) | undefined;
    const refreshResponse = new Promise<VenueDetail>((resolve, reject) => { resolveRefresh = resolve; rejectRefresh = reject; });
    const pricingResponse = new Promise<PricingRule[]>((_resolve, reject) => { rejectPricing = reject; });
    mocks.getVenue.mockResolvedValueOnce(venueDetailFixture()).mockReturnValueOnce(refreshResponse);
    mocks.listPricingRules.mockReturnValue(pricingResponse);
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit space Grand Hall" }));
    fireEvent.change(screen.getByLabelText("Height (m)"), { target: { value: "7.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => { expect(mocks.getVenue).toHaveBeenCalledTimes(2); });
    mocks.listVenues.mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "Delete Venue" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Venue" })).getByRole("button", { name: "Delete" }));
    await screen.findByRole("heading", { name: "Venue Registry" });
    mocks.addToast.mockClear();
    await act(async () => {
      if (settlement === "resolve") resolveRefresh?.(venueDetailFixture());
      else rejectRefresh?.(new Error("Stale reload failed"));
      rejectPricing?.(new Error("Stale pricing failed"));
      await Promise.allSettled([refreshResponse, pricingResponse]);
    });
    expect(screen.getByRole("heading", { name: "Venue Registry" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Trades Hall Glasgow" })).toBeNull();
    expect(screen.queryByText("Stale reload failed")).toBeNull();
    expect(screen.queryByText("Stale pricing failed")).toBeNull();
    expect(mocks.listPricingRules).toHaveBeenCalledTimes(1);
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("keeps a pricing mutation attached to its venue until it settles", async () => {
    let rejectDelete: ((reason: Error) => void) | undefined;
    const response = new Promise<void>((_resolve, reject) => { rejectDelete = reject; });
    mocks.deletePricingRule.mockReturnValue(response);
    act(() => { useAuthStore.getState().setUser(MANAGER); });
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Back to venues" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Back to venues" }));
    expect(screen.getByRole("heading", { name: "Trades Hall Glasgow" })).toBeTruthy();
    await act(async () => { rejectDelete?.(new Error("Delete rejected")); await response.catch(() => undefined); });
    // Its row can be far down a long table, so the notice is all there is: it is for the person who pressed, and stays.
    expect(mocks.addToast).toHaveBeenCalledWith("Delete rejected", "error", { person: MANAGER.id, stay: true });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Back to venues" }).disabled).toBe(false);
    expect(screen.getByText("Grand Hall Half Day")).toBeTruthy();
  });

  it("says that a pricing rule was not deleted to the person who pressed, whoever is signed in when the answer comes", async () => {
    let refuse: (reason: Error) => void = () => undefined;
    mocks.deletePricingRule.mockReturnValueOnce(new Promise<never>((_resolve, reject) => { refuse = reject; }));
    act(() => { useAuthStore.getState().setUser(MANAGER); });
    await renderOpenedVenue();
    fireEvent.click(await screen.findByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }));
    act(() => { useAuthStore.getState().setUser({ ...MANAGER, id: "u2", name: "Fiona Grant" }); });
    await act(async () => { refuse(new Error("Delete rejected")); await Promise.resolve(); });
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Delete rejected", "error", { person: MANAGER.id, stay: true }); });
    expect(mocks.addToast).toHaveBeenCalledTimes(1);
  });

  it.each(["resolve", "reject"] as const)("keeps the current venue pricing when prior venue pricing later %ss", async (settlement) => {
    let resolveOld: ((value: PricingRule[]) => void) | undefined;
    let rejectOld: ((reason: Error) => void) | undefined;
    const oldResponse = new Promise<PricingRule[]>((resolve, reject) => { resolveOld = resolve; rejectOld = reject; });
    const secondVenue = venueFixture({ id: "venue-two", name: "Second venue" });
    mocks.listVenues.mockResolvedValue([venueFixture(), secondVenue]);
    mocks.getVenue.mockImplementation((id: string) => Promise.resolve(id === VENUE_ID ? venueDetailFixture() : { ...secondVenue, spaces: [] }));
    mocks.listPricingRules.mockImplementation((id: string) => id === VENUE_ID ? oldResponse : Promise.resolve([pricingRuleFixture({ id: "rule-two", venueId: "venue-two", name: "Second venue rate" })]));
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Back to venues" }));
    fireEvent.click(screen.getByRole("button", { name: /Second venue/u }));
    await screen.findByText("Second venue rate");
    expect(screen.queryByText("Loading pricing rules…")).toBeNull();
    await act(async () => {
      if (settlement === "resolve") resolveOld?.([pricingRuleFixture()]);
      else rejectOld?.(new Error("First venue pricing failed"));
      await oldResponse.catch(() => undefined);
    });
    expect(screen.getByText("Second venue rate")).toBeTruthy();
    expect(screen.queryByText("Grand Hall Half Day")).toBeNull();
    expect(screen.queryByText("First venue pricing failed")).toBeNull();
  });

  it("keeps pricing activity visible until the rules request settles", async () => {
    let resolveRules: ((rules: PricingRule[]) => void) | undefined;
    const response = new Promise<PricingRule[]>((resolve) => { resolveRules = resolve; });
    mocks.listPricingRules.mockReturnValue(response);
    await renderOpenedVenue();
    expect(screen.getByText("Loading pricing rules…")).toBeDefined();
    expect(screen.queryByText("No pricing rules configured.")).toBeNull();
    await act(async () => { resolveRules?.([]); await response; });
    expect(screen.queryByText("Loading pricing rules…")).toBeNull();
    expect(screen.getByText("No pricing rules configured.")).toBeDefined();
  });

  it("never says a venue has no pricing rules when they could not be read", async () => {
    mocks.listPricingRules.mockRejectedValueOnce(new Error("Pricing rules could not be loaded."));
    await renderOpenedVenue();
    await screen.findByRole("button", { name: "Retry pricing" });
    expect(screen.queryByText("No pricing rules configured.")).toBeNull();
  });

  it("loads venues and opens a venue detail through a real button", async () => {
    await renderOpenedVenue();

    expect(mocks.getVenue).toHaveBeenCalledWith(VENUE_ID);
    expect(screen.getByRole("heading", { name: "Spaces" })).toBeTruthy();
    expect(screen.getByText("Grand Hall Half Day")).toBeTruthy();
  });

  it("creates a venue with an auto-generated slug and refreshes the registry", async () => {
    render(<AdminPanel />);

    fireEvent.click(await screen.findByRole("button", { name: "New Venue" }));
    fireEvent.change(screen.getByLabelText("Venue Name"), { target: { value: "New Venue" } });
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "1 Test Street" } });
    expect(screen.getByText("Slug: new-venue")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Create Venue" }));

    await waitFor(() => {
      expect(mocks.createVenue).toHaveBeenCalledWith({
        name: "New Venue",
        slug: "new-venue",
        address: "1 Test Street",
      });
    });
    expect(mocks.addToast).toHaveBeenCalledWith("Venue created", "success");
    expect(mocks.listVenues).toHaveBeenCalledTimes(2);
  });

  it("creates a space only after a real floor-plan polygon exists", async () => {
    await renderOpenedVenue();

    fireEvent.click(screen.getByRole("button", { name: "New Space" }));
    fireEvent.change(screen.getByLabelText("Space Name"), { target: { value: "Reception Room" } });
    fireEvent.change(screen.getByLabelText("Height (m)"), { target: { value: "4.2" } });
    expect(screen.getByRole("button", { name: "Create Space" }).hasAttribute("disabled")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Reset to rectangle" }));
    fireEvent.click(screen.getByRole("button", { name: "Create Space" }));

    await waitFor(() => {
      expect(mocks.createSpace).toHaveBeenCalled();
    });
    const firstCall = mocks.createSpace.mock.calls[0];
    if (firstCall === undefined) throw new Error("expected createSpace to be called");
    expect(firstCall[0]).toBe(VENUE_ID);
    const payload = firstCall[1] as CreateSpaceInput;
    expect(payload).toMatchObject({
      name: "Reception Room",
      slug: "reception-room",
      heightM: 4.2,
    });
    expect(payload.floorPlanOutline.length).toBeGreaterThanOrEqual(3);
  });

  it("holds a new space whose corners enclose no floor, says why, and lets it go once they do", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Space" }));
    fireEvent.change(screen.getByLabelText("Space Name"), { target: { value: "Reception Room" } });
    fireEvent.change(screen.getByLabelText("Height (m)"), { target: { value: "4.2" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset to rectangle" }));
    const create = screen.getByRole("button", { name: "Create Space" });
    expect(create.hasAttribute("disabled")).toBe(false);
    // The two corners on the far side are brought to the near wall.
    const down = (corner: number): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(`Corner ${String(corner)}, down`);
    const near = down(1).value;
    for (const corner of [3, 4]) {
      fireEvent.change(down(corner), { target: { value: near } });
      fireEvent.blur(down(corner));
    }
    expect(create.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("These corners enclose no floor. A room needs at least three that are not in one line.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reset to rectangle" }));
    expect(create.hasAttribute("disabled")).toBe(false);
  });

  it("lets a room be renamed whose old outline crosses itself, and holds only a change to its shape", async () => {
    const crossed = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 }];
    mocks.getVenue.mockResolvedValue(venueDetailFixture({ spaces: [spaceFixture({ floorPlanOutline: crossed })] }));
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit space Grand Hall" }));
    expect(screen.getByText(/^The wall from corner 2 crosses the wall from corner 4\./u)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Space Name"), { target: { value: "Great Hall" } });
    expect(screen.getByRole("button", { name: "Save Changes" }).hasAttribute("disabled")).toBe(false);
    const across = screen.getByLabelText<HTMLInputElement>("Corner 2, across");
    fireEvent.change(across, { target: { value: "12" } });
    fireEvent.blur(across);
    expect(screen.getByRole("button", { name: "Save Changes" }).hasAttribute("disabled")).toBe(true);
  });

  it("updates an existing space and keeps unchanged geometry out of the PATCH payload", async () => {
    await renderOpenedVenue();

    fireEvent.click(screen.getByRole("button", { name: "Edit space Grand Hall" }));
    fireEvent.change(screen.getByLabelText("Space Name"), { target: { value: "Grand Hall Updated" } });
    fireEvent.change(screen.getByLabelText("Height (m)"), { target: { value: "7.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(mocks.updateSpace).toHaveBeenCalledWith(VENUE_ID, SPACE_ID, {
        name: "Grand Hall Updated",
        heightM: 7.5,
        expected: { name: "Grand Hall", heightM: 7 },
      });
    });
  });

  it("creates and deletes pricing rules through explicit admin actions", async () => {
    await renderOpenedVenue();

    fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "Reception Room Evening" } });
    fireEvent.change(screen.getByLabelText("Amount (GBP)"), { target: { value: "500" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Rule" }));

    await waitFor(() => {
      expect(mocks.createPricingRule).toHaveBeenCalledWith(VENUE_ID, {
        name: "Reception Room Evening",
        type: "flat_rate",
        amount: 500,
        spaceId: null,
        appliesFrom: null,
        appliesUntil: null,
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }));
    await waitFor(() => {
      expect(mocks.deletePricingRule).toHaveBeenCalledWith(VENUE_ID, RULE_ID);
    });
  });

  it("reads 2,800 as it is typed, and marks 42,50 instead of saving £4,250", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "Reception Room Evening" } });
    const amount = screen.getByLabelText<HTMLInputElement>("Amount (GBP)");
    // A number field drops the comma as it is typed, so nobody could tell the two apart.
    expect(amount.type).toBe("text");
    fireEvent.change(amount, { target: { value: "42,50" } });
    expect(amount.getAttribute("aria-invalid")).toBeNull();
    fireEvent.blur(amount);
    expect(amount.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(amount.getAttribute("aria-describedby") ?? "")?.textContent)
      .toBe("Enter the amount in pounds, like 500 or 2,800.50. A comma is for thousands, as in 2,800. The pence come after a point, as in 42.50.");
    fireEvent.click(screen.getByRole("button", { name: "Create Rule" }));
    expect(mocks.createPricingRule).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "New Pricing Rule" })).toBeTruthy();

    fireEvent.change(amount, { target: { value: "2,800" } });
    expect(amount.getAttribute("aria-invalid")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create Rule" }));
    await waitFor(() => { expect(mocks.createPricingRule).toHaveBeenCalledTimes(1); });
    expect(mocks.createPricingRule.mock.calls[0]?.[1]).toMatchObject({ amount: 2800 });
  });

  it("surfaces venue registry load failures with a retry path", async () => {
    mocks.listVenues
      .mockRejectedValueOnce(new Error("registry offline"))
      .mockResolvedValueOnce([venueFixture()]);

    render(<AdminPanel />);

    expect(await screen.findByRole("heading", { name: "Venue registry unavailable" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: /Trades Hall Glasgow/u })).toBeTruthy();
    expect(mocks.listVenues).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// T-635 N5, item 14: a delete only marks the record, so the words say so; a
// deleted pricing rule can be brought back; Tiered, which cannot be priced
// from here, is not offered; a stray click does not throw a form away.
// ---------------------------------------------------------------------------
describe("AdminPanel says what a delete does, and gives a way back", () => {
  it("says a deleted venue's spaces, rules and layouts are kept, with counts", async () => {
    await renderOpenedVenue();
    await screen.findByText("Grand Hall Half Day");
    fireEvent.click(screen.getByRole("button", { name: "Delete Venue" }));
    const dialog = screen.getByRole("dialog", { name: "Delete Venue" });
    expect(dialog.textContent).toContain(
      "Delete \"Trades Hall Glasgow\"? It stops showing in Venviewer. Its 1 space, 1 pricing rule and saved layouts are kept, not erased.",
    );
    expect(dialog.textContent).not.toMatch(/permanently/u);
  });

  it("names the space being deleted and says its layouts are kept", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Delete space Grand Hall" }));
    const dialog = screen.getByRole("dialog", { name: "Delete Space" });
    expect(dialog.textContent).toContain(
      "Delete \"Grand Hall\"? It stops showing in Venviewer, and its past bookings leave the Diary with it. Its saved layouts and loadouts are kept, not erased, and it can be brought back. A space with bookings still to come cannot be deleted.",
    );
    expect(dialog.textContent).not.toContain("will be removed");
  });

  it("offers a deleted space back, and Undo restores it (admin-venues-3)", async () => {
    mocks.restoreSpace.mockResolvedValue(spaceFixture());
    act(() => { useAuthStore.getState().setUser(MANAGER); });
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Delete space Grand Hall" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Space" })).getByRole("button", { name: "Delete" }));
    const undo = await screen.findByRole("button", { name: "Undo: bring back Grand Hall" });
    expect(undo.closest("[role='status']")?.textContent).toContain("Deleted \u201cGrand Hall\u201d.");
    fireEvent.click(undo);
    await waitFor(() => { expect(mocks.restoreSpace).toHaveBeenCalledWith(VENUE_ID, SPACE_ID); });
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("\"Grand Hall\" is back", "success", { person: MANAGER.id }); });
  });

  it("says what still holds a space that is booked ahead, and offers nothing to undo (admin-venues-3)", async () => {
    mocks.deleteSpace.mockRejectedValue(new ApiError(409, "Grand Hall has 2 bookings still to come. Release or move them on the Diary before deleting the room.", "ROOM_HAS_BOOKINGS", { bookings: 2, phases: 0 }));
    act(() => { useAuthStore.getState().setUser(MANAGER); });
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Delete space Grand Hall" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Space" })).getByRole("button", { name: "Delete" }));
    // In the question, where it can still be read when the Diary is looked at.
    expect((await within(screen.getByRole("dialog", { name: "Delete Space" })).findByRole("alert")).textContent)
      .toContain("Grand Hall has 2 bookings still to come. Release or move them on the Diary before deleting the room.");
    expect(mocks.addToast).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Undo: bring back Grand Hall" })).toBeNull();
  });

  // The server's words name the room, so they are for the person who pressed, whoever is signed in when they come.
  it("keeps a refusal that names a room for the person whose press it answers, though another has signed in since", async () => {
    let refuse: (error: Error) => void = () => undefined;
    mocks.deleteSpace.mockReturnValue(new Promise<void>((_resolve, reject) => { refuse = reject; }));
    act(() => { useAuthStore.getState().setUser(MANAGER); });
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Delete space Grand Hall" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Space" })).getByRole("button", { name: "Delete" }));
    act(() => { useAuthStore.getState().setUser({ ...MANAGER, id: "u2", name: "Fiona Grant" }); });
    await act(async () => { refuse(new ApiError(409, "Grand Hall has 2 bookings still to come.", "ROOM_HAS_BOOKINGS", { bookings: 2, phases: 0 })); await Promise.resolve(); });
    await waitFor(() => { expect(within(screen.getByRole("dialog", { name: "Delete Space" })).getByRole<HTMLButtonElement>("button", { name: "Delete" }).disabled).toBe(false); });
    expect(document.body.textContent).not.toContain("2 bookings still to come");
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("offers to bring back the deleted space a new one's name belongs to, keeping the form until it does (admin-venues-3)", async () => {
    const DELETED = "00000000-0000-4000-8000-000000006099";
    mocks.createSpace.mockRejectedValue(new ApiError(409, "\"Reception Room\" was deleted and still has this room's address. Restore it, or give the new room another name.", "SLUG_EXISTS", { deletedSpaceId: DELETED, deletedSpaceName: "Reception Room" }));
    mocks.restoreSpace.mockResolvedValue(spaceFixture({ id: DELETED, name: "Reception Room" }));
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Space" }));
    fireEvent.change(screen.getByLabelText("Space Name"), { target: { value: "Reception Room" } });
    fireEvent.change(screen.getByLabelText("Height (m)"), { target: { value: "4.2" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset to rectangle" }));
    fireEvent.click(screen.getByRole("button", { name: "Create Space" }));
    const bringBack = await screen.findByRole("button", { name: "Bring back Reception Room" });
    expect(screen.getByRole("dialog", { name: "New Space" })).toBeTruthy();
    fireEvent.click(bringBack);
    await waitFor(() => { expect(mocks.restoreSpace).toHaveBeenCalledWith(VENUE_ID, DELETED); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "New Space" })).toBeNull(); });
  });

  it("offers a deleted pricing rule back, and Undo restores it", async () => {
    mocks.restorePricingRule.mockResolvedValue(pricingRuleFixture());
    act(() => { useAuthStore.getState().setUser(MANAGER); });
    await renderOpenedVenue();
    await screen.findByText("Grand Hall Half Day");
    mocks.listPricingRules.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }));

    const offer = await screen.findByText(/Deleted .Grand Hall Half Day.\./u);
    expect(offer.closest("[role='status']")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Undo: bring back Grand Hall Half Day" }));
    await waitFor(() => { expect(mocks.restorePricingRule).toHaveBeenCalledWith(VENUE_ID, RULE_ID, true); });
    await waitFor(() => {
      expect(mocks.addToast).toHaveBeenCalledWith("Pricing rule \"Grand Hall Half Day\" is back", "success", { person: MANAGER.id });
    });
    await waitFor(() => { expect(screen.queryByRole("button", { name: "Undo: bring back Grand Hall Half Day" })).toBeNull(); });
  });

  it("keeps the way back when Undo fails, and says the rule is still deleted", async () => {
    mocks.restorePricingRule.mockRejectedValue(new Error(""));
    await renderOpenedVenue();
    await screen.findByText("Grand Hall Half Day");
    fireEvent.click(screen.getByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo: bring back Grand Hall Half Day" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Could not bring the pricing rule back. It is still deleted.");
    expect(refusalNotices()).toEqual([]);
    expect(screen.getByRole("button", { name: "Undo: bring back Grand Hall Half Day" })).toBeTruthy();
  });

  it("does not offer Tiered, which cannot be priced from this form", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
    const type = screen.getByLabelText<HTMLSelectElement>("Type");
    expect([...type.options].map((option) => option.value)).toEqual(["flat_rate", "per_hour", "per_head"]);
  });

  it("keeps a half-written form open when the space beside it is clicked", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "Reception Room Evening" } });
    fireEvent.click(screen.getByRole("dialog", { name: "New Pricing Rule" }));
    expect(screen.getByRole("dialog", { name: "New Pricing Rule" })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Rule Name").value).toBe("Reception Room Evening");

    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("dialog", { name: "New Pricing Rule" }));
    expect(screen.queryByRole("dialog", { name: "New Pricing Rule" })).toBeNull();
  });

  it("keeps a form open on a stray click when only a time of day is entered", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
    fireEvent.change(screen.getByLabelText("Applies from"), { target: { value: "09:00" } });
    fireEvent.click(screen.getByRole("dialog", { name: "New Pricing Rule" }));
    expect(screen.getByRole("dialog", { name: "New Pricing Rule" })).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// T-1102: a deleted room or rule that does not come back. The strip that
// offers it stays, so the reason stands under that strip, and nowhere else.
// ---------------------------------------------------------------------------
describe("AdminPanel says beside the offer why a deleted room or rule did not come back", () => {
  const LOST = new Error("Failed to fetch");
  const REFUSED_WORDS = "Another room has taken Grand Hall's name since. Rename that one first.";
  const REFUSED = new ApiError(409, REFUSED_WORDS, "ROOM_NAME_TAKEN");
  const HELD_ID = "00000000-0000-4000-8000-000000006099";
  const NEVER = new Promise<never>(() => undefined);
  const undoRoom = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>("button", { name: "Undo: bring back Grand Hall" });

  /** A room is deleted, and offered back on the page. */
  async function deleteRoom(): Promise<void> {
    await renderOpenedVenue();
    mocks.getVenue.mockResolvedValue(venueDetailFixture({ spaces: [] }));
    fireEvent.click(screen.getByRole("button", { name: "Delete space Grand Hall" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Space" })).getByRole("button", { name: "Delete" }));
    await screen.findByRole("button", { name: "Undo: bring back Grand Hall" });
  }
  /** New Space is asked for with the name of a deleted room, which is then offered back in the form. */
  async function askForHeldName(name: string, id: string): Promise<HTMLElement> {
    mocks.createSpace.mockRejectedValue(new ApiError(409, `"${name}" was deleted and still has this room's address.`, "SLUG_EXISTS", { deletedSpaceId: id, deletedSpaceName: name }));
    fireEvent.click(screen.getByRole("button", { name: "New Space" }));
    const dialog = screen.getByRole("dialog", { name: "New Space" });
    fireEvent.change(within(dialog).getByLabelText("Space Name"), { target: { value: name } });
    fireEvent.change(within(dialog).getByLabelText("Height (m)"), { target: { value: "4.2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset to rectangle" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create Space" }));
    await within(dialog).findByRole("button", { name: `Bring back ${name}` });
    return dialog;
  }
  /** The alert stands directly under the strip that holds this button, and not inside it: the strip is read out by itself. */
  function expectUnderItsStrip(alert: HTMLElement, button: HTMLElement): void {
    const strip = button.closest("[role='status']");
    expect(strip).not.toBeNull();
    expect(strip?.nextElementSibling).toBe(alert);
  }

  it("says why a room did not come back under its strip, which stays, until Undo is pressed again", async () => {
    await deleteRoom();
    mocks.restoreSpace.mockRejectedValueOnce(REFUSED).mockReturnValueOnce(NEVER);
    fireEvent.click(undoRoom());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(REFUSED_WORDS);
    expectUnderItsStrip(alert, undoRoom());
    expect(refusalNotices()).toEqual([]);
    await waitFor(() => { expect(undoRoom().disabled).toBe(false); });
    fireEvent.click(undoRoom());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mocks.restoreSpace).toHaveBeenCalledTimes(2);
  });

  it("says why a pricing rule did not come back under its strip, which stays, until Undo is pressed again", async () => {
    await renderOpenedVenue();
    fireEvent.click(await screen.findByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }));
    const undo = await screen.findByRole<HTMLButtonElement>("button", { name: "Undo: bring back Grand Hall Half Day" });
    mocks.restorePricingRule.mockRejectedValueOnce(new ApiError(409, "This rate is on the price list already.", "CONFLICT")).mockReturnValueOnce(NEVER);
    fireEvent.click(undo);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("This rate is on the price list already.");
    expectUnderItsStrip(alert, undo);
    expect(refusalNotices()).toEqual([]);
    await waitFor(() => { expect(undo.disabled).toBe(false); });
    fireEvent.click(undo);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mocks.restorePricingRule).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["it is not there to bring back", new ApiError(404, "No deleted room with that id", "NOT_FOUND"), "No deleted room with that id"],
    ["no answer came", LOST, "We could not confirm that the space came back. The venue, read again just now, does not have it, so you can bring it back again."],
  ] as const)("says so under the strip too when %s", async (_state, failure, words) => {
    await deleteRoom();
    mocks.restoreSpace.mockRejectedValue(failure);
    fireEvent.click(undoRoom());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(words);
    expectUnderItsStrip(alert, undoRoom());
    expect(refusalNotices()).toEqual([]);
  });

  it("says it once, in the New Space form, when the room is brought back from there; closed, it stands under the page's own strip", async () => {
    await deleteRoom();
    const dialog = await askForHeldName("Grand Hall", SPACE_ID);
    mocks.restoreSpace.mockRejectedValue(REFUSED);
    fireEvent.click(within(dialog).getByRole("button", { name: "Bring back Grand Hall" }));
    await within(dialog).findByText(REFUSED_WORDS);
    // Once in all, though the page behind the form offers the same room.
    expect(screen.getAllByText(REFUSED_WORDS)).toHaveLength(1);
    expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
    expectUnderItsStrip(within(dialog).getByRole("alert"), within(dialog).getByRole("button", { name: "Bring back Grand Hall" }));
    expect(refusalNotices()).toEqual([]);

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expectUnderItsStrip(screen.getByRole("alert"), undoRoom());
    // A form opened after it does not begin with what was read before, nor say it when the same name is asked for again.
    const again = await askForHeldName("Grand Hall", SPACE_ID);
    expect(screen.queryByText(REFUSED_WORDS)).toBeNull();
    expect(within(again).getAllByRole("alert")).toHaveLength(1);
  });

  it("takes it away when Create Space is pressed, and never leaves it standing beside what that press comes to", async () => {
    let refuse: (error: Error) => void = () => undefined;
    await deleteRoom();
    const dialog = await askForHeldName("Grand Hall", SPACE_ID);
    mocks.restoreSpace.mockRejectedValue(REFUSED);
    fireEvent.click(within(dialog).getByRole("button", { name: "Bring back Grand Hall" }));
    await within(dialog).findByText(REFUSED_WORDS);
    mocks.createSpace.mockReturnValueOnce(new Promise<never>((_resolve, reject) => { refuse = reject; }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create Space" }));
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => { refuse(new ApiError(403, "Only a platform admin can add a space.", "FORBIDDEN")); await Promise.resolve(); });
    expect((await screen.findAllByRole("alert")).map((alert) => alert.textContent)).toEqual(["Only a platform admin can add a space."]);
  });

  it("takes it away with the strip in the form, when another name is typed, though the page behind offers the same room", async () => {
    await deleteRoom();
    const dialog = await askForHeldName("Grand Hall", SPACE_ID);
    mocks.restoreSpace.mockRejectedValue(REFUSED);
    fireEvent.click(within(dialog).getByRole("button", { name: "Bring back Grand Hall" }));
    await within(dialog).findByText(REFUSED_WORDS);
    fireEvent.change(within(dialog).getByLabelText("Space Name"), { target: { value: "Reception Room" } });
    expect(within(dialog).queryByRole("button", { name: "Bring back Grand Hall" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    mocks.createSpace.mockRejectedValue(new ApiError(403, "Only a platform admin can add a space.", "FORBIDDEN"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create Space" }));
    expect((await screen.findAllByRole("alert")).map((alert) => alert.textContent)).toEqual(["Only a platform admin can add a space."]);
  });

  it("never says it under the strip of another room", async () => {
    await deleteRoom();
    const dialog = await askForHeldName("Reception Room", HELD_ID);
    mocks.restoreSpace.mockRejectedValue(REFUSED);
    fireEvent.click(within(dialog).getByRole("button", { name: "Bring back Reception Room" }));
    await within(dialog).findByText(REFUSED_WORDS);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(undoRoom()).toBeTruthy();
    expect(screen.queryByText(REFUSED_WORDS)).toBeNull();
    // The same name asked for again: the offer is back, with nothing said of it before it is pressed.
    const again = await askForHeldName("Reception Room", HELD_ID);
    expect(screen.queryByText(REFUSED_WORDS)).toBeNull();
    expect(within(again).getAllByRole("alert")).toHaveLength(1);
  });

  it("never says it under another venue, nor under a strip that a new delete has put there", async () => {
    const secondVenue = venueFixture({ id: "venue-two", name: "Second venue" });
    mocks.listVenues.mockResolvedValue([venueFixture(), secondVenue]);
    await deleteRoom();
    mocks.restoreSpace.mockRejectedValue(REFUSED);
    fireEvent.click(undoRoom());
    await screen.findByText(REFUSED_WORDS);
    mocks.getVenue.mockImplementation((id: string) => Promise.resolve(id === VENUE_ID ? venueDetailFixture() : { ...secondVenue, spaces: [] }));
    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>("button", { name: "Back to venues" }).disabled).toBe(false); });
    fireEvent.click(screen.getByRole("button", { name: "Back to venues" }));
    fireEvent.click(screen.getByRole("button", { name: /Second venue/u }));
    await screen.findByRole("heading", { name: "Second venue" });
    expect(screen.queryByText(REFUSED_WORDS)).toBeNull();

    // Somebody else has brought the room back; deleted once more, it is offered with nothing said against it yet.
    fireEvent.click(screen.getByRole("button", { name: "Back to venues" }));
    fireEvent.click(screen.getByRole("button", { name: /Trades Hall Glasgow/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete space Grand Hall" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Space" })).getByRole("button", { name: "Delete" }));
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Delete Space" })).toBeNull(); });
    expect(undoRoom()).toBeTruthy();
    expect(screen.queryByText(REFUSED_WORDS)).toBeNull();
  });

  // One thing is said at a time. An answer to Undo that comes behind an open form neither takes the place of what the
  // form says, nor waits behind it for the next press there to wipe it out unread.
  describe("when a form was opened between Undo and its answer", () => {
    /** Presses Undo, and gives what refuses it later. */
    async function undoPending(): Promise<() => Promise<void>> {
      let refuse: (error: Error) => void = () => undefined;
      act(() => { useAuthStore.getState().setUser(MANAGER); });
      await deleteRoom();
      mocks.restoreSpace.mockReturnValueOnce(new Promise<never>((_resolve, reject) => { refuse = reject; }));
      fireEvent.click(undoRoom());
      return async () => {
        await act(async () => { refuse(REFUSED); await Promise.resolve(); });
        await waitFor(() => { expect(undoRoom().disabled).toBe(false); });
      };
    }

    it("says it in a notice that stays, and leaves the pricing rule form's own refusal standing", async () => {
      const refuseUndo = await undoPending();
      fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
      const dialog = screen.getByRole("dialog", { name: "New Pricing Rule" });
      fireEvent.change(within(dialog).getByLabelText("Rule Name"), { target: { value: "Reception Room Evening" } });
      fireEvent.change(within(dialog).getByLabelText("Amount (GBP)"), { target: { value: "500" } });
      mocks.createPricingRule.mockRejectedValue(new ApiError(403, "Only a platform admin can add a rate.", "FORBIDDEN"));
      fireEvent.click(within(dialog).getByRole("button", { name: "Create Rule" }));
      await within(dialog).findByText("Only a platform admin can add a rate.");
      await refuseUndo();
      expect(mocks.addToast).toHaveBeenCalledWith(REFUSED_WORDS, "error", { person: MANAGER.id, stay: true });
      expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual(["Only a platform admin can add a rate."]);
    });

    it("says it in a notice that stays, and does not make New Space forget a press that was never answered", async () => {
      const refuseUndo = await undoPending();
      fireEvent.click(screen.getByRole("button", { name: "New Space" }));
      const dialog = screen.getByRole("dialog", { name: "New Space" });
      fireEvent.change(within(dialog).getByLabelText("Space Name"), { target: { value: "Reception Room" } });
      fireEvent.change(within(dialog).getByLabelText("Height (m)"), { target: { value: "4.2" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Reset to rectangle" }));
      mocks.createSpace.mockRejectedValueOnce(LOST).mockRejectedValue(new ApiError(409, "This venue already has a room with this address.", "SLUG_EXISTS"));
      mocks.getVenue.mockRejectedValueOnce(LOST).mockImplementation(() => Promise.resolve(venueDetailFixture({
        spaces: [spaceFixture({ id: HELD_ID, name: "Reception Room", slug: "reception-room", heightM: "4.20", floorPlanOutline: [...(mocks.createSpace.mock.calls[0]?.[1] as CreateSpaceInput).floorPlanOutline] })],
      })));
      fireEvent.click(within(dialog).getByRole("button", { name: "Create Space" }));
      await within(dialog).findByText(/We cannot tell whether this space was created/u);
      await refuseUndo();
      expect(mocks.addToast).toHaveBeenCalledWith(REFUSED_WORDS, "error", { person: MANAGER.id, stay: true });
      expect(within(dialog).getByRole("alert").textContent).toContain("We cannot tell whether this space was created");
      fireEvent.click(within(dialog).getByRole("button", { name: "Create Space" }));
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Space created", "success"); });
    });
  });

  it("loses neither when a room and a pricing rule are both refused: the first stands under its strip, the second in a notice that stays", async () => {
    let refuseRoom: (error: Error) => void = () => undefined;
    let refuseRule: (error: Error) => void = () => undefined;
    act(() => { useAuthStore.getState().setUser(MANAGER); });
    await deleteRoom();
    fireEvent.click(await screen.findByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }));
    const undoRule = await screen.findByRole("button", { name: "Undo: bring back Grand Hall Half Day" });
    mocks.restoreSpace.mockReturnValueOnce(new Promise<never>((_resolve, reject) => { refuseRoom = reject; }));
    mocks.restorePricingRule.mockReturnValueOnce(new Promise<never>((_resolve, reject) => { refuseRule = reject; }));
    fireEvent.click(undoRoom());
    fireEvent.click(undoRule);
    await act(async () => { refuseRoom(REFUSED); await Promise.resolve(); });
    expectUnderItsStrip(await screen.findByRole("alert"), undoRoom());
    await act(async () => { refuseRule(new ApiError(409, "This rate is on the price list already.", "CONFLICT")); await Promise.resolve(); });
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("This rate is on the price list already.", "error", { person: MANAGER.id, stay: true }); });
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([REFUSED_WORDS]);
  });

  it("says why a pricing rule did not come back in a notice that stays when another rule is being deleted, whose strip takes the place", async () => {
    let refuse: (error: Error) => void = () => undefined;
    let land: () => void = () => undefined;
    act(() => { useAuthStore.getState().setUser(MANAGER); });
    mocks.listPricingRules.mockResolvedValue([pricingRuleFixture(), pricingRuleFixture({ id: "00000000-0000-4000-8000-000000006038", name: "Grand Hall Evening" })]);
    await renderOpenedVenue();
    fireEvent.click(await screen.findByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }));
    const undo = await screen.findByRole("button", { name: "Undo: bring back Grand Hall Half Day" });
    mocks.restorePricingRule.mockReturnValueOnce(new Promise<never>((_resolve, reject) => { refuse = reject; }));
    mocks.deletePricingRule.mockReturnValueOnce(new Promise<void>((resolve) => { land = resolve; }));
    fireEvent.click(undo);
    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>("button", { name: "Delete pricing rule Grand Hall Evening" }).disabled).toBe(false); });
    fireEvent.click(screen.getByRole("button", { name: "Delete pricing rule Grand Hall Evening" }));
    await act(async () => { refuse(new ApiError(409, "This rate is on the price list already.", "CONFLICT")); await Promise.resolve(); });
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("This rate is on the price list already.", "error", { person: MANAGER.id, stay: true }); });
    await act(async () => { land(); await Promise.resolve(); });
    expect(await screen.findByRole("button", { name: "Undo: bring back Grand Hall Evening" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says why a pricing rule did not come back in a notice that stays when a space's form was opened over it", async () => {
    let refuse: (error: Error) => void = () => undefined;
    act(() => { useAuthStore.getState().setUser(MANAGER); });
    await renderOpenedVenue();
    fireEvent.click(await screen.findByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }));
    mocks.restorePricingRule.mockReturnValueOnce(new Promise<never>((_resolve, reject) => { refuse = reject; }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo: bring back Grand Hall Half Day" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit space Grand Hall" }));
    await act(async () => { refuse(new ApiError(409, "This rate is on the price list already.", "CONFLICT")); await Promise.resolve(); });
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("This rate is on the price list already.", "error", { person: MANAGER.id, stay: true }); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("begins with nothing said under a pricing rule's strip when that rule is deleted once more", async () => {
    await renderOpenedVenue();
    fireEvent.click(await screen.findByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }));
    mocks.restorePricingRule.mockRejectedValue(new ApiError(409, "This rate is on the price list already.", "CONFLICT"));
    fireEvent.click(await screen.findByRole("button", { name: "Undo: bring back Grand Hall Half Day" }));
    await screen.findByText("This rate is on the price list already.");
    // Somebody else has brought it back since: the list has it again.
    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>("button", { name: "Back to venues" }).disabled).toBe(false); });
    fireEvent.click(await screen.findByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }));
    await waitFor(() => { expect(mocks.deletePricingRule).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>("button", { name: "Back to venues" }).disabled).toBe(false); });
    expect(screen.getByRole("button", { name: "Undo: bring back Grand Hall Half Day" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // Its answer would take the place of this one: nothing is sent from the form until the room's own answer is there.
  it("says it under the form's strip when Create Space was pressed meanwhile, which sends nothing", async () => {
    let refuse: (error: Error) => void = () => undefined;
    await renderOpenedVenue();
    const dialog = await askForHeldName("Reception Room", HELD_ID);
    mocks.restoreSpace.mockReturnValueOnce(new Promise<never>((_resolve, reject) => { refuse = reject; }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Bring back Reception Room" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create Space" }));
    await act(async () => { refuse(REFUSED); await Promise.resolve(); });
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toBe(REFUSED_WORDS);
    expectUnderItsStrip(alert, within(dialog).getByRole("button", { name: "Bring back Reception Room" }));
    expect(mocks.createSpace).toHaveBeenCalledTimes(1);
    expect(refusalNotices()).toEqual([]);
  });

  it("brings the reason into view while its strip is in sight, and fetches back nobody who has gone on elsewhere", async () => {
    let top = 500;
    const brought = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
    const placed = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top, 300, 80));
    try {
      await deleteRoom();
      mocks.restoreSpace.mockRejectedValue(REFUSED);
      fireEvent.click(undoRoom());
      await screen.findByText(REFUSED_WORDS);
      expect(brought.mock.calls).toEqual([[{ block: "nearest" }]]);
      expect(brought.mock.contexts).toEqual([screen.getByRole("alert")]);
      for (const away of [-80, window.innerHeight]) {
        await waitFor(() => { expect(undoRoom().disabled).toBe(false); });
        top = away;
        fireEvent.click(undoRoom());
        await screen.findByText(REFUSED_WORDS);
      }
      expect(mocks.restoreSpace).toHaveBeenCalledTimes(3);
      expect(brought).toHaveBeenCalledTimes(1);
    } finally {
      placed.mockRestore();
      brought.mockRestore();
    }
  });

  it("says it in a notice that stays when the form that offered the room was closed before the answer came", async () => {
    let refuse: (error: Error) => void = () => undefined;
    act(() => { useAuthStore.getState().setUser(MANAGER); });
    await renderOpenedVenue();
    const dialog = await askForHeldName("Reception Room", HELD_ID);
    mocks.restoreSpace.mockReturnValueOnce(new Promise<never>((_resolve, reject) => { refuse = reject; }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Bring back Reception Room" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await act(async () => { refuse(REFUSED); await Promise.resolve(); });
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith(REFUSED_WORDS, "error", { person: MANAGER.id, stay: true }); });
    expect(screen.queryByText(REFUSED_WORDS)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Goal 19 S6 follow-up: the time of day a rule is for, so the price sheet's
// slots (Half Day 09:00–13:00, Evening 19:00–00:30, …) can be entered without
// stacking on one evening. Both times or neither, as the API insists.
// ---------------------------------------------------------------------------
describe("AdminPanel pricing rule windows", () => {
  function windowRow(name: string): HTMLElement {
    const cell = screen.getByText(name);
    const row = cell.closest("tr");
    if (row === null) throw new Error(`${name} is not in the rule list`);
    return row;
  }

  it("shows each rule's window in the list, or any time", async () => {
    mocks.listPricingRules.mockResolvedValue([
      pricingRuleFixture({ id: "rule-half", name: "Grand Hall Half Day", appliesFrom: "09:00:00", appliesUntil: "13:00:00" }),
      pricingRuleFixture({ id: "rule-evening", name: "Grand Hall Evening", appliesFrom: "19:00:00", appliesUntil: "00:30:00" }),
      pricingRuleFixture({ id: "rule-any", name: "Grand Hall Cleaning", appliesFrom: null, appliesUntil: null }),
      pricingRuleFixture({ id: "rule-older", name: "Saloon Hire" }),
    ]);
    await renderOpenedVenue();

    expect(screen.getByRole("columnheader", { name: "Hours" })).toBeTruthy();
    expect(within(windowRow("Grand Hall Half Day")).getByText("09:00–13:00")).toBeTruthy();
    expect(within(windowRow("Grand Hall Evening")).getByText("19:00–00:30 (past midnight)")).toBeTruthy();
    expect(within(windowRow("Grand Hall Cleaning")).getByText("any time")).toBeTruthy();
    expect(within(windowRow("Saloon Hire")).getByText("any time")).toBeTruthy();
  });

  it("sends a window as HH:MM on create, past midnight included", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "Grand Hall Evening" } });
    fireEvent.change(screen.getByLabelText("Amount (GBP)"), { target: { value: "1500" } });
    fireEvent.change(screen.getByLabelText("Applies from"), { target: { value: "19:00" } });
    fireEvent.change(screen.getByLabelText("Applies until"), { target: { value: "00:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Rule" }));

    await waitFor(() => {
      expect(mocks.createPricingRule).toHaveBeenCalledWith(VENUE_ID, {
        name: "Grand Hall Evening",
        type: "flat_rate",
        amount: 1500,
        spaceId: null,
        appliesFrom: "19:00",
        appliesUntil: "00:30",
      });
    });
  });

  it("holds the save and says so while only one time is entered", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "Grand Hall Half Day" } });
    fireEvent.change(screen.getByLabelText("Amount (GBP)"), { target: { value: "550" } });
    fireEvent.change(screen.getByLabelText("Applies from"), { target: { value: "09:00" } });

    expect(screen.getByRole("button", { name: "Create Rule" })).toHaveProperty("disabled", true);
    expect(screen.getByText("Enter both times, or neither.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Applies until"), { target: { value: "13:00" } });
    expect(screen.queryByText("Enter both times, or neither.")).toBeNull();
    expect(screen.getByRole("button", { name: "Create Rule" })).toHaveProperty("disabled", false);

    fireEvent.change(screen.getByLabelText("Applies from"), { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Create Rule" })).toHaveProperty("disabled", true);
    expect(screen.getByText("Enter both times, or neither.")).toBeTruthy();
    expect(mocks.createPricingRule).not.toHaveBeenCalled();
  });

  it("shows the API's refusal of a window in the office's words, and keeps the form open", async () => {
    // The form mirrors the rule, so the API would not refuse this pair; the
    // mock stands in for a server that does, to prove the words it gets.
    mocks.createPricingRule.mockRejectedValue(Object.assign(new Error("Validation failed"), {
      status: 400,
      code: "VALIDATION_ERROR",
      details: [{ path: ["appliesUntil"], message: "appliesFrom and appliesUntil go together: both, or neither" }],
    }));
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "Grand Hall Half Day" } });
    fireEvent.change(screen.getByLabelText("Amount (GBP)"), { target: { value: "550" } });
    fireEvent.change(screen.getByLabelText("Applies from"), { target: { value: "09:00" } });
    fireEvent.change(screen.getByLabelText("Applies until"), { target: { value: "13:00" } });
    const dialog = screen.getByRole("dialog", { name: "New Pricing Rule" });
    fireEvent.click(screen.getByRole("button", { name: "Create Rule" }));

    // In the form it answers, below its last field and above its buttons, and in no notice.
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toBe("Enter both times, or neither.");
    expectAboveTheButtons(alert, within(dialog).getByLabelText("Applies until"), within(dialog).getByRole("button", { name: "Create Rule" }));
    expect(refusalNotices()).toEqual([]);
    expect(screen.getByRole("dialog", { name: "New Pricing Rule" })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Applies from").value).toBe("09:00");
  });

  it("takes a rule's refusal away at the next press, and never shows it in a form opened after", async () => {
    mocks.createPricingRule.mockRejectedValueOnce(new ApiError(403, "Only a platform admin can add a rate.", "FORBIDDEN")).mockReturnValueOnce(new Promise(() => undefined));
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
    const dialog = screen.getByRole("dialog", { name: "New Pricing Rule" });
    fireEvent.change(within(dialog).getByLabelText("Rule Name"), { target: { value: "Reception Room Evening" } });
    fireEvent.change(within(dialog).getByLabelText("Amount (GBP)"), { target: { value: "500" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create Rule" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("Only a platform admin can add a rate.");
    await waitFor(() => { expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Create Rule" }).disabled).toBe(false); });

    // Another form does not begin with it.
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    const edit = screen.getByRole("dialog", { name: "Edit Pricing Rule" });
    expect(within(edit).queryByRole("alert")).toBeNull();
    mocks.updatePricingRule.mockRejectedValueOnce(new ApiError(403, "Only a platform admin can change a rate.", "FORBIDDEN")).mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.change(within(edit).getByLabelText("Rule Name"), { target: { value: "Grand Hall Morning" } });
    fireEvent.click(within(edit).getByRole("button", { name: "Save Changes" }));
    expect((await within(edit).findByRole("alert")).textContent).toBe("Only a platform admin can change a rate.");
    await waitFor(() => { expect(within(edit).getByRole<HTMLButtonElement>("button", { name: "Save Changes" }).disabled).toBe(false); });
    // It is about the press before, so the next press takes it away while that one is on its way.
    fireEvent.click(within(edit).getByRole("button", { name: "Save Changes" }));
    expect(within(edit).queryByRole("alert")).toBeNull();
    expect(refusalNotices()).toEqual([]);
  });

  describe("a new rule whose answer was lost", () => {
    const LOST = Object.assign(new Error("Network error — check your connection"), { status: 0, code: "NETWORK_ERROR" });
    const NEW_RULE = pricingRuleFixture({ id: "00000000-0000-4000-8000-000000006006", name: "Reception Room Evening", amount: "500.00", spaceId: null });

    async function pressCreate(): Promise<HTMLElement> {
      await renderOpenedVenue();
      await waitFor(() => { expect(mocks.listPricingRules).toHaveBeenCalledTimes(1); });
      fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
      const dialog = screen.getByRole("dialog", { name: "New Pricing Rule" });
      fireEvent.change(within(dialog).getByLabelText("Rule Name"), { target: { value: "Reception Room Evening" } });
      fireEvent.change(within(dialog).getByLabelText("Amount (GBP)"), { target: { value: "500" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Create Rule" }));
      return dialog;
    }

    it("holds Create Rule while the venue's rules are read again, and says in the form that it may have been created", async () => {
      mocks.createPricingRule.mockRejectedValueOnce(LOST);
      let reread: (rules: PricingRule[]) => void = () => undefined;
      const reading = new Promise<PricingRule[]>((resolve) => { reread = resolve; });
      mocks.listPricingRules
        .mockResolvedValueOnce([pricingRuleFixture()])
        .mockReturnValueOnce(reading);
      const dialog = await pressCreate();

      await within(dialog).findByText("We could not confirm whether the pricing rule was created.");
      expect(within(dialog).getByText("Reading the venue's rules again…")).toBeTruthy();
      const create = within(dialog).getByRole("button", { name: "Create Rule" });
      expect(create).toHaveProperty("disabled", true);
      // A second press while the list is read makes nothing.
      fireEvent.click(create);
      expect(mocks.createPricingRule).toHaveBeenCalledTimes(1);

      await act(async () => { reread([pricingRuleFixture()]); await reading; });
      await within(dialog).findByText(/The venue's rules, read again just now, do not hold it/u);
      // The doubt stays said while the form is open; the rule can now be made.
      expect(within(dialog).getByText("We could not confirm whether the pricing rule was created.")).toBeTruthy();
      expect(within(dialog).getByLabelText<HTMLInputElement>("Rule Name").value).toBe("Reception Room Evening");
      expect(within(dialog).getByRole("button", { name: "Create Rule" })).toHaveProperty("disabled", false);
      expect(mocks.addToast).not.toHaveBeenCalledWith(expect.stringMatching(/Network error/u), "error");
    });

    it("says in the form that the rule was created when the list read again holds it, and makes no second", async () => {
      mocks.createPricingRule.mockRejectedValueOnce(LOST);
      mocks.listPricingRules
        .mockResolvedValueOnce([pricingRuleFixture()])
        .mockResolvedValueOnce([pricingRuleFixture(), NEW_RULE]);
      const dialog = await pressCreate();

      await within(dialog).findByText(/A rule with these details, “Reception Room Evening”, is now in the venue's rules/u);
      const create = within(dialog).getByRole("button", { name: "Create Rule" });
      expect(create).toHaveProperty("disabled", true);
      fireEvent.click(create);
      expect(mocks.createPricingRule).toHaveBeenCalledTimes(1);
      fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
      expect(screen.queryByRole("dialog", { name: "New Pricing Rule" })).toBeNull();
    });

    it("keeps Create Rule held when the rules cannot be read again, until they are", async () => {
      mocks.createPricingRule.mockRejectedValueOnce(LOST);
      mocks.listPricingRules
        .mockResolvedValueOnce([pricingRuleFixture()])
        .mockRejectedValueOnce(new Error("Pricing rules could not be loaded."))
        .mockResolvedValueOnce([pricingRuleFixture()]);
      const dialog = await pressCreate();

      await within(dialog).findByText(/the venue's rules could not be read again/u);
      expect(within(dialog).getByRole("button", { name: "Create Rule" })).toHaveProperty("disabled", true);
      fireEvent.click(within(dialog).getByRole("button", { name: "Read the rules again" }));
      await within(dialog).findByText(/The venue's rules, read again just now, do not hold it/u);
      expect(within(dialog).getByRole("button", { name: "Create Rule" })).toHaveProperty("disabled", false);
      expect(mocks.listPricingRules).toHaveBeenCalledTimes(3);
    });

    it("takes a failure of the server's own as an answer lost, not a refusal: the rules are read again, and a rule they hold is made no second time", async () => {
      mocks.createPricingRule.mockRejectedValueOnce(new ApiError(503, "Service unavailable", "SERVICE_UNAVAILABLE"));
      mocks.listPricingRules
        .mockResolvedValueOnce([pricingRuleFixture()])
        .mockResolvedValueOnce([pricingRuleFixture(), NEW_RULE]);
      const dialog = await pressCreate();

      await waitFor(() => { expect(mocks.listPricingRules).toHaveBeenCalledTimes(2); });
      await within(dialog).findByText(/A rule with these details, “Reception Room Evening”, is now in the venue's rules/u);
      expect(within(dialog).getByRole("button", { name: "Create Rule" })).toHaveProperty("disabled", true);
      // Nothing is said to have failed: the rule was made.
      expect(mocks.addToast).not.toHaveBeenCalledWith(expect.anything(), "error");
      expect(mocks.createPricingRule).toHaveBeenCalledTimes(1);
    });

    it("keeps Create Rule held when the rules read again were overtaken by another read, as when a deleted rule is brought back meanwhile", async () => {
      let restored: (rule: PricingRule) => void = () => undefined;
      let reread: (rules: PricingRule[]) => void = () => undefined;
      const restoring = new Promise<PricingRule>((resolve) => { restored = resolve; });
      const reading = new Promise<PricingRule[]>((resolve) => { reread = resolve; });
      mocks.restorePricingRule.mockReturnValueOnce(restoring);
      mocks.createPricingRule.mockRejectedValueOnce(LOST);
      act(() => { useAuthStore.getState().setUser(MANAGER); });
      await renderOpenedVenue();
      await screen.findByText("Grand Hall Half Day");
      mocks.listPricingRules.mockResolvedValueOnce([]);
      fireEvent.click(screen.getByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }));
      fireEvent.click(await screen.findByRole("button", { name: "Undo: bring back Grand Hall Half Day" }));
      await waitFor(() => { expect(mocks.restorePricingRule).toHaveBeenCalledTimes(1); });
      await waitFor(() => { expect(mocks.listPricingRules).toHaveBeenCalledTimes(2); });

      // The check's own read (the third) is held open; the read after the rule is back (the fourth) answers.
      mocks.listPricingRules
        .mockReturnValueOnce(reading)
        .mockResolvedValueOnce([pricingRuleFixture()])
        .mockResolvedValueOnce([pricingRuleFixture(), NEW_RULE]);
      fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
      const dialog = screen.getByRole("dialog", { name: "New Pricing Rule" });
      fireEvent.change(within(dialog).getByLabelText("Rule Name"), { target: { value: "Reception Room Evening" } });
      fireEvent.change(within(dialog).getByLabelText("Amount (GBP)"), { target: { value: "500" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Create Rule" }));
      await within(dialog).findByText("Reading the venue's rules again…");
      expect(mocks.listPricingRules).toHaveBeenCalledTimes(3);

      await act(async () => { restored(pricingRuleFixture()); await restoring; });
      await waitFor(() => { expect(mocks.listPricingRules).toHaveBeenCalledTimes(4); });
      await screen.findByRole("button", { name: "Edit pricing rule Grand Hall Half Day" });
      // The check's read, overtaken, answers last: what it holds is not taken for the venue's rules.
      await act(async () => { reread([pricingRuleFixture()]); await reading; });
      await waitFor(() => { expect(within(dialog).queryByText("Reading the venue's rules again…")).toBeNull(); });
      expect(within(dialog).getByRole("button", { name: "Create Rule" })).toHaveProperty("disabled", true);
      expect(within(dialog).getByText(/the venue's rules could not be read again/u)).toBeTruthy();
      expect(within(dialog).getByLabelText<HTMLInputElement>("Rule Name").value).toBe("Reception Room Evening");
      expect(mocks.createPricingRule).toHaveBeenCalledTimes(1);

      fireEvent.click(within(dialog).getByRole("button", { name: "Read the rules again" }));
      await within(dialog).findByText(/A rule with these details, “Reception Room Evening”, is now in the venue's rules/u);
      expect(within(dialog).getByRole("button", { name: "Create Rule" })).toHaveProperty("disabled", true);
      expect(mocks.createPricingRule).toHaveBeenCalledTimes(1);
    });
  });

  it("holds the save while a clock is only partly typed, which the browser reports as empty", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "Grand Hall Evening" } });
    fireEvent.change(screen.getByLabelText("Amount (GBP)"), { target: { value: "1500" } });
    // An empty value that stays empty raises no change event, so the state
    // is read when the clock loses focus, as it does when the button is
    // pressed.
    const from = screen.getByLabelText<HTMLInputElement>("Applies from");
    Object.defineProperty(from, "validity", { configurable: true, value: { badInput: true } });
    fireEvent.blur(from);

    expect(screen.getByRole("button", { name: "Create Rule" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("status").textContent).toBe("Times are HH:MM on a 24-hour clock, as 09:00 or 19:00.");
    expect(from.getAttribute("aria-invalid")).toBe("true");
    expect(from.getAttribute("aria-describedby")).toBe("pricing-rule-window-note");

    Object.defineProperty(from, "validity", { configurable: true, value: { badInput: false } });
    fireEvent.blur(from);
    expect(screen.getByRole("button", { name: "Create Rule" })).toHaveProperty("disabled", false);
    expect(screen.getByRole("status").textContent).toMatch(/Leave both empty/u);
    expect(from.getAttribute("aria-invalid")).toBeNull();
  });

  it("opens a rule for editing with its window on the clock face, and saves the change", async () => {
    mocks.listPricingRules.mockResolvedValue([
      pricingRuleFixture({ appliesFrom: "09:00:00", appliesUntil: "13:00:00" }),
    ]);
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));

    const dialog = screen.getByRole("dialog", { name: "Edit Pricing Rule" });
    expect(within(dialog).getByLabelText<HTMLInputElement>("Rule Name").value).toBe("Grand Hall Half Day");
    expect(within(dialog).getByLabelText<HTMLInputElement>("Amount (GBP)").value).toBe("950.00");
    expect(within(dialog).getByLabelText<HTMLSelectElement>("Space (optional)").value).toBe(SPACE_ID);
    expect(within(dialog).getByLabelText<HTMLInputElement>("Applies from").value).toBe("09:00");
    expect(within(dialog).getByLabelText<HTMLInputElement>("Applies until").value).toBe("13:00");

    fireEvent.change(within(dialog).getByLabelText("Applies from"), { target: { value: "14:00" } });
    fireEvent.change(within(dialog).getByLabelText("Applies until"), { target: { value: "18:00" } });
    fireEvent.change(within(dialog).getByLabelText("Rule Name"), { target: { value: "Grand Hall Afternoon" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" }));

    // Only what changed goes: the type, amount and room are not re-sent.
    await waitFor(() => {
      expect(mocks.updatePricingRule).toHaveBeenCalledWith(VENUE_ID, RULE_ID, {
        name: "Grand Hall Afternoon",
        appliesFrom: "14:00",
        appliesUntil: "18:00",
        // As the list showed them, so that a colleague's newer ones are never written over unseen.
        seen: { name: "Grand Hall Half Day", appliesFrom: "09:00:00", appliesUntil: "13:00:00" },
      });
    });
    // The dialog closes, and the rules are read again, once the save answers.
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit Pricing Rule" })).toBeNull();
      expect(mocks.listPricingRules).toHaveBeenCalledTimes(2);
    });
  });

  it("sends one end of the window alone when only that end changed, so a colleague's other end is not sent back", async () => {
    mocks.listPricingRules.mockResolvedValue([
      pricingRuleFixture({ appliesFrom: "09:00:00", appliesUntil: "13:00:00" }),
    ]);
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    const dialog = screen.getByRole("dialog", { name: "Edit Pricing Rule" });
    fireEvent.change(within(dialog).getByLabelText("Applies until"), { target: { value: "14:00" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => {
      expect(mocks.updatePricingRule).toHaveBeenCalledWith(VENUE_ID, RULE_ID, { appliesUntil: "14:00", seen: { appliesFrom: "09:00:00", appliesUntil: "13:00:00" } });
    });
  });

  it("sends the start of the window alone when only the start changed, so a colleague's end is not sent back", async () => {
    mocks.listPricingRules.mockResolvedValue([
      pricingRuleFixture({ appliesFrom: "09:00:00", appliesUntil: "13:00:00" }),
    ]);
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    const dialog = screen.getByRole("dialog", { name: "Edit Pricing Rule" });
    fireEvent.change(within(dialog).getByLabelText("Applies from"), { target: { value: "10:00" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => { expect(mocks.updatePricingRule).toHaveBeenCalledTimes(1); });
    expect(mocks.updatePricingRule).toHaveBeenCalledWith(VENUE_ID, RULE_ID, { appliesFrom: "10:00", seen: { appliesFrom: "09:00:00", appliesUntil: "13:00:00" } });
  });

  it("holds every field of the rule form while a change saves, and closes once it has", async () => {
    let answer: (rule: PricingRule) => void = () => undefined;
    const saving = new Promise<PricingRule>((resolve) => { answer = resolve; });
    mocks.updatePricingRule.mockReturnValueOnce(saving);
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    const dialog = screen.getByRole("dialog", { name: "Edit Pricing Rule" });
    fireEvent.change(within(dialog).getByLabelText("Rule Name"), { target: { value: "Grand Hall Morning" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" }));

    // Words typed now would go with the form when the save closes it.
    for (const label of ["Rule Name", "Space (optional)", "Type", "Amount (GBP)", "Applies from", "Applies until"]) {
      expect(within(dialog).getByLabelText<HTMLInputElement>(label).disabled).toBe(true);
    }
    await act(async () => { answer(pricingRuleFixture({ name: "Grand Hall Morning" })); await saving; });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Edit Pricing Rule" })).toBeNull(); });
  });

  it("gives every field of the rule form back, as typed, when a change is refused", async () => {
    let refuse: (error: unknown) => void = () => undefined;
    const saving = new Promise<PricingRule>((_resolve, reject) => { refuse = reject; });
    mocks.updatePricingRule.mockReturnValueOnce(saving);
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    const dialog = screen.getByRole("dialog", { name: "Edit Pricing Rule" });
    fireEvent.change(within(dialog).getByLabelText("Rule Name"), { target: { value: "Grand Hall Morning" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    expect(within(dialog).getByLabelText<HTMLInputElement>("Amount (GBP)").disabled).toBe(true);

    await act(async () => { refuse(Object.assign(new Error("Validation failed"), { status: 400, code: "VALIDATION_ERROR" })); await saving.catch(() => undefined); });
    await waitFor(() => { expect(within(dialog).getByLabelText<HTMLInputElement>("Rule Name").disabled).toBe(false); });
    for (const label of ["Space (optional)", "Type", "Amount (GBP)", "Applies from", "Applies until"]) {
      expect(within(dialog).getByLabelText<HTMLInputElement>(label).disabled).toBe(false);
    }
    expect(within(dialog).getByLabelText<HTMLInputElement>("Rule Name").value).toBe("Grand Hall Morning");
  });

  it("holds Save Changes until something is changed, and a stray click closes only an untouched edit", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    expect(screen.getByRole("button", { name: "Save Changes" })).toHaveProperty("disabled", true);

    fireEvent.change(screen.getByLabelText("Amount (GBP)"), { target: { value: "975" } });
    expect(screen.getByRole("button", { name: "Save Changes" })).toHaveProperty("disabled", false);
    fireEvent.click(screen.getByRole("dialog", { name: "Edit Pricing Rule" }));
    expect(screen.getByRole("dialog", { name: "Edit Pricing Rule" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Amount (GBP)"), { target: { value: "950.00" } });
    expect(screen.getByRole("button", { name: "Save Changes" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("dialog", { name: "Edit Pricing Rule" }));
    expect(screen.queryByRole("dialog", { name: "Edit Pricing Rule" })).toBeNull();
    expect(mocks.updatePricingRule).not.toHaveBeenCalled();
  });

  it("opens New Rule empty after an edit was looked at", async () => {
    mocks.listPricingRules.mockResolvedValue([
      pricingRuleFixture({ appliesFrom: "09:00:00", appliesUntil: "13:00:00" }),
    ]);
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
    const dialog = screen.getByRole("dialog", { name: "New Pricing Rule" });
    expect(within(dialog).getByLabelText<HTMLInputElement>("Rule Name").value).toBe("");
    expect(within(dialog).getByLabelText<HTMLInputElement>("Amount (GBP)").value).toBe("");
    expect(within(dialog).getByLabelText<HTMLSelectElement>("Space (optional)").value).toBe("");
    expect(within(dialog).getByLabelText<HTMLInputElement>("Applies from").value).toBe("");
    expect(within(dialog).getByLabelText<HTMLInputElement>("Applies until").value).toBe("");
  });

  it("names a room that has left the venue instead of reading the rule as venue-wide, and lets the rule be renamed", async () => {
    mocks.listPricingRules.mockResolvedValue([pricingRuleFixture({ spaceId: "00000000-0000-4000-8000-000000006099" })]);
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    const space = screen.getByLabelText<HTMLSelectElement>("Space (optional)");
    expect(space.value).toBe("00000000-0000-4000-8000-000000006099");
    expect(space.options[space.selectedIndex]?.textContent).toBe("Room no longer listed (as entered)");

    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "Grand Hall Morning" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => {
      expect(mocks.updatePricingRule).toHaveBeenCalledWith(VENUE_ID, RULE_ID, { name: "Grand Hall Morning", seen: { name: "Grand Hall Half Day" } });
    });
  });

  it("clears a window on edit by sending both null", async () => {
    mocks.listPricingRules.mockResolvedValue([
      pricingRuleFixture({ appliesFrom: "19:00:00", appliesUntil: "00:30:00" }),
    ]);
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    fireEvent.change(screen.getByLabelText("Applies from"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Applies until"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(mocks.updatePricingRule).toHaveBeenCalledWith(VENUE_ID, RULE_ID, expect.objectContaining({
        appliesFrom: null,
        appliesUntil: null,
      }));
    });
  });

  it("keeps a tiered rule's type when editing it, and offers Tiered on no other form", async () => {
    mocks.listPricingRules.mockResolvedValue([
      pricingRuleFixture({ type: "tiered", tiers: [{ upTo: 100, amount: 20 }] }),
      pricingRuleFixture({ id: "rule-flat", name: "Saloon Hire" }),
    ]);
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    const type = screen.getByLabelText<HTMLSelectElement>("Type");
    expect(type.value).toBe("tiered");
    expect([...type.options].map((option) => option.value)).toEqual(["flat_rate", "per_hour", "per_head", "tiered"]);
    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "Grand Hall per head, tiered" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => {
      expect(mocks.updatePricingRule).toHaveBeenCalledWith(VENUE_ID, RULE_ID, { name: "Grand Hall per head, tiered", seen: { name: "Grand Hall Half Day" } });
    });
    await screen.findByRole("button", { name: "Edit pricing rule Saloon Hire" });

    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Saloon Hire" }));
    const flatType = screen.getByLabelText<HTMLSelectElement>("Type");
    expect([...flatType.options].map((option) => option.value)).toEqual(["flat_rate", "per_hour", "per_head"]);
  });

  it("says what went wrong when a change is refused, and keeps the form open", async () => {
    mocks.updatePricingRule.mockRejectedValue(Object.assign(new Error("appliesFrom and appliesUntil go together: both, or neither"), {
      status: 400, code: "VALIDATION_ERROR",
    }));
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "Grand Hall Morning" } });
    const dialog = screen.getByRole("dialog", { name: "Edit Pricing Rule" });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    expect((await within(dialog).findByRole("alert")).textContent).toBe("Enter both times, or neither.");
    expect(refusalNotices()).toEqual([]);
    expect(screen.getByRole("dialog", { name: "Edit Pricing Rule" })).toBeTruthy();
    expect(within(dialog).getByLabelText<HTMLInputElement>("Rule Name").value).toBe("Grand Hall Morning");
  });

  it("never writes over a rule a colleague changed while it was open here: theirs is said, what was typed stays, and the rest takes theirs", async () => {
    const theirs = { ...pricingRuleFixture({ name: "Grand Hall Half Day, weekdays", amount: "1000.00" }), updatedAt: new Date(Date.now() - 60_000).toISOString() };
    mocks.updatePricingRule.mockRejectedValueOnce(new ApiError(409, "This rate was changed elsewhere after it was opened here, so nothing was saved.",
      "PRICING_RULE_CHANGED_SINCE_SEEN", { fields: ["amount"], rule: theirs }));
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    const dialog = screen.getByRole("dialog", { name: "Edit Pricing Rule" });
    fireEvent.change(within(dialog).getByLabelText("Amount (GBP)"), { target: { value: "975" } });
    mocks.listPricingRules.mockResolvedValue([theirs]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(mocks.addToast).toHaveBeenCalledWith(expect.stringMatching(
        /^This rate was changed elsewhere (at|on) .*, so nothing was saved\. The saved rate is “Grand Hall Half Day, weekdays”, £1,000, Grand Hall, any time\. What you typed is still in the form\.$/u,
      ) as string, "error", { stay: true });
    });
    await waitFor(() => { expect(within(dialog).getByLabelText<HTMLInputElement>("Rule Name").disabled).toBe(false); });
    expect(within(dialog).getByLabelText<HTMLInputElement>("Amount (GBP)").value).toBe("975");
    expect(within(dialog).getByLabelText<HTMLInputElement>("Rule Name").value).toBe("Grand Hall Half Day, weekdays");
    expect(await screen.findByRole("button", { name: "Edit pricing rule Grand Hall Half Day, weekdays" })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => { expect(mocks.updatePricingRule).toHaveBeenCalledTimes(2); });
    expect(mocks.updatePricingRule.mock.calls.map((call) => call[2] as unknown)).toEqual([
      { amount: 975, seen: { type: "flat_rate", amount: 950 } },
      { amount: 975, seen: { type: "flat_rate", amount: 1000 } },
    ]);
  });

  it("reads the rules again when the rule being changed has gone from them", async () => {
    mocks.updatePricingRule.mockRejectedValueOnce(new ApiError(404, "This rate is no longer on the price list, so nothing was saved.", "NOT_FOUND"));
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "Grand Hall Morning" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    expect((await within(screen.getByRole("dialog", { name: "Edit Pricing Rule" })).findByRole("alert")).textContent)
      .toBe("This rate is no longer on the price list, so nothing was saved.");
    expect(refusalNotices()).toEqual([]);
    await waitFor(() => { expect(mocks.listPricingRules).toHaveBeenCalledTimes(2); });
    expect(screen.getByLabelText<HTMLInputElement>("Rule Name").value).toBe("Grand Hall Morning");
  });

  it("shows a rate held in another currency in that currency, and never lets its amount be changed as pounds", async () => {
    mocks.listPricingRules.mockResolvedValue([pricingRuleFixture({ currency: "EUR", amount: "950.00" })]);
    await renderOpenedVenue();
    const edit = await screen.findByRole("button", { name: "Edit pricing rule Grand Hall Half Day" });
    const row = edit.closest("tr");
    expect(row?.textContent).toContain("EUR 950.00");
    expect(row?.textContent).not.toContain("£");

    fireEvent.click(edit);
    const dialog = screen.getByRole("dialog", { name: "Edit Pricing Rule" });
    expect(within(dialog).queryByLabelText("Amount (GBP)")).toBeNull();
    const amount = within(dialog).getByLabelText<HTMLInputElement>("Amount (EUR)");
    expect(amount.disabled).toBe(true);
    expect(within(dialog).getByText(/This rate is held in EUR\. Rates are kept in pounds only, so its amount cannot be changed here/u)).toBeTruthy();

    // What else it says can still change, and the amount is not sent.
    fireEvent.change(within(dialog).getByLabelText("Rule Name"), { target: { value: "Grand Hall Morning" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => {
      expect(mocks.updatePricingRule).toHaveBeenCalledWith(VENUE_ID, RULE_ID, { name: "Grand Hall Morning", seen: { name: "Grand Hall Half Day" } });
    });
  });

  it("shows an old tiered rate's guest bands, and holds its amount and type, which do not set its price", async () => {
    mocks.listPricingRules.mockResolvedValue([
      pricingRuleFixture({ type: "tiered", amount: "0.00", tiers: [{ upTo: 200, amount: 1500 }, { upTo: 100, amount: 950 }] }),
    ]);
    await renderOpenedVenue();
    const edit = await screen.findByRole("button", { name: "Edit pricing rule Grand Hall Half Day" });
    expect(edit.closest("tr")?.textContent).toContain("Up to 100 guests: £950.00; up to 200 guests: £1500.00");
    expect(edit.closest("tr")?.textContent).not.toContain("£0.00");

    fireEvent.click(edit);
    const dialog = screen.getByRole("dialog", { name: "Edit Pricing Rule" });
    expect(within(dialog).getByLabelText<HTMLInputElement>("Amount (GBP)").disabled).toBe(true);
    expect(within(dialog).getByLabelText<HTMLSelectElement>("Type").disabled).toBe(true);
    expect(within(dialog).getByText(/This rate charges by its guest bands, not this amount: Up to 100 guests: £950\.00; up to 200 guests: £1500\.00/u)).toBeTruthy();
  });

  it("explains the window in the form without a word of compliance", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
    const dialog = screen.getByRole("dialog", { name: "New Pricing Rule" });
    expect(within(dialog).getByText(/Leave both empty and the rate applies at any time/u)).toBeTruthy();
    expect(dialog.textContent ?? "").not.toMatch(/compli|regulat|certif|approved/iu);
  });

  it("lets a person sign in and out while it is open, though the notice store here is a stand-in", async () => {
    // The auth store tells the notice store who is signed in; the stand-in must offer everything the auth store calls.
    await renderOpenedVenue();
    expect(() => { act(() => { useAuthStore.getState().setUser(MANAGER); }); }).not.toThrow();
    expect(useAuthStore.getState().user?.id).toBe("u1");
    expect(screen.getByRole("heading", { name: "Trades Hall Glasgow" })).toBeTruthy();
    expect(() => { act(() => { useAuthStore.getState().logout(); }); }).not.toThrow();
    expect(useAuthStore.getState().user).toBeNull();
  });
});

describe("AdminPanel keeps a rule being written when a room is brought back behind the form", () => {
  it("leaves the new rule as typed, its room included, once the room is back and the venue and its rules are read again", async () => {
    let restored: (space: Space) => void = () => undefined;
    const restoring = new Promise<Space>((resolve) => { restored = resolve; });
    mocks.restoreSpace.mockReturnValueOnce(restoring);
    act(() => { useAuthStore.getState().setUser(MANAGER); });
    await renderOpenedVenue();
    await screen.findByText("Grand Hall Half Day");
    fireEvent.click(screen.getByRole("button", { name: "Delete space Grand Hall" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Space" })).getByRole("button", { name: "Delete" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo: bring back Grand Hall" }));
    await waitFor(() => { expect(mocks.restoreSpace).toHaveBeenCalledTimes(1); });
    // The delete's own read of the venue and its rules has landed.
    await waitFor(() => { expect(mocks.getVenue).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(mocks.listPricingRules).toHaveBeenCalledTimes(2); });
    await screen.findByText("Grand Hall Half Day");

    fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
    const dialog = screen.getByRole("dialog", { name: "New Pricing Rule" });
    fireEvent.change(within(dialog).getByLabelText("Rule Name"), { target: { value: "Reception Room Evening" } });
    fireEvent.change(within(dialog).getByLabelText("Amount (GBP)"), { target: { value: "500" } });
    fireEvent.change(within(dialog).getByLabelText("Applies from"), { target: { value: "19:00" } });
    fireEvent.change(within(dialog).getByLabelText("Applies until"), { target: { value: "23:00" } });
    fireEvent.change(within(dialog).getByLabelText("Space (optional)"), { target: { value: SPACE_ID } });

    await act(async () => { restored(spaceFixture()); await restoring; });
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("\"Grand Hall\" is back", "success", { person: MANAGER.id }); });
    await waitFor(() => { expect(mocks.getVenue).toHaveBeenCalledTimes(3); });
    await waitFor(() => { expect(mocks.listPricingRules).toHaveBeenCalledTimes(3); });
    await waitFor(() => { expect(screen.queryByText("Refreshing venue details…")).toBeNull(); });
    await screen.findByRole("button", { name: "Edit pricing rule Grand Hall Half Day" });
    expect(dialog.isConnected).toBe(true);
    expect(within(dialog).getByLabelText<HTMLInputElement>("Rule Name").value).toBe("Reception Room Evening");
    expect(within(dialog).getByLabelText<HTMLInputElement>("Amount (GBP)").value).toBe("500");
    expect(within(dialog).getByLabelText<HTMLInputElement>("Applies from").value).toBe("19:00");
    expect(within(dialog).getByLabelText<HTMLInputElement>("Applies until").value).toBe("23:00");
    expect(within(dialog).getByLabelText<HTMLSelectElement>("Space (optional)").value).toBe(SPACE_ID);
    expect(within(dialog).getByRole("button", { name: "Create Rule" })).toHaveProperty("disabled", false);
  });
});

// ---------------------------------------------------------------------------
// The registry's rooms and venues when an answer never comes, and when two
// people have one room open: only what the venue, read again, says is claimed.
// ---------------------------------------------------------------------------
describe("AdminPanel after a press whose answer never came", () => {
  const LOST = new Error("Failed to fetch");
  const NEW_SPACE = "00000000-0000-4000-8000-000000006005";

  async function openEdit(): Promise<HTMLElement> {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit space Grand Hall" }));
    return screen.getByRole("dialog", { name: "Edit Space" });
  }
  const sentSpace = (): CreateSpaceInput => mocks.createSpace.mock.calls[0]?.[1] as CreateSpaceInput;

  it("calls a venue created when the registry, read again, has it", async () => {
    render(<AdminPanel />);
    await screen.findByRole("button", { name: "New Venue" });
    mocks.createVenue.mockRejectedValue(LOST);
    mocks.listVenues.mockResolvedValue([venueFixture(), venueFixture({ id: "v2", name: "New Venue", slug: "new-venue", address: "1 Test Street" })]);
    openNewVenue();
    fireEvent.click(screen.getByRole("button", { name: "Create Venue" }));
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Venue created", "success"); });
    expect(screen.queryByRole("dialog", { name: "New Venue" })).toBeNull();
    expect(mocks.addToast).not.toHaveBeenCalledWith(expect.anything(), "error");
  });

  it("keeps what was typed for a venue the registry does not list, and says that it is not there", async () => {
    render(<AdminPanel />);
    await screen.findByRole("button", { name: "New Venue" });
    mocks.createVenue.mockRejectedValue(LOST);
    openNewVenue();
    fireEvent.click(screen.getByRole("button", { name: "Create Venue" }));
    expect((await screen.findByRole("alert")).textContent).toContain("does not list it, so you can press Create Venue again");
    expect(screen.getByLabelText<HTMLInputElement>("Venue Name").value).toBe("New Venue");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Create Venue" }).disabled).toBe(false);
  });

  it("says it cannot tell when the registry cannot be read either; a second press that finds the slug taken finds its own venue", async () => {
    render(<AdminPanel />);
    await screen.findByRole("button", { name: "New Venue" });
    mocks.createVenue.mockRejectedValueOnce(LOST).mockRejectedValueOnce(new ApiError(409, "Slug already exists", "SLUG_EXISTS"));
    mocks.listVenues.mockRejectedValueOnce(LOST).mockResolvedValue([venueFixture(), venueFixture({ id: "v2", name: "New Venue", slug: "new-venue", address: "1 Test Street" })]);
    openNewVenue();
    fireEvent.click(screen.getByRole("button", { name: "Create Venue" }));
    expect((await screen.findByRole("alert")).textContent).toContain("We cannot tell whether this venue was created");
    fireEvent.click(screen.getByRole("button", { name: "Create Venue" }));
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Venue created", "success"); });
    expect(mocks.addToast).not.toHaveBeenCalledWith("Slug already exists", "error");
  });

  it("does not take a colleague's venue of the same slug for this person's own", async () => {
    render(<AdminPanel />);
    await screen.findByRole("button", { name: "New Venue" });
    mocks.createVenue.mockRejectedValue(LOST);
    mocks.listVenues.mockResolvedValue([venueFixture(), venueFixture({ id: "v2", name: "New Venue", slug: "new-venue", address: "99 Another Street" })]);
    openNewVenue();
    fireEvent.click(screen.getByRole("button", { name: "Create Venue" }));
    await screen.findByRole("alert");
    expect(mocks.addToast).not.toHaveBeenCalledWith("Venue created", "success");
  });

  it("calls a space created when the venue, read again, has just what was sent", async () => {
    await openNewSpace();
    mocks.createSpace.mockRejectedValue(LOST);
    mocks.getVenue.mockImplementation(() => Promise.resolve(venueDetailFixture({
      spaces: [spaceFixture(), spaceFixture({ id: NEW_SPACE, name: "Reception Room", slug: "reception-room", heightM: "4.20", floorPlanOutline: [...sentSpace().floorPlanOutline] })],
    })));
    fireEvent.click(screen.getByRole("button", { name: "Create Space" }));
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Space created", "success"); });
    expect(screen.queryByRole("dialog", { name: "New Space" })).toBeNull();
  });

  it("does not call a space created when the one of that name has another height", async () => {
    await openNewSpace();
    mocks.createSpace.mockRejectedValue(LOST);
    mocks.getVenue.mockImplementation(() => Promise.resolve(venueDetailFixture({
      spaces: [spaceFixture(), spaceFixture({ id: NEW_SPACE, name: "Reception Room", slug: "reception-room", heightM: "5.00", floorPlanOutline: [...sentSpace().floorPlanOutline] })],
    })));
    fireEvent.click(screen.getByRole("button", { name: "Create Space" }));
    expect((await screen.findByRole("alert")).textContent).toContain("We could not confirm that this space was created");
    expect(mocks.addToast).not.toHaveBeenCalledWith("Space created", "success");
  });

  it("holds the form's fields while a space is on its way", async () => {
    await openNewSpace();
    mocks.createSpace.mockReturnValue(new Promise(() => undefined));
    fireEvent.click(screen.getByRole("button", { name: "Create Space" }));
    await waitFor(() => { expect(screen.getByLabelText<HTMLInputElement>("Space Name").disabled).toBe(true); });
    expect(screen.getByLabelText<HTMLInputElement>("Height (m)").disabled).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>("Corner 1, across").disabled).toBe(true);
  });

  it("calls a change saved when the space, read again, has it", async () => {
    const dialog = await openEdit();
    mocks.updateSpace.mockRejectedValue(LOST);
    mocks.getVenue.mockResolvedValue(venueDetailFixture({ spaces: [spaceFixture({ heightM: "7.50" })] }));
    fireEvent.change(within(dialog).getByLabelText("Height (m)"), { target: { value: "7.5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Space updated", "success"); });
    expect(screen.queryByRole("dialog", { name: "Edit Space" })).toBeNull();
  });

  it("keeps the change in the form when the space, read again, does not have it", async () => {
    const dialog = await openEdit();
    mocks.updateSpace.mockRejectedValue(LOST);
    fireEvent.change(within(dialog).getByLabelText("Height (m)"), { target: { value: "7.5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("does not have your changes. They are still here");
    expect(within(dialog).getByLabelText<HTMLInputElement>("Height (m)").value).toBe("7.5");
  });

  it("says why a change to a space was refused in its form, above the buttons, and keeps the height as typed", async () => {
    const dialog = await openEdit();
    mocks.updateSpace.mockRejectedValue(new ApiError(403, "Only a platform admin can change a space.", "FORBIDDEN"));
    fireEvent.change(within(dialog).getByLabelText("Height (m)"), { target: { value: "7.5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toBe("Only a platform admin can change a space.");
    expect(within(dialog).getByLabelText<HTMLInputElement>("Height (m)").value).toBe("7.5");
    expect(refusalNotices()).toEqual([]);
    expectAboveTheButtons(alert, within(dialog).getByLabelText("Height (m)"), within(dialog).getByRole("button", { name: "Save Changes" }));
  });

  it("says in the form that a space needs a height above nought, and sends nothing", async () => {
    const dialog = await openEdit();
    fireEvent.change(within(dialog).getByLabelText("Height (m)"), { target: { value: "0" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Name and positive height required");
    expect(mocks.updateSpace).not.toHaveBeenCalled();
    expect(refusalNotices()).toEqual([]);
  });

  it("says that the space is gone when it was deleted under the form", async () => {
    const dialog = await openEdit();
    mocks.updateSpace.mockRejectedValue(new ApiError(404, "Space not found", "NOT_FOUND"));
    fireEvent.change(within(dialog).getByLabelText("Height (m)"), { target: { value: "7.5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("This space has been deleted since you opened it");
  });

  it.each([
    ["gone", new ApiError(404, "Venue not found", "NOT_FOUND"), null],
    ["still there", null, "Read again just now, it is still there"],
    ["not to be read", new Error("Failed to fetch"), "We cannot tell whether this venue was deleted"],
  ] as const)("says what stands after a venue's delete goes unanswered: %s", async (_state, read, words) => {
    await renderOpenedVenue();
    mocks.deleteVenue.mockRejectedValue(LOST);
    if (read !== null) mocks.getVenue.mockRejectedValue(read);
    fireEvent.click(screen.getByRole("button", { name: "Delete Venue" }));
    const dialog = screen.getByRole("dialog", { name: "Delete Venue" });
    expect(dialog.textContent).toContain("A venue with bookings still to come cannot be deleted.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    if (words === null) expect(await screen.findByRole("heading", { name: "Venue Registry" })).toBeTruthy();
    else expect((await within(dialog).findByRole("alert")).textContent).toContain(words);
  });

  it("keeps what still holds a venue in the question it answers, and deletes nothing", async () => {
    await renderOpenedVenue();
    const words = "Trades Hall Glasgow has 2 bookings still to come. Release them on the Diary before deleting the venue.";
    mocks.deleteVenue.mockRejectedValue(new ApiError(409, words, "VENUE_HAS_BOOKINGS", { bookings: 2, phases: 0 }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Venue" }));
    const dialog = screen.getByRole("dialog", { name: "Delete Venue" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain(words);
    expect(mocks.addToast).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("heading", { level: 2, name: "Trades Hall Glasgow" })).toBeTruthy();
  });

  it("takes a venue or a space that is gone already as deleted, and asks nothing more", async () => {
    await renderOpenedVenue();
    mocks.deleteSpace.mockRejectedValue(new ApiError(404, "Space not found", "NOT_FOUND"));
    fireEvent.click(screen.getByRole("button", { name: "Delete space Grand Hall" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Space" })).getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("button", { name: "Undo: bring back Grand Hall" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Delete Space" })).toBeNull();

    mocks.deleteVenue.mockRejectedValue(new ApiError(404, "Venue not found", "NOT_FOUND"));
    fireEvent.click(await screen.findByRole("button", { name: "Delete Venue" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Venue" })).getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("heading", { name: "Venue Registry" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("not found");
  });

  it("offers a space back once the venue, read again, shows it gone", async () => {
    await renderOpenedVenue();
    mocks.deleteSpace.mockRejectedValue(LOST);
    mocks.getVenue.mockResolvedValue(venueDetailFixture({ spaces: [] }));
    fireEvent.click(screen.getByRole("button", { name: "Delete space Grand Hall" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Space" })).getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("button", { name: "Undo: bring back Grand Hall" })).toBeTruthy();
  });

  it("says a space is still there when its delete went unanswered and did nothing", async () => {
    await renderOpenedVenue();
    mocks.deleteSpace.mockRejectedValue(LOST);
    fireEvent.click(screen.getByRole("button", { name: "Delete space Grand Hall" }));
    const dialog = screen.getByRole("dialog", { name: "Delete Space" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("still has it. You can press Delete again");
    expect(screen.queryByRole("button", { name: "Undo: bring back Grand Hall" })).toBeNull();
  });

  it("calls a space back when its Undo went unanswered and the venue has it again", async () => {
    await renderOpenedVenue();
    mocks.getVenue.mockResolvedValueOnce(venueDetailFixture({ spaces: [] })).mockResolvedValue(venueDetailFixture());
    fireEvent.click(screen.getByRole("button", { name: "Delete space Grand Hall" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Space" })).getByRole("button", { name: "Delete" }));
    mocks.restoreSpace.mockRejectedValue(LOST);
    fireEvent.click(await screen.findByRole("button", { name: "Undo: bring back Grand Hall" }));
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("\"Grand Hall\" is back", "success", expect.anything()); });
  });

  // -------------------------------------------------------------------------
  // T-1102: a press that was refused outright. It is said in the form it was
  // made in, and it is no press that was never answered: that one alone makes
  // a slug already taken worth another look.
  // -------------------------------------------------------------------------
  describe("a new venue or space that is refused", () => {
    const SLUG_TAKEN = new ApiError(409, "Slug already exists", "SLUG_EXISTS");
    const ROOM_TAKEN_WORDS = "This venue already has a room with this address. Give the new room another name.";
    const ROOM_TAKEN = new ApiError(409, ROOM_TAKEN_WORDS, "SLUG_EXISTS");
    const OWN_VENUE = venueFixture({ id: "v2", name: "New Venue", slug: "new-venue", address: "1 Test Street" });
    const ownSpace = (): Space => spaceFixture({ id: NEW_SPACE, name: "Reception Room", slug: "reception-room", heightM: "4.20", floorPlanOutline: [...sentSpace().floorPlanOutline] });
    const createVenue = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>("button", { name: "Create Venue" });
    const createSpace = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>("button", { name: "Create Space" });

    async function venueForm(): Promise<HTMLElement> {
      render(<AdminPanel />);
      await screen.findByRole("button", { name: "New Venue" });
      openNewVenue();
      return screen.getByRole("dialog", { name: "New Venue" });
    }
    async function spaceForm(): Promise<HTMLElement> {
      await openNewSpace();
      return screen.getByRole("dialog", { name: "New Space" });
    }
    /** Presses, waits until this press (the n-th) has been answered, and gives what the form's one alert says. */
    async function pressAndRead(dialog: HTMLElement, button: () => HTMLButtonElement, sent: { readonly mock: { readonly calls: readonly unknown[] } }): Promise<string> {
      const before = sent.mock.calls.length;
      fireEvent.click(button());
      await waitFor(() => { expect(sent.mock.calls.length).toBe(before + 1); });
      const alert = await within(dialog).findByRole("alert");
      await waitFor(() => { expect(button().disabled).toBe(false); });
      return alert.textContent ?? "";
    }

    it("says why a venue was refused in its form, above the buttons, and keeps what was typed", async () => {
      const dialog = await venueForm();
      mocks.createVenue.mockRejectedValue(SLUG_TAKEN);
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toBe("Slug already exists");
      expect(within(dialog).getByLabelText<HTMLInputElement>("Venue Name").value).toBe("New Venue");
      expect(within(dialog).getByLabelText<HTMLInputElement>("Address").value).toBe("1 Test Street");
      expect(refusalNotices()).toEqual([]);
      expectAboveTheButtons(within(dialog).getByRole("alert"), within(dialog).getByLabelText("Address"), createVenue());
    });

    it("says why a space was refused in its form, and keeps what was typed", async () => {
      const dialog = await spaceForm();
      mocks.createSpace.mockRejectedValue(ROOM_TAKEN);
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toBe(ROOM_TAKEN_WORDS);
      expect(within(dialog).getByLabelText<HTMLInputElement>("Space Name").value).toBe("Reception Room");
      expect(within(dialog).getByLabelText<HTMLInputElement>("Height (m)").value).toBe("4.2");
      expect(within(dialog).getByLabelText("Corner 4, across")).toBeTruthy();
      expect(refusalNotices()).toEqual([]);
    });

    // The form is long and scrolls: at its top the words would be out of sight for whoever has just pressed the button.
    it("says it below the new space's last field and above its buttons", async () => {
      const dialog = await spaceForm();
      mocks.createSpace.mockRejectedValue(new ApiError(403, "Only a platform admin can add a space.", "FORBIDDEN"));
      await pressAndRead(dialog, createSpace, mocks.createSpace);
      expectAboveTheButtons(within(dialog).getByRole("alert"), within(dialog).getByLabelText("Height (m)"), createSpace());
    });

    it("does not take a refusal for a press that was never answered: a slug refused twice reads no registry again", async () => {
      const dialog = await venueForm();
      mocks.createVenue.mockRejectedValue(SLUG_TAKEN);
      fireEvent.click(createVenue());
      await waitFor(() => { expect(mocks.createVenue).toHaveBeenCalledTimes(1); });
      await waitFor(() => { expect(createVenue().disabled).toBe(false); });
      fireEvent.click(createVenue());
      await waitFor(() => { expect(mocks.createVenue).toHaveBeenCalledTimes(2); });
      await waitFor(() => { expect(createVenue().disabled).toBe(false); });
      expect(mocks.listVenues).toHaveBeenCalledTimes(1);
      expect(dialog.isConnected).toBe(true);
    });

    it("nor for a space: a slug refused twice does not read the venue again", async () => {
      const dialog = await spaceForm();
      mocks.createSpace.mockRejectedValue(ROOM_TAKEN);
      fireEvent.click(createSpace());
      await waitFor(() => { expect(mocks.createSpace).toHaveBeenCalledTimes(1); });
      await waitFor(() => { expect(createSpace().disabled).toBe(false); });
      fireEvent.click(createSpace());
      await waitFor(() => { expect(mocks.createSpace).toHaveBeenCalledTimes(2); });
      await waitFor(() => { expect(createSpace().disabled).toBe(false); });
      expect(mocks.getVenue).toHaveBeenCalledTimes(1);
      expect(dialog.isConnected).toBe(true);
    });

    it("does not forget a venue's unanswered press when the next finds the slug taken and nobody can look", async () => {
      const dialog = await venueForm();
      mocks.createVenue.mockRejectedValueOnce(LOST).mockRejectedValue(SLUG_TAKEN);
      mocks.listVenues.mockRejectedValueOnce(LOST).mockRejectedValueOnce(LOST).mockResolvedValue([venueFixture(), OWN_VENUE]);
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toContain("We cannot tell whether this venue was created");
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toContain("We cannot tell whether this venue was created");
      fireEvent.click(createVenue());
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Venue created", "success"); });
      expect(screen.queryByRole("dialog", { name: "New Venue" })).toBeNull();
      expect(refusalNotices()).toEqual([]);
    });

    it("nor a space's", async () => {
      const dialog = await spaceForm();
      mocks.createSpace.mockRejectedValueOnce(LOST).mockRejectedValue(ROOM_TAKEN);
      mocks.getVenue.mockRejectedValueOnce(LOST).mockRejectedValueOnce(LOST)
        .mockImplementation(() => Promise.resolve(venueDetailFixture({ spaces: [spaceFixture(), ownSpace()] })));
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toContain("We cannot tell whether this space was created");
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toContain("We cannot tell whether this space was created");
      fireEvent.click(createSpace());
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Space created", "success"); });
      expect(refusalNotices()).toEqual([]);
    });

    it("does not take another name's refusal for the unanswered press, nor forget that press: each name keeps its own answer", async () => {
      const dialog = await venueForm();
      const name = within(dialog).getByLabelText("Venue Name");
      mocks.createVenue.mockRejectedValueOnce(LOST).mockRejectedValue(SLUG_TAKEN);
      mocks.listVenues.mockRejectedValueOnce(LOST).mockResolvedValue([venueFixture(), OWN_VENUE]);
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toContain("We cannot tell whether this venue was created");
      // The answer did come this time, and another venue holds that name: nothing has to be looked up to say so.
      fireEvent.change(name, { target: { value: "North Hall" } });
      const looked = mocks.listVenues.mock.calls.length;
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toBe("Slug already exists");
      expect(mocks.listVenues).toHaveBeenCalledTimes(looked);
      // Back to the first name, which that first press had made after all.
      fireEvent.change(name, { target: { value: "New Venue" } });
      fireEvent.click(createVenue());
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Venue created", "success"); });
    });

    it("keeps two venues apart that were both sent and never answered, and forgets only the one it has settled", async () => {
      const dialog = await venueForm();
      const name = within(dialog).getByLabelText("Venue Name");
      mocks.createVenue.mockRejectedValueOnce(LOST).mockRejectedValueOnce(LOST).mockRejectedValue(SLUG_TAKEN);
      mocks.listVenues.mockRejectedValueOnce(LOST).mockRejectedValueOnce(LOST).mockResolvedValueOnce([venueFixture()]).mockResolvedValue([venueFixture(), OWN_VENUE]);
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toContain("We cannot tell whether this venue was created");
      fireEvent.change(name, { target: { value: "North Hall" } });
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toContain("We cannot tell whether this venue was created");
      // No new venue stands under the second name: somebody else has it, and that is settled.
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toBe("Slug already exists");
      const looked = mocks.listVenues.mock.calls.length;
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toBe("Slug already exists");
      expect(mocks.listVenues).toHaveBeenCalledTimes(looked);
      // The first name is still open, and that press had made it.
      fireEvent.change(name, { target: { value: "New Venue" } });
      fireEvent.click(createVenue());
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Venue created", "success"); });
    });

    it("keeps two spaces apart as well", async () => {
      const dialog = await spaceForm();
      const name = within(dialog).getByLabelText("Space Name");
      mocks.createSpace.mockRejectedValueOnce(LOST).mockRejectedValueOnce(LOST).mockRejectedValue(ROOM_TAKEN);
      mocks.getVenue.mockRejectedValueOnce(LOST).mockRejectedValueOnce(LOST).mockResolvedValueOnce(venueDetailFixture())
        .mockImplementation(() => Promise.resolve(venueDetailFixture({ spaces: [spaceFixture(), ownSpace()] })));
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toContain("We cannot tell whether this space was created");
      fireEvent.change(name, { target: { value: "Saloon" } });
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toContain("We cannot tell whether this space was created");
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toBe(ROOM_TAKEN_WORDS);
      const looked = mocks.getVenue.mock.calls.length;
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toBe(ROOM_TAKEN_WORDS);
      expect(mocks.getVenue).toHaveBeenCalledTimes(looked);
      fireEvent.change(name, { target: { value: "Reception Room" } });
      fireEvent.click(createSpace());
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Space created", "success"); });
    });

    // What stood there is what stood there before the name was first sent: the venue is read again after a delete, and a
    // reading that comes late holds the space that press made.
    it("still knows a space for its own when the page shows it before the second press", async () => {
      let arrive: (venue: VenueDetail) => void = () => undefined;
      await renderOpenedVenue();
      mocks.getVenue.mockReturnValueOnce(new Promise<VenueDetail>((resolve) => { arrive = resolve; })).mockRejectedValueOnce(LOST)
        .mockImplementation(() => Promise.resolve(venueDetailFixture({ spaces: [ownSpace()] })));
      fireEvent.click(screen.getByRole("button", { name: "Delete space Grand Hall" }));
      fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Space" })).getByRole("button", { name: "Delete" }));
      await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
      fillNewSpace();
      const dialog = screen.getByRole("dialog", { name: "New Space" });
      mocks.createSpace.mockRejectedValueOnce(LOST).mockRejectedValue(ROOM_TAKEN);
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toContain("We cannot tell whether this space was created");
      await act(async () => { arrive(venueDetailFixture({ spaces: [ownSpace()] })); await Promise.resolve(); });
      expect(screen.getByRole("button", { name: "Edit space Reception Room", hidden: true })).toBeTruthy();
      fireEvent.click(createSpace());
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Space created", "success"); });
    });

    it("does not take one person's unanswered venue for another's, who has signed in since", async () => {
      act(() => { useAuthStore.getState().setUser(MANAGER); });
      const dialog = await venueForm();
      mocks.createVenue.mockRejectedValueOnce(LOST).mockRejectedValue(SLUG_TAKEN);
      mocks.listVenues.mockRejectedValueOnce(LOST).mockResolvedValue([venueFixture(), OWN_VENUE]);
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toContain("We cannot tell whether this venue was created");
      act(() => { useAuthStore.getState().setUser({ ...MANAGER, id: "u2", name: "Fiona Grant" }); });
      const looked = mocks.listVenues.mock.calls.length;
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toBe("Slug already exists");
      expect(mocks.listVenues).toHaveBeenCalledTimes(looked);
      expect(mocks.addToast).not.toHaveBeenCalledWith("Venue created", "success");
    });

    it("does not take one person's unanswered space for another's either", async () => {
      act(() => { useAuthStore.getState().setUser(MANAGER); });
      const dialog = await spaceForm();
      mocks.createSpace.mockRejectedValueOnce(LOST).mockRejectedValue(ROOM_TAKEN);
      mocks.getVenue.mockRejectedValueOnce(LOST).mockImplementation(() => Promise.resolve(venueDetailFixture({ spaces: [spaceFixture(), ownSpace()] })));
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toContain("We cannot tell whether this space was created");
      act(() => { useAuthStore.getState().setUser({ ...MANAGER, id: "u2", name: "Fiona Grant" }); });
      const looked = mocks.getVenue.mock.calls.length;
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toBe(ROOM_TAKEN_WORDS);
      expect(mocks.getVenue).toHaveBeenCalledTimes(looked);
      expect(mocks.addToast).not.toHaveBeenCalledWith("Space created", "success");
    });

    it("begins afresh when New Venue is opened again", async () => {
      const dialog = await venueForm();
      mocks.createVenue.mockRejectedValueOnce(LOST).mockRejectedValue(SLUG_TAKEN);
      mocks.listVenues.mockRejectedValueOnce(LOST);
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toContain("We cannot tell whether this venue was created");
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      openNewVenue();
      const looked = mocks.listVenues.mock.calls.length;
      expect(await pressAndRead(screen.getByRole("dialog", { name: "New Venue" }), createVenue, mocks.createVenue)).toBe("Slug already exists");
      expect(mocks.listVenues).toHaveBeenCalledTimes(looked);
    });

    it("begins afresh when New Space is opened again", async () => {
      const dialog = await spaceForm();
      mocks.createSpace.mockRejectedValueOnce(LOST).mockRejectedValue(ROOM_TAKEN);
      mocks.getVenue.mockRejectedValueOnce(LOST);
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toContain("We cannot tell whether this space was created");
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      fireEvent.click(screen.getByRole("button", { name: "New Space" }));
      const again = screen.getByRole("dialog", { name: "New Space" });
      fireEvent.change(within(again).getByLabelText("Space Name"), { target: { value: "Reception Room" } });
      fireEvent.change(within(again).getByLabelText("Height (m)"), { target: { value: "4.2" } });
      fireEvent.click(within(again).getByRole("button", { name: "Reset to rectangle" }));
      const looked = mocks.getVenue.mock.calls.length;
      expect(await pressAndRead(again, createSpace, mocks.createSpace)).toBe(ROOM_TAKEN_WORDS);
      expect(mocks.getVenue).toHaveBeenCalledTimes(looked);
    });

    // The deleted room closes the form when it is back, and what a press under way came to would be said nowhere.
    it("sends no new space while the deleted room is on its way back, nor brings one back while a new one is sent", async () => {
      const dialog = await spaceForm();
      mocks.createSpace.mockRejectedValueOnce(new ApiError(409, ROOM_TAKEN_WORDS, "SLUG_EXISTS", { deletedSpaceId: "00000000-0000-4000-8000-000000006099", deletedSpaceName: "Reception Room" }));
      await pressAndRead(dialog, createSpace, mocks.createSpace);
      const bringBack = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>("button", { name: "Bring back Reception Room" });
      let refuse: (error: Error) => void = () => undefined;
      mocks.restoreSpace.mockReturnValueOnce(new Promise<never>((_resolve, reject) => { refuse = reject; }));
      fireEvent.click(bringBack());
      expect(createSpace().disabled).toBe(true);
      await act(async () => { refuse(new ApiError(409, "Another room has taken its name since.", "ROOM_NAME_TAKEN")); await Promise.resolve(); });
      await waitFor(() => { expect(createSpace().disabled).toBe(false); });
      mocks.createSpace.mockReturnValueOnce(new Promise<never>((_resolve, reject) => { refuse = reject; }));
      fireEvent.click(createSpace());
      expect(bringBack().disabled).toBe(true);
      await act(async () => { refuse(ROOM_TAKEN); await Promise.resolve(); });
      await waitFor(() => { expect(createSpace().disabled).toBe(false); });
    });

    it("still knows a venue for its own when the address was put right between the presses, and put back", async () => {
      const dialog = await venueForm();
      const address = within(dialog).getByLabelText("Address");
      mocks.createVenue.mockRejectedValueOnce(LOST).mockRejectedValue(SLUG_TAKEN);
      mocks.listVenues.mockRejectedValueOnce(LOST).mockResolvedValue([venueFixture(), OWN_VENUE]);
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toContain("We cannot tell whether this venue was created");
      fireEvent.change(address, { target: { value: "2 Test Street" } });
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toBe("Slug already exists");
      fireEvent.change(address, { target: { value: "1 Test Street" } });
      fireEvent.click(createVenue());
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Venue created", "success"); });
    });

    it("still knows a space for its own when its height was changed between the presses, and put back", async () => {
      const dialog = await spaceForm();
      const height = within(dialog).getByLabelText("Height (m)");
      mocks.createSpace.mockRejectedValueOnce(LOST).mockRejectedValue(ROOM_TAKEN);
      mocks.getVenue.mockRejectedValueOnce(LOST).mockImplementation(() => Promise.resolve(venueDetailFixture({ spaces: [spaceFixture(), ownSpace()] })));
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toContain("We cannot tell whether this space was created");
      fireEvent.change(height, { target: { value: "5" } });
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toBe(ROOM_TAKEN_WORDS);
      fireEvent.change(height, { target: { value: "4.2" } });
      fireEvent.click(createSpace());
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Space created", "success"); });
    });

    it("still knows a space for its own after another deleted room was asked back from the form", async () => {
      const dialog = await spaceForm();
      const name = within(dialog).getByLabelText("Space Name");
      mocks.createSpace.mockRejectedValueOnce(LOST)
        .mockRejectedValueOnce(new ApiError(409, ROOM_TAKEN_WORDS, "SLUG_EXISTS", { deletedSpaceId: "00000000-0000-4000-8000-000000006099", deletedSpaceName: "Saloon" }))
        .mockRejectedValue(ROOM_TAKEN);
      mocks.getVenue.mockRejectedValueOnce(LOST).mockImplementation(() => Promise.resolve(venueDetailFixture({ spaces: [spaceFixture(), ownSpace()] })));
      mocks.restoreSpace.mockRejectedValueOnce(new ApiError(409, "Another room has taken its name since.", "ROOM_NAME_TAKEN"));
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toContain("We cannot tell whether this space was created");
      fireEvent.change(name, { target: { value: "Saloon" } });
      await pressAndRead(dialog, createSpace, mocks.createSpace);
      fireEvent.click(screen.getByRole("button", { name: "Bring back Saloon" }));
      await screen.findByText("Another room has taken its name since.");
      fireEvent.change(name, { target: { value: "Reception Room" } });
      await waitFor(() => { expect(createSpace().disabled).toBe(false); });
      fireEvent.click(createSpace());
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Space created", "success"); });
    });

    it("nor another space's name", async () => {
      const dialog = await spaceForm();
      const name = within(dialog).getByLabelText("Space Name");
      mocks.createSpace.mockRejectedValueOnce(LOST).mockRejectedValueOnce(ROOM_TAKEN).mockRejectedValueOnce(new ApiError(429, "Wait a moment, then try again.", "RATE_LIMITED")).mockRejectedValue(ROOM_TAKEN);
      mocks.getVenue.mockRejectedValueOnce(LOST).mockImplementation(() => Promise.resolve(venueDetailFixture({ spaces: [spaceFixture(), ownSpace()] })));
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toContain("We cannot tell whether this space was created");
      const looked = mocks.getVenue.mock.calls.length;
      fireEvent.change(name, { target: { value: "Saloon" } });
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toBe(ROOM_TAKEN_WORDS);
      expect(mocks.getVenue).toHaveBeenCalledTimes(looked);
      fireEvent.change(name, { target: { value: "Reception Room" } });
      // A refusal of another kind in between says so, and forgets nothing.
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toBe("Wait a moment, then try again.");
      fireEvent.click(createSpace());
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Space created", "success"); });
    });

    it("does not forget it either when the next press is refused before anything was looked at", async () => {
      const dialog = await venueForm();
      mocks.createVenue.mockRejectedValueOnce(LOST).mockRejectedValueOnce(new ApiError(429, "Wait a moment, then try again.", "RATE_LIMITED")).mockRejectedValue(SLUG_TAKEN);
      mocks.listVenues.mockRejectedValueOnce(LOST).mockResolvedValue([venueFixture(), OWN_VENUE]);
      await pressAndRead(dialog, createVenue, mocks.createVenue);
      expect(await pressAndRead(dialog, createVenue, mocks.createVenue)).toBe("Wait a moment, then try again.");
      fireEvent.click(createVenue());
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Venue created", "success"); });
    });

    it("says a slug held by a deleted space plainly, and offers it, though the venue cannot be read: no earlier press made that one", async () => {
      const dialog = await spaceForm();
      const words = "\"Reception Room\" was deleted and still has this room's address. Restore it, or give the new room another name.";
      mocks.createSpace.mockRejectedValueOnce(LOST)
        .mockRejectedValue(new ApiError(409, words, "SLUG_EXISTS", { deletedSpaceId: "00000000-0000-4000-8000-000000006099", deletedSpaceName: "Reception Room" }));
      mocks.getVenue.mockRejectedValue(LOST);
      await pressAndRead(dialog, createSpace, mocks.createSpace);
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toBe(words);
      expect(within(dialog).getByRole("button", { name: "Bring back Reception Room" })).toBeTruthy();
    });

    it("says in the form that a height of nought will not do, sends nothing, and keeps an unanswered press in mind", async () => {
      const dialog = await spaceForm();
      const height = within(dialog).getByLabelText("Height (m)");
      fireEvent.change(height, { target: { value: "0" } });
      fireEvent.click(createSpace());
      expect(within(dialog).getByRole("alert").textContent).toBe("Height must be a positive number");
      expect(mocks.createSpace).not.toHaveBeenCalled();
      expect(refusalNotices()).toEqual([]);

      // The same mistake after a press that nobody answered: the next press still looks for the space that one may have made.
      fireEvent.change(height, { target: { value: "4.2" } });
      mocks.createSpace.mockRejectedValueOnce(LOST).mockRejectedValue(ROOM_TAKEN);
      mocks.getVenue.mockRejectedValueOnce(LOST).mockImplementation(() => Promise.resolve(venueDetailFixture({ spaces: [spaceFixture(), ownSpace()] })));
      expect(await pressAndRead(dialog, createSpace, mocks.createSpace)).toContain("We cannot tell whether this space was created");
      fireEvent.change(height, { target: { value: "0" } });
      fireEvent.click(createSpace());
      expect(within(dialog).getByRole("alert").textContent).toBe("Height must be a positive number");
      fireEvent.change(height, { target: { value: "4.2" } });
      fireEvent.click(createSpace());
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Space created", "success"); });
      expect(mocks.createSpace).toHaveBeenCalledTimes(2);
    });

    // The server's words can name a room, so they are for the person who pressed, whoever is signed in when they come.
    it.each([
      ["", ROOM_TAKEN],
      [", and the offer of the deleted room that has the name", new ApiError(409, ROOM_TAKEN_WORDS, "SLUG_EXISTS", { deletedSpaceId: "00000000-0000-4000-8000-000000006099", deletedSpaceName: "Reception Room" })],
    ])("keeps a space's refusal%s from another person who has signed in since", async (_offer, refusal) => {
      let refuse: (error: Error) => void = () => undefined;
      mocks.createSpace.mockReturnValue(new Promise<never>((_resolve, reject) => { refuse = reject; }));
      act(() => { useAuthStore.getState().setUser(MANAGER); });
      await spaceForm();
      fireEvent.click(createSpace());
      act(() => { useAuthStore.getState().setUser({ ...MANAGER, id: "u2", name: "Fiona Grant" }); });
      await act(async () => { refuse(refusal); await Promise.resolve(); });
      await waitFor(() => { expect(createSpace().disabled).toBe(false); });
      expect(document.body.textContent).not.toContain(ROOM_TAKEN_WORDS);
      expect(screen.queryByRole("button", { name: "Bring back Reception Room" })).toBeNull();
      expect(mocks.addToast).not.toHaveBeenCalled();
    });
  });
});

describe("AdminPanel left before the answer came", () => {
  const LOST = new Error("Failed to fetch");
  const CHANGED = new ApiError(409, "This room changed while you had it open.", "SPACE_CHANGED", {
    name: "Grand Hall", heightM: "6.80", floorPlanOutline: spaceFixture().floorPlanOutline, changed: ["heightM"],
  });
  /** Presses, leaves the registry, and only then lets the press be answered. */
  async function leaveDuring(press: { mockReturnValueOnce: (value: Promise<never>) => unknown }, go: () => void, failure: Error): Promise<void> {
    let answer: (error: Error) => void = () => undefined;
    press.mockReturnValueOnce(new Promise<never>((_resolve, reject) => { answer = reject; }));
    go();
    cleanup();
    await act(async () => { answer(failure); await Promise.resolve(); });
  }
  // The notices' own store drops one that names nobody: it is said to the person who pressed, and stays until read.
  beforeEach(() => { act(() => { useAuthStore.getState().setUser(MANAGER); }); });
  async function readyToSave(): Promise<() => void> {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit space Grand Hall" }));
    const dialog = screen.getByRole("dialog", { name: "Edit Space" });
    fireEvent.change(within(dialog).getByLabelText("Height (m)"), { target: { value: "7.5" } });
    return () => { fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" })); };
  }
  const said = (words: string): Promise<void> => waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith(words, "error", { person: MANAGER.id, stay: true }); });

  it("says in a notice that a colleague's change kept the save out", async () => {
    await leaveDuring(mocks.updateSpace, await readyToSave(), CHANGED);
    await said("Someone changed the space while you had it open, so your changes were not saved. Open it again to see what it says now.");
  });

  it("does not say so when an earlier press, never answered, may have saved part of them", async () => {
    const press = await readyToSave();
    const dialog = screen.getByRole("dialog", { name: "Edit Space" });
    mocks.updateSpace.mockRejectedValueOnce(LOST);
    mocks.getVenue.mockRejectedValueOnce(LOST);
    press();
    await within(dialog).findByRole("alert");
    await waitFor(() => { expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Save Changes" }).disabled).toBe(false); });
    await leaveDuring(mocks.updateSpace, press, CHANGED);
    await said("We could not confirm whether your changes to the space were saved. Open it again to see what it says now.");
    expect(refusalNotices()).toHaveLength(1);
  });

  it("says in a notice that a save could not be confirmed, with no word of a button that is gone", async () => {
    await leaveDuring(mocks.updateSpace, await readyToSave(), LOST);
    await said("We could not confirm whether your changes to the space were saved. Open it again to see what it says now.");
  });

  it("says so too when what stands there by then is a colleague's", async () => {
    const go = await readyToSave();
    mocks.getVenue.mockResolvedValueOnce(venueDetailFixture({ spaces: [spaceFixture({ heightM: "6.80" })] }));
    await leaveDuring(mocks.updateSpace, go, LOST);
    await said("We could not confirm whether your changes to the space were saved. Open it again to see what it says now.");
  });

  it("says in a notice that a change to a space was refused, and which press that answers", async () => {
    await leaveDuring(mocks.updateSpace, await readyToSave(), new ApiError(403, "Only a platform admin can change a space.", "FORBIDDEN"));
    await said("Your changes to the space were not saved. Only a platform admin can change a space.");
  });

  async function readyToSaveRule(): Promise<() => void> {
    await renderOpenedVenue();
    fireEvent.click(await screen.findByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    const dialog = screen.getByRole("dialog", { name: "Edit Pricing Rule" });
    fireEvent.change(within(dialog).getByLabelText("Rule Name"), { target: { value: "Grand Hall Morning" } });
    return () => { fireEvent.click(within(dialog).getByRole("button", { name: "Save Changes" })); };
  }
  async function readyToCreateRule(): Promise<() => void> {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Rule" }));
    const dialog = screen.getByRole("dialog", { name: "New Pricing Rule" });
    fireEvent.change(within(dialog).getByLabelText("Rule Name"), { target: { value: "Reception Room Evening" } });
    fireEvent.change(within(dialog).getByLabelText("Amount (GBP)"), { target: { value: "500" } });
    return () => { fireEvent.click(within(dialog).getByRole("button", { name: "Create Rule" })); };
  }

  it("says in a notice that a change to a pricing rule was refused, and which press that answers", async () => {
    await leaveDuring(mocks.updatePricingRule, await readyToSaveRule(), new ApiError(403, "Only a platform admin can change a rate.", "FORBIDDEN"));
    await said("Your changes to the pricing rule were not saved. Only a platform admin can change a rate.");
  });

  it("says in a notice that a change to a pricing rule could not be confirmed when its answer was lost, never that it was not saved", async () => {
    await leaveDuring(mocks.updatePricingRule, await readyToSaveRule(), LOST);
    await said("We could not confirm whether your changes to the pricing rule were saved. Open it again to see what it says now.");
    expect(refusalNotices()).toHaveLength(1);
  });

  it.each([
    ["a space", mocks.updateSpace, readyToSave, "Edit Space", "We could not confirm whether your changes to the space were saved. Open it again to see what it says now."],
    ["a pricing rule", mocks.updatePricingRule, readyToSaveRule, "Edit Pricing Rule", "We could not confirm whether your changes to the pricing rule were saved. Open it again to see what it says now."],
  ] as const)("does not say that changes to %s were not saved when an earlier press, never answered, may have saved them", async (_what, save, ready, title, words) => {
    const press = await ready();
    save.mockRejectedValueOnce(LOST);
    press();
    const dialog = screen.getByRole("dialog", { name: title });
    await within(dialog).findByRole("alert");
    await waitFor(() => { expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Save Changes" }).disabled).toBe(false); });
    await leaveDuring(save, press, new ApiError(429, "Wait a moment, then try again.", "RATE_LIMITED"));
    await said(words);
    expect(refusalNotices()).toEqual([words]);
  });

  it("does not say that a space was not created when an earlier press, never answered, may have made it", async () => {
    await openNewSpace();
    const createSpace = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>("button", { name: "Create Space" });
    mocks.createSpace.mockRejectedValueOnce(LOST);
    mocks.getVenue.mockRejectedValueOnce(LOST);
    fireEvent.click(createSpace());
    await screen.findByRole("alert");
    await waitFor(() => { expect(createSpace().disabled).toBe(false); });
    await leaveDuring(mocks.createSpace, () => { fireEvent.click(createSpace()); }, new ApiError(429, "Wait a moment, then try again.", "RATE_LIMITED"));
    await said("We could not confirm whether your space was created. Look for it under its venue before you create it again.");
  });

  it("says in a notice that a new pricing rule was refused, and which press that answers", async () => {
    await leaveDuring(mocks.createPricingRule, await readyToCreateRule(), new ApiError(403, "Only a platform admin can add a rate.", "FORBIDDEN"));
    await said("The pricing rule was not created. Only a platform admin can add a rate.");
  });

  it("says that a pricing rule is gone, not to open it again, though an earlier save was never answered", async () => {
    const press = await readyToSaveRule();
    mocks.updatePricingRule.mockRejectedValueOnce(LOST);
    press();
    const dialog = screen.getByRole("dialog", { name: "Edit Pricing Rule" });
    await within(dialog).findByRole("alert");
    await waitFor(() => { expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Save Changes" }).disabled).toBe(false); });
    await leaveDuring(mocks.updatePricingRule, press, new ApiError(404, "This rate is no longer on the price list, so nothing was saved.", "NOT_FOUND"));
    await said("This rate is no longer on the price list, so nothing was saved.");
    expect(refusalNotices()).toHaveLength(1);
  });

  it("begins afresh with the next pricing rule: an unanswered save of one says nothing of another", async () => {
    const press = await readyToSaveRule();
    mocks.updatePricingRule.mockRejectedValueOnce(LOST);
    press();
    const dialog = screen.getByRole("dialog", { name: "Edit Pricing Rule" });
    await within(dialog).findByRole("alert");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    const again = screen.getByRole("dialog", { name: "Edit Pricing Rule" });
    fireEvent.change(within(again).getByLabelText("Rule Name"), { target: { value: "Grand Hall Evening" } });
    await leaveDuring(mocks.updatePricingRule, () => { fireEvent.click(within(again).getByRole("button", { name: "Save Changes" })); },
      new ApiError(429, "Wait a moment, then try again.", "RATE_LIMITED"));
    await said("Your changes to the pricing rule were not saved. Wait a moment, then try again.");
  });

  it("does not say that a new pricing rule was not created when an earlier press, never answered, may have made it", async () => {
    const press = await readyToCreateRule();
    mocks.createPricingRule.mockRejectedValueOnce(LOST);
    press();
    const create = (): HTMLButtonElement => within(screen.getByRole("dialog", { name: "New Pricing Rule" })).getByRole<HTMLButtonElement>("button", { name: "Create Rule" });
    // The rules were read again, and it was not among them: it may be created again.
    await waitFor(() => { expect(mocks.listPricingRules).toHaveBeenCalledTimes(2); expect(create().disabled).toBe(false); });
    await leaveDuring(mocks.createPricingRule, press, new ApiError(429, "Wait a moment, then try again.", "RATE_LIMITED"));
    await said("We could not confirm whether the pricing rule was created.");
  });

  it("says in a notice that a new pricing rule could not be confirmed when its answer was lost", async () => {
    await leaveDuring(mocks.createPricingRule, await readyToCreateRule(), LOST);
    await said("We could not confirm whether the pricing rule was created.");
    expect(refusalNotices()).toHaveLength(1);
  });

  it("does not say that a new pricing rule was not created when the request ran out of time", async () => {
    await leaveDuring(mocks.createPricingRule, await readyToCreateRule(), new ApiError(408, "That took too long.", "UNKNOWN"));
    await said("We could not confirm whether the pricing rule was created.");
  });

  it("says in a notice why a room or a pricing rule did not come back, in the words the page would have used", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Delete space Grand Hall" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Space" })).getByRole("button", { name: "Delete" }));
    const undoRoom = await screen.findByRole("button", { name: "Undo: bring back Grand Hall" });
    await leaveDuring(mocks.restoreSpace, () => { fireEvent.click(undoRoom); }, new ApiError(409, "Another room has taken its name since.", "ROOM_NAME_TAKEN"));
    await said("Another room has taken its name since.");

    await renderOpenedVenue();
    fireEvent.click(await screen.findByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }));
    const undoRule = await screen.findByRole("button", { name: "Undo: bring back Grand Hall Half Day" });
    await leaveDuring(mocks.restorePricingRule, () => { fireEvent.click(undoRule); }, new ApiError(409, "This rate is on the price list already.", "CONFLICT"));
    await said("This rate is on the price list already.");
  });

  it("says in a notice why a venue was not deleted", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Delete Venue" }));
    const dialog = screen.getByRole("dialog", { name: "Delete Venue" });
    await leaveDuring(mocks.deleteVenue, () => { fireEvent.click(within(dialog).getByRole("button", { name: "Delete" })); },
      new ApiError(409, "Two bookings are still to come.", "VENUE_IN_USE"));
    await said("Two bookings are still to come.");
  });

  it("says in a notice that a venue was refused, and which press that answers", async () => {
    render(<AdminPanel />);
    await screen.findByRole("button", { name: "New Venue" });
    openNewVenue();
    await leaveDuring(mocks.createVenue, () => { fireEvent.click(screen.getByRole("button", { name: "Create Venue" })); }, new ApiError(409, "Slug already exists", "SLUG_EXISTS"));
    await said("Your venue was not created. Slug already exists");
  });

  it("says in a notice that a space was refused, and which press that answers", async () => {
    await openNewSpace();
    await leaveDuring(mocks.createSpace, () => { fireEvent.click(screen.getByRole("button", { name: "Create Space" })); },
      new ApiError(409, "This venue already has a room with this address. Give the new room another name.", "SLUG_EXISTS"));
    await said("Your space was not created. This venue already has a room with this address. Give the new room another name.");
  });

  it("does not say that a venue was not created when an earlier press, never answered, may have made it", async () => {
    render(<AdminPanel />);
    await screen.findByRole("button", { name: "New Venue" });
    mocks.createVenue.mockRejectedValueOnce(LOST);
    mocks.listVenues.mockRejectedValueOnce(LOST);
    openNewVenue();
    fireEvent.click(screen.getByRole("button", { name: "Create Venue" }));
    await screen.findByRole("alert");
    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>("button", { name: "Create Venue" }).disabled).toBe(false); });
    await leaveDuring(mocks.createVenue, () => { fireEvent.click(screen.getByRole("button", { name: "Create Venue" })); }, new ApiError(429, "Wait a moment, then try again.", "RATE_LIMITED"));
    await said("We could not confirm whether your venue was created. Look for it in the registry before you create it again.");
  });
});

describe("AdminPanel while a corner's distance cannot be read", () => {
  const button = (dialog: HTMLElement, name: string): HTMLButtonElement => within(dialog).getByRole<HTMLButtonElement>("button", { name });
  function leaveUnreadable(dialog: HTMLElement, label: string): void {
    fireEvent.change(within(dialog).getByLabelText(label), { target: { value: "3'6" } });
    fireEvent.blur(within(dialog).getByLabelText(label));
  }

  it("holds Create Space through the next acts, and sends the distance once it is typed in metres", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Space" }));
    const dialog = screen.getByRole("dialog", { name: "New Space" });
    fireEvent.change(within(dialog).getByLabelText("Space Name"), { target: { value: "Reception Room" } });
    fireEvent.change(within(dialog).getByLabelText("Height (m)"), { target: { value: "4.2" } });
    fireEvent.click(button(dialog, "Reset to rectangle"));
    expect(button(dialog, "Create Space").disabled).toBe(false);
    leaveUnreadable(dialog, "Corner 4, down");
    fireEvent.click(button(dialog, "Add a corner"));
    fireEvent.change(within(dialog).getByLabelText("Corner 5, across"), { target: { value: "-6" } });
    expect(button(dialog, "Create Space").disabled).toBe(true);
    expect(within(dialog).getByText(/\u201c3'6\u201d is not a distance in metres, so corner 4 stays at 5 m down/u)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Corner 4, down"), { target: { value: "3.6" } });
    fireEvent.click(button(dialog, "Create Space"));
    await waitFor(() => {
      expect(mocks.createSpace).toHaveBeenCalledWith(VENUE_ID, expect.objectContaining({
        floorPlanOutline: [{ x: -5, y: -5 }, { x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 3.6 }, { x: -6, y: 0 }],
      }));
    });
  });

  it("holds Save Changes, and a stray click beside the form does not throw away what was typed", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit space Grand Hall" }));
    const dialog = screen.getByRole("dialog", { name: "Edit Space" });
    leaveUnreadable(dialog, "Corner 2, across");
    fireEvent.click(dialog);
    expect(screen.getByRole("dialog", { name: "Edit Space" })).toBe(dialog);
    fireEvent.change(within(dialog).getByLabelText("Height (m)"), { target: { value: "7.5" } });
    expect(button(dialog, "Save Changes").disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Corner 2, across"), { target: { value: "" } });
    fireEvent.blur(within(dialog).getByLabelText("Corner 2, across"));
    expect(button(dialog, "Save Changes").disabled).toBe(false);
  });

  it("holds nothing in the next room's form for a form that was closed with one", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit space Grand Hall" }));
    const first = screen.getByRole("dialog", { name: "Edit Space" });
    leaveUnreadable(first, "Corner 2, across");
    fireEvent.click(button(first, "Cancel"));
    fireEvent.click(screen.getByRole("button", { name: "Edit space Grand Hall" }));
    const again = screen.getByRole("dialog", { name: "Edit Space" });
    fireEvent.change(within(again).getByLabelText("Height (m)"), { target: { value: "7.5" } });
    expect(button(again, "Save Changes").disabled).toBe(false);
  });
});

describe("AdminPanel when somebody else changed the room that is open", () => {
  const changed = (details: Record<string, unknown>): ApiError => new ApiError(409, "This room changed while you had it open.", "SPACE_CHANGED", {
    name: "Grand Hall", heightM: "7.00", floorPlanOutline: spaceFixture().floorPlanOutline, ...details,
  });
  async function editHeight(value: string): Promise<HTMLElement> {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit space Grand Hall" }));
    const dialog = screen.getByRole("dialog", { name: "Edit Space" });
    fireEvent.change(within(dialog).getByLabelText("Height (m)"), { target: { value } });
    return dialog;
  }
  const save = (dialog: HTMLElement): HTMLButtonElement => within(dialog).getByRole<HTMLButtonElement>("button", { name: "Save Changes" });

  it("holds Save until something is changed; the same height written another way is no change", async () => {
    const dialog = await editHeight("7.00");
    expect(save(dialog).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Height (m)"), { target: { value: "7.1" } });
    expect(save(dialog).disabled).toBe(false);
  });

  it("shows both heights, saves nothing until one is chosen, and then sends the chosen one over what was shown", async () => {
    const dialog = await editHeight("7.5");
    mocks.updateSpace.mockRejectedValueOnce(changed({ changed: ["heightM"], heightM: "6.80" }));
    fireEvent.click(save(dialog));
    const question = await within(dialog).findByTestId("saved-or-yours");
    expect(question.textContent).toContain("6.8 m");
    expect(question.textContent).toContain("7.5 m");
    expect(save(dialog).disabled).toBe(true);
    // The question is in the page a moment before the effect that moves the focus to it has run.
    await waitFor(() => { expect(document.activeElement).toBe(question); });
    fireEvent.click(within(question).getByRole("button", { name: "Keep mine: Height" }));
    expect(within(dialog).queryByTestId("saved-or-yours")).toBeNull();
    expect(document.activeElement).toBe(save(dialog));
    fireEvent.click(save(dialog));
    await waitFor(() => { expect(mocks.updateSpace).toHaveBeenLastCalledWith(VENUE_ID, SPACE_ID, { heightM: 7.5, expected: { heightM: 6.8 } }); });
  });

  it("puts what is saved into the box when that is chosen, and has nothing left to save", async () => {
    const dialog = await editHeight("7.5");
    mocks.updateSpace.mockRejectedValueOnce(changed({ changed: ["heightM"], heightM: "6.80" }));
    fireEvent.click(save(dialog));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Use what is saved: Height" }));
    expect(within(dialog).getByLabelText<HTMLInputElement>("Height (m)").value).toBe("6.80");
    expect(save(dialog).disabled).toBe(true);
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }));
  });

  it("shows every corner of two floor plans that differ in their last one", async () => {
    const dialog = await editHeight("7");
    fireEvent.change(within(dialog).getByLabelText("Corner 4, down"), { target: { value: "6" } });
    const theirs = [...spaceFixture().floorPlanOutline.slice(0, 3), { x: -10.5, y: 5.5 }];
    mocks.updateSpace.mockRejectedValueOnce(changed({ changed: ["floorPlanOutline"], floorPlanOutline: theirs }));
    fireEvent.click(save(dialog));
    const question = await within(dialog).findByTestId("saved-or-yours");
    expect(question.textContent).toContain("4: -10.5 m across, 5.5 m down");
    expect(question.textContent).toContain("4: -10.5 m across, 6 m down");
  });

  it("goes over this dialog's own earlier press, whose answer never came, without asking", async () => {
    const dialog = await editHeight("7.5");
    mocks.updateSpace.mockRejectedValueOnce(new Error("Failed to fetch"));
    mocks.getVenue.mockRejectedValueOnce(new Error("Failed to fetch"));
    fireEvent.click(save(dialog));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("We cannot tell whether that was saved");
    // It had been saved after all; then a better figure is typed.
    fireEvent.change(within(dialog).getByLabelText("Height (m)"), { target: { value: "7.6" } });
    mocks.updateSpace.mockRejectedValueOnce(changed({ changed: ["heightM"], heightM: "7.50" })).mockResolvedValueOnce(spaceFixture({ heightM: "7.60" }));
    fireEvent.click(save(dialog));
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Space updated", "success"); });
    expect(mocks.updateSpace).toHaveBeenLastCalledWith(VENUE_ID, SPACE_ID, { heightM: 7.6, expected: { heightM: 7.5 } });
  });
});
