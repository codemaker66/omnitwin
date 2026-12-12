import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { getVenue, type Space, type VenueDetail } from "../../../api/spaces.js";
import { resolveEventLinkedLayouts, type EventLinkedLayouts } from "../../../lib/event-linked-layouts.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { saveBeforeLayoutChange, useEditorStore, type LayoutChangeOutcome } from "../../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { PlanRooms } from "../PlanRooms.js";

vi.mock("../../../api/spaces.js", () => ({ getVenue: vi.fn() }));
vi.mock("../../../lib/event-linked-layouts.js", () => ({ resolveEventLinkedLayouts: vi.fn() }));
vi.mock("../../../stores/editor-store.js", async (load) => ({
  ...await load<typeof import("../../../stores/editor-store.js")>(),
  saveBeforeLayoutChange: vi.fn(),
}));

const hall: Space = {
  id: "hall", venueId: "trades", name: "Grand Hall", slug: "grand-hall",
  widthM: "21", lengthM: "10", heightM: "6", floorPlanOutline: [],
};
const saloon: Space = { ...hall, id: "saloon", name: "Saloon", slug: "saloon" };
const venue: VenueDetail = {
  id: "trades", name: "Trades Hall", slug: "trades-hall-glasgow", address: "", brandColour: null, logoUrl: null,
  spaces: [hall, saloon, { ...hall, venueId: "other", id: "other-hall", name: "Wrong venue" }],
};
const event: EventLinkedLayouts = {
  eventName: "Winter dinner", roomName: null, unavailableCount: 0,
  layouts: [
    { configurationId: "meal", spaceName: "Grand Hall", name: "Dinner" },
    { configurationId: "welcome", spaceName: "Saloon", name: "Arrival drinks" },
  ],
};

function Address(): ReactElement {
  const location = useLocation();
  return <output data-testid="address" data-state={JSON.stringify(location.state)}>{location.pathname + location.search}</output>;
}

function address(): string {
  return screen.getByTestId("address").textContent ?? "";
}

function show(search = ""): void {
  render(<MemoryRouter initialEntries={[`/plan/meal${search}`]}><PlanRooms /><Address /></MemoryRouter>);
}

function open(): void {
  fireEvent.click(screen.getByRole("button", { name: "Grand Hall, switch rooms" }));
}

beforeEach(() => {
  vi.mocked(getVenue).mockReset().mockResolvedValue(venue);
  vi.mocked(saveBeforeLayoutChange).mockReset().mockResolvedValue("saved");
  vi.mocked(resolveEventLinkedLayouts).mockReset().mockResolvedValue(event);
  useAuthStore.getState().logout();
  useEditorStore.setState({ configId: "meal", space: hall, spaceId: hall.id, venueId: hall.venueId });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().reset();
  useLayoutTimelinePreviewStore.setState({ mode: "inactive" });
  useAuthStore.getState().logout();
});

describe("2D room switcher", () => {
  it("reads on demand and waits for the save before opening a separate plan in the same venue", async () => {
    let finish!: (value: LayoutChangeOutcome) => void;
    vi.mocked(saveBeforeLayoutChange).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    show("?chrome=v2&new=1");
    expect(getVenue).not.toHaveBeenCalled();
    open();
    const next = await screen.findByRole("button", { name: "Saloon" });
    expect(screen.queryByText("Wrong venue")).toBeNull();
    expect(next.querySelector("img")?.getAttribute("src")).toContain("saloon-room");
    fireEvent.click(next);
    fireEvent.click(next);
    expect(saveBeforeLayoutChange).toHaveBeenCalledTimes(1);
    expect(address()).toBe("/plan/meal?chrome=v2&new=1");
    await act(async () => { finish("kept"); await Promise.resolve(); });
    expect(address()).toBe("/v/trades-hall-glasgow/plan?view=2d&chrome=v2&space=saloon");
    expect(screen.getByTestId("address").dataset["state"]).toContain('"leavingLayout":"meal"');
  });

  it("keeps the current plan when this device cannot retain changes and allows retry", async () => {
    vi.mocked(saveBeforeLayoutChange).mockResolvedValueOnce("not-kept");
    show();
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Saloon" }));
    expect((await screen.findByRole("alert")).textContent).toContain("could not be saved");
    expect(address()).toBe("/plan/meal");
    fireEvent.click(screen.getByRole("button", { name: "Try saving again" }));
    await waitFor(() => { expect(address()).toContain("space=saloon"); });
  });

  it("never navigates after cancellation while a save is pending", async () => {
    let finish!: (value: LayoutChangeOutcome) => void;
    vi.mocked(saveBeforeLayoutChange).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    show();
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Saloon" }));
    fireEvent.click(screen.getByRole("button", { name: "Close rooms" }));
    await act(async () => { finish("saved"); await Promise.resolve(); });
    expect(address()).toBe("/plan/meal");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Grand Hall, switch rooms" }));
  });

  it("disallows switching mid-preview and offers no Trades Hall photos at another venue", async () => {
    useLayoutTimelinePreviewStore.setState({ mode: "keyframe" });
    vi.mocked(getVenue).mockResolvedValue({ ...venue, slug: "other-venue" });
    show();
    expect(screen.queryByRole("button")).toBeNull();
    act(() => { useLayoutTimelinePreviewStore.setState({ mode: "inactive" }); });
    open();
    expect((await screen.findByRole("button", { name: "Saloon" })).querySelector("img")).toBeNull();
  });

  it.each(["client", "manager"])("opens only event-linked layouts for a %s", async (role) => {
    useAuthStore.getState().setUser({ id: "user", role, email: "user@example.test", name: "User", platformRole: "none", venueId: "trades" });
    show("?eventId=event&space=grand-hall");
    open();
    fireEvent.click(await screen.findByRole("button", { name: /Arrival drinks/ }));
    expect(resolveEventLinkedLayouts).toHaveBeenCalledWith(expect.objectContaining({
      eventId: "event", customer: role === "client", venueSlug: venue.slug, spaceSlug: null,
    }));
    await waitFor(() => { expect(address()).toBe("/plan/welcome?view=2d&eventId=event"); });
  });

  it("does not fall back to generic rooms for signed-out event links", async () => {
    show("?eventId=event");
    open();
    await screen.findByRole("alert");
    expect(resolveEventLinkedLayouts).not.toHaveBeenCalled();
    expect(screen.queryByText("Saloon")).toBeNull();
  });

  it("discards the last account’s results on sign out", async () => {
    useAuthStore.getState().setUser({ id: "user", role: "client", email: "user@example.test", name: "User", platformRole: "none", venueId: null });
    let finish!: (value: EventLinkedLayouts) => void;
    vi.mocked(resolveEventLinkedLayouts).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    show("?eventId=event");
    open();
    await waitFor(() => { expect(resolveEventLinkedLayouts).toHaveBeenCalledOnce(); });
    act(() => { useAuthStore.getState().logout(); });
    await act(async () => { finish(event); await Promise.resolve(); });
    expect(screen.queryByText("Winter dinner")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
