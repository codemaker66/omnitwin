import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, Link, Outlet, RouterProvider } from "react-router-dom";
import { DIETARY_MEMORY_CONSENT, emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { forgetUnsentWords } from "../../lib/unsent-words.js";
import { useActionLogStore } from "../../stores/action-log-store.js";
import { useAuthStore, type AuthUser } from "../../stores/auth-store.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";
import { PlanDetailsPage } from "../PlanDetailsPage.js";

// A plan's details for the venue as a page of its own, under a router of the
// application's kind. The sheet on it is the real one; only the network is
// replaced. What the sheet does with each field is held by its own cases
// (components/editor/__tests__/EventDetailsPanel.*).

const { getConfigMock, patchMock, listMock, getVenueMock } = vi.hoisted(() => ({
  getVenueMock: vi.fn(),
  getConfigMock: vi.fn(),
  patchMock: vi.fn((_configId: string, _body: { readonly instructions: EventInstructions }) => Promise.resolve<object>({})),
  listMock: vi.fn(),
}));
vi.mock("../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));
vi.mock("../../api/spaces.js", () => ({ getVenue: getVenueMock }));
vi.mock("../../api/dietary-memory.js", () => ({
  listRememberedDietaryNotes: listMock, rememberDietaryNote: vi.fn(() => Promise.resolve({})), removeRememberedDietaryNote: vi.fn(() => Promise.resolve()),
}));

const CLIENT: AuthUser = { id: "client-1", email: "client@example.test", role: "client", platformRole: "none", venueId: null, name: "Fixture Client" };
const STAFF: AuthUser = { ...CLIENT, id: "staff-1", role: "staff", venueId: "venue-1" };
const PLAN = "0f8fad5b-d9cb-469f-a165-70867728950e";
const TYPED = "Piper arrives at 18:40";
const plan = (more: object = {}): object => ({
  id: PLAN, name: "Winter dinner", venueId: "venue-1", userId: CLIENT.id, isPublicPreview: false, reviewStatus: "draft",
  metadata: { instructions: { ...emptyEventInstructions(), specialInstructions: "Old text" } }, ...more,
});

let isSeen = true;
beforeEach(() => {
  vi.clearAllMocks();
  isSeen = true;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (isSeen ? "visible" : "hidden"));
  patchMock.mockReset().mockImplementation(() => Promise.resolve({}));
  getConfigMock.mockReset().mockResolvedValue(plan());
  listMock.mockReset().mockResolvedValue([]);
  getVenueMock.mockReset().mockResolvedValue({ id: "venue-1", timezone: "Europe/London" });
  useAuthStore.getState().setUser(CLIENT);
  // Whatever plan the older planner had open last in this tab is not this page's.
  useEditorStore.setState({ configId: "another-plan", isPublicPreview: true, venueId: "another-venue" });
});
afterEach(() => {
  cleanup();
  forgetUnsentWords();
  useAuthStore.getState().setUser(null);
  vi.restoreAllMocks();
});

const settle = (): Promise<void> => act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 0); }); });

interface Opened { readonly at: () => string; readonly go: (to: number | string) => Promise<void> }
async function open(address = `/plan/${PLAN}/details`): Promise<Opened> {
  const router = createMemoryRouter([
    {
      element: <><Link to="/legal">Legal</Link><Outlet /></>,
      children: [
        { path: "/before", element: <p>The page before</p> },
        { path: "/plan/:configId/details", element: <PlanDetailsPage /> },
        { path: "/plan/:code", element: <p>The plan itself</p> },
        { path: "/legal", element: <p>The legal page</p> },
        { path: "/login", element: <p>The sign-in</p> },
      ],
    },
  ], { initialEntries: ["/before", address], initialIndex: 1 });
  render(<RouterProvider router={router} />);
  await settle();
  return {
    at: () => `${router.state.location.pathname}${router.state.location.search}`,
    go: async (to) => { await act(async () => { await (typeof to === "number" ? router.navigate(to) : router.navigate(to)); }); await settle(); },
  };
}
const words = (): Promise<HTMLElement> => screen.findByDisplayValue("Old text");
async function type(text = TYPED): Promise<HTMLElement> {
  const field = await words();
  field.focus();
  fireEvent.change(field, { target: { value: text } });
  return field;
}
/** The page is left for another tab and looked at again, by when the plan stands so. */
async function lookedAtAgain(now: object): Promise<void> {
  if (now instanceof Error) getConfigMock.mockRejectedValue(now); else getConfigMock.mockResolvedValue(now);
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  await settle();
}
/** The whole form is switched off at once (this DOM does not carry that down to `:disabled`, as a browser does). */
const isOff = (one: HTMLElement): boolean => one.closest("fieldset")?.disabled === true;
const press = async (name: string): Promise<void> => { fireEvent.click(screen.getByRole("button", { name })); await settle(); };

describe("a plan's details for the venue, as a page", () => {
  it("names the plan, says what the page is for, and holds what is stored", async () => {
    await open();
    await words();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Winter dinner");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Details for the venue");
    expect(document.title).toBe("Details for the venue · Venviewer");
    // It is the page's main part, and no dialog over another.
    expect(within(screen.getByRole("main")).getByRole("button", { name: "Back to the plan" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(new Set(getConfigMock.mock.calls.map(([id]) => id as unknown))).toEqual(new Set([PLAN]));
  });

  it("calls a plan that nobody has named the person's own, and not by the name the machine gave it", async () => {
    getConfigMock.mockResolvedValue(plan({ name: "Untitled Layout" }));
    await open();
    await words();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Your plan");
  });

  it("saves what was typed to the plan in the address, says so, and goes back to the plan when asked", async () => {
    const page = await open();
    await type();
    await press("Save");
    expect(patchMock.mock.calls.map(([id, body]) => [id, body.instructions.specialInstructions])).toEqual([[PLAN, TYPED]]);
    expect(within(screen.getByRole("contentinfo")).getByText(/^Saved at /u)).toBeTruthy();
    await press("Back to the plan");
    expect(page.at()).toBe(`/plan/${PLAN}`);
    // Back from there is the page before, and not this page once more.
    await page.go(-1);
    expect(page.at()).toBe("/before");
  });

  it("asks before it goes back over words that are not saved, and each answer does what it says", async () => {
    const page = await open();
    await type();
    await press("Back to the plan");
    const question = screen.getByRole("alertdialog", { name: "Save before leaving?" });
    expect(within(question).getAllByRole("button").map((one) => one.textContent)).toEqual(["Save and leave", "Keep editing", "Discard changes"]);
    await press("Keep editing");
    expect([page.at(), screen.queryByRole("alertdialog"), screen.getByDisplayValue(TYPED).tagName]).toEqual([`/plan/${PLAN}/details`, null, "TEXTAREA"]);
    await press("Back to the plan");
    await press("Save and leave");
    expect([patchMock.mock.calls.length, page.at()]).toEqual([1, `/plan/${PLAN}`]);
  });

  it("throws the words away only when told to", async () => {
    const page = await open();
    await type();
    await press("Back to the plan");
    await press("Discard changes");
    expect([patchMock.mock.calls.length, page.at()]).toEqual([0, `/plan/${PLAN}`]);
  });

  it("lets a move of the person's own go where they were going, once they have answered", async () => {
    const page = await open();
    await type();
    await page.go(-1);
    expect(page.at()).toBe(`/plan/${PLAN}/details`);
    await press("Discard changes");
    expect(page.at()).toBe("/before");
  });

  it("does not leave when Escape is pressed, and Escape at the question goes back to the words", async () => {
    const page = await open();
    const field = await type();
    fireEvent.keyDown(field, { key: "Escape" });
    await settle();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await press("Back to the plan");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await settle();
    expect([screen.queryByRole("alertdialog"), page.at()]).toEqual([null, `/plan/${PLAN}/details`]);
  });

  it("keeps the page and the words when a save is refused, and says why", async () => {
    const page = await open();
    await type();
    patchMock.mockRejectedValueOnce(new ApiError(409, "Configuration is locked", "CONFIG_LOCKED", undefined, { code: "CONFIG_LOCKED", reviewStatus: "submitted" }));
    await press("Back to the plan");
    await press("Save and leave");
    expect(within(screen.getByRole("contentinfo")).getByRole("alert").textContent).toContain("Nothing was saved.");
    expect([page.at(), screen.getByDisplayValue(TYPED).tagName]).toEqual([`/plan/${PLAN}/details`, "TEXTAREA"]);
  });
});

describe("beside another plan, still open in the older planner of this tab", () => {
  const counts = { ...emptyEventInstructions(), specialInstructions: "Old text", dietary: { ...emptyDietarySummary(), vegan: 4 } };
  const before = { cockpit: useCockpitStore.getState(), preview: useLayoutTimelinePreviewStore.getState() };
  beforeEach(() => {
    useActionLogStore.getState().reset();
    useActionLogStore.getState().beginLog("another-plan");
    useCockpitStore.setState({ plannedGuestCount: 300 });
    useLayoutTimelinePreviewStore.setState({ mode: "keyframe" });
  });
  afterEach(() => {
    useActionLogStore.getState().reset();
    useCockpitStore.setState(before.cockpit, true);
    useLayoutTimelinePreviewStore.setState(before.preview, true);
  });

  it.each([
    [80, "The counts add up to 4. 80 guests are expected."],
    [0, "The counts add up to 4."],
    [undefined, "The counts add up to 4."],
  ])("sets the dietary counts beside this plan's own guests: %s", async (guestCount, said) => {
    getConfigMock.mockResolvedValue(plan({ guestCount, metadata: { instructions: counts } }));
    await open();
    await words();
    expect(screen.getByText(/^The counts add up to/u).textContent).toBe(said);
  });

  it("writes nothing into that plan's log, and is not held up by its preview of the day", async () => {
    await open();
    await type();
    await press("Save");
    expect([patchMock.mock.calls.length, useActionLogStore.getState().entries]).toEqual([1, []]);
  });
});

describe("a plan whose details can only be read now", () => {
  const fields = (): readonly boolean[] => screen.getAllByRole("textbox").map(isOff);

  it.each([
    ["submitted", "This plan is with the venue for review, so its details can only be read until it is answered or withdrawn. If something has to change, tell the venue."],
    ["under_review", "This plan is with the venue for review, so its details can only be read until it is answered or withdrawn. If something has to change, tell the venue."],
    ["approved", "This plan is approved, so its details can only be read now. If something has to change, tell the venue."],
    ["archived", "This plan is archived, so its details can only be read now."],
  ])("%s: says why, shows them, and offers no Save that would be refused", async (reviewStatus, why) => {
    getConfigMock.mockResolvedValue(plan({ reviewStatus }));
    await open();
    await words();
    expect(screen.getByText(why)).toBeTruthy();
    expect(new Set(fields())).toEqual(new Set([true]));
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it.each(["draft", "changes_requested", "rejected", "withdrawn"])("%s: they can be changed", async (reviewStatus) => {
    getConfigMock.mockResolvedValue(plan({ reviewStatus }));
    await open();
    await words();
    expect(new Set(fields())).toEqual(new Set([false]));
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("tells the venue's own people nothing about telling the venue, and holds nothing from its administrator", async () => {
    getConfigMock.mockResolvedValue(plan({ reviewStatus: "approved" }));
    useAuthStore.getState().setUser(STAFF);
    await open();
    await words();
    expect(screen.getByText("This plan is approved, so its details can only be read now.")).toBeTruthy();
    cleanup();
    useAuthStore.getState().setUser({ ...STAFF, role: "admin" });
    await open();
    await words();
    expect(new Set(fields())).toEqual(new Set([false]));
    // Another venue's administrator waits for the review like anybody else.
    cleanup();
    useAuthStore.getState().setUser({ ...STAFF, role: "admin", venueId: "venue-2" });
    await open();
    await words();
    expect(new Set(fields())).toEqual(new Set([true]));
  });

  // A client's remembered allergy note is filled in for them on a plan that has no details yet, unsaved until they save it.
  const REMEMBERED = [{
    id: "00000000-0000-4000-8000-0000000000f1", venueId: "venue-1", venueName: "Trades Hall", venueTimeZone: "Europe/London", otherAllergies: "One guest: sesame, severe.",
    consentWording: "", consentedAt: "2026-10-17T10:00:00.000Z", updatedAt: "2026-10-17T10:00:00.000Z", sourceLayout: null,
  }];
  const untold = (reviewStatus: string): object => plan({ reviewStatus, metadata: {} });

  it("shows nothing that the venue was not told: a remembered note is not filled in", async () => {
    listMock.mockResolvedValue(REMEMBERED);
    getConfigMock.mockResolvedValue(untold("submitted"));
    await open();
    await screen.findByText(/^This plan is with the venue for review/u);
    expect([screen.queryByDisplayValue("One guest: sesame, severe."), screen.queryByText(/remember/iu), screen.queryByRole("button", { name: "Save" })]).toEqual([null, null, null]);
    expect(new Set(fields())).toEqual(new Set([true]));
    // Withdrawn, it is the client's to fill in again, and the note comes back by itself.
    getConfigMock.mockResolvedValue(untold("withdrawn"));
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(isOff(await screen.findByDisplayValue("One guest: sesame, severe."))).toBe(false);
  });

  it("offers nothing to add or take off, and says of each part whether anything is recorded", async () => {
    getConfigMock.mockResolvedValue(untold("approved"));
    await open();
    await screen.findByText(/^This plan is approved/u);
    expect(screen.queryAllByRole("button").map((one) => one.textContent)).toEqual(["Back to the plan"]);
    // The contact, deadlines, accessibility, dietary counts, doors and the premises; the two texts are empty fields.
    expect(screen.getAllByText("Nothing recorded.")).toHaveLength(6);
    cleanup();
    getConfigMock.mockResolvedValue(plan({ reviewStatus: "approved", metadata: { instructions: {
      ...emptyEventInstructions(),
      dayOfContact: { name: "Fixture Contact", role: "", phone: "", email: "" },
      phaseDeadlines: [{ phase: "structure", deadline: "2027-05-14T09:00:00.000Z", reason: "" }],
      dietary: { ...emptyDietarySummary(), vegan: 3 },
      doorSchedule: { entries: [{ label: "Front door", events: [{ kind: "open", at: "2027-05-14T17:00:00.000Z", note: "" }] }] },
    } } }));
    await open();
    await screen.findByDisplayValue("Front door");
    expect(screen.queryAllByRole("button").map((one) => one.textContent)).toEqual(["Back to the plan"]);
    expect(screen.getAllByText("Nothing recorded.")).toHaveLength(2);
  });

  it("can be changed as soon as the page is looked at again after the plan was withdrawn elsewhere", async () => {
    getConfigMock.mockResolvedValue(plan({ reviewStatus: "submitted" }));
    await open();
    await words();
    getConfigMock.mockResolvedValue(plan({ reviewStatus: "withdrawn" }));
    isSeen = false;
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    isSeen = true;
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => { expect(new Set(fields())).toEqual(new Set([false])); });
  });

  it("shows what the venue was told, and not what stood here before, when the plan goes out for review meanwhile", async () => {
    await open();
    await words();
    await lookedAtAgain(plan({ reviewStatus: "submitted", metadata: { instructions: { ...emptyEventInstructions(), specialInstructions: "Told to the venue" } } }));
    expect([screen.queryByDisplayValue("Old text"), isOff(screen.getByDisplayValue("Told to the venue"))]).toEqual([null, true]);
    // And what the venue's administrator has put right in it since.
    await lookedAtAgain(plan({ reviewStatus: "submitted", metadata: { instructions: { ...emptyEventInstructions(), specialInstructions: "Put right since" } } }));
    expect(isOff(screen.getByDisplayValue("Put right since"))).toBe(true);
    // Looked at once more with nothing changed, it is the same field.
    const field = screen.getByDisplayValue("Put right since");
    await lookedAtAgain(plan({ reviewStatus: "submitted", metadata: { instructions: { ...emptyEventInstructions(), specialInstructions: "Put right since" } } }));
    expect(screen.getByDisplayValue("Put right since")).toBe(field);
  });

  it("does not take a remembered note that nobody has saved for something typed", async () => {
    listMock.mockResolvedValue(REMEMBERED);
    getConfigMock.mockResolvedValue(untold("draft"));
    await open();
    await screen.findByDisplayValue("One guest: sesame, severe.");
    await lookedAtAgain(untold("submitted"));
    expect(within(screen.getByRole("main")).getByText(/^This plan is with the venue for review/u)).toBeTruthy();
    expect([screen.queryByDisplayValue("One guest: sesame, severe."), screen.queryByRole("button", { name: "Save" })]).toEqual([null, null]);
  });

  it("says to somebody who doesn't see it, too, that the details can only be read, and that they can be changed again", async () => {
    await open();
    // In the page before it has anything to say, and the same element afterwards: only that is reliably read out.
    const said = screen.getAllByRole("status").find((one) => one.closest("main") === null);
    expect(said?.textContent).toBe("");
    (await words()).focus();
    await lookedAtAgain(plan({ reviewStatus: "submitted" }));
    expect([said?.isConnected, said?.textContent]).toEqual([true, expect.stringMatching(/^This plan is with the venue for review/u)]);
    // The field that had the keyboard is another one now, and switched off: the keyboard goes to the page's heading.
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2 }));
    await lookedAtAgain(plan({ reviewStatus: "withdrawn" }));
    expect(said?.textContent).toBe("These details can be changed again.");
  });

  it("leaves the keyboard where it is when it is on something that stays", async () => {
    await open();
    await words();
    const legal = screen.getByRole("link", { name: "Legal" });
    legal.focus();
    await lookedAtAgain(plan({ reviewStatus: "submitted" }));
    expect(document.activeElement).toBe(legal);
  });

  it("can be gone through with the keyboard alone, and says nothing of changes, where nothing can be changed", async () => {
    getConfigMock.mockResolvedValue(plan({ reviewStatus: "approved" }));
    await open();
    await words();
    expect(screen.getByRole("group", { name: "Details for the venue" }).closest("[tabindex='0']")).not.toBeNull();
    expect(screen.getByRole("contentinfo").textContent).toBe("Back to the plan");
    cleanup();
    getConfigMock.mockResolvedValue(plan());
    await open();
    await words();
    expect([document.querySelector("[tabindex='0']"), screen.getByText("No unsaved changes").tagName]).toEqual([null, "DIV"]);
  });

  it("leaves words that are not saved to the person who typed them when the plan goes out for review meanwhile", async () => {
    await open();
    await type();
    getConfigMock.mockResolvedValue(plan({ reviewStatus: "submitted" }));
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(within(screen.getByRole("main")).getByText(/^This plan is with the venue for review.* What you typed stays on this page, but it can’t be saved as things stand\.$/u)).toBeTruthy();
    expect([isOff(screen.getByDisplayValue(TYPED)), screen.getByRole("button", { name: "Save" })]).toEqual([false, expect.objectContaining({ disabled: false })]);
    // Withdrawn again, nothing about them moves: it is the same field, and the cursor is still in it.
    const field = screen.getByDisplayValue(TYPED);
    field.focus();
    getConfigMock.mockResolvedValue(plan({ reviewStatus: "withdrawn" }));
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect([screen.getByDisplayValue(TYPED) === field, document.activeElement === field]).toEqual([true, true]);
    expect(screen.queryByText(/^This plan is with the venue/u)).toBeNull();
  });

  it("shows what the venue was told as soon as such words have been taken back", async () => {
    await open();
    await type();
    await lookedAtAgain(plan({ reviewStatus: "submitted", metadata: { instructions: { ...emptyEventInstructions(), specialInstructions: "Told to the venue" } } }));
    fireEvent.change(screen.getByDisplayValue(TYPED), { target: { value: "Old text" } });
    await settle();
    expect(isOff(screen.getByDisplayValue("Told to the venue"))).toBe(true);
  });
});

describe("a save on a page that has not heard how the plan stands now", () => {
  const holding = (reviewStatus: string, specialInstructions = TYPED): object => plan({ reviewStatus, metadata: { instructions: { ...emptyEventInstructions(), specialInstructions } } });
  const statusLines = (): string => screen.getAllByRole("status").map((one) => one.textContent).join(" | ");

  it("that lands says so, and they can go on writing in the same field", async () => {
    await open();
    await type();
    await lookedAtAgain(plan({ reviewStatus: "submitted" }));
    // Answered while they stay in this tab: nothing told the page.
    getConfigMock.mockResolvedValue(holding("changes_requested"));
    const field = screen.getByDisplayValue(TYPED);
    await press("Save");
    expect(patchMock).toHaveBeenCalledTimes(1);
    expect([screen.getByDisplayValue(TYPED) === field, isOff(field)]).toEqual([true, false]);
    expect(screen.getByText(/^Saved at /u)).toBeTruthy();
    expect(screen.queryByText(/^This plan is with the venue/u)).toBeNull();
    // The save says that the plan took changes. How it stands is asked all the same, and is believed.
    expect(getConfigMock.mock.calls.length).toBeGreaterThan(3);
  });

  it("that lands just before the plan goes out for review is said beside why they can only be read", async () => {
    await open();
    await type();
    await lookedAtAgain(plan({ reviewStatus: "submitted" }));
    getConfigMock.mockResolvedValue(holding("submitted"));
    await press("Save");
    await settle();
    expect(isOff(screen.getByDisplayValue(TYPED))).toBe(true);
    expect(screen.getByText(/^Saved at /u)).toBeTruthy();
    expect(statusLines()).toMatch(/Details saved\. This plan is with the venue for review/u);
  });

  it("of words that came back to a plan out for review is said when it is withdrawn and they are saved", async () => {
    await open();
    await type();
    act(() => { useAuthStore.getState().setUser(null); });
    await settle();
    cleanup();
    getConfigMock.mockResolvedValue(plan({ reviewStatus: "submitted" }));
    useAuthStore.getState().setUser(CLIENT);
    await open();
    expect((await screen.findByDisplayValue(TYPED)).tagName).toBe("TEXTAREA");
    await lookedAtAgain(plan({ reviewStatus: "withdrawn" }));
    getConfigMock.mockResolvedValue(holding("withdrawn"));
    await press("Save");
    await settle();
    expect(isOff(screen.getByDisplayValue(TYPED))).toBe(false);
    expect(screen.getByText(/^Saved at /u)).toBeTruthy();
    expect(statusLines()).toMatch(/Details saved\./u);
  });

  it("is not needed to hear of it where two windows stand side by side", async () => {
    await open();
    await words();
    getConfigMock.mockResolvedValue(plan({ reviewStatus: "submitted" }));
    act(() => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(within(screen.getByRole("main")).getByText(/^This plan is with the venue for review/u)).toBeTruthy();
  });

  it("asks once when a tab comes back, which says so twice", async () => {
    await open();
    await words();
    const asked = getConfigMock.mock.calls.length;
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    act(() => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(getConfigMock.mock.calls.length).toBe(asked + 1);
  });

  it("says beside Save, too, that it can't be made as things stand", async () => {
    await open();
    await type();
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    await lookedAtAgain(plan({ reviewStatus: "submitted" }));
    expect(screen.getByText("Unsaved changes. They can’t be saved as things stand.")).toBeTruthy();
  });
});

describe("a page with no plan to put on it", () => {
  it.each([
    [new ApiError(403, "Insufficient permissions", "FORBIDDEN"), "This plan isn’t open to you", "It isn’t in your account."],
    [new ApiError(404, "Configuration not found", "NOT_FOUND"), "There is no plan at this address", "It may have been removed. Check that you have the whole link."],
    [new ApiError(400, "Invalid id", "VALIDATION_ERROR"), "There is no plan at this address", "It may have been removed. Check that you have the whole link."],
  ])("says so, and offers a way on and no second try: %s", async (error, heading, why) => {
    getConfigMock.mockRejectedValue(error);
    await open();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(heading);
    expect(screen.getByRole("alert").textContent).toBe(why);
    expect(screen.getByRole("link", { name: "Go to your home page" })).toBeTruthy();
    expect([screen.queryByRole("button", { name: "Try again" }), screen.queryByRole("textbox")]).toEqual([null, null]);
  });

  it("lets a dropped connection be tried again, and then shows the details", async () => {
    getConfigMock.mockRejectedValueOnce(new ApiError(0, "No connection. Check your internet, then try again.", "NETWORK_ERROR"));
    await open();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("The details couldn’t be opened");
    expect(screen.getByRole("alert").textContent).toBe("No connection. Check your internet, then try again.");
    expect(screen.getByRole("link", { name: "Back to the plan" }).getAttribute("href")).toBe(`/plan/${PLAN}`);
    await press("Try again");
    expect((await words()).tagName).toBe("TEXTAREA");
  });

  it("sends a plan that is in no account to be saved first, and shows no form that could not be kept", async () => {
    getConfigMock.mockResolvedValue(plan({ isPublicPreview: true, userId: null }));
    await open();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("This plan is in no account yet");
    expect(screen.queryByRole("textbox")).toBeNull();
    // Only the venue's people are answered so by the API: to anybody else such a plan is not open. It is not theirs to save.
    expect(screen.getByText("Whoever made it has to save it to an account first. Then they can tell the venue whom to call on the day.")).toBeTruthy();
  });

  it.each([
    ["was given to somebody else", new ApiError(403, "Insufficient permissions", "FORBIDDEN"), "This plan isn’t open to you", "This plan isn’t open to you any more."],
    ["was removed", new ApiError(404, "Configuration not found", "NOT_FOUND"), "There is no plan at this address", "This plan isn’t here any more. It may have been removed."],
  ])("shows nothing more of a plan that %s while the page was open", async (_what, error, heading, since) => {
    await open();
    await words();
    await lookedAtAgain(error);
    expect([screen.getByRole("heading", { level: 1 }).textContent, screen.queryByRole("textbox")]).toEqual([heading, null]);
    cleanup();
    // What somebody has typed is theirs to copy all the same.
    getConfigMock.mockResolvedValue(plan());
    await open();
    await type();
    await lookedAtAgain(error);
    expect(screen.getByDisplayValue(TYPED).tagName).toBe("TEXTAREA");
    // And they are told, over the fields and to somebody who doesn't see it, before they write on for nothing.
    const told = `${since} What you typed stays on this page, but it can’t be saved as things stand.`;
    expect(within(screen.getByRole("main")).getByText(told)).toBeTruthy();
    expect(screen.getAllByRole("status").map((one) => one.textContent)).toContain(told);
    // Taken back, nothing of the plan stays. The keyboard, whose field is gone, goes on from the reason.
    fireEvent.change(screen.getByDisplayValue(TYPED), { target: { value: "Old text" } });
    await settle();
    expect([screen.getByRole("heading", { level: 1 }).textContent, screen.queryByRole("textbox"), document.activeElement?.tagName]).toEqual([heading, null, "H1"]);
  });

  it("stays as it is over a connection that drops for a while", async () => {
    await open();
    const field = await words();
    await lookedAtAgain(new ApiError(0, "No connection.", "NETWORK_ERROR"));
    expect(screen.getByDisplayValue("Old text")).toBe(field);
  });

  it.each([
    ["a plan that is away for review", new ApiError(409, "Locked", "CONFIG_LOCKED", undefined, { reviewStatus: "submitted" }), /^This plan is with the venue for review, so its details can't be changed now/u],
    ["a plan that has been put away", new ApiError(409, "Locked", "CONFIG_LOCKED", undefined, { reviewStatus: "archived" }), /^This plan is archived, so its details can't be changed now/u],
    ["a plan that has gone", new ApiError(404, "Configuration not found", "NOT_FOUND"), /^This plan couldn't be found/u],
    ["a plan that is somebody else's", new ApiError(403, "Insufficient permissions", "FORBIDDEN"), /^Your account can't change this plan's details/u],
  ])("speaks of a plan, as the planner it was opened from does, when a save is refused: %s", async (_what, error, why) => {
    getConfigMock.mockResolvedValue(plan({ metadata: { instructions: { ...emptyEventInstructions(), specialInstructions: "Old text", dietary: { ...emptyDietarySummary(), otherAllergies: "One guest: sesame, severe." } } } }));
    await open();
    await type();
    expect(screen.getByDisplayValue("One guest: sesame, severe.")).toBeTruthy();
    patchMock.mockRejectedValue(error);
    await press("Save");
    expect(screen.getByRole("alert").textContent).toMatch(why);
    // But for the consent to remembering the note: the API records that in the very words that stood beside the box.
    expect(document.body.textContent?.replace(DIETARY_MEMORY_CONSENT.detail, "")).not.toMatch(/layout|event details/iu);
  });

  it("and when the details themselves can't be read", async () => {
    getConfigMock.mockResolvedValueOnce(plan()).mockRejectedValue(new ApiError(503, "Busy", "DB_POOL_FULL"));
    await open();
    expect((await screen.findByRole("alert")).textContent).toMatch(/^This plan's details couldn't be loaded, so they can't be changed or saved here until they load\./u);
    expect(document.body.textContent).not.toMatch(/layout|event details/iu);
  });
});

describe("the sign-in", () => {
  it("is asked for first, and comes back to this page", async () => {
    useAuthStore.getState().setUser(null);
    const page = await open();
    expect(page.at()).toBe(`/login?returnTo=${encodeURIComponent(`/plan/${PLAN}/details`)}`);
    expect(getConfigMock).not.toHaveBeenCalled();
  });

  it("ending with nothing typed goes to the sign-in", async () => {
    const page = await open();
    await words();
    act(() => { useAuthStore.getState().setUser(null); });
    await settle();
    expect(page.at()).toBe(`/login?returnTo=${encodeURIComponent(`/plan/${PLAN}/details`)}`);
  });

  it("ending over words that are not saved leaves the page, says how to have them back, and brings them back", async () => {
    const page = await open();
    await type();
    act(() => { useAuthStore.getState().setUser(null); });
    await settle();
    expect(page.at()).toBe(`/plan/${PLAN}/details`);
    expect(screen.getByText("You are signed out.")).toBeTruthy();
    // Anybody may be at the screen by now: not what it says, nor whose plan it is.
    expect([screen.queryByDisplayValue(TYPED), screen.queryByText("Winter dinner"), screen.getByRole("heading", { level: 1 }).textContent]).toEqual([null, null, "Your plan"]);
    act(() => { useAuthStore.getState().setUser(CLIENT); });
    await settle();
    expect((await screen.findByDisplayValue(TYPED)).tagName).toBe("TEXTAREA");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Winter dinner");
  });

  it("of somebody else shows them nothing that was read for the person before", async () => {
    await open();
    await words();
    let answer: (error: Error) => void = () => undefined;
    getConfigMock.mockImplementation(() => new Promise((_done, refuse) => { answer = refuse; }));
    act(() => { useAuthStore.getState().setUser({ ...CLIENT, id: "client-2" }); });
    await settle();
    expect([screen.queryByText("Winter dinner"), screen.queryByRole("textbox")]).toEqual([null, null]);
    act(() => { answer(new ApiError(403, "Insufficient permissions", "FORBIDDEN")); });
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("This plan isn’t open to you");
  });
});
