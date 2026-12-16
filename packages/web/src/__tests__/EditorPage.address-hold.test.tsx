import { act, cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------------------
// Another layout's address (a link, Back or Forward) arriving while the open
// layout's work can be neither saved nor kept on this device. The store holds
// that load (editor-store-leaving.test.ts); the page puts the open layout's
// address back in the same history entry and keeps where the person was
// going, so their choice goes there and Back and Forward keep their shape.
// The load used to go on, and the work was gone.
// ---------------------------------------------------------------------------

vi.mock("../components/planner-chrome/PlannerChromeV2.js", () => ({ PlannerChromeV2: () => <div data-testid="planner-chrome-v2" /> }));
vi.mock("../components/editor/cockpit/PlannerCockpit.js", () => ({ PlannerCockpit: () => <div data-testid="planner-cockpit" /> }));
vi.mock("../components/editor/EditorBridge.js", () => ({ EditorBridge: () => null }));
vi.mock("../api/spaces.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/spaces.js")>();
  return { ...actual, listVenues: vi.fn(() => new Promise(() => undefined)), getSpace: vi.fn(() => new Promise(() => undefined)) };
});

const { EditorPage } = await import("../pages/EditorPage.js");
const { useEditorStore } = await import("../stores/editor-store.js");
const { useAuthStore } = await import("../stores/auth-store.js");
const { holdLeaving, usePlannerHeldLeaving } = await import("../lib/planner-held-leaving.js");

const GRAND_HALL = "/plan/cfg-grand-hall?chrome=v2";
const DRINKS = "/plan/cfg-drinks?chrome=v2";

const routes = [
  { path: "/plan", element: <EditorPage /> },
  { path: "/plan/:code", element: <EditorPage /> },
];

/** The store's load, as it holds over work this device cannot keep, until the person chooses. */
const loadConfiguration = vi.fn((opening: string) => {
  holdLeaving({ leaving: "cfg-grand-hall", opening, destination: "Drinks reception", going: null });
  return Promise.resolve();
});

function at(router: ReturnType<typeof createMemoryRouter>): string {
  return `${router.state.location.pathname}${router.state.location.search}`;
}

beforeEach(() => {
  loadConfiguration.mockClear();
  useAuthStore.setState({ isLoading: false });
  useEditorStore.setState({ configId: "cfg-grand-hall", isLoading: false, error: null, isDirty: true, keptOnDevice: false, loadConfiguration });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().reset();
});

describe("another layout's address over work this device cannot keep", () => {
  it("puts this layout's address back in the same entry, and keeps where the person was going", async () => {
    const router = createMemoryRouter(routes, { initialEntries: [GRAND_HALL] });
    render(<RouterProvider router={router} />);
    expect(await screen.findByTestId("planner-chrome-v2")).toBeTruthy();

    await act(async () => { await router.navigate(DRINKS); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });

    expect(loadConfiguration).toHaveBeenCalledWith("cfg-drinks", false);
    expect(at(router)).toBe(GRAND_HALL);
    expect(useEditorStore.getState().configId).toBe("cfg-grand-hall");
    expect(usePlannerHeldLeaving.getState().held?.going).toEqual({ pathname: "/plan/cfg-drinks", search: "?chrome=v2", hash: "" });
    expect(await screen.findByTestId("planner-chrome-v2")).toBeTruthy();
  });

  it("never traps Back: the choice goes where it was going, and Forward still comes back", async () => {
    const router = createMemoryRouter(routes, { initialEntries: [DRINKS, GRAND_HALL], initialIndex: 1 });
    render(<RouterProvider router={router} />);
    expect(await screen.findByTestId("planner-chrome-v2")).toBeTruthy();

    await act(async () => { await router.navigate(-1); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    expect(at(router)).toBe(GRAND_HALL);
    const going = usePlannerHeldLeaving.getState().held?.going;
    expect(going).toEqual({ pathname: "/plan/cfg-drinks", search: "?chrome=v2", hash: "" });

    // The person's choice goes there, in that same entry; the layout opens (the store's load, no longer held).
    loadConfiguration.mockImplementation((opening: string) => {
      useEditorStore.setState({ configId: opening });
      return Promise.resolve();
    });
    await act(async () => { if (going !== undefined && going !== null) await router.navigate(going, { replace: true }); });
    expect(at(router)).toBe(DRINKS);
    await act(async () => { await router.navigate(1); });
    expect(at(router)).toBe(GRAND_HALL);
  });
});
