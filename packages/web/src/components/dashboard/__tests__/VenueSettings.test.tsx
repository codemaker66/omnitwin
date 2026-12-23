import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Venue, VenueDetail } from "../../../api/spaces.js";
import { ApiError } from "../../../api/client.js";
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

// Only the hook's reading is stood in for: the modules beside the page listen to the store itself.
vi.mock("../../../stores/auth-store.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../stores/auth-store.js")>();
  return {
    ...actual,
    useAuthStore: Object.assign(
      (selector: (state: typeof mocks.authState) => unknown): unknown => selector(mocks.authState),
      { subscribe: actual.useAuthStore.subscribe, getState: actual.useAuthStore.getState },
    ),
  };
});

vi.mock("../../../stores/toast-store.js", () => ({
  useToastStore: (selector: (state: { readonly addToast: typeof mocks.addToast }) => unknown): unknown =>
    selector({ addToast: mocks.addToast }),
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
  forwardBookMocks.list.mockReset();
  forwardBookMocks.list.mockResolvedValue({
    rooms: [{ spaceId: "00000000-0000-4000-8000-000000005003", name: "Reception Room", current: null, previous: null }],
  });
});

afterEach(() => {
  cleanup();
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

  it("does not show the section to someone who does not read the Diary", async () => {
    mocks.authState.user = { ...mocks.authState.user, role: "planner" };
    render(<VenueSettings />);
    expect(await screen.findByRole("heading", { name: "Venue settings" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Dates for assistants and the website" })).toBeNull();
    expect(forwardBookMocks.list).not.toHaveBeenCalled();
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
