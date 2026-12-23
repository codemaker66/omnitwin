import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { emptyDietarySummary, type EventPhaseGraph } from "@omnitwin/types";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useCockpitStore } from "../../../stores/cockpit-store.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { EventDetailsDietaryTotal } from "../EventDetailsDietaryTotal.js";

// T-1029: a client comes to the planner from their own event's page, which shows
// how many guests they expect. The sheet, which may not read the event for them,
// told them that nobody had recorded it.

const { getEventPhaseGraph } = vi.hoisted(() => ({ getEventPhaseGraph: vi.fn() }));
vi.mock("../../../api/events.js", () => ({ getEventPhaseGraph }));

const VENUE = "00000000-0000-4000-8000-000000000002";
const EVENT = "00000000-0000-4000-8000-000000000001";
const DAY = "2026-06-11T10:00:00.000Z";
const graph = (guestCount: number): EventPhaseGraph => ({
  event: { id: EVENT, venueId: VENUE, createdBy: null, name: "Spring dinner", eventType: "corporate", status: "in_planning", startsAt: DAY, endsAt: null, guestCount, clientName: null, notes: null, createdAt: DAY, updatedAt: DAY },
  phases: [], scenarios: [], layoutVariants: [], configurationLinks: [], phaseLayoutSnapshots: [],
});
const as = (role: string, venueId: string | null): void => {
  useAuthStore.getState().setUser({ id: `a-${role}`, role, platformRole: "none", venueId, name: "Fixture", email: `${role}@example.test` });
};
const show = (address: string): void => {
  render(<MemoryRouter initialEntries={[address]}><EventDetailsDietaryTotal id="total" counts={{ ...emptyDietarySummary(), vegan: 4, nutFree: 3 }} /></MemoryRouter>);
};
const said = (): string | null | undefined => screen.getByText(/^The counts add up to/u).textContent;

beforeEach(() => {
  getEventPhaseGraph.mockReset().mockResolvedValue(graph(80));
  useCockpitStore.setState({ plannedGuestCount: null });
  useEditorStore.setState({ venueId: VENUE });
});
afterEach(() => { cleanup(); useAuthStore.getState().logout(); });

describe("the guests expected, beside the dietary counts", () => {
  it("are not said to be unrecorded to a client who comes from their own event", () => {
    as("client", null);
    show(`/plan/a-layout?eventId=${EVENT}`);
    expect(said()).toBe("The counts add up to 7.");
    expect(getEventPhaseGraph).not.toHaveBeenCalled();
  });

  it("are not said to be unrecorded to staff who open the layout without its event", () => {
    as("staff", VENUE);
    show("/plan/a-layout");
    expect(said()).toBe("The counts add up to 7.");
  });

  it("are given to staff who come from the event", async () => {
    as("staff", VENUE);
    show(`/plan/a-layout?eventId=${EVENT}`);
    expect(said()).toBe("The counts add up to 7.");
    await waitFor(() => { expect(said()).toBe("The counts add up to 7. 80 guests are expected."); });
  });

  it("are said to be unrecorded where the event was read and has none", async () => {
    getEventPhaseGraph.mockResolvedValue(graph(0));
    as("staff", VENUE);
    show(`/plan/a-layout?eventId=${EVENT}`);
    await waitFor(() => { expect(said()).toBe("The counts add up to 7. How many guests are expected is not recorded."); });
  });
});
