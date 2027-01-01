import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { lazy, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createMemoryRouter, Link, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { DashboardLayout, PersistentStaffShell, forgetKnownVenueNames, type DashboardView } from "../DashboardLayout.js";
import { ProtectedRoute } from "../../auth/ProtectedRoute.js";

// ---------------------------------------------------------------------------
// The persistent staff shell (roadmap N2): the header is drawn once and stays
// while the staff pages beneath it change. Each page still wears
// <DashboardLayout>, which inside the shell hands its frame up rather than
// drawing a second header.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({ venue: vi.fn(), unreadCount: vi.fn(), signOut: vi.fn(), search: vi.fn(), nights: vi.fn() }));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: mocks.signOut }) }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.venue }));
vi.mock("../../../api/notifications.js", () => ({ getUnreadNotificationCount: mocks.unreadCount }));
// What is typed in Find also asks the venue's clients; here none answer.
vi.mock("../../../api/clients.js", () => ({ searchClients: mocks.search }));
vi.mock("../../../api/night-close.js", () => ({ listNights: mocks.nights }));
// The bypass keeps the shell's live inbox channel shut (no socket server
// here); the second flag is what a harness with a real API would raise.
vi.mock("../../../lib/e2e-auth-bypass.js", () => ({ isE2EAuthBypassEnabled: () => true, isE2ELiveSocketEnabled: () => false }));
vi.mock("../NotificationCenter.js", () => ({ NotificationCenter: () => null }));

const staff: AuthUser = {
  id: "staff-1", name: "Fiona Coordinator", email: "fiona@example.test",
  role: "staff", platformRole: "none", venueId: "venue-a",
};
const routers: ReturnType<typeof createMemoryRouter>[] = [];
const NO_CLIENTS = { users: [], guestLeads: [], configurations: [], contacts: [], accounts: [], deals: [], proposals: [] };

function Desk(): React.ReactElement {
  return <DashboardLayout activeView="enquiries" onViewChange={vi.fn()} surface="desk">
    <h1>The desk</h1>
    <Link to="/diary">Open the Diary here</Link>
  </DashboardLayout>;
}

function Diary(): React.ReactElement {
  return <DashboardLayout mainLabel="The Diary"><h1>The board</h1></DashboardLayout>;
}

/** A desk with a question open over it, outside the workspace (a portal, as modal dialogs often are), from which the
 *  view behind can change. */
function DeskWithAQuestion(): React.ReactElement {
  const [view, setView] = useState<DashboardView>("enquiries");
  return <DashboardLayout activeView={view} onViewChange={vi.fn()} surface="desk">
    <h1>The desk</h1>
    {createPortal(<div role="dialog" aria-modal="true" aria-label="A question">
      <label>Answer<input /></label>
      <button type="button" onClick={() => { setView("pipeline"); }}>Show the pipeline behind</button>
    </div>, document.body)}
  </DashboardLayout>;
}

/** A desk with a confirmation that asks first (an alertdialog, without aria-modal, as the Diary's ink-move one is)
 *  open outside the workspace, from which the view behind can change. */
function DeskWithAnAlert(): React.ReactElement {
  const [view, setView] = useState<DashboardView>("enquiries");
  return <DashboardLayout activeView={view} onViewChange={vi.fn()} surface="desk">
    <h1>The desk</h1>
    {createPortal(<div role="alertdialog" aria-label="Move the booking?">
      <button type="button" onClick={() => { setView("pipeline"); }}>Show the pipeline behind</button>
    </div>, document.body)}
  </DashboardLayout>;
}

/** A desk with a question outside the workspace that can be put away, giving focus back to nothing, so where focus
 *  ends afterwards is the shell's doing alone. */
function DeskWithAQuestionPutAway(): React.ReactElement {
  const [view, setView] = useState<DashboardView>("enquiries");
  const [asking, setAsking] = useState(true);
  return <DashboardLayout activeView={view} onViewChange={vi.fn()} surface="desk">
    <h1>The desk</h1>
    {asking ? createPortal(<div role="dialog" aria-modal="true" aria-label="A question">
      <button type="button" onClick={() => { setView("pipeline"); }}>Show the pipeline behind</button>
      <button type="button" onClick={() => { setAsking(false); }}>Put the question away</button>
    </div>, document.body) : null}
  </DashboardLayout>;
}

function openDesk(desk: React.ReactElement): void {
  const router = createMemoryRouter([{ element: <PersistentStaffShell />, children: [{ path: "/dashboard", element: desk }] }],
    { initialEntries: ["/dashboard?view=enquiries"] });
  routers.push(router);
  render(<RouterProvider router={router} />);
}

/** A page that puts focus where its work starts, as the Diary's hold drawer does. */
function Hold(): React.ReactElement {
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => { titleRef.current?.focus(); }, []);
  return <DashboardLayout mainLabel="The Diary"><label>Title<input ref={titleRef} /></label></DashboardLayout>;
}

/** A page that hands up only its workspace's name and leaves focus where it is, as most staff pages do (the Day Board
 *  among them): the shell alone decides where focus goes when it arrives. */
function DayBoard(): React.ReactElement {
  return <DashboardLayout mainLabel="The Day Board"><h1>The day</h1></DashboardLayout>;
}

function openShell(path: string): ReturnType<typeof createMemoryRouter> {
  const router = createMemoryRouter([{
    element: <PersistentStaffShell />,
    children: [
      { path: "/dashboard", element: <Desk /> },
      { path: "/diary", element: <Diary /> },
      { path: "/diary/hold", element: <Hold /> },
      { path: "/hallkeeper/today", element: <DayBoard /> },
      { path: "/dev/tools", element: <ProtectedRoute allowedRoles={["admin"]}><h1>Admin tools</h1></ProtectedRoute> },
    ],
  }], { initialEntries: [path] });
  routers.push(router);
  render(<RouterProvider router={router} />);
  return router;
}

/** Types into Find and opens the option named with Enter, once it is the one Enter would open. */
async function chooseInFind(field: HTMLElement, text: string, option: RegExp): Promise<void> {
  fireEvent.change(field, { target: { value: text } });
  const wanted = await screen.findByRole("option", { name: option });
  await waitFor(() => { expect(field.getAttribute("aria-activedescendant")).toBe(wanted.id); });
  fireEvent.keyDown(field, { key: "Enter" });
}

beforeEach(() => {
  forgetKnownVenueNames();
  mocks.venue.mockResolvedValue({ id: "venue-a", name: "Trade's Hall of Glasgow" });
  mocks.unreadCount.mockResolvedValue(3);
  mocks.search.mockResolvedValue(NO_CLIENTS);
  mocks.nights.mockResolvedValue({ nights: [], more: false, toLookThrough: 0 });
  useAuthStore.setState({ user: staff, isAuthenticated: true, isLoading: false, error: null, accessStatus: "ready" });
});

afterEach(() => {
  cleanup();
  for (const router of routers.splice(0)) router.dispose();
  vi.clearAllMocks();
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false, error: null, accessStatus: "signed_out" });
});

describe("the persistent staff shell", () => {
  it("keeps one header while the pages beneath it change, naming each page's workspace", async () => {
    const router = openShell("/dashboard?view=enquiries");
    expect(await screen.findByRole("heading", { name: "The desk" })).toBeDefined();
    const header = document.querySelector("header.dashboard-layout-header");
    expect(header).not.toBeNull();
    expect(await screen.findByLabelText("Notifications: 3 unread")).toBeDefined();
    expect(screen.getByRole("main").getAttribute("aria-label")).toBe("Enquiries");
    expect(document.querySelector(".dashboard-layout-main--desk")).not.toBeNull();

    await act(async () => { await router.navigate("/diary"); });
    expect(await screen.findByRole("heading", { name: "The board" })).toBeDefined();
    // The same element, not a new header drawn over the old one.
    expect(document.querySelector("header.dashboard-layout-header")).toBe(header);
    expect(document.querySelectorAll("header.dashboard-layout-header")).toHaveLength(1);
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(screen.getByRole("main").getAttribute("aria-label")).toBe("The Diary");
    expect(document.querySelector(".dashboard-layout-main--desk")).toBeNull();
    expect(document.querySelector(".dashboard-layout-main--diary")).not.toBeNull();
    await waitFor(() => { expect(document.title).toBe("The Diary · Trade's Hall of Glasgow — Venviewer"); });
    // The unread count stays on the row, read once rather than again per page.
    expect(screen.getByLabelText("Notifications: 3 unread")).toBeDefined();
    expect(mocks.unreadCount).toHaveBeenCalledTimes(1);
    expect(mocks.venue).toHaveBeenCalledTimes(1);
  });

  it("draws the wall display once: the page stays where it is when it says that it wants no header", async () => {
    const drawn: string[] = [];
    function Wall(): React.ReactElement {
      useEffect(() => {
        drawn.push("drawn");
        return () => { drawn.push("thrown away"); };
      }, []);
      return <DashboardLayout mainLabel="The Day Board, wall display" chrome="none"><h1>The wall</h1></DashboardLayout>;
    }
    const router = createMemoryRouter([{ element: <PersistentStaffShell />, children: [
      { path: "/hallkeeper/today", element: <Wall /> },
      { path: "/diary", element: <Diary /> },
    ] }], { initialEntries: ["/hallkeeper/today?register=wall"] });
    routers.push(router);
    render(<RouterProvider router={router} />);
    expect(await screen.findByRole("heading", { name: "The wall" })).toBeDefined();
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByRole("link", { name: "Skip to workspace" })).toBeNull();
    expect(screen.getByRole("main").getAttribute("aria-label")).toBe("The Day Board, wall display");
    expect(drawn).toEqual(["drawn"]);

    // And the header is back with the next page.
    await act(async () => { await router.navigate("/diary"); });
    expect(await screen.findByRole("heading", { name: "The board" })).toBeDefined();
    expect(document.querySelectorAll("header.dashboard-layout-header")).toHaveLength(1);
    expect(screen.getAllByRole("main")).toHaveLength(1);
  });

  it("moves focus to the new page's workspace when a link leaves it on the old one", async () => {
    openShell("/dashboard?view=enquiries");
    await screen.findByRole("heading", { name: "The desk" });
    const diaryLink = screen.getByRole("link", { name: "Diary" });
    diaryLink.focus();
    fireEvent.click(diaryLink);
    expect(await screen.findByRole("heading", { name: "The board" })).toBeDefined();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("main")); });
  });

  it("moves focus to the workspace when the pressed link left with the old page", async () => {
    openShell("/dashboard?view=enquiries");
    fireEvent.click(await screen.findByRole("link", { name: "Open the Diary here" }));
    expect(await screen.findByRole("heading", { name: "The board" })).toBeDefined();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("main")); });
  });

  it("leaves focus in Find when the page's code arrives while Find is open (T-748)", async () => {
    // The header is drawn at once, and a page whose code is still on its way opens under it. A person who presses
    // Control+K in that time is typing in Find when the page arrives and hands its view up to the header.
    let arrive: (page: { default: () => React.ReactElement }) => void = () => undefined;
    const LateDesk = lazy(() => new Promise<{ default: () => React.ReactElement }>((resolve) => { arrive = resolve; }));
    const router = createMemoryRouter([{ element: <PersistentStaffShell />, children: [{ path: "/dashboard", element: <LateDesk /> }] }],
      { initialEntries: ["/dashboard?view=enquiries"] });
    routers.push(router);
    render(<RouterProvider router={router} />);
    await screen.findByRole("button", { name: "Find" });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const field = await screen.findByRole("combobox", { name: "Find" });
    expect(document.activeElement).toBe(field);
    await act(async () => { arrive({ default: Desk }); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: "The desk" })).toBeDefined();
    // The page's view reached the header (the workspace is named after it), and Find keeps the keys.
    expect(screen.getByRole("main").getAttribute("aria-label")).toBe("Enquiries");
    expect(document.activeElement).toBe(field);
  });

  it("leaves a menu open that was opened while the page's code was still on its way, and puts it away when the view changes", async () => {
    let arrive: (page: { default: typeof DeskWithAQuestion }) => void = () => undefined;
    const Late = lazy(() => new Promise<{ default: typeof DeskWithAQuestion }>((resolve) => { arrive = resolve; }));
    openDesk(<Late />);
    const more = await screen.findByRole("button", { name: "More" });
    fireEvent.click(more);
    expect(screen.getByRole("button", { name: "Pipeline" })).toBeTruthy();
    await act(async () => { arrive({ default: DeskWithAQuestion }); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: "The desk" })).toBeTruthy();
    await waitFor(() => { expect(screen.getByRole("button", { name: "Enquiries" }).getAttribute("aria-current")).toBe("page"); });
    expect(more.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Show the pipeline behind" }));
    await waitFor(() => { expect(more.getAttribute("aria-expanded")).toBe("false"); });
  });

  it.each(["More", "Account: Fiona Coordinator"])("leaves the keyboard in the menu %s when the page arrives under it, so that the menu stays open", async (name) => {
    let arrive: (page: { default: typeof Desk }) => void = () => undefined;
    const Late = lazy(() => new Promise<{ default: typeof Desk }>((resolve) => { arrive = resolve; }));
    openDesk(<Late />);
    const button = await screen.findByRole("button", { name });
    // A press gives the button the keyboard, as in every browser but Safari.
    button.focus();
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    await act(async () => { arrive({ default: Desk }); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: "The desk" })).toBeTruthy();
    await waitFor(() => { expect(screen.getByRole("button", { name: "Enquiries", hidden: true }).getAttribute("aria-current")).toBe("page"); });
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
  });

  it("gives the arriving page the keyboard where no menu is open", async () => {
    let arrive: (page: { default: typeof Desk }) => void = () => undefined;
    const Late = lazy(() => new Promise<{ default: typeof Desk }>((resolve) => { arrive = resolve; }));
    openDesk(<Late />);
    (await screen.findByRole("button", { name: "More" })).focus();
    await act(async () => { arrive({ default: Desk }); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: "The desk" })).toBeTruthy();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("main")); });
  });

  it("gives focus back to the Find button when Find closes after the page arrived under it, and leaves it there (T-748)", async () => {
    let arrive: (page: { default: () => React.ReactElement }) => void = () => undefined;
    const LateDesk = lazy(() => new Promise<{ default: () => React.ReactElement }>((resolve) => { arrive = resolve; }));
    const router = createMemoryRouter([{ element: <PersistentStaffShell />, children: [{ path: "/dashboard", element: <LateDesk /> }] }],
      { initialEntries: ["/dashboard?view=enquiries"] });
    routers.push(router);
    render(<RouterProvider router={router} />);
    const button = await screen.findByRole("button", { name: "Find" });
    button.focus();
    fireEvent.click(button);
    const field = await screen.findByRole("combobox", { name: "Find" });
    await waitFor(() => { expect(document.activeElement).toBe(field); });
    await act(async () => { arrive({ default: Desk }); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: "The desk" })).toBeDefined();
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Find" })).toBeNull(); });
    expect(document.activeElement).toBe(button);
    // Nothing moves it to the workspace later: the page's arrival was its place change, made while Find was open.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(document.activeElement).toBe(button);
  });

  it("leaves focus in any open modal dialog outside the workspace when the view changes behind it, not only Find (T-748)", async () => {
    const router = createMemoryRouter([{ element: <PersistentStaffShell />, children: [{ path: "/dashboard", element: <DeskWithAQuestion /> }] }],
      { initialEntries: ["/dashboard?view=enquiries"] });
    routers.push(router);
    render(<RouterProvider router={router} />);
    const answer = await screen.findByRole("textbox", { name: "Answer" });
    answer.focus();
    fireEvent.click(screen.getByRole("button", { name: "Show the pipeline behind" }));
    await waitFor(() => { expect(screen.getByRole("main").getAttribute("aria-label")).toBe("Pipeline"); });
    expect(document.activeElement).toBe(answer);
  });

  it("leaves focus in Find when the page beneath it changes in place (T-748)", async () => {
    // Find stays open over a replaced address; the page that moved under it does not take the keys from it.
    const router = openShell("/dashboard?view=enquiries");
    await screen.findByRole("heading", { name: "The desk" });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const field = await screen.findByRole("combobox", { name: "Find" });
    await act(async () => { await router.navigate("/diary", { replace: true }); });
    expect(await screen.findByRole("heading", { name: "The board" })).toBeDefined();
    expect(screen.getByRole("dialog", { name: "Find" })).toBeDefined();
    expect(document.activeElement).toBe(field);
  });

  it("puts focus in the found page's workspace when a Find result opens another page, Find opened from its button (T-748)", async () => {
    // The guard holds focus only while a modal is open: Find closes as its result opens, so the new place takes it.
    openShell("/dashboard?view=enquiries");
    await screen.findByRole("heading", { name: "The desk" });
    const button = await screen.findByRole("button", { name: "Find" });
    button.focus();
    fireEvent.click(button);
    await chooseInFind(await screen.findByRole("combobox", { name: "Find" }), "diary", /^Diary, page/u);
    expect(await screen.findByRole("heading", { name: "The board" })).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Find" })).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("main")); });
  });

  it("puts focus in the found page's workspace when a Find result opens another page, Find opened by Control+K from the old page (T-748)", async () => {
    openShell("/dashboard?view=enquiries");
    await screen.findByRole("heading", { name: "The desk" });
    screen.getByRole("link", { name: "Open the Diary here" }).focus();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await chooseInFind(await screen.findByRole("combobox", { name: "Find" }), "diary", /^Diary, page/u);
    expect(await screen.findByRole("heading", { name: "The board" })).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Find" })).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("main")); });
  });

  it("moves focus to the new page's workspace past a dialog on its way out, hidden from assistive technology (T-748)", async () => {
    // The planner's chair question, drawn for the whole app, stays for its fade after a cancel, marked aria-hidden: it
    // is no longer open, so it does not hold focus back from a new place.
    render(<div role="dialog" aria-modal="true" aria-hidden="true" aria-label="A question on its way out" />);
    openShell("/dashboard?view=enquiries");
    await screen.findByRole("heading", { name: "The desk" });
    const link = screen.getByRole("link", { name: "Open the Diary here" });
    link.focus();
    fireEvent.click(link);
    expect(await screen.findByRole("heading", { name: "The board" })).toBeDefined();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("main")); });
  });

  it("puts focus in the page Back returns to when Find is open, Find opened by Control+K from the page (T-748)", async () => {
    // Back puts Find away in the same render that shows the page it returns to, so the move to its workspace is made.
    const router = openShell("/diary");
    await screen.findByRole("heading", { name: "The board" });
    await act(async () => { await router.navigate("/dashboard?view=enquiries"); });
    await screen.findByRole("heading", { name: "The desk" });
    screen.getByRole("link", { name: "Open the Diary here" }).focus();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await screen.findByRole("combobox", { name: "Find" });
    await act(async () => { await router.navigate(-1); });
    expect(await screen.findByRole("heading", { name: "The board" })).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Find" })).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("main")); });
  });

  it("puts focus in the page Back returns to when Find is open, Find opened from its button (T-748)", async () => {
    const router = openShell("/diary");
    await screen.findByRole("heading", { name: "The board" });
    await act(async () => { await router.navigate("/dashboard?view=enquiries"); });
    await screen.findByRole("heading", { name: "The desk" });
    const button = screen.getByRole("button", { name: "Find" });
    button.focus();
    fireEvent.click(button);
    await screen.findByRole("combobox", { name: "Find" });
    await act(async () => { await router.navigate(-1); });
    expect(await screen.findByRole("heading", { name: "The board" })).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Find" })).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("main")); });
  });

  it("puts focus in the page Back returns to between two pages that hand up no view, Find opened by Control+K from the page (T-748)", async () => {
    // Most staff pages hand up only their workspace's name, so Back between two of them changes the shell's place once,
    // in the render that shows the page Back returns to. Find must be put away in that same render: a close that lands
    // any later, after the place effect has seen Find, leaves the one move held back for good.
    const router = openShell("/diary");
    await screen.findByRole("heading", { name: "The board" });
    await act(async () => { await router.navigate("/diary/hold"); });
    const title = await screen.findByLabelText("Title");
    await waitFor(() => { expect(document.activeElement).toBe(title); });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await screen.findByRole("combobox", { name: "Find" });
    await act(async () => { await router.navigate(-1); });
    expect(await screen.findByRole("heading", { name: "The board" })).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Find" })).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("main")); });
  });

  it("puts focus in the page Back returns to between two pages that hand up no view, Find opened from its button (T-748)", async () => {
    const router = openShell("/diary");
    await screen.findByRole("heading", { name: "The board" });
    await act(async () => { await router.navigate("/diary/hold"); });
    const title = await screen.findByLabelText("Title");
    await waitFor(() => { expect(document.activeElement).toBe(title); });
    const button = screen.getByRole("button", { name: "Find" });
    button.focus();
    fireEvent.click(button);
    await screen.findByRole("combobox", { name: "Find" });
    await act(async () => { await router.navigate(-1); });
    expect(await screen.findByRole("heading", { name: "The board" })).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Find" })).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("main")); });
  });

  it("counts a change of place under Find as made, so going back afterwards to where Find was opened moves focus (T-748)", async () => {
    // The order inside the place effect: a new place is taken as reached before the modal guard holds the move back.
    // Find stays over a replaced address and keeps focus; put away, then a push back to the first page is a change of
    // place like any other, and that page's workspace takes focus. Both pages leave focus alone, and hand up no view,
    // so each change of place is a single step.
    const router = openShell("/diary");
    await screen.findByRole("heading", { name: "The board" });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const field = await screen.findByRole("combobox", { name: "Find" });
    await act(async () => { await router.navigate("/hallkeeper/today", { replace: true }); });
    expect(await screen.findByRole("heading", { name: "The day" })).toBeDefined();
    expect(document.activeElement).toBe(field);
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Find" })).toBeNull(); });
    await act(async () => { await router.navigate("/diary"); });
    expect(await screen.findByRole("heading", { name: "The board" })).toBeDefined();
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("main")); });
  });

  it("leaves focus in a confirmation that asks first (an alertdialog, without aria-modal) outside the workspace when the view changes behind it (T-748)", async () => {
    openDesk(<DeskWithAnAlert />);
    const show = await screen.findByRole("button", { name: "Show the pipeline behind" });
    show.focus();
    fireEvent.click(show);
    await waitFor(() => { expect(screen.getByRole("main").getAttribute("aria-label")).toBe("Pipeline"); });
    expect(document.activeElement).toBe(show);
  });

  it("never makes later a move it held back under a modal: putting the modal away leaves focus where that left it (T-748)", async () => {
    // The rule: a change of place under an open modal moves nothing, then or after. Find put away by Escape gives
    // focus back to its opener (above); this question gives it back to nothing, and the shell does not step in.
    openDesk(<DeskWithAQuestionPutAway />);
    const show = await screen.findByRole("button", { name: "Show the pipeline behind" });
    show.focus();
    fireEvent.click(show);
    await waitFor(() => { expect(screen.getByRole("main").getAttribute("aria-label")).toBe("Pipeline"); });
    expect(document.activeElement).toBe(show);
    const putAway = screen.getByRole("button", { name: "Put the question away" });
    putAway.focus();
    fireEvent.click(putAway);
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "A question" })).toBeNull(); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(document.activeElement).not.toBe(screen.getByRole("main"));
  });

  it("leaves focus where the new page put it", async () => {
    const router = openShell("/dashboard?view=enquiries");
    await screen.findByRole("heading", { name: "The desk" });
    screen.getByRole("link", { name: "Diary" }).focus();
    await act(async () => { await router.navigate("/diary/hold"); });
    const title = await screen.findByLabelText("Title");
    await waitFor(() => { expect(document.activeElement).toBe(title); });
  });

  it("says a refusal inside the workspace, under the header, with no second main landmark", async () => {
    openShell("/dev/tools");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Access needed");
    expect(screen.getByRole("link", { name: "Back to Venviewer" }).getAttribute("href")).toBe("/");
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(screen.getByRole("main").getAttribute("aria-label")).toBe("Workspace access denied");
    expect(document.querySelector("header.dashboard-layout-header")).not.toBeNull();
    expect(screen.queryByRole("heading", { name: "Admin tools" })).toBeNull();
  });
});

describe("a page on its own", () => {
  it("still draws its own header outside the shell", async () => {
    const router = createMemoryRouter([{ path: "/diary", element: <Diary /> }], { initialEntries: ["/diary"] });
    routers.push(router);
    render(<RouterProvider router={router} />);
    expect(await screen.findByRole("heading", { name: "The board" })).toBeDefined();
    expect(document.querySelectorAll("header.dashboard-layout-header")).toHaveLength(1);
    expect(screen.getByRole("main").getAttribute("aria-label")).toBe("The Diary");
  });
});
