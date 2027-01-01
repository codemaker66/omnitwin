import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { PricingRule } from "../../../api/pricing.js";
import type { CreateSpaceInput, Space, Venue, VenueDetail } from "../../../api/spaces.js";
import { ApiError } from "../../../api/client.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { AdminPanel } from "../AdminPanel.js";
import { RATE_CHANGES, RATES_HALL, RATES_NOW, RATES_SALOON, type RateChange } from "../pricing/__tests__/rate-changes.js";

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

/** Delete on a rule's own row, and yes to what it asks. */
function deleteRule(): void {
  fireEvent.click(screen.getByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Pricing Rule" })).getByRole("button", { name: "Delete" }));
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
    await renderOpenedVenue();
    deleteRule();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Back to venues" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Back to venues" }));
    expect(screen.getByRole("heading", { name: "Trades Hall Glasgow" })).toBeTruthy();
    await act(async () => { rejectDelete?.(new Error("Delete rejected")); await response.catch(() => undefined); });
    expect(mocks.addToast).toHaveBeenCalledWith("Delete rejected", "error");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Back to venues" }).disabled).toBe(false);
    expect(screen.getByText("Grand Hall Half Day")).toBeTruthy();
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

    deleteRule();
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
// T-947: what a rule does beside the venue's others is said here as it is on
// the Pricing desk, from rules that were read, and with a way out that leads
// somewhere. The same table is held against the desk's own form
// (pricing/__tests__/DatedRateQuestion.test.tsx).
// ---------------------------------------------------------------------------
describe("AdminPanel says what a pricing rule does beside the others", () => {
  const WHO = "Only the venue's own managers and administrators can say which charge a rate is for, on their Pricing desk.";
  const LINK = "Open this venue's Pricing desk in a new tab";
  const READING = "Reading the venue's rules, to say what this one does beside them. Saving waits for them…";
  const UNREAD = "The venue's rules could not be read, so this form cannot say what the rule does beside them. Saving waits until they are.";

  const change = (name: string): RateChange => {
    const found = RATE_CHANGES.find((one) => one.change === name);
    if (found === undefined) throw new Error(`no such change: ${name}`);
    return found;
  };
  const NEW_CHARGE = change("a new charge beside a year's rate that nobody has told");
  const form = (): HTMLElement => screen.getByRole("dialog", { name: /^(?:New|Edit) Pricing Rule$/u });
  const press = (name: string | RegExp): HTMLButtonElement => within(form()).getByRole<HTMLButtonElement>("button", { name });
  const save = (): HTMLButtonElement => press(/^(?:Create Rule|Save Changes)$/u);
  const type = (label: string, value: string): void => { fireEvent.change(within(form()).getByLabelText(label), { target: { value } }); };
  /** What is read out as it comes, line by line. */
  const said = (): readonly string[] => [...form().querySelectorAll("[aria-live='polite'] p")].map((line) => line.textContent ?? "");

  function fillIn({ of, typed }: RateChange): void {
    fireEvent.click(screen.getByRole("button", { name: of === null ? "New Rule" : `Edit pricing rule ${of.name}` }));
    if (typed.name !== undefined) type("Rule Name", typed.name);
    if (typed.price !== undefined) type("Amount (GBP)", typed.price);
    if (typed.charged !== undefined) type("Type", typed.charged);
    if (typed.room !== undefined) type("Space (optional)", typed.room);
    if (typed.from !== undefined) type("Applies from", typed.from);
    if (typed.until !== undefined) type("Applies until", typed.until);
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(RATES_NOW) });
    mocks.getVenue.mockResolvedValue(venueDetailFixture({
      spaces: [spaceFixture({ id: RATES_HALL }), spaceFixture({ id: RATES_SALOON, name: "Saloon", slug: "saloon" })],
    }));
  });
  afterEach(() => { vi.useRealTimers(); });

  it.each(RATE_CHANGES)("as the Pricing desk does, of $change", async (one) => {
    mocks.listPricingRules.mockResolvedValue([...one.rates]);
    await renderOpenedVenue();
    await screen.findByRole("button", { name: `Edit pricing rule ${one.rates[0]?.name ?? ""}` });
    fillIn(one);
    expect(said()).toEqual([...one.lines, ...(one.asks ? [WHO] : [])]);
    // It is heard as it comes, and not a second time with the button.
    expect(save().getAttribute("aria-describedby")).toBeNull();
    expect(save().disabled).toBe(false);
  });

  it("says nothing of a rule until it is changed", async () => {
    const renamed = change("another name for an evening that does what was said of it");
    mocks.listPricingRules.mockResolvedValue([...renamed.rates]);
    await renderOpenedVenue();
    fireEvent.click(await screen.findByRole("button", { name: `Edit pricing rule ${renamed.of?.name ?? ""}` }));
    // Lines that a form opens with come a moment after it.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 200); }); });
    expect(said()).toEqual([]);
    type("Rule Name", "Hogmanay ball");
    expect(said()).toEqual(renamed.lines);
  });

  it("says nothing of a rule whose hours cannot be read", async () => {
    const moved = change("a charge moved to another room, with two evenings made for it");
    mocks.listPricingRules.mockResolvedValue([...moved.rates]);
    await renderOpenedVenue();
    fireEvent.click(await screen.findByRole("button", { name: "Edit pricing rule Evening hire" }));
    type("Space (optional)", RATES_SALOON);
    expect(said()).toHaveLength(2);
    type("Applies until", "");
    expect(said()).toEqual([]);
  });

  it("leads to the Pricing desk only somebody whose account is of this venue, and keeps what they typed", async () => {
    mocks.listPricingRules.mockResolvedValue([...NEW_CHARGE.rates]);
    act(() => { useAuthStore.getState().setUser({ ...MANAGER, platformRole: "admin", venueId: null }); });
    await renderOpenedVenue();
    await screen.findByRole("button", { name: "Edit pricing rule Evening hire 2027" });
    fillIn(NEW_CHARGE);
    expect(said()).toContain(WHO);
    expect(within(form()).queryByRole("link")).toBeNull();
    // An account of another venue would be shown that one's prices.
    act(() => { useAuthStore.getState().setUser({ ...MANAGER, platformRole: "admin", venueId: "00000000-0000-4000-8000-000000006099" }); });
    expect(within(form()).queryByRole("link")).toBeNull();
    act(() => { useAuthStore.getState().setUser({ ...MANAGER, platformRole: "admin" }); });
    const link = within(form()).getByRole<HTMLAnchorElement>("link", { name: LINK });
    expect([link.getAttribute("href"), link.target]).toEqual(["/dashboard?view=pricing", "_blank"]);
  });

  it("says that the rules are being read, and lets nothing be saved until they are", async () => {
    let answer: (rules: PricingRule[]) => void = () => undefined;
    const reading = new Promise<PricingRule[]>((resolve) => { answer = resolve; });
    mocks.listPricingRules.mockReturnValueOnce(reading);
    await renderOpenedVenue();
    fillIn(NEW_CHARGE);
    expect(within(form()).getByText(READING).closest("[role='status']")).not.toBeNull();
    expect(said()).toEqual([]);
    expect(save().disabled).toBe(true);
    await act(async () => { answer([...NEW_CHARGE.rates]); await reading; });
    expect(within(form()).queryByText(READING)).toBeNull();
    expect(said()).toEqual([...NEW_CHARGE.lines, WHO]);
    fireEvent.click(save());
    await waitFor(() => { expect(mocks.createPricingRule).toHaveBeenCalledTimes(1); });
  });

  it("says that the rules could not be read, keeps what was typed, and reads them again at a press", async () => {
    mocks.listPricingRules.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([...NEW_CHARGE.rates]);
    await renderOpenedVenue();
    await screen.findByRole("button", { name: "Retry pricing" });
    fillIn(NEW_CHARGE);
    expect(within(form()).getByRole("alert").textContent).toContain(UNREAD);
    expect(save().disabled).toBe(true);
    fireEvent.click(press("Read the rules again"));
    await waitFor(() => { expect(mocks.listPricingRules).toHaveBeenCalledTimes(2); });
    expect(await within(form()).findByText(UNREAD)).toBeTruthy();
    expect(save().disabled).toBe(true);
    fireEvent.click(press("Read the rules again"));
    await waitFor(() => { expect(said()).toEqual([...NEW_CHARGE.lines, WHO]); });
    expect(within(form()).getByLabelText<HTMLInputElement>("Rule Name").value).toBe("Evening cleaning");
    expect(mocks.createPricingRule).not.toHaveBeenCalled();
    fireEvent.click(save());
    await waitFor(() => { expect(mocks.createPricingRule).toHaveBeenCalledTimes(1); });
  });

  describe("and asks before one is deleted", () => {
    const MOVED = change("a charge moved to another room, with two evenings made for it");
    const question = (): HTMLElement => screen.getByRole("dialog", { name: "Delete Pricing Rule" });
    const answerWith = (name: string): void => { fireEvent.click(within(question()).getByRole("button", { name })); };
    async function askOf(name: string, rates: readonly PricingRule[]): Promise<void> {
      mocks.listPricingRules.mockResolvedValue([...rates]);
      await renderOpenedVenue();
      fireEvent.click(await screen.findByRole("button", { name: `Delete pricing rule ${name}` }));
    }

    it("names the rates that will not find their charge, and deletes nothing until it is told to", async () => {
      await askOf("Evening hire", MOVED.rates);
      expect(question().textContent).toContain("Delete “Evening hire”? Quotes made from now cannot use it; quotes already made keep it. You can undo it straight after.");
      expect(question().textContent).toContain("“Evening hire, Hogmanay” and “Burns Night” were made for it: the list will ask which charge they are for now. Until somebody says, they keep “Evening cleaning” (£300) off their dates.");
      expect(question().textContent).toContain(WHO);
      expect(within(question()).queryByRole("button", { name: LINK })).toBeNull();
      answerWith("Cancel");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(mocks.deletePricingRule).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Delete pricing rule Evening hire" }));
      answerWith("Delete");
      await waitFor(() => { expect(mocks.deletePricingRule).toHaveBeenCalledTimes(1); });
      await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    });

    it("names four of many, and says nothing of the others where none was made for it", async () => {
      const six = change("a new charge beside six evenings made for another");
      await askOf("Evening hire", six.rates);
      expect(question().textContent).toContain("“Gala 1”, “Gala 2”, “Gala 3”, “Gala 4” and 2 more were made for it: the list will ask which charge they are for now.");
      // Nothing else is on the list, so they keep nothing off.
      expect(question().textContent).not.toContain("Until somebody says");
      answerWith("Cancel");
      fireEvent.click(screen.getByRole("button", { name: "Delete pricing rule Gala 1" }));
      expect(question().textContent).not.toMatch(/made for it|Pricing desk/u);
    });

    it("leads to the Pricing desk somebody whose account is of this venue", async () => {
      const open = vi.spyOn(window, "open").mockReturnValue(null);
      act(() => { useAuthStore.getState().setUser(MANAGER); });
      await askOf("Evening hire", MOVED.rates);
      answerWith(LINK);
      expect(open).toHaveBeenCalledWith("/dashboard?view=pricing", "_blank", "noopener");
      expect(question()).toBeTruthy();
      open.mockRestore();
    });

    it("waits for rules that are being read again, and reads them once more where that failed", async () => {
      await askOf("Evening hire", MOVED.rates);
      answerWith("Cancel");
      // Another rule is made; the list read after it does not come.
      let fail: (reason: Error) => void = () => undefined;
      const reading = new Promise<PricingRule[]>((_resolve, reject) => { fail = reject; });
      mocks.listPricingRules.mockReturnValueOnce(reading);
      fillIn(change("a new charge for a time of day that none of the others is for"));
      fireEvent.click(save());
      await waitFor(() => { expect(mocks.listPricingRules).toHaveBeenCalledTimes(2); });
      fireEvent.click(await screen.findByRole("button", { name: "Delete pricing rule Evening hire" }));
      expect(within(question()).getByText("Reading the venue's rules…")).toBeTruthy();
      expect(within(question()).getByRole<HTMLButtonElement>("button", { name: "Delete" }).disabled).toBe(true);
      await act(async () => { fail(new Error("offline")); await reading.catch(() => undefined); });
      expect(within(question()).getByRole("alert").textContent).toBe("The venue's rules could not be read again, so this cannot say which of them were made for it. Deleting waits until they are.");
      expect(within(question()).queryByRole("button", { name: "Delete" })).toBeNull();
      answerWith("Read the rules again");
      await within(question()).findByRole("button", { name: "Delete" });
      expect(mocks.deletePricingRule).not.toHaveBeenCalled();
    });

    it("closes and says so where the delete is refused, with the rule still there", async () => {
      mocks.deletePricingRule.mockRejectedValue(new Error("Delete rejected"));
      await askOf("Evening hire", MOVED.rates);
      answerWith("Delete");
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Delete rejected", "error"); });
      await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
      expect(screen.getByRole("button", { name: "Delete pricing rule Evening hire" })).toBeTruthy();
    });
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
    deleteRule();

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
    deleteRule();
    fireEvent.click(await screen.findByRole("button", { name: "Undo: bring back Grand Hall Half Day" }));
    await waitFor(() => {
      expect(mocks.addToast).toHaveBeenCalledWith("Could not bring the pricing rule back. It is still deleted.", "error");
    });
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
    fireEvent.click(screen.getByRole("button", { name: "Create Rule" }));

    await waitFor(() => {
      expect(mocks.addToast).toHaveBeenCalledWith("Enter both times, or neither.", "error");
    });
    expect(screen.getByRole("dialog", { name: "New Pricing Rule" })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Applies from").value).toBe("09:00");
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
      deleteRule();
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
    mocks.updatePricingRule.mockRejectedValue(new ApiError(400, "appliesFrom and appliesUntil go together: both, or neither", "VALIDATION_ERROR"));
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "Grand Hall Morning" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(mocks.addToast).toHaveBeenCalledWith("Enter both times, or neither.", "error");
    });
    expect(screen.getByRole("dialog", { name: "Edit Pricing Rule" })).toBeTruthy();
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
      ) as string, "error", { person: null, stay: true });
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

  describe("a change of a rule whose answer was lost", () => {
    const NO_ANSWER = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
    const refusal = (fields: readonly string[], rule: PricingRule): ApiError => new ApiError(409,
      "This rate was changed elsewhere after it was opened here, so nothing was saved.", "PRICING_RULE_CHANGED_SINCE_SEEN",
      { fields, rule: { ...rule, updatedAt: new Date(Date.now() - 60_000).toISOString() } });
    const amount = (): HTMLInputElement => screen.getByLabelText<HTMLInputElement>("Amount (GBP)");
    const save = async (price: string): Promise<void> => {
      fireEvent.change(amount(), { target: { value: price } });
      fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
      await waitFor(() => { expect(mocks.addToast).toHaveBeenCalled(); });
    };
    async function openRule(): Promise<void> {
      await renderOpenedVenue();
      fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
      mocks.updatePricingRule.mockRejectedValueOnce(NO_ANSWER);
    }
    const sent = (): unknown[] => mocks.updatePricingRule.mock.calls.map((call) => call[2] as unknown);

    it("is saved when the rules, read again, have it", async () => {
      await openRule();
      mocks.listPricingRules.mockResolvedValue([pricingRuleFixture({ amount: "975.00" })]);
      await save("975");
      expect(mocks.addToast.mock.calls).toEqual([["Pricing rule saved", "success"]]);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }).closest("tr")?.textContent).toContain("£975.00");
    });

    it.each([
      { read: "do not have it", list: (): Promise<unknown> => Promise.resolve([pricingRuleFixture()]), said: /^We could not confirm that save\. The rate, read again just now, does not have your changes\./u },
      { read: "could not be read again", list: (): Promise<unknown> => Promise.reject(NO_ANSWER), said: /^We cannot tell whether that was saved: no answer came, and the rates could not be read again\./u },
      { read: "do not have the rule any more", list: (): Promise<unknown> => Promise.resolve([]), said: /^This rate is no longer on the price list, so your changes are not on it\.$/u },
    ])("says what is known and keeps the form when the rules $read", async ({ list, said }) => {
      await openRule();
      mocks.listPricingRules.mockImplementation(list);
      await save("975");
      expect(mocks.addToast.mock.calls).toEqual([[expect.stringMatching(said) as string, "error", { person: null, stay: true }]]);
      expect(amount().value).toBe("975");
      await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save Changes" }).disabled).toBe(false); });
    });

    it("is not blamed on a colleague when the next press meets it", async () => {
      await openRule();
      mocks.listPricingRules.mockRejectedValueOnce(NO_ANSWER);
      await save("975");
      mocks.addToast.mockReset();
      mocks.updatePricingRule.mockRejectedValueOnce(refusal(["amount"], pricingRuleFixture({ amount: "975.00" })));
      await save("985");
      expect(mocks.addToast.mock.calls).toEqual([["Pricing rule saved", "success"]]);
      expect(sent()).toEqual([
        { amount: 975, seen: { type: "flat_rate", amount: 950 } },
        { amount: 985, seen: { type: "flat_rate", amount: 950 } },
        { amount: 985, seen: { type: "flat_rate", amount: 975 } },
      ]);
    });

    it("is not taken for this person's own when a colleague's price stands there", async () => {
      await openRule();
      mocks.listPricingRules.mockRejectedValueOnce(NO_ANSWER);
      await save("975");
      mocks.addToast.mockReset();
      mocks.updatePricingRule.mockRejectedValueOnce(refusal(["amount"], pricingRuleFixture({ amount: "1000.00" })));
      await save("985");
      expect(mocks.addToast).toHaveBeenCalledWith(expect.stringMatching(/^This rate was changed elsewhere .* What you typed is still in the form\.$/u) as string, "error", { person: null, stay: true });
      expect(sent()).toHaveLength(2);
      expect(amount().value).toBe("985");
    });
  });

  it("says nothing of a form that was left before a colleague's change stood in its way", async () => {
    let refuse: (error: Error) => void = () => undefined;
    mocks.updatePricingRule.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    act(() => { useAuthStore.getState().setUser(MANAGER); });
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    fireEvent.change(screen.getByLabelText("Amount (GBP)"), { target: { value: "975" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    cleanup();
    await act(async () => {
      refuse(new ApiError(409, "This rate was changed elsewhere after it was opened here, so nothing was saved.", "PRICING_RULE_CHANGED_SINCE_SEEN",
        { fields: ["amount"], rule: { ...pricingRuleFixture({ amount: "1000.00" }), updatedAt: new Date(Date.now() - 60_000).toISOString() } }));
      await Promise.resolve();
    });
    expect(mocks.addToast.mock.calls).toEqual([[
      "Someone changed the rate while you had it open, so your changes were not saved. Open it again to see what it says now.", "error", { person: MANAGER.id, stay: true },
    ]]);
  });

  it.each([
    { typed: "a price", chosen: null, words: "the price you typed is left out" },
    { typed: "a price and a way of charging", chosen: "per_hour", words: "the price you typed and the way of charging you chose are left out" },
  ])("sends no price or type over guest bands that a colleague gave the rate, with $typed given here, and says what is left out", async ({ chosen, words }) => {
    const bands = pricingRuleFixture({ type: "tiered", amount: "500.00", tiers: [{ upTo: 100, amount: 950 }] });
    mocks.updatePricingRule.mockRejectedValueOnce(new ApiError(409, "This rate was changed elsewhere after it was opened here, so nothing was saved.",
      "PRICING_RULE_CHANGED_SINCE_SEEN", { fields: ["type", "amount"], rule: { ...bands, updatedAt: new Date(Date.now() - 60_000).toISOString() } }));
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "Grand Hall Morning" } });
    if (chosen !== null) fireEvent.change(screen.getByLabelText("Type"), { target: { value: chosen } });
    fireEvent.change(screen.getByLabelText("Amount (GBP)"), { target: { value: "975" } });
    mocks.listPricingRules.mockResolvedValue([bands]);
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => {
      expect(mocks.addToast).toHaveBeenCalledWith(expect.stringContaining(
        `It goes by guest numbers now, so ${words}. Anything else you typed is still in the form.`) as string, "error", { person: null, stay: true });
    });
    expect(screen.getByLabelText<HTMLInputElement>("Rule Name").value).toBe("Grand Hall Morning");
    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save Changes" }).disabled).toBe(false); });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => { expect(mocks.updatePricingRule).toHaveBeenCalledTimes(2); });
    expect(mocks.updatePricingRule.mock.calls[1]?.[2]).toEqual({ name: "Grand Hall Morning", seen: { name: "Grand Hall Half Day" } });
  });

  it("reads the rules again when the rule being changed has gone from them", async () => {
    mocks.updatePricingRule.mockRejectedValueOnce(new ApiError(404, "This rate is no longer on the price list, so nothing was saved.", "NOT_FOUND"));
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Edit pricing rule Grand Hall Half Day" }));
    fireEvent.change(screen.getByLabelText("Rule Name"), { target: { value: "Grand Hall Morning" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => {
      expect(mocks.addToast).toHaveBeenCalledWith("This rate is no longer on the price list, so nothing was saved.", "error");
    });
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

  function openNewVenue(): void {
    fireEvent.click(screen.getByRole("button", { name: "New Venue" }));
    fireEvent.change(screen.getByLabelText("Venue Name"), { target: { value: "New Venue" } });
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "1 Test Street" } });
  }
  async function openNewSpace(): Promise<void> {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "New Space" }));
    fireEvent.change(screen.getByLabelText("Space Name"), { target: { value: "Reception Room" } });
    fireEvent.change(screen.getByLabelText("Height (m)"), { target: { value: "4.2" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset to rectangle" }));
  }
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

  it("says in a notice why a venue was not deleted", async () => {
    await renderOpenedVenue();
    fireEvent.click(screen.getByRole("button", { name: "Delete Venue" }));
    const dialog = screen.getByRole("dialog", { name: "Delete Venue" });
    await leaveDuring(mocks.deleteVenue, () => { fireEvent.click(within(dialog).getByRole("button", { name: "Delete" })); },
      new ApiError(409, "Two bookings are still to come.", "VENUE_IN_USE"));
    await said("Two bookings are still to come.");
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
