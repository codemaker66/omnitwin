import { lazy, Suspense, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BrowserRouter, MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import {
  CreateEventArchitectRunInputSchema,
  runEventArchitect,
  type AIAssistantStatus,
  type EventArchitectCandidateSelection,
  type EventArchitectRequest,
  type PersistedEventArchitectRun,
} from "@omnitwin/types";
import { ApiError } from "../api/client.js";
import { resetEventBriefReaderAvailability } from "../hooks/use-event-brief-reader-available.js";
import { EventArchitectPage } from "../pages/EventArchitectPage.js";
import { useAuthStore } from "../stores/auth-store.js";

// The layout comparison page: a comparison has its own address, and a choice
// stays with its own comparison (T-1067). What the page draws is tested in
// EventArchitectPage.test.tsx.

// The app shell round the page is stubbed, as it is there.
vi.mock("@clerk/react", () => ({
  useClerk: () => ({ signOut: vi.fn() }),
}));

vi.mock("../components/dashboard/NotificationCenter.js", () => ({
  NotificationCenter: () => null,
}));
// The shell reads the unread count for the nav chip; this suite does not
// exercise notifications, so the edge is stubbed like the rest of them.
vi.mock("../api/notifications.js", () => ({
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
}));

const {
  mockCreateEventArchitectRun,
  mockGetEventArchitectRun,
  mockSelectEventArchitectCandidate,
  mockGetEventArchitectOpsReview,
  mockCreateEventArchitectOpsReview,
  mockGetEventBriefReaderStatus,
  mockReadEventBrief,
  mockGetVenue,
  mockListVenues,
} = vi.hoisted(() => ({
  mockCreateEventArchitectRun: vi.fn(),
  mockGetEventArchitectRun: vi.fn(),
  mockSelectEventArchitectCandidate: vi.fn(),
  mockGetEventArchitectOpsReview: vi.fn(),
  mockCreateEventArchitectOpsReview: vi.fn(),
  mockGetEventBriefReaderStatus: vi.fn(),
  mockReadEventBrief: vi.fn(),
  mockGetVenue: vi.fn(),
  mockListVenues: vi.fn(),
}));

vi.mock("../api/event-architect.js", () => ({
  createEventArchitectRun: mockCreateEventArchitectRun,
  getEventArchitectRun: mockGetEventArchitectRun,
  selectEventArchitectCandidate: mockSelectEventArchitectCandidate,
  getEventArchitectOpsReview: mockGetEventArchitectOpsReview,
  createEventArchitectOpsReview: mockCreateEventArchitectOpsReview,
  getEventBriefReaderStatus: mockGetEventBriefReaderStatus,
  readEventBrief: mockReadEventBrief,
}));

const BRIEFS_OFF: AIAssistantStatus = {
  configured: false, provider: null, model: null, disabledReason: "AI drafts are disabled until provider environment is configured.",
};

vi.mock("../api/spaces.js", () => ({
  getVenue: mockGetVenue,
  listVenues: mockListVenues,
}));

const VENUE_ID = "22222222-2222-4222-8222-222222222222";
const SPACE_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";
const TABLE_ID = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const CHAIR_ID = "4dfcae64-b6e3-54f8-817f-af041edab935";
const CREATED_AT = "2026-07-10T09:10:00.000Z";
const FLOOR_PLAN = [
  { x: 0, y: 0 },
  { x: 21, y: 0 },
  { x: 21, y: 10.5 },
  { x: 0, y: 10.5 },
];

const VENUE = {
  id: VENUE_ID,
  name: "Trades Hall",
  slug: "trades-hall",
  address: "85 Glassford Street, Glasgow",
  logoUrl: null,
  brandColour: null,
  spaces: [{
    id: SPACE_ID,
    venueId: VENUE_ID,
    name: "Grand Hall",
    slug: "grand-hall",
    widthM: "21.00",
    lengthM: "10.50",
    heightM: "7.00",
    floorPlanOutline: FLOOR_PLAN,
  }],
};

const BASE_REQUEST: EventArchitectRequest = {
  configurationId: "11111111-1111-4111-8111-111111111111",
  createdBy: USER_ID,
  configurationUpdatedAt: "2026-07-10T09:00:00.000Z",
  snapshotCreatedAt: "2026-07-10T09:05:00.000Z",
  brief: {
    eventName: "Founders Dinner",
    eventType: "dinner",
    guestCount: 30,
    layoutStyle: "dinner-rounds",
    budgetLimitMinor: 200_000,
    preferredDate: "2026-10-20",
    startTime: "18:00",
    endTime: "23:00",
    serviceModel: "plated",
    accessibilityRequirements: ["step_free_route"],
    planningPrompt: null,
  },
  room: {
    venueId: VENUE_ID,
    venueSlug: "trades-hall",
    spaceId: SPACE_ID,
    spaceSlug: "grand-hall",
    spaceName: "Grand Hall",
    floorPlanOutline: FLOOR_PLAN,
    floorPlanOutlineDigest: null,
    spaceDimensions: { width: 21, length: 10.5, height: 7 },
    roomGeometrySource: "space_floor_plan_outline",
    runtimeVenueManifestDigest: null,
    runtimePackageId: null,
  },
  policyBundle: {
    policyBundleId: "trades-hall-planning-draft-v0",
    policyBundleDigest: null,
    policyBundleVersion: "0.0.0",
    effectiveFrom: null,
    effectiveTo: null,
    jurisdiction: "Scotland planning evidence draft",
    venueRuleSet: "trades-hall-draft",
    humanReviewRequiredFor: ["egress_planning", "accessibility_planning"],
  },
  tolerancePolicy: {
    positionPrecisionM: 0.001,
    rotationPrecisionRad: 0.00001,
    scalePrecision: 0.001,
    floorContainmentToleranceM: 0.01,
    clearanceToleranceM: 0.01,
    currencyPrecisionMinorUnit: 1,
  },
  validatorPolicy: {
    minPrimaryFurnitureClearanceM: 0.6,
    clearanceWarningMarginM: 0.1,
  },
  pricingCatalogue: {
    priceBookRef: "trades-hall-price-book:v1",
    priceBookDigest: null,
    currency: "GBP",
    roomHireMinor: 100_000,
    perGuestMinor: 1_000,
    perAssetMinor: {
      [TABLE_ID]: 1_000,
      [CHAIR_ID]: 100,
    },
  },
};

function persistedRun(request: EventArchitectRequest = BASE_REQUEST): PersistedEventArchitectRun {
  return {
    run: runEventArchitect(request),
    createdBy: USER_ID,
    createdAt: CREATED_AT,
    selectedCandidateId: null,
    selectedConfigurationId: null,
    selectedSnapshotDigest: null,
    selectedProofDigest: null,
  };
}

/** The browser around the page: the address it shows, its Back and Forward buttons, and a way off the page. */
function Browser(): ReactElement {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <div>
      <p data-testid="address">{pathname}</p>
      <button type="button" onClick={() => { void navigate(-1); }}>Back</button>
      <button type="button" onClick={() => { void navigate(1); }}>Forward</button>
      <button type="button" onClick={() => { void navigate("/elsewhere"); }}>Leave</button>
    </div>
  );
}

/** Opens the last of `entries`, with the ones before it behind Back. */
function renderPage(...entries: readonly string[]): void {
  render(
    <MemoryRouter initialEntries={entries.length === 0 ? ["/event-architect"] : [...entries]}>
      <Browser />
      <Routes>
        <Route path="/event-architect" element={<EventArchitectPage />} />
        <Route path="/event-architect/runs/:runId" element={<EventArchitectPage />} />
        <Route path="/plan/:configurationId" element={<div>Planner route</div>} />
        <Route path="/elsewhere" element={<div>Another page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function completeRequiredBrief(): Promise<void> {
  await screen.findByLabelText("Event name");
  fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Founders Dinner" } });
}

beforeEach(() => {
  mockCreateEventArchitectRun.mockReset();
  mockGetEventArchitectRun.mockReset();
  mockSelectEventArchitectCandidate.mockReset();
  mockGetEventArchitectOpsReview.mockReset();
  mockCreateEventArchitectOpsReview.mockReset();
  mockGetEventArchitectOpsReview.mockImplementation((candidateId: string) => Promise.resolve({
    candidateId,
    status: "open",
    blockingForOpsCompilation: true,
    requiredData: ["surveyed_door_positions", "reviewed_route_model", "venue_operations_signoff"],
    activeArtifact: null,
    history: [],
  }));
  mockGetVenue.mockReset();
  mockListVenues.mockReset();
  mockGetVenue.mockResolvedValue(VENUE);
  mockListVenues.mockResolvedValue([VENUE]);
  // The server reads no briefs unless a test says so: the page as before.
  resetEventBriefReaderAvailability();
  mockGetEventBriefReaderStatus.mockReset();
  mockGetEventBriefReaderStatus.mockResolvedValue(BRIEFS_OFF);
  mockReadEventBrief.mockReset();
  useAuthStore.getState().setUser({
    id: USER_ID,
    email: "planner@trades-hall.test",
    role: "owner",
    platformRole: "none",
    venueId: VENUE_ID,
    name: "Venue Planner",
  });
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().logout();
  vi.restoreAllMocks();
});

const UNREACHABLE = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");

/** Three comparisons of one event: for 30 guests, for 40 and for 50. */
function comparisons(): Readonly<Record<"a" | "b" | "c", PersistedEventArchitectRun>> {
  const forGuests = (guestCount: number, configurationId: string): PersistedEventArchitectRun =>
    persistedRun({ ...BASE_REQUEST, configurationId, brief: { ...BASE_REQUEST.brief, guestCount } });
  const a = persistedRun();
  const b = forGuests(40, "11111111-1111-4111-8111-111111111112");
  const c = forGuests(50, "11111111-1111-4111-8111-111111111113");
  // Told apart by the eight characters the page shows, and so by the whole id.
  expect(new Set([a, b, c].map(runLine)).size).toBe(3);
  return { a, b, c };
}

function runLine(comparison: PersistedEventArchitectRun): string {
  return `Run ${comparison.run.runId.slice(0, 8)}`;
}

function addressOf(comparison: PersistedEventArchitectRun): string {
  return `/event-architect/runs/${comparison.run.runId}`;
}

function expectAddress(address: string): void {
  expect(screen.getByTestId("address").textContent).toBe(address);
}

/** The address after an answer has moved it: the router draws the step a moment after the comparison. */
async function findAddress(address: string): Promise<void> {
  await waitFor(() => { expectAddress(address); });
}

function press(name: string): void {
  fireEvent.click(screen.getByRole("button", { name }));
}

/** An answer that comes when the test says so. */
function held<T>(): { readonly promise: Promise<T>; readonly land: (value: T) => Promise<void>; readonly fail: (cause: Error) => Promise<void> } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (cause: Error) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return {
    promise,
    land: (value) => act(async () => { resolve(value); await Promise.resolve(); }),
    fail: (cause) => act(async () => { reject(cause); await Promise.resolve(); }),
  };
}

async function generateFor(guests: string): Promise<void> {
  await completeRequiredBrief();
  fireEvent.change(screen.getByLabelText("Guests"), { target: { value: guests } });
  press("Generate three options");
}

describe("the number of guests asked for", () => {
  function submitGuests(guests: string): void {
    const field = screen.getByLabelText<HTMLInputElement>("Guests");
    fireEvent.change(field, { target: { value: guests } });
    expect(field.value).toBe(guests);
    if (field.form === null) throw new Error("Event Architect form missing");
    fireEvent.submit(field.form);
  }

  it("plans for 100 guests when the field holds 1e2", async () => {
    mockCreateEventArchitectRun
      .mockRejectedValueOnce(new Error("temporary"))
      .mockResolvedValue(persistedRun());
    renderPage();
    await completeRequiredBrief();
    submitGuests("100");
    expect(await screen.findByText("Comparison unavailable")).toBeTruthy();
    submitGuests("1e2");
    expect(await screen.findByRole("heading", { name: "Three layout options" })).toBeTruthy();

    const [plain, written] = mockCreateEventArchitectRun.mock.calls.map(([input]) => CreateEventArchitectRunInputSchema.parse(input));
    expect(written?.brief.guestCount).toBe(100);
    // The same description, so the same request.
    expect(written?.idempotencyKey).toBe(plain?.idempotencyKey);
  });

  it("plans for 300 guests, the most it takes", async () => {
    mockCreateEventArchitectRun.mockResolvedValue(persistedRun());
    renderPage();
    await completeRequiredBrief();
    submitGuests("300");
    expect(await screen.findByRole("heading", { name: "Three layout options" })).toBeTruthy();
    expect(CreateEventArchitectRunInputSchema.parse(mockCreateEventArchitectRun.mock.calls[0]?.[0]).brief.guestCount).toBe(300);
  });

  it.each(["1.5", "0", "301", ""])("sends nothing for a guest count that is no whole number from 1 to 300: %j", async (guests) => {
    mockCreateEventArchitectRun.mockResolvedValue(persistedRun());
    renderPage();
    await completeRequiredBrief();
    submitGuests(guests);
    await act(async () => { await Promise.resolve(); });
    expect(mockCreateEventArchitectRun).not.toHaveBeenCalled();
  });
});

describe("a comparison's own address", () => {
  it("gives a comparison just generated its own address, and a reload there shows it again", async () => {
    const { a } = comparisons();
    mockCreateEventArchitectRun.mockResolvedValue(a);
    renderPage();
    await generateFor("30");
    expect(await screen.findByText(runLine(a))).toBeTruthy();
    await findAddress(addressOf(a));
    // It is on the screen already, so it is not read as well.
    expect(mockGetEventArchitectRun).not.toHaveBeenCalled();

    cleanup();
    mockGetEventArchitectRun.mockResolvedValueOnce(a);
    renderPage(addressOf(a));
    expect(await screen.findByText(runLine(a))).toBeTruthy();
  });

  it("moves from one comparison's address to the next one's, and Back opens the first again", async () => {
    const { a, b } = comparisons();
    mockGetEventArchitectRun.mockResolvedValueOnce(a);
    mockCreateEventArchitectRun.mockResolvedValue(b);
    renderPage(addressOf(a));
    await screen.findByText(runLine(a));
    await generateFor("40");
    expect(await screen.findByText(runLine(b))).toBeTruthy();
    await findAddress(addressOf(b));
    expect(mockGetEventArchitectRun).toHaveBeenCalledTimes(1);

    mockGetEventArchitectRun.mockResolvedValueOnce(a);
    press("Back");
    expect(await screen.findByText(runLine(a))).toBeTruthy();
    expectAddress(addressOf(a));
    expect(screen.queryByText(runLine(b))).toBeNull();
    expect(mockGetEventArchitectRun).toHaveBeenCalledTimes(2);
    expect(mockGetEventArchitectRun).toHaveBeenLastCalledWith(a.run.runId, expect.any(AbortSignal));
  });

  it("leaves no empty page behind a comparison made from the bare address", async () => {
    const { a } = comparisons();
    mockCreateEventArchitectRun.mockResolvedValue(a);
    renderPage("/elsewhere", "/event-architect");
    await generateFor("30");
    await screen.findByText(runLine(a));
    await findAddress(addressOf(a));
    press("Back");
    expectAddress("/elsewhere");
  });

  it("keeps a comparison just generated when the reading of the one before it answers late", async () => {
    const { a, b } = comparisons();
    const reading = held<PersistedEventArchitectRun>();
    mockGetEventArchitectRun.mockReturnValueOnce(reading.promise);
    mockCreateEventArchitectRun.mockResolvedValue(b);
    renderPage(addressOf(a));
    await generateFor("40");
    await findAddress(addressOf(b));
    await reading.land(a);
    expect(screen.getByText(runLine(b))).toBeTruthy();
    expect(screen.queryByText(runLine(a))).toBeNull();
    expectAddress(addressOf(b));
  });

  it("says nothing of the reading of the one before it when a comparison just generated stops it", async () => {
    const { a, b } = comparisons();
    mockGetEventArchitectRun.mockImplementationOnce((_runId: string, signal: AbortSignal) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => { reject(UNREACHABLE); });
    }));
    mockCreateEventArchitectRun.mockResolvedValue(b);
    renderPage(addressOf(a));
    await generateFor("40");
    // By then the stopped reading has had its say.
    await findAddress(addressOf(b));
    expect(await screen.findByText(runLine(b))).toBeTruthy();
    expect(screen.queryByText("Comparison unavailable")).toBeNull();
  });

  it("stays at the address when the same comparison comes back, and stops the reading of it", async () => {
    const { a } = comparisons();
    const reading = held<PersistedEventArchitectRun>();
    mockGetEventArchitectRun.mockReturnValueOnce(reading.promise);
    mockCreateEventArchitectRun.mockResolvedValue(a);
    renderPage("/elsewhere", addressOf(a));
    await generateFor("30");
    await screen.findByText(runLine(a));
    await reading.fail(UNREACHABLE);
    expect(screen.getByText(runLine(a))).toBeTruthy();
    expect(screen.queryByText("Comparison unavailable")).toBeNull();
    expectAddress(addressOf(a));
    // One entry in the history, not the same one twice.
    press("Back");
    expectAddress("/elsewhere");
  });

  it("does not bring somebody back who left while the comparison was being generated", async () => {
    const { a } = comparisons();
    const generating = held<PersistedEventArchitectRun>();
    mockCreateEventArchitectRun.mockReturnValue(generating.promise);
    renderPage();
    await generateFor("30");
    press("Leave");
    expectAddress("/elsewhere");
    await generating.land(a);
    expectAddress("/elsewhere");
    expect(screen.getByText("Another page")).toBeTruthy();
  });

  /** The page in a real browser history, with a page to leave for that is still being fetched. */
  function renderInHistory(address: string): { readonly fetched: () => Promise<void> } {
    const nextPage = held<{ readonly default: () => ReactElement }>();
    const NextPage = lazy(() => nextPage.promise);
    window.history.replaceState(null, "", address);
    render(
      <BrowserRouter>
        <Browser />
        <Suspense fallback={<div>Opening…</div>}>
          <Routes>
            <Route path="/event-architect" element={<EventArchitectPage />} />
            <Route path="/event-architect/runs/:runId" element={<EventArchitectPage />} />
            <Route path="/elsewhere" element={<NextPage />} />
          </Routes>
        </Suspense>
      </BrowserRouter>,
    );
    return { fetched: () => nextPage.land({ default: () => <div>Another page</div> }) };
  }

  it("gives each comparison its address in a browser's own history, and Back opens the one before", async () => {
    const { a, b } = comparisons();
    mockCreateEventArchitectRun.mockResolvedValueOnce(a).mockResolvedValueOnce(b);
    mockGetEventArchitectRun.mockResolvedValue(a);
    renderInHistory("/event-architect");
    await generateFor("30");
    await waitFor(() => { expect(window.location.pathname).toBe(addressOf(a)); });
    await generateFor("40");
    expect(await screen.findByText(runLine(b))).toBeTruthy();
    await waitFor(() => { expect(window.location.pathname).toBe(addressOf(b)); });
    press("Back");
    await waitFor(() => { expect(window.location.pathname).toBe(addressOf(a)); });
    expect(await screen.findByText(runLine(a))).toBeTruthy();
    expect(screen.queryByText(runLine(b))).toBeNull();
  });

  it("does not bring somebody back while the page they went to is still being fetched", async () => {
    const { a } = comparisons();
    const generating = held<PersistedEventArchitectRun>();
    mockCreateEventArchitectRun.mockReturnValue(generating.promise);
    const { fetched } = renderInHistory("/event-architect");
    await generateFor("30");
    press("Leave");
    // The bar has moved, and this page stands until the next one is there.
    expect(window.location.pathname).toBe("/elsewhere");
    expect(screen.getByLabelText("Guests")).toBeTruthy();
    await generating.land(a);
    expect(window.location.pathname).toBe("/elsewhere");
    // Nothing stands here that this address does not have, and nothing says it is still being made.
    expect(screen.queryByText(runLine(a))).toBeNull();
    expect(screen.queryByText("Checking three layouts…")).toBeNull();
    await fetched();
    expect(await screen.findByText("Another page")).toBeTruthy();
    expect(window.location.pathname).toBe("/elsewhere");
  });

  it("keeps the comparison before it under its own address for somebody who turns round while leaving", async () => {
    const { a, b } = comparisons();
    const generating = held<PersistedEventArchitectRun>();
    mockGetEventArchitectRun.mockResolvedValueOnce(a);
    mockCreateEventArchitectRun.mockReturnValue(generating.promise);
    renderInHistory(addressOf(a));
    await screen.findByText(runLine(a));
    await generateFor("40");
    press("Leave");
    expect(window.location.pathname).toBe("/elsewhere");
    await generating.land(b);
    press("Back");
    await waitFor(() => { expect(window.location.pathname).toBe(addressOf(a)); });
    expect(screen.getByText(runLine(a))).toBeTruthy();
    expect(screen.queryByText(runLine(b))).toBeNull();
    // The same description again brings the comparison, and its address with it.
    press("Generate three options");
    expect(await screen.findByText(runLine(b))).toBeTruthy();
    await waitFor(() => { expect(window.location.pathname).toBe(addressOf(b)); });
    const [first, second] = mockCreateEventArchitectRun.mock.calls.map(([input]) => CreateEventArchitectRunInputSchema.parse(input).idempotencyKey);
    expect(second).toBe(first);
  });

  it("leaves the address and the comparison before it as they were when generating fails", async () => {
    const { a } = comparisons();
    mockGetEventArchitectRun.mockResolvedValueOnce(a);
    mockCreateEventArchitectRun.mockRejectedValue(UNREACHABLE);
    renderPage(addressOf(a));
    await screen.findByText(runLine(a));
    await generateFor("40");
    expect(await screen.findByText("The comparison could not be generated. Your inputs are still here; try again.")).toBeTruthy();
    expectAddress(addressOf(a));
    press("Return to the brief");
    expect(screen.getByText(runLine(a))).toBeTruthy();
    expect(screen.getByLabelText("Guests")).toHaveProperty("value", "40");
  });

  it("clears the comparison and keeps the form when Back leads to the bare page", async () => {
    const { a } = comparisons();
    mockGetEventArchitectRun.mockResolvedValueOnce(a);
    renderPage("/event-architect", addressOf(a));
    expect(await screen.findByRole("heading", { name: "Three layout options" })).toBeTruthy();
    fireEvent.change(await screen.findByLabelText("Event name"), { target: { value: "Harvest supper" } });
    press("Back");
    expectAddress("/event-architect");
    expect(screen.queryByRole("heading", { name: "Three layout options" })).toBeNull();
    expect(screen.queryByText("Checking three layouts…")).toBeNull();
    expect(screen.getByLabelText("Event name")).toHaveProperty("value", "Harvest supper");
  });

  it("reads a comparison again when Forward leads to it from the bare page", async () => {
    const { a } = comparisons();
    mockGetEventArchitectRun.mockResolvedValue(a);
    renderPage("/event-architect", addressOf(a));
    await screen.findByText(runLine(a));
    press("Back");
    expect(screen.queryByText(runLine(a))).toBeNull();
    press("Forward");
    expectAddress(addressOf(a));
    expect(await screen.findByText(runLine(a))).toBeTruthy();
  });

  it("does not say on the bare page that a comparison made earlier is still being made", async () => {
    const { a, b } = comparisons();
    mockGetEventArchitectRun.mockResolvedValue(a);
    mockCreateEventArchitectRun.mockResolvedValue(b);
    renderPage("/event-architect", addressOf(a));
    await screen.findByText(runLine(a));
    await generateFor("40");
    await findAddress(addressOf(b));
    press("Back");
    await screen.findByText(runLine(a));
    press("Back");
    expectAddress("/event-architect");
    expect(screen.queryByText("Checking three layouts…")).toBeNull();
  });

  it("leaves a reading that failed at its own address when Back leads to the bare page", async () => {
    const { a } = comparisons();
    mockGetEventArchitectRun.mockRejectedValueOnce(UNREACHABLE);
    renderPage("/event-architect", addressOf(a));
    expect(await screen.findByText("Comparison unavailable")).toBeTruthy();
    press("Back");
    expectAddress("/event-architect");
    expect(screen.queryByText("Comparison unavailable")).toBeNull();
  });

  it("goes on generating when Back leads to the bare page, and puts the comparison in that page's place", async () => {
    const { a, b } = comparisons();
    const generating = held<PersistedEventArchitectRun>();
    mockGetEventArchitectRun.mockResolvedValueOnce(a);
    mockCreateEventArchitectRun.mockReturnValue(generating.promise);
    renderPage("/elsewhere", "/event-architect", addressOf(a));
    await screen.findByText(runLine(a));
    await generateFor("40");
    press("Back");
    expectAddress("/event-architect");
    expect(screen.getByText("Checking three layouts…")).toBeTruthy();
    await generating.land(b);
    expect(screen.getByText(runLine(b))).toBeTruthy();
    expectAddress(addressOf(b));
    press("Back");
    expectAddress("/elsewhere");
  });

  it("shows no other comparison's options under an address that could not be read", async () => {
    const { a, c } = comparisons();
    mockGetEventArchitectRun.mockResolvedValueOnce(a).mockRejectedValueOnce(UNREACHABLE);
    renderPage(addressOf(c), addressOf(a));
    await screen.findByText(runLine(a));
    press("Back");
    expectAddress(addressOf(c));
    expect(await screen.findByText("This Event Architect run could not be loaded. Check the link or create a new comparison.")).toBeTruthy();
    press("Return to the brief");
    expect(screen.queryByText("Comparison unavailable")).toBeNull();
    expect(screen.queryByText(runLine(a))).toBeNull();
    expect(screen.queryByRole("heading", { name: "Three layout options" })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// A choice and its comparison (T-1041): an answer to a choice is told where
// the choice was made, whatever comparison stands on the page when it comes.
// ---------------------------------------------------------------------------

describe("a choice stays with its own comparison", () => {
  const CHOICE_FAILED = "That option could not be saved. No selection was changed; try again.";
  const TAKEN = "A layout of this comparison has already been chosen. Reload the page to see which.";
  const FAILED_IN_DOUBT = "That option could not be saved. An earlier choice here got no answer and may have been saved. Reload the page to see.";
  const CHOSEN_FIRST = "Another layout of this comparison was chosen first, and that choice is final. It is marked below; yours was not used.";
  const NO_ANSWER = "No answer came, so this page cannot tell whether the layout was chosen. Choose it again: the same choice is saved only once.";
  /** The API's answer when another layout of the set has been chosen. */
  const SELECTION_CONFLICT = new ApiError(409, "A different candidate has already been selected for this run", "CANDIDATE_SELECTION_CONFLICT");
  const TOO_MANY = new ApiError(429, "Too many requests", "RATE_LIMITED");
  type Candidate = PersistedEventArchitectRun["run"]["candidates"][number];
  type Strategy = Candidate["strategy"];

  function candidateIn(comparison: PersistedEventArchitectRun, strategy: Strategy): Candidate {
    const candidate = comparison.run.candidates.find((one) => one.strategy === strategy);
    if (candidate === undefined) throw new Error(`${strategy} candidate missing`);
    return candidate;
  }

  function choiceIn(comparison: PersistedEventArchitectRun, strategy: Strategy = "balanced"): EventArchitectCandidateSelection {
    const candidate = candidateIn(comparison, strategy);
    return {
      runId: comparison.run.runId,
      candidateId: candidate.candidateId,
      configurationId: candidate.snapshot.configurationId,
      snapshotDigest: candidate.snapshotDigest,
      proofDigest: candidate.validation.proofDigest,
      plannerPath: `/plan/${candidate.snapshot.configurationId}`,
      selectedAt: "2026-07-10T09:12:00.000Z",
    };
  }

  /** The comparison as the server reads it once one of its layouts is chosen. */
  function chosen(comparison: PersistedEventArchitectRun, strategy: Strategy = "balanced"): PersistedEventArchitectRun {
    const choice = choiceIn(comparison, strategy);
    return {
      ...comparison,
      selectedCandidateId: choice.candidateId,
      selectedConfigurationId: choice.configurationId,
      selectedSnapshotDigest: choice.snapshotDigest,
      selectedProofDigest: choice.proofDigest,
    };
  }

  function expectSelectButtons(state: "enabled" | "disabled"): void {
    const buttons = screen.getAllByRole<HTMLButtonElement>("button", { name: /^Select (?:Comfort first|Balanced|Capacity first)$/u });
    expect(buttons.map((button) => button.disabled)).toEqual(Array.from({ length: 3 }, () => state === "disabled"));
  }

  function plannerLink(): string | null {
    return screen.queryByRole("link", { name: /Open in planner/u })?.getAttribute("href") ?? null;
  }

  /** What the page says of a choice that is not saved, or null. */
  function choiceAlert(): string | null {
    return screen.queryByRole("alert")?.textContent?.trim() ?? null;
  }

  /** Comparison A opened at its address, and "Select Balanced" pressed in it. */
  async function chooseAt(a: PersistedEventArchitectRun): Promise<ReturnType<typeof held<EventArchitectCandidateSelection>>> {
    const answer = held<EventArchitectCandidateSelection>();
    mockGetEventArchitectRun.mockResolvedValueOnce(a);
    mockSelectEventArchitectCandidate.mockReturnValueOnce(answer.promise);
    renderPage(addressOf(a));
    await screen.findByText(runLine(a));
    press("Select Balanced");
    expect(screen.getByText("Saving exact snapshot")).toBeTruthy();
    return answer;
  }

  /** "Comfort first" stands as every chosen layout does: its card marked, the other two locked, the planner and the sign-off its own. */
  async function expectComfortFirstChosen(comparison: PersistedEventArchitectRun): Promise<void> {
    const choice = choiceIn(comparison, "comfort_first");
    await waitFor(() => { expect(plannerLink()).toBe(choice.plannerPath); });
    expect(screen.getByRole("button", { name: "Comfort first selected" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Select Balanced" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Select Capacity first" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("heading", { name: "Ops review evidence" })).toBeTruthy();
    await waitFor(() => { expect(mockGetEventArchitectOpsReview).toHaveBeenCalledWith(choice.candidateId, expect.any(AbortSignal)); });
  }

  /** Comparison A opened at its address, "Select Balanced" pressed in it, and comparison B generated before the answer. */
  async function chooseInTheFirstThenGenerate(a: PersistedEventArchitectRun, b: PersistedEventArchitectRun): Promise<ReturnType<typeof held<EventArchitectCandidateSelection>>> {
    const answer = held<EventArchitectCandidateSelection>();
    mockGetEventArchitectRun.mockResolvedValueOnce(a);
    mockSelectEventArchitectCandidate.mockReturnValueOnce(answer.promise);
    mockCreateEventArchitectRun.mockResolvedValue(b);
    renderPage(addressOf(a));
    await screen.findByText(runLine(a));
    press("Select Balanced");
    expect(screen.getByText("Saving exact snapshot")).toBeTruthy();
    await generateFor("40");
    await screen.findByText(runLine(b));
    await findAddress(addressOf(b));
    return answer;
  }

  it("does not lock a new comparison with the choice made in the one before it", async () => {
    const { a, b } = comparisons();
    const answer = await chooseInTheFirstThenGenerate(a, b);
    expectSelectButtons("enabled");
    await answer.land(choiceIn(a));
    expect(plannerLink()).toBeNull();
    expect(screen.getByText(/That choice is final for this set/u)).toBeTruthy();
    expectSelectButtons("enabled");

    const own = choiceIn(b);
    expect(own.candidateId).not.toBe(choiceIn(a).candidateId);
    expect(own.plannerPath).not.toBe(choiceIn(a).plannerPath);
    mockSelectEventArchitectCandidate.mockResolvedValueOnce(own);
    press("Select Balanced");
    await waitFor(() => { expect(plannerLink()).toBe(own.plannerPath); });
    expect(mockSelectEventArchitectCandidate).toHaveBeenCalledTimes(2);
    expect(mockSelectEventArchitectCandidate).toHaveBeenLastCalledWith(own.candidateId, expect.objectContaining({ expectedRequestDigest: b.run.requestDigest }));
  });

  it("does not say on a new comparison that a choice in the one before it failed", async () => {
    const { a, b } = comparisons();
    const answer = await chooseInTheFirstThenGenerate(a, b);
    await answer.fail(new ApiError(409, "The Event Architect run changed before candidate selection", "REQUEST_DIGEST_CONFLICT"));
    expect(screen.getByText(runLine(b))).toBeTruthy();
    expect(screen.queryByText(CHOICE_FAILED)).toBeNull();
    expectSelectButtons("enabled");
  });

  it("keeps a choice being saved marked when an earlier comparison's choice answers first", async () => {
    const { a, b } = comparisons();
    const first = await chooseInTheFirstThenGenerate(a, b);
    const second = held<EventArchitectCandidateSelection>();
    mockSelectEventArchitectCandidate.mockReturnValueOnce(second.promise);
    press("Select Balanced");
    expect(screen.getByText("Saving exact snapshot")).toBeTruthy();
    await first.land(choiceIn(a));
    expect(screen.getByText("Saving exact snapshot")).toBeTruthy();
    expectSelectButtons("disabled");
    expect(plannerLink()).toBeNull();
    await second.land(choiceIn(b));
    expect(plannerLink()).toBe(choiceIn(b).plannerPath);
    expect(screen.queryByText("Saving exact snapshot")).toBeNull();
  });

  it("shows a choice that landed meanwhile when its comparison is opened again", async () => {
    const { a, b } = comparisons();
    const answer = await chooseInTheFirstThenGenerate(a, b);
    await answer.land(choiceIn(a));
    // Read before the choice was kept, so it names none.
    mockGetEventArchitectRun.mockResolvedValueOnce(a);
    press("Back");
    await screen.findByText(runLine(a));
    expect(plannerLink()).toBe(choiceIn(a).plannerPath);
    expect(screen.getByRole("button", { name: "Balanced selected" })).toHaveProperty("disabled", true);
  });

  it("goes on showing a choice being saved when its comparison is opened again before the answer", async () => {
    const { a, b } = comparisons();
    const answer = await chooseInTheFirstThenGenerate(a, b);
    mockGetEventArchitectRun.mockResolvedValueOnce(a);
    press("Back");
    await screen.findByText(runLine(a));
    expect(screen.getByText("Saving exact snapshot")).toBeTruthy();
    expectSelectButtons("disabled");
    await answer.land(choiceIn(a));
    expect(plannerLink()).toBe(choiceIn(a).plannerPath);
  });

  it("offers the choice again, as the same request, when its comparison is opened after the choice failed", async () => {
    const { a, b } = comparisons();
    const answer = await chooseInTheFirstThenGenerate(a, b);
    // Every reading of A from here on, after a lost answer and at its address, names no choice.
    mockGetEventArchitectRun.mockResolvedValue(a);
    await answer.fail(UNREACHABLE);
    press("Back");
    await screen.findByText(runLine(a));
    expect(choiceAlert()).toBeNull();
    mockSelectEventArchitectCandidate.mockRejectedValueOnce(UNREACHABLE);
    press("Select Balanced");
    expect(await screen.findByText(NO_ANSWER)).toBeTruthy();
    expect(mockSelectEventArchitectCandidate.mock.calls[1]).toEqual(mockSelectEventArchitectCandidate.mock.calls[0]);
    // Generate takes the words away, as it always did.
    mockCreateEventArchitectRun.mockRejectedValueOnce(UNREACHABLE);
    press("Generate three options");
    await screen.findByText("Comparison unavailable");
    press("Return to the brief");
    expect(screen.getByText(runLine(a))).toBeTruthy();
    expect(choiceAlert()).toBeNull();
  });

  it("does not say a choice failed when the comparison read again has it", async () => {
    const { a, b } = comparisons();
    mockCreateEventArchitectRun.mockResolvedValueOnce(a).mockResolvedValueOnce(b);
    mockSelectEventArchitectCandidate.mockRejectedValueOnce(UNREACHABLE);
    // The connection is still down when the page looks up what was chosen.
    mockGetEventArchitectRun.mockRejectedValueOnce(UNREACHABLE);
    renderPage(addressOf(a), "/event-architect");
    await generateFor("30");
    await screen.findByText(runLine(a));
    press("Select Balanced");
    await screen.findByText(NO_ANSWER);
    await generateFor("40");
    await screen.findByText(runLine(b));
    await waitFor(() => { expect(screen.getByTestId("address").textContent).not.toBe(addressOf(a)); });
    // The answer was lost on its way back: the server has the choice.
    mockGetEventArchitectRun.mockResolvedValueOnce(chosen(a));
    press("Back");
    await screen.findByText(runLine(a));
    expect(plannerLink()).toBe(choiceIn(a).plannerPath);
    expect(choiceAlert()).toBeNull();
  });

  it.each([
    ["is lost", () => UNREACHABLE],
    ["is a refusal", () => TOO_MANY],
  ])("does not say a choice failed when its answer %s after the comparison read again has one", async (_became, failure) => {
    const { a, b } = comparisons();
    const answer = await chooseInTheFirstThenGenerate(a, b);
    mockGetEventArchitectRun.mockResolvedValueOnce(chosen(a));
    press("Back");
    await screen.findByText(runLine(a));
    // It is chosen, so it is not said to be on its way as well.
    expect(screen.queryByText("Saving exact snapshot")).toBeNull();
    expect(screen.getByRole("button", { name: "Balanced selected" })).toHaveProperty("disabled", true);
    mockGetEventArchitectRun.mockResolvedValue(chosen(a));
    await answer.fail(failure());
    expect(plannerLink()).toBe(choiceIn(a).plannerPath);
    expect(choiceAlert()).toBeNull();
  });

  it("shows the layout as chosen when somebody else had just chosen the same one", async () => {
    const { a } = comparisons();
    const answer = await chooseAt(a);
    mockGetEventArchitectRun.mockResolvedValueOnce(chosen(a));
    await answer.fail(SELECTION_CONFLICT);
    await waitFor(() => { expect(plannerLink()).toBe(choiceIn(a).plannerPath); });
    expect(choiceAlert()).toBeNull();
    expect(screen.getByRole("button", { name: "Balanced selected" })).toHaveProperty("disabled", true);
  });

  it("shows the layout a colleague chose first, and does not ask to try again", async () => {
    const { a } = comparisons();
    const answer = await chooseAt(a);
    mockGetEventArchitectRun.mockResolvedValueOnce(chosen(a, "comfort_first"));
    await answer.fail(SELECTION_CONFLICT);
    await expectComfortFirstChosen(a);
    expect(choiceAlert()).toBe(CHOSEN_FIRST);
    expect(screen.queryByText(CHOICE_FAILED)).toBeNull();
    expect(mockGetEventArchitectRun).toHaveBeenCalledTimes(2);
    expect(mockGetEventArchitectRun.mock.calls[1]?.[0]).toBe(a.run.runId);
  });

  it("says that a layout was chosen already when it cannot read which", async () => {
    const { a } = comparisons();
    const answer = await chooseAt(a);
    const reading = held<PersistedEventArchitectRun>();
    mockGetEventArchitectRun.mockReturnValueOnce(reading.promise);
    await answer.fail(SELECTION_CONFLICT);
    await waitFor(() => { expect(choiceAlert()).toBe(TAKEN); });
    expectSelectButtons("enabled");
    await waitFor(() => { expect(mockGetEventArchitectRun).toHaveBeenCalledTimes(2); });
    await reading.fail(UNREACHABLE);
    expect(choiceAlert()).toBe(TAKEN);
    expectSelectButtons("enabled");
    expect(plannerLink()).toBeNull();
  });

  it("asks to try again when the comparison changed, and reads nothing again", async () => {
    const { a } = comparisons();
    const answer = await chooseAt(a);
    await answer.fail(new ApiError(409, "The Event Architect run changed before candidate selection", "REQUEST_DIGEST_CONFLICT"));
    await waitFor(() => { expect(choiceAlert()).toBe(CHOICE_FAILED); });
    expectSelectButtons("enabled");
    expect(mockGetEventArchitectRun).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["was turned away, another being chosen", SELECTION_CONFLICT],
    ["got no answer", UNREACHABLE],
  ])("says nothing on another comparison when a choice in the one before it %s", async (_became, failure) => {
    const { a, b } = comparisons();
    const answer = await chooseInTheFirstThenGenerate(a, b);
    const reading = held<PersistedEventArchitectRun>();
    mockGetEventArchitectRun.mockReturnValueOnce(reading.promise);
    await answer.fail(failure);
    await waitFor(() => { expect(mockGetEventArchitectRun.mock.calls.map(([asked]: readonly unknown[]) => asked)).toEqual([a.run.runId, a.run.runId]); });
    expect(screen.getByText(runLine(b))).toBeTruthy();
    expect(choiceAlert()).toBeNull();
    await reading.land(chosen(a, "comfort_first"));
    expect(screen.getByText(runLine(b))).toBeTruthy();
    expect(choiceAlert()).toBeNull();
    expect(plannerLink()).toBeNull();
    expectSelectButtons("enabled");

    // It is kept for the comparison it belongs to, also when that is read from before the choice.
    mockGetEventArchitectRun.mockResolvedValueOnce(a);
    press("Back");
    await screen.findByText(runLine(a));
    await expectComfortFirstChosen(a);
    expect(choiceAlert()).toBeNull();
  });

  it("says that nobody can tell when a choice's answer is lost, and offers it again as the same request", async () => {
    const { a } = comparisons();
    const answer = await chooseAt(a);
    const reading = held<PersistedEventArchitectRun>();
    mockGetEventArchitectRun.mockReturnValueOnce(reading.promise);
    await answer.fail(UNREACHABLE);
    await waitFor(() => { expect(choiceAlert()).toBe(NO_ANSWER); });
    expectSelectButtons("enabled");
    await waitFor(() => { expect(mockGetEventArchitectRun).toHaveBeenCalledTimes(2); });
    await reading.land(a);
    expect(choiceAlert()).toBe(NO_ANSWER);
    expectSelectButtons("enabled");
    expect(plannerLink()).toBeNull();

    mockSelectEventArchitectCandidate.mockResolvedValueOnce(choiceIn(a));
    press("Select Balanced");
    await waitFor(() => { expect(plannerLink()).toBe(choiceIn(a).plannerPath); });
    expect(mockSelectEventArchitectCandidate).toHaveBeenCalledTimes(2);
    expect(mockSelectEventArchitectCandidate.mock.calls[1]).toEqual(mockSelectEventArchitectCandidate.mock.calls[0]);
    expect(choiceAlert()).toBeNull();
  });

  it("shows the choice when its answer was lost but it was kept", async () => {
    const { a } = comparisons();
    const answer = await chooseAt(a);
    mockGetEventArchitectRun.mockResolvedValueOnce(chosen(a));
    await answer.fail(UNREACHABLE);
    await waitFor(() => { expect(plannerLink()).toBe(choiceIn(a).plannerPath); });
    expect(choiceAlert()).toBeNull();
    expect(screen.getByRole("button", { name: "Balanced selected" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Select Comfort first" })).toHaveProperty("disabled", true);
  });

  it("shows another layout that was chosen first when a choice's answer was lost", async () => {
    const { a } = comparisons();
    const answer = await chooseAt(a);
    mockGetEventArchitectRun.mockResolvedValueOnce(chosen(a, "comfort_first"));
    await answer.fail(UNREACHABLE);
    await expectComfortFirstChosen(a);
    expect(choiceAlert()).toBe(CHOSEN_FIRST);
  });

  it("keeps the doubt when the second press is turned away, and the third", async () => {
    const { a } = comparisons();
    const answer = await chooseAt(a);
    mockGetEventArchitectRun.mockResolvedValue(a);
    await answer.fail(UNREACHABLE);
    await waitFor(() => { expect(choiceAlert()).toBe(NO_ANSWER); });
    for (const presses of [2, 3]) {
      const again = held<EventArchitectCandidateSelection>();
      mockSelectEventArchitectCandidate.mockReturnValueOnce(again.promise);
      press("Select Balanced");
      expect(choiceAlert()).toBeNull();
      await again.fail(TOO_MANY);
      await waitFor(() => { expect(choiceAlert()).toBe(NO_ANSWER); });
      expect(mockSelectEventArchitectCandidate).toHaveBeenCalledTimes(presses);
    }
  });

  it("says that nothing changed when a first press is turned away, but not after another layout's answer was lost", async () => {
    const { a } = comparisons();
    const answer = await chooseAt(a);
    await answer.fail(TOO_MANY);
    await waitFor(() => { expect(choiceAlert()).toBe(CHOICE_FAILED); });
    expect(mockGetEventArchitectRun).toHaveBeenCalledTimes(1);

    mockGetEventArchitectRun.mockResolvedValue(a);
    mockSelectEventArchitectCandidate.mockRejectedValueOnce(UNREACHABLE).mockRejectedValueOnce(TOO_MANY);
    press("Select Balanced");
    await waitFor(() => { expect(choiceAlert()).toBe(NO_ANSWER); });
    press("Select Capacity first");
    await waitFor(() => { expect(choiceAlert()).toBe(FAILED_IN_DOUBT); });
    expectSelectButtons("enabled");
  });

  it("looks up what became of an earlier choice when the next one is turned away", async () => {
    const { a } = comparisons();
    const answer = await chooseAt(a);
    // The connection is still down when the page looks for the first time.
    mockGetEventArchitectRun.mockRejectedValueOnce(UNREACHABLE).mockResolvedValueOnce(chosen(a));
    await answer.fail(UNREACHABLE);
    await waitFor(() => { expect(choiceAlert()).toBe(NO_ANSWER); });
    mockSelectEventArchitectCandidate.mockRejectedValueOnce(TOO_MANY);
    press("Select Comfort first");
    await waitFor(() => { expect(plannerLink()).toBe(choiceIn(a).plannerPath); });
    expect(choiceAlert()).toBeNull();
    expect(screen.getByRole("button", { name: "Balanced selected" })).toHaveProperty("disabled", true);
    expect(mockGetEventArchitectRun).toHaveBeenCalledTimes(3);
  });

  it("lets the doubt go once the same choice was looked at and refused", async () => {
    const { a } = comparisons();
    const answer = await chooseAt(a);
    mockGetEventArchitectRun.mockResolvedValue(a);
    await answer.fail(UNREACHABLE);
    await waitFor(() => { expect(choiceAlert()).toBe(NO_ANSWER); });
    for (const refusal of [new ApiError(409, "The Event Architect run changed before candidate selection", "REQUEST_DIGEST_CONFLICT"), TOO_MANY]) {
      mockSelectEventArchitectCandidate.mockRejectedValueOnce(refusal);
      press("Select Balanced");
      await waitFor(() => { expect(choiceAlert()).toBe(CHOICE_FAILED); });
    }
  });

  it("does not let a late reading take a choice away", async () => {
    const { a } = comparisons();
    const answer = await chooseAt(a);
    const reading = held<PersistedEventArchitectRun>();
    mockGetEventArchitectRun.mockReturnValueOnce(reading.promise);
    await answer.fail(UNREACHABLE);
    await waitFor(() => { expect(mockGetEventArchitectRun).toHaveBeenCalledTimes(2); });
    mockSelectEventArchitectCandidate.mockResolvedValueOnce(choiceIn(a));
    press("Select Balanced");
    await waitFor(() => { expect(plannerLink()).toBe(choiceIn(a).plannerPath); });
    await reading.land(a);
    expect(plannerLink()).toBe(choiceIn(a).plannerPath);
    expect(screen.getByRole("button", { name: "Balanced selected" })).toHaveProperty("disabled", true);
    expect(choiceAlert()).toBeNull();
  });

  it.each([
    ["names no choice", (reading: ReturnType<typeof held<PersistedEventArchitectRun>>, a: PersistedEventArchitectRun) => reading.land(a)],
    ["fails", (reading: ReturnType<typeof held<PersistedEventArchitectRun>>) => reading.fail(UNREACHABLE)],
  ])("does not let a late reading that %s take a second press away", async (_became, end) => {
    const { a } = comparisons();
    const answer = await chooseAt(a);
    const reading = held<PersistedEventArchitectRun>();
    mockGetEventArchitectRun.mockReturnValueOnce(reading.promise);
    await answer.fail(UNREACHABLE);
    await waitFor(() => { expect(mockGetEventArchitectRun).toHaveBeenCalledTimes(2); });
    const again = held<EventArchitectCandidateSelection>();
    mockSelectEventArchitectCandidate.mockReturnValueOnce(again.promise);
    press("Select Balanced");
    await end(reading, a);
    expect(screen.getByText("Saving exact snapshot")).toBeTruthy();
    expectSelectButtons("disabled");
    expect(choiceAlert()).toBeNull();
    await again.land(choiceIn(a));
    await waitFor(() => { expect(plannerLink()).toBe(choiceIn(a).plannerPath); });
  });

  it("reads the sign-off's clock from the chosen layout's venue, also for an administrator who has none", async () => {
    useAuthStore.getState().setUser({
      id: USER_ID, email: "administrator@example.test", role: "planner", platformRole: "admin", venueId: null, name: "Platform Administrator",
    });
    mockListVenues.mockResolvedValue([]);
    mockGetVenue.mockResolvedValue({ ...VENUE, timezone: "UTC" });
    const { a } = comparisons();
    mockGetEventArchitectRun.mockResolvedValue(chosen(a));
    renderPage(addressOf(a));

    expect(await screen.findByRole("heading", { name: "Ops review evidence" })).toBeTruthy();
    await waitFor(() => { expect(mockGetVenue).toHaveBeenCalledWith(VENUE_ID); });
    // This computer keeps UTC too, so the clock is not named once it is read.
    await waitFor(() => { expect(screen.queryByText(/by the venue's clock/u)).toBeNull(); });
  });
});
