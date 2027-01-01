import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Venue, VenueDetail } from "../../../api/spaces.js";
import { ApiError } from "../../../api/client.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { forgetAllDeskWords, forgetDeskWords, unsavedWordsNamed } from "../desk-words.js";
import { VenueSettings } from "../VenueSettings.js";

const VENUE_ID = "00000000-0000-4000-8000-000000005001";

const mocks = vi.hoisted(() => ({
  getVenue: vi.fn(),
  updateVenue: vi.fn(),
  addToast: vi.fn(),
  authState: {
    user: {
      id: "00000000-0000-4000-8000-000000005002",
      email: "admin@tradeshall.test",
      role: "admin",
      platformRole: "none",
      venueId: "00000000-0000-4000-8000-000000005001" as string | null,
      name: "Admin User",
    },
  },
}));

vi.mock("../../../api/spaces.js", async (importOriginal) => ({
  // What a refusal carries is read by the page's own reader.
  venueFromRefusal: (await importOriginal<typeof import("../../../api/spaces.js")>()).venueFromRefusal,
  getVenue: mocks.getVenue,
  updateVenue: mocks.updateVenue,
}));

// The Changeovers section below the form has its own tests
// (changeovers/__tests__); here it only needs a venue with no rules.
vi.mock("../../../api/turnaround-rules.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/turnaround-rules.js")>(),
  listTurnaroundRules: vi.fn().mockResolvedValue({ rules: [], rooms: [], eventTypes: [] }),
  createTurnaroundRule: vi.fn(),
  updateTurnaroundRule: vi.fn(),
  retireTurnaroundRule: vi.fn(),
  ruleFromRefusal: vi.fn().mockReturnValue(null),
}));

// The rule for confirming a booking has its own tests
// (confirm-rule/__tests__); here it only needs a venue that has set none.
const confirmRuleMocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../../api/confirm-rule.js", () => ({
  getConfirmRule: confirmRuleMocks.get,
  saveConfirmRule: vi.fn(),
  ruleFromRefusal: vi.fn().mockReturnValue(null),
}));

// And so has the rule for a new hold (hold-rule/__tests__).
const holdRuleMocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../../api/hold-rule.js", () => ({
  getHoldRule: holdRuleMocks.get,
  saveHoldRule: vi.fn(),
  holdRuleFromRefusal: vi.fn().mockReturnValue(null),
}));

// And so has who is told the guest numbers (numbers-told/__tests__).
const numbersToldMocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../../api/numbers-seen.js", () => ({
  getNumbersTold: numbersToldMocks.get,
  saveNumbersTold: vi.fn(),
  numbersToldFromRefusal: vi.fn().mockReturnValue(null),
}));

// The section on dates for assistants and the website has its own tests
// (forward-book/__tests__); here it only needs one room nobody has checked.
const forwardBookMocks = vi.hoisted(() => ({
  list: vi.fn(),
}));
vi.mock("../../../api/forward-book.js", () => ({
  listForwardBook: forwardBookMocks.list,
  recordForwardBook: vi.fn(),
  clearForwardBook: vi.fn(),
  checkFromRefusal: vi.fn().mockReturnValue(null),
}));

// The venue's AI use (T-656; L6): its own section, read by admin and manager.
const aiUsageMocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../../api/ai-usage.js", () => ({ getAIUsage: aiUsageMocks.get }));

// The venue's terms for agreements (T-1115) have their own tests
// (contract-terms/__tests__); here it matters only who is shown them.
const agreementMocks = vi.hoisted(() => ({ terms: vi.fn() }));
vi.mock("../../../api/agreements.js", () => ({
  getVenueContractTerms: agreementMocks.terms, saveVenueContractTerms: vi.fn(), termsFromRefusal: vi.fn().mockReturnValue(null),
}));

// And so have its billing details (T-1162; billing-details/__tests__).
const billingMocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../../api/billing-details.js", () => ({
  getBillingDetails: billingMocks.get, saveBillingDetails: vi.fn(), billingDetailsFromRefusal: vi.fn().mockReturnValue(null),
}));

// Where they pay (T-NNN; pay-to/__tests__).
const payToMocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../../api/pay-to.js", () => ({ getPayTo: payToMocks.get, savePayTo: vi.fn(), payToFromRefusal: vi.fn().mockReturnValue(null) }));
// And when its clients usually pay (T-NNN; payment-plan/__tests__).
const planMocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../../api/payment-plan.js", () => ({ getPaymentPlan: planMocks.get, savePaymentPlan: vi.fn(), planFromRefusal: vi.fn().mockReturnValue(null) }));

// Only the hook's reading is stood in for: the modules beside the page listen to the store itself.
vi.mock("../../../stores/auth-store.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../stores/auth-store.js")>();
  return {
    ...actual,
    useAuthStore: Object.assign(
      (selector: (state: typeof mocks.authState) => unknown): unknown => selector(mocks.authState),
      { subscribe: actual.useAuthStore.subscribe, getState: actual.useAuthStore.getState, setState: actual.useAuthStore.setState },
    ),
  };
});

vi.mock("../../../stores/toast-store.js", () => ({
  useToastStore: (selector: (state: { readonly addToast: typeof mocks.addToast }) => unknown): unknown =>
    selector({ addToast: mocks.addToast }),
  noticesBelongTo: vi.fn(),
}));

function venueFixture(overrides: Partial<VenueDetail> = {}): VenueDetail {
  return {
    id: VENUE_ID,
    name: "Trades Hall Glasgow",
    slug: "trades-hall",
    address: "85 Glassford Street, Glasgow G1 1UH",
    logoUrl: null,
    brandColour: "#c9a96a",
    spaces: [
      {
        id: "00000000-0000-4000-8000-000000005003",
        venueId: VENUE_ID,
        name: "Reception Room",
        slug: "reception-room",
        widthM: "12",
        lengthM: "8",
        heightM: "4",
        floorPlanOutline: [],
      },
    ],
    ...overrides,
  };
}

function updatedVenueFixture(overrides: Partial<Venue> = {}): Venue {
  return {
    id: VENUE_ID,
    name: "Trades Hall Updated",
    slug: "trades-hall",
    address: "85 Glassford Street",
    logoUrl: "https://assets.example/trades-hall.svg",
    brandColour: "#68d8d2",
    ...overrides,
  };
}

beforeEach(() => {
  aiUsageMocks.get.mockReset();
  // Never answered unless a test answers it: no section waits on the network.
  aiUsageMocks.get.mockReturnValue(new Promise(() => undefined));
  billingMocks.get.mockReset();
  payToMocks.get.mockReset();
  payToMocks.get.mockResolvedValue({ payTo: { accountName: "Riverbank Rooms Ltd", sortCode: "123456", accountNumber: "12345678" }, revision: 1, updatedAt: "2026-12-01T10:00:00.000Z", updatedBy: "Catherine Tait", testVenue: false });
  planMocks.get.mockReset();
  planMocks.get.mockResolvedValue({ parts: [{ share: { of: "rest" }, due: { on: "after_event", days: 14 } }], revision: 1, updatedAt: "2026-12-01T10:00:00.000Z", updatedBy: "Catherine Tait" });
  billingMocks.get.mockResolvedValue({ legalName: "Example Rooms Ltd", billingAddress: null, companyNumber: null, billContact: null, vat: null, revision: 1, updatedAt: "2026-12-01T10:00:00.000Z", updatedBy: "Catherine Tait" });
  agreementMocks.terms.mockReset();
  agreementMocks.terms.mockResolvedValue({ terms: "1. A deposit holds the date.", revision: 1, updatedAt: "2026-12-01T10:00:00.000Z", updatedBy: "Catherine Tait" });
  mocks.getVenue.mockReset();
  mocks.updateVenue.mockReset();
  mocks.addToast.mockReset();
  mocks.authState.user = {
    id: "00000000-0000-4000-8000-000000005002",
    email: "admin@tradeshall.test",
    role: "admin",
    platformRole: "none",
    venueId: VENUE_ID,
    name: "Admin User",
  };
  mocks.getVenue.mockResolvedValue(venueFixture());
  mocks.updateVenue.mockResolvedValue(updatedVenueFixture());
  confirmRuleMocks.get.mockReset();
  confirmRuleMocks.get.mockResolvedValue({ rule: null, revision: 0, changedBy: null, changedAt: null });
  numbersToldMocks.get.mockReset();
  numbersToldMocks.get.mockResolvedValue({ rule: null, revision: 0, changedBy: null, changedAt: null });
  holdRuleMocks.get.mockReset();
  holdRuleMocks.get.mockResolvedValue({ rule: null, revision: 0, changedBy: null, changedAt: null, timeZone: "Europe/London" });
  forwardBookMocks.list.mockReset();
  forwardBookMocks.list.mockResolvedValue({
    rooms: [{ spaceId: "00000000-0000-4000-8000-000000005003", name: "Reception Room", current: null, previous: null }],
  });
});

afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  useAuthStore.setState({ accessStatus: "signed_out" });
});

describe("VenueSettings", () => {
  it("loads venue details, validates dirty state, and saves the typed venue update", async () => {
    render(<VenueSettings />);

    expect(await screen.findByRole("heading", { name: "Venue settings" })).toBeTruthy();
    const save = screen.getByRole("button", { name: "Save changes" });
    expect(save.hasAttribute("disabled")).toBe(true);

    fireEvent.change(screen.getByLabelText("Venue name"), { target: { value: "  Trades Hall Updated  " } });
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "85 Glassford Street" } });
    fireEvent.change(screen.getByLabelText("Brand colour"), { target: { value: "#68d8d2" } });
    fireEvent.change(screen.getByLabelText("Logo link"), { target: { value: "https://assets.example/trades-hall.svg" } });
    expect(save.hasAttribute("disabled")).toBe(false);

    fireEvent.click(save);

    await waitFor(() => {
      expect(mocks.updateVenue).toHaveBeenCalledWith(VENUE_ID, {
        name: "Trades Hall Updated",
        address: "85 Glassford Street",
        brandColour: "#68d8d2",
        logoUrl: "https://assets.example/trades-hall.svg",
        expected: { name: "Trades Hall Glasgow", address: "85 Glassford Street, Glasgow G1 1UH", brandColour: "#c9a96a", logoUrl: null },
      });
    });
    expect(await screen.findByText("Saved")).toBeTruthy();
    expect(mocks.addToast).toHaveBeenCalledWith("Venue settings saved", "success");
  });

  it("keeps invalid brand colour and logo URL out of the save path", async () => {
    render(<VenueSettings />);

    expect(await screen.findByRole("heading", { name: "Venue settings" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Brand colour"), { target: { value: "gold" } });
    fireEvent.change(screen.getByLabelText("Logo link"), { target: { value: "not a url" } });

    expect(screen.getByText(/six-digit colour code/u)).toBeTruthy();
    expect(screen.getByText(/full link, starting https/u)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save changes" }).hasAttribute("disabled")).toBe(true);
    expect(mocks.updateVenue).not.toHaveBeenCalled();
  });

  it.each(["hallkeeper", "sales"])("shows a %s the venue's details with nothing to change, and says who sets them (dash-ops-2)", async (role) => {
    mocks.authState.user = { ...mocks.authState.user, role };
    render(<VenueSettings />);
    expect(await screen.findByRole("heading", { name: "Venue settings" })).toBeTruthy();
    expect(screen.getByText("The venue's administrators, managers and office staff set these details.")).toBeTruthy();
    expect(screen.getByText("Trades Hall Glasgow", { selector: "dd" })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.queryByText("Saved")).toBeNull();
    expect(await screen.findByText("The venue's administrators, managers and office staff set changeover times.")).toBeTruthy();
    expect(screen.queryByText("Add a changeover time")).toBeNull();
    expect(mocks.updateVenue).not.toHaveBeenCalled();
  });

  it.each([
    { label: "staff", user: { role: "staff", platformRole: "none" } },
    { label: "a platform administrator", user: { role: "planner", platformRole: "admin" } },
  ])("offers $label the venue's details to change", async ({ user }) => {
    mocks.authState.user = { ...mocks.authState.user, ...user };
    render(<VenueSettings />);
    expect(await screen.findByLabelText("Venue name")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
    expect(await screen.findByText("Add a changeover time")).toBeTruthy();
  });

  it("says who sets the details, not a bare failure, when the API refuses the save (dash-ops-2)", async () => {
    mocks.updateVenue.mockRejectedValue(new ApiError(403, "Insufficient permissions", "FORBIDDEN"));
    render(<VenueSettings />);
    fireEvent.change(await screen.findByLabelText("Venue name"), { target: { value: "Trades Hall" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The venue's administrators, managers and office staff set these details. Nothing has changed.");
  });

  it("surfaces load failures with a retry action", async () => {
    mocks.getVenue
      .mockRejectedValueOnce(new Error("Registry unavailable"))
      .mockResolvedValueOnce(venueFixture());

    render(<VenueSettings />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Registry unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { name: "Venue settings" })).toBeTruthy();
    expect(mocks.getVenue).toHaveBeenCalledTimes(2);
  });

  it("offers the venue's admin the check that lets assistants and the website show a room's dates", async () => {
    render(<VenueSettings />);
    expect(await screen.findByRole("heading", { name: "Dates for assistants and the website" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Record the check for the Reception Room" })).toBeTruthy();
    expect(forwardBookMocks.list).toHaveBeenCalledWith(VENUE_ID, expect.any(AbortSignal));
  });

  it("shows staff where each room stands, and who records the check, without offering it", async () => {
    mocks.authState.user = { ...mocks.authState.user, role: "staff" };
    render(<VenueSettings />);
    expect(await screen.findByText("Not checked yet")).toBeTruthy();
    expect(screen.getByText("The venue’s admin or a manager records these checks.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Record the check/u })).toBeNull();
  });

  it.each([["admin", true], ["manager", true], ["staff", false], ["sales", false], ["hallkeeper", false]])(
    "lets the venue's administrators and managers set the rule for confirming a booking, and everybody else read it: %s", async (role, sets) => {
      mocks.authState.user = { ...mocks.authState.user, role };
      render(<VenueSettings />);
      expect(await screen.findByText("No rule is set. A booking can be confirmed whatever is on record for it.")).toBeTruthy();
      const section = screen.getByRole("region", { name: "Confirming a booking" });
      expect(within(section).queryByRole("button", { name: "Set a rule: Confirming a booking" }) !== null).toBe(sets);
    });

  it.each([["admin", true], ["manager", true], ["staff", false], ["sales", false], ["hallkeeper", false]] as const)(
    "shows the rule for a new hold to the venue's %s, and lets its own admin and manager alone set it", async (role, sets) => {
      mocks.authState.user = { ...mocks.authState.user, role };
      render(<VenueSettings />);
      expect(await screen.findByText("No rule is set. Whoever places a hold fills in its decision date and next action.")).toBeTruthy();
      const section = screen.getByRole("region", { name: "Holds" });
      // Named apart from the other rule's, for whoever goes by a list of the page's buttons.
      expect(within(section).queryByRole("button", { name: "Set a rule: Holds" }) !== null).toBe(sets);
    });

  it.each([["admin", true], ["manager", true], ["staff", false], ["sales", false], ["hallkeeper", false]] as const)(
    "shows who is told the guest numbers to the venue's %s, and lets its own admin and manager alone name them", async (role, sets) => {
      mocks.authState.user = { ...mocks.authState.user, role };
      render(<VenueSettings />);
      expect(await screen.findByText("No department is named. Only the floor is asked.")).toBeTruthy();
      const section = screen.getByRole("region", { name: "Who is told the numbers" });
      expect(within(section).queryByRole("button", { name: "Name them: Who is told the numbers" }) !== null).toBe(sets);
    });

  it("does not show the section to someone who does not read the Diary", async () => {
    mocks.authState.user = { ...mocks.authState.user, role: "planner" };
    render(<VenueSettings />);
    expect(await screen.findByRole("heading", { name: "Venue settings" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Dates for assistants and the website" })).toBeNull();
    expect(forwardBookMocks.list).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Confirming a booking" })).toBeNull();
    expect(confirmRuleMocks.get).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Holds" })).toBeNull();
    expect(holdRuleMocks.get).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Who is told the numbers" })).toBeNull();
    expect(numbersToldMocks.get).not.toHaveBeenCalled();
  });

  // Plan 19, L6 "metering live": what the venue's AI use has cost, for the
  // people the API lets read it (canReadAIUsage): the venue's admin and manager.
  it.each(["admin", "manager"])("shows the venue's %s what its AI use has cost", async (role) => {
    mocks.authState.user = { ...mocks.authState.user, role };
    aiUsageMocks.get.mockResolvedValue({
      venueId: VENUE_ID, currency: "USD", priceTableVersion: "anthropic-2026-10-13",
      allowance: { month: "2026-10", limitMicroUsd: 50_000_000, spentMicroUsd: 1_250_000, heldMicroUsd: 0, remainingMicroUsd: 48_750_000 },
      months: [{ month: "2026-10", calls: 0, costMicroUsd: 0, features: [] }],
    });
    render(<VenueSettings />);
    expect(await screen.findByRole("heading", { name: "AI drafting" })).toBeTruthy();
    expect((await screen.findByTestId("ai-usage-allowance")).textContent).toContain("US$1.25 of US$50.00 in October 2026");
    expect(aiUsageMocks.get).toHaveBeenCalledWith(VENUE_ID, 3, expect.any(AbortSignal));
  });

  it.each(["staff", "sales", "hallkeeper", "planner"])("shows no AI cost to the venue's %s, and never asks for it", async (role) => {
    mocks.authState.user = { ...mocks.authState.user, role };
    render(<VenueSettings />);
    expect(await screen.findByRole("heading", { name: "Venue settings" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "AI drafting" })).toBeNull();
    expect(aiUsageMocks.get).not.toHaveBeenCalled();
  });

  // T-1115: the terms every new agreement is prepared from.
  it.each([
    { who: "admin", user: { role: "admin", platformRole: "none" } },
    { who: "manager", user: { role: "manager", platformRole: "none" } },
    { who: "platform administrator", user: { role: "planner", platformRole: "admin" } },
  ])("offers the venue's $who its terms for agreements to change", async ({ user }) => {
    mocks.authState.user = { ...mocks.authState.user, ...user };
    render(<VenueSettings />);
    expect(await screen.findByLabelText("The venue’s terms")).toBeTruthy();
    expect(agreementMocks.terms).toHaveBeenCalledWith(VENUE_ID);
  });

  it.each(["staff", "sales"])("shows the venue's %s its terms for agreements, with nothing to change", async (role) => {
    mocks.authState.user = { ...mocks.authState.user, role };
    render(<VenueSettings />);
    expect((await screen.findByTestId("contract-terms-text")).textContent).toBe("1. A deposit holds the date.");
    expect(screen.queryByTestId("venue-terms")).toBeNull();
    expect(screen.queryByTestId("venue-terms-save")).toBeNull();
  });

  it.each(["hallkeeper", "planner"])("does not show the terms to the venue's %s, whom the API refuses, and never asks for them", async (role) => {
    mocks.authState.user = { ...mocks.authState.user, role };
    render(<VenueSettings />);
    expect(await screen.findByRole("heading", { name: "Venue settings" })).toBeTruthy();
    expect(screen.queryByTestId("contract-terms-settings")).toBeNull();
    expect(agreementMocks.terms).not.toHaveBeenCalled();
  });

  // T-1162: who the venue is on paper, and its VAT.
  it.each([
    { who: "admin", user: { role: "admin", platformRole: "none" }, may: true },
    { who: "manager", user: { role: "manager", platformRole: "none" }, may: true },
    { who: "platform administrator", user: { role: "planner", platformRole: "admin" }, may: true },
    { who: "staff", user: { role: "staff", platformRole: "none" }, may: false },
    { who: "sales", user: { role: "sales", platformRole: "none" }, may: false },
  ])("shows the venue's $who its billing details and when its clients pay, to change: $may", async ({ user, may }) => {
    mocks.authState.user = { ...mocks.authState.user, ...user };
    render(<VenueSettings />);
    expect((await screen.findByTestId("billing-details-standing")).textContent).toContain("Example Rooms Ltd");
    expect(billingMocks.get).toHaveBeenCalledExactlyOnceWith(VENUE_ID);
    expect(screen.queryByRole("button", { name: "Change the billing details" }) !== null).toBe(may);
    expect((await screen.findByTestId("payment-plan-standing")).textContent).toContain("Payment in full: the rest, 14 days after the event");
    expect(planMocks.get).toHaveBeenCalledExactlyOnceWith(VENUE_ID);
    expect(screen.queryByRole("button", { name: "Change the usual payments" }) !== null).toBe(may);
  });

  it.each(["hallkeeper", "planner"])("does not show the billing details or when clients pay to the venue's %s, whom the API refuses, and never asks for them", async (role) => {
    mocks.authState.user = { ...mocks.authState.user, role };
    render(<VenueSettings />);
    expect(await screen.findByRole("heading", { name: "Venue settings" })).toBeTruthy();
    expect(screen.queryByTestId("billing-details-settings")).toBeNull();
    expect(billingMocks.get).not.toHaveBeenCalled();
    expect(screen.queryByTestId("payment-plan-settings")).toBeNull();
    expect(planMocks.get).not.toHaveBeenCalled();
  });

  // T-NNN: where those clients pay. Whoever writes the quotes reads it.
  it.each([
    { who: "admin", user: { role: "admin", platformRole: "none" }, may: true },
    { who: "manager", user: { role: "manager", platformRole: "none" }, may: false },
    { who: "platform administrator without that role", user: { role: "planner", platformRole: "admin" }, may: false },
    { who: "staff", user: { role: "staff", platformRole: "none" }, may: false },
    { who: "sales", user: { role: "sales", platformRole: "none" }, may: false },
  ])("shows the venue's $who where its clients pay, to change: $may", async ({ user, may }) => {
    mocks.authState.user = { ...mocks.authState.user, ...user };
    render(<VenueSettings />);
    expect((await screen.findByTestId("pay-to-standing")).textContent).toContain("Riverbank Rooms Ltd");
    expect(payToMocks.get).toHaveBeenCalledExactlyOnceWith(VENUE_ID);
    expect(screen.queryByRole("button", { name: "Change the bank details" }) !== null).toBe(may);
    expect(screen.queryByText("Only the venue’s administrators can change these.") === null).toBe(may);
  });

  it.each(["hallkeeper", "planner"])("does not show where clients pay to the venue's %s, whom the API refuses, and never asks for it", async (role) => {
    mocks.authState.user = { ...mocks.authState.user, role };
    render(<VenueSettings />);
    expect(await screen.findByRole("heading", { name: "Venue settings" })).toBeTruthy();
    expect(screen.queryByTestId("pay-to-settings")).toBeNull();
    expect(payToMocks.get).not.toHaveBeenCalled();
  });

  it("fails closed when the signed-in user has no venue assignment", async () => {
    mocks.authState.user = {
      ...mocks.authState.user,
      venueId: null,
    };

    render(<VenueSettings />);

    expect(await screen.findByRole("heading", { name: "No venue assigned" })).toBeTruthy();
    expect(mocks.getVenue).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Two people with the settings open, and answers that come late or never:
// nothing typed is lost, nothing of a colleague's is written over unseen, and
// the page claims only what the venue, read again, says.
// ---------------------------------------------------------------------------
describe("VenueSettings with somebody else at the same details", () => {
  const LOST = new Error("Failed to fetch");
  const STORED = { name: "Trades Hall Glasgow", address: "85 Glassford Street, Glasgow G1 1UH", logoUrl: null, brandColour: "#c9a96a" };
  const refusal = (details: Record<string, unknown>): ApiError =>
    new ApiError(409, "These details changed while you had them open.", "VENUE_CHANGED", { ...STORED, ...details });
  const box = (label: string): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(label);
  const type = (label: string, value: string): void => { fireEvent.change(box(label), { target: { value } }); };
  const save = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>("button", { name: "Save changes" });
  async function open(): Promise<void> {
    render(<VenueSettings />);
    await screen.findByLabelText("Venue name");
  }

  it("sends only the box that was changed, with what it was showing", async () => {
    await open();
    type("Address", "85 Glassford Street");
    fireEvent.click(save());
    await waitFor(() => {
      expect(mocks.updateVenue).toHaveBeenCalledWith(VENUE_ID, { address: "85 Glassford Street", expected: { address: STORED.address } });
    });
  });

  it("shows both addresses in full, saves nothing until one is chosen, and then goes over the one that was read", async () => {
    await open();
    type("Address", "85 Glassford Street, Glasgow, by the side door");
    mocks.updateVenue.mockRejectedValueOnce(refusal({ changed: ["address"], address: "85 Glassford Street, Glasgow, by the front door" }));
    fireEvent.click(save());
    const question = await screen.findByTestId("saved-or-yours");
    expect(within(question).getByText("85 Glassford Street, Glasgow, by the front door")).toBeTruthy();
    expect(within(question).getByText("85 Glassford Street, Glasgow, by the side door")).toBeTruthy();
    // The question is in the page a moment before the effect that moves the focus to it has run.
    await waitFor(() => { expect(document.activeElement).toBe(question); });
    expect(save().disabled).toBe(true);
    fireEvent.click(within(question).getByRole("button", { name: "Keep mine: Address" }));
    expect(document.activeElement).toBe(save());
    fireEvent.click(save());
    await waitFor(() => {
      expect(mocks.updateVenue).toHaveBeenLastCalledWith(VENUE_ID, {
        address: "85 Glassford Street, Glasgow, by the side door",
        expected: { address: "85 Glassford Street, Glasgow, by the front door" },
      });
    });
  });

  it("takes a colleague's change into a box nobody touched, and asks only about the one both changed", async () => {
    await open();
    type("Address", "Mine");
    mocks.updateVenue.mockRejectedValueOnce(refusal({ changed: ["address"], name: "The Trades Hall", address: "Theirs" }));
    fireEvent.click(save());
    const question = await screen.findByTestId("saved-or-yours");
    expect(within(question).queryByText("Venue name")).toBeNull();
    expect(box("Venue name").value).toBe("The Trades Hall");
    fireEvent.click(within(question).getByRole("button", { name: "Use what is saved: Address" }));
    expect(box("Address").value).toBe("Theirs");
    expect(save().disabled).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Venue settings" }));
  });

  it("keeps what is typed while a save is on its way", async () => {
    let answer: (venue: Venue) => void = () => undefined;
    mocks.updateVenue.mockReturnValueOnce(new Promise<Venue>((resolve) => { answer = resolve; }));
    await open();
    type("Venue name", "Trades Hall");
    fireEvent.click(save());
    type("Venue name", "Trades Hall of Glasgow");
    await act(async () => { answer({ ...venueFixture(), name: "Trades Hall" }); await Promise.resolve(); });
    expect(box("Venue name").value).toBe("Trades Hall of Glasgow");
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    expect(save().disabled).toBe(false);
  });

  it("asks about a colleague's address that comes back with the save of another box, when an address was typed meanwhile", async () => {
    let answer: (venue: Venue) => void = () => undefined;
    mocks.updateVenue.mockReturnValueOnce(new Promise<Venue>((resolve) => { answer = resolve; }));
    await open();
    type("Venue name", "Trades Hall");
    fireEvent.click(save());
    type("Address", "Mine");
    await act(async () => { answer({ ...venueFixture(), name: "Trades Hall", address: "Theirs" }); await Promise.resolve(); });
    const question = await screen.findByTestId("saved-or-yours");
    expect(question.textContent).toContain("Theirs");
    expect(question.textContent).toContain("Mine");
    expect(save().disabled).toBe(true);
    expect(mocks.updateVenue).toHaveBeenCalledTimes(1);
  });

  it("calls it saved when the answer was lost and the venue, read again, has it", async () => {
    await open();
    type("Venue name", "Trades Hall");
    mocks.updateVenue.mockRejectedValueOnce(LOST);
    mocks.getVenue.mockResolvedValue(venueFixture({ name: "Trades Hall" }));
    fireEvent.click(save());
    expect(await screen.findByText("Saved")).toBeTruthy();
    expect(mocks.addToast).toHaveBeenCalledWith("Venue settings saved", "success");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says the change is not there when the venue, read again, does not have it, and keeps it in the box", async () => {
    await open();
    type("Venue name", "Trades Hall");
    mocks.updateVenue.mockRejectedValueOnce(LOST);
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toContain("does not have your changes. They are still here");
    expect(box("Venue name").value).toBe("Trades Hall");
    expect(save().disabled).toBe(false);
  });

  it("says it cannot tell when the venue cannot be read either, and later goes over its own earlier save without asking", async () => {
    await open();
    type("Venue name", "Trades Hall");
    mocks.updateVenue.mockRejectedValueOnce(LOST);
    mocks.getVenue.mockRejectedValueOnce(LOST);
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toContain("We cannot tell whether that was saved");
    // It had been stored after all; then the name is typed better.
    type("Venue name", "Trades Hall of Glasgow");
    mocks.updateVenue.mockRejectedValueOnce(refusal({ changed: ["name"], name: "Trades Hall" }))
      .mockResolvedValueOnce({ ...venueFixture(), name: "Trades Hall of Glasgow" });
    fireEvent.click(save());
    expect(await screen.findByText("Saved")).toBeTruthy();
    expect(mocks.updateVenue).toHaveBeenLastCalledWith(VENUE_ID, { name: "Trades Hall of Glasgow", expected: { name: "Trades Hall" } });
    expect(screen.queryByTestId("saved-or-yours")).toBeNull();
  });

  it("asks when what stands there is a colleague's, though an earlier save of this form went unanswered", async () => {
    await open();
    type("Venue name", "Trades Hall");
    mocks.updateVenue.mockRejectedValueOnce(LOST);
    mocks.getVenue.mockRejectedValueOnce(LOST);
    fireEvent.click(save());
    await screen.findByRole("alert");
    mocks.updateVenue.mockRejectedValueOnce(refusal({ changed: ["name"], name: "The Hall" }));
    fireEvent.click(save());
    expect(within(await screen.findByTestId("saved-or-yours")).getByText("The Hall")).toBeTruthy();
    expect(mocks.updateVenue).toHaveBeenCalledTimes(2);
  });

  it("shows nothing of a venue that was left before it had loaded", async () => {
    let first: (venue: VenueDetail) => void = () => undefined;
    const OTHER = "00000000-0000-4000-8000-000000005099";
    mocks.getVenue.mockReturnValueOnce(new Promise<VenueDetail>((resolve) => { first = resolve; }))
      .mockResolvedValue(venueFixture({ id: OTHER, name: "City Rooms" }));
    const { rerender } = render(<VenueSettings />);
    mocks.authState.user = { ...mocks.authState.user, venueId: OTHER };
    rerender(<VenueSettings />);
    await waitFor(() => { expect(box("Venue name").value).toBe("City Rooms"); });
    await act(async () => { first(venueFixture()); await Promise.resolve(); });
    expect(box("Venue name").value).toBe("City Rooms");
  });
});

// ---------------------------------------------------------------------------
// Another desk opened and come back from: what was typed stays the person's
// until it is saved or undone, a colleague's change made meanwhile is asked
// about, and a save that was on its way is neither lost nor sent twice.
// ---------------------------------------------------------------------------
describe("VenueSettings left and come back to", () => {
  const LOST = new Error("Failed to fetch");
  const PERSON = "00000000-0000-4000-8000-000000005002";
  const SAVED_ADDRESS = "85 Glassford Street, Glasgow G1 1UH";
  const MINE = "85 Glassford Street, Glasgow, by the side door";
  const box = (label: string): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(label);
  const type = (label: string, value: string): void => { fireEvent.change(box(label), { target: { value } }); };
  const save = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>("button", { name: "Save changes" });
  async function open(): Promise<() => void> {
    const { unmount } = render(<VenueSettings />);
    await screen.findByLabelText("Venue name");
    return unmount;
  }
  /** A request whose answer the test gives. */
  function held<T>(): { readonly promise: Promise<T>; readonly answer: (value: T) => Promise<void>; readonly refuse: (error: Error) => Promise<void> } {
    let settle: (value: T) => void = () => undefined;
    let fail: (error: Error) => void = () => undefined;
    const promise = new Promise<T>((resolve, reject) => { settle = resolve; fail = reject; });
    return {
      promise,
      answer: async (value) => { await act(async () => { settle(value); await Promise.resolve(); }); },
      refuse: async (error) => { await act(async () => { fail(error); await Promise.resolve(); }); },
    };
  }
  /** Whether the browser would ask before the page is reloaded or closed. */
  const asksBeforeReload = (): boolean => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("has what was typed, beside what a colleague has changed in the other boxes since", async () => {
    const leave = await open();
    type("Address", MINE);
    leave();
    mocks.getVenue.mockResolvedValue(venueFixture({ name: "The Trades Hall" }));
    await open();
    expect(box("Address").value).toBe(MINE);
    expect(box("Venue name").value).toBe("The Trades Hall");
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    fireEvent.click(save());
    await waitFor(() => {
      expect(mocks.updateVenue).toHaveBeenCalledWith(VENUE_ID, { address: MINE, expected: { address: SAVED_ADDRESS } });
    });
  });

  it("asks which address stands when a colleague changed it meanwhile, and saves nothing until one is chosen", async () => {
    const leave = await open();
    type("Address", MINE);
    leave();
    mocks.getVenue.mockResolvedValue(venueFixture({ address: "By the front door" }));
    await open();
    const question = screen.getByTestId("saved-or-yours");
    expect(within(question).getByText("By the front door")).toBeTruthy();
    expect(within(question).getByText(MINE)).toBeTruthy();
    expect(question.textContent).toContain("Someone changed these details before yours were saved. Choose what each is to say, then save.");
    expect(save().disabled).toBe(true);
  });

  it("asks before a reload, is named at Sign Out, and is let go of only by Undo or at Sign Out", async () => {
    // The browser asks only while somebody is, or may be, signed in, which it reads from the store itself.
    useAuthStore.setState({ accessStatus: "checking" });
    let leave = await open();
    expect(asksBeforeReload()).toBe(false);
    type("Address", MINE);
    leave();
    expect(asksBeforeReload()).toBe(true);
    expect(unsavedWordsNamed(PERSON)).toEqual(["the venue's details"]);
    leave = await open();
    fireEvent.click(screen.getByRole("button", { name: "Undo changes" }));
    expect(asksBeforeReload()).toBe(false);
    leave();
    leave = await open();
    expect(box("Address").value).toBe(SAVED_ADDRESS);
    type("Address", MINE);
    act(() => { forgetDeskWords(PERSON); });
    // Signing out did not finish, say: the page still stands, on what is stored.
    expect(box("Address").value).toBe(SAVED_ADDRESS);
    expect(screen.getByText("Saved")).toBeTruthy();
    type("Address", MINE);
    expect(box("Address").value).toBe(MINE);
  });

  it("keeps it from whoever signs in next on the same page", async () => {
    const leave = await open();
    type("Address", MINE);
    leave();
    mocks.authState.user = { ...mocks.authState.user, id: "00000000-0000-4000-8000-000000005003" };
    await open();
    expect(box("Address").value).toBe(SAVED_ADDRESS);
    expect(screen.getByText("Saved")).toBeTruthy();
  });

  it("shows a save still on its way as one, does not offer it again, and is saved when the answer comes", async () => {
    const sent = held<Venue>();
    mocks.updateVenue.mockReturnValueOnce(sent.promise);
    const leave = await open();
    type("Address", MINE);
    fireEvent.click(save());
    leave();
    await open();
    expect(box("Address").value).toBe(MINE);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Saving" }).disabled).toBe(true);
    await sent.answer({ ...venueFixture(), address: MINE });
    expect(screen.getByText("Saved")).toBeTruthy();
    expect(box("Address").value).toBe(MINE);
    expect(mocks.addToast.mock.calls).toEqual([["Venue settings saved", "success", { person: PERSON, stay: false }]]);
    expect(mocks.updateVenue).toHaveBeenCalledTimes(1);
  });

  it("goes out once when Save is pressed twice before the page could show it", async () => {
    const sent = held<Venue>();
    mocks.updateVenue.mockReturnValue(sent.promise);
    await open();
    type("Address", MINE);
    const form = save().form;
    if (form === null) throw new Error("expected Save to belong to the form");
    act(() => { fireEvent.submit(form); fireEvent.submit(form); });
    expect(mocks.updateVenue).toHaveBeenCalledTimes(1);
    await sent.answer({ ...venueFixture(), address: MINE });
    expect(screen.getByText("Saved")).toBeTruthy();
  });

  it("does not take its own save, met on the way back, for a colleague's under what is typed since", async () => {
    const sent = held<Venue>();
    mocks.updateVenue.mockReturnValueOnce(sent.promise);
    const leave = await open();
    type("Address", MINE);
    fireEvent.click(save());
    type("Address", `${MINE}, second bell`);
    leave();
    mocks.getVenue.mockResolvedValue(venueFixture({ address: MINE }));
    await open();
    expect(screen.queryByTestId("saved-or-yours")).toBeNull();
    expect(box("Address").value).toBe(`${MINE}, second bell`);
    await sent.answer({ ...venueFixture(), address: MINE });
    expect(screen.queryByTestId("saved-or-yours")).toBeNull();
    fireEvent.click(save());
    await waitFor(() => {
      expect(mocks.updateVenue).toHaveBeenLastCalledWith(VENUE_ID, { address: `${MINE}, second bell`, expected: { address: MINE } });
    });
  });

  it("never shows as stored what was read before the save was", async () => {
    const sent = held<Venue>();
    mocks.updateVenue.mockReturnValueOnce(sent.promise);
    const leave = await open();
    type("Address", MINE);
    fireEvent.click(save());
    leave();
    const early = held<VenueDetail>();
    mocks.getVenue.mockReturnValueOnce(early.promise).mockResolvedValue(venueFixture({ address: MINE }));
    render(<VenueSettings />);
    await sent.answer({ ...venueFixture(), address: MINE });
    await early.answer(venueFixture());
    await screen.findByLabelText("Venue name");
    expect(box("Address").value).toBe(MINE);
    expect(screen.getByText("Saved")).toBeTruthy();
  });

  it.each([
    ["the venue refuses it", new ApiError(400, "The address is too long.", "VALIDATION_ERROR"),
      "Venue settings not saved: The address is too long. What you typed is kept there."],
    ["a colleague was first", new ApiError(409, "These details changed while you had them open.", "VENUE_CHANGED",
      { name: "Trades Hall Glasgow", address: "By the front door", logoUrl: null, brandColour: "#c9a96a", changed: ["address"] }),
      "Venue settings not saved yet: someone else changed them. What you typed is kept there."],
  ])("says in a notice that stays that %s, and has the words there on return", async (_why, refusal, notice) => {
    const sent = held<Venue>();
    mocks.updateVenue.mockReturnValueOnce(sent.promise);
    const leave = await open();
    type("Address", MINE);
    fireEvent.click(save());
    leave();
    await sent.refuse(refusal);
    expect(mocks.addToast.mock.calls).toEqual([[notice, "error", { person: PERSON, stay: true }]]);
    await open();
    expect(box("Address").value).toBe(MINE);
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });

  it("does not say that what was typed is kept there once it was let go at Sign Out", async () => {
    const sent = held<Venue>();
    mocks.updateVenue.mockReturnValueOnce(sent.promise);
    const leave = await open();
    type("Address", MINE);
    fireEvent.click(save());
    leave();
    act(() => { forgetDeskWords(PERSON); });
    await sent.refuse(new ApiError(400, "The address is too long.", "VALIDATION_ERROR"));
    expect(mocks.addToast.mock.calls).toEqual([["Venue settings not saved: The address is too long.", "error", { person: PERSON, stay: true }]]);
  });

  it("says beside the form come back to why the save was refused", async () => {
    const sent = held<Venue>();
    mocks.updateVenue.mockReturnValueOnce(sent.promise);
    const leave = await open();
    type("Address", MINE);
    fireEvent.click(save());
    leave();
    await open();
    await sent.refuse(new ApiError(400, "The address is too long.", "VALIDATION_ERROR"));
    expect(screen.getByRole("alert").textContent).toBe("The address is too long.");
    expect(save().disabled).toBe(false);
  });

  /** Saves the address, hears no answer, cannot read the venue either, and leaves. */
  async function loseTheAnswer(): Promise<void> {
    const leave = await open();
    type("Address", MINE);
    mocks.updateVenue.mockRejectedValueOnce(LOST);
    mocks.getVenue.mockRejectedValueOnce(LOST);
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toContain("We cannot tell whether that was saved");
    leave();
  }

  it("calls a save saved whose answer was lost, once the venue, read on the way back, has it", async () => {
    await loseTheAnswer();
    mocks.getVenue.mockResolvedValue(venueFixture({ address: MINE }));
    await open();
    expect(screen.getByText("Saved")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(asksBeforeReload()).toBe(false);
  });

  it("says that it is not there when the venue, read on the way back, does not have it", async () => {
    await loseTheAnswer();
    await open();
    expect(box("Address").value).toBe(MINE);
    expect(screen.getByRole("alert").textContent).toContain("does not have your changes. They are still here");
    expect(save().disabled).toBe(false);
  });

  it("keeps what was typed when the venue cannot be read on the way back, until it can", async () => {
    const leave = await open();
    type("Address", MINE);
    leave();
    mocks.getVenue.mockRejectedValueOnce(LOST);
    render(<VenueSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByLabelText("Venue name");
    expect(box("Address").value).toBe(MINE);
  });
});
