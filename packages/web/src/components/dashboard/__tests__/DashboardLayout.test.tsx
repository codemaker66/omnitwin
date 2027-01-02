import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useRef, useState } from "react";
import { createMemoryRouter, MemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { DashboardLayout, forgetKnownVenueNames, type DashboardView } from "../DashboardLayout.js";
import { InventoryNavigationGuard } from "../inventory/InventoryNavigationGuard.js";
import { ProtectedRoute } from "../../auth/ProtectedRoute.js";
import { pressLines, type PressInLine } from "../../../lib/press-line.js";
import { forgetUnsentWords, unsentWords } from "../../../lib/unsent-words.js";
import { openedWork } from "../../hallkeeper/line-work.js";
import { lineWorks } from "../../hallkeeper/useLineWork.js";
import { forgetAllDeskWords, keepWords, recallWords } from "../desk-words.js";
import { forgetNightsWaiting } from "../nights/nights-waiting.js";
import { forgetProposalMemory, proposalsWithWords, recallDraft, rememberDraft, updateKept } from "../proposals/proposal-memory.js";
import { PLATFORM_ROLES, USER_ROLES } from "@omnitwin/types";
import { opensDiary } from "../../../lib/role-capabilities.js";

const mocks = vi.hoisted(() => ({
  venue: vi.fn(), signOut: vi.fn(), bypass: vi.fn(), unreadCount: vi.fn(), subscribe: vi.fn(), nights: vi.fn(),
}));
// `signOut` is the provider's request that ends every session of this browser.
vi.mock("@clerk/react", () => ({
  useClerk: () => ({ client: { signedInSessions: [], removeSessions: mocks.signOut }, setActive: () => Promise.resolve() }),
}));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.venue }));
vi.mock("../../../api/night-close.js", () => ({ listNights: mocks.nights }));
vi.mock("../../../api/notifications.js", () => ({ getUnreadNotificationCount: mocks.unreadCount }));
// The live channel is the real gate with a recorded subscription, so a spec
// can push an inbox frame and see who was ever subscribed.
vi.mock("../../../lib/requests-live.js", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/requests-live.js")>("../../../lib/requests-live.js");
  return { listensForFloorRequests: actual.listensForFloorRequests, subscribeRequestsLive: mocks.subscribe };
});
vi.mock("../../../lib/e2e-auth-bypass.js", () => ({ isE2EAuthBypassEnabled: mocks.bypass }));
vi.mock("../../shared/ToastContainer.js", () => ({ ToastContainer: () => null }));
// The stub says the number it was handed, so a spec can prove the popover
// states the shell's count rather than fetching one of its own, and it says
// whether the shell asked for its list to be showing.
vi.mock("../NotificationCenter.js", () => ({
  NotificationCenter: ({ unreadCount, onUnreadChanged, expanded }: {
    readonly unreadCount: number | null; readonly onUnreadChanged: () => void; readonly expanded: boolean;
  }) => <button type="button" onClick={onUnreadChanged} data-expanded={String(expanded)}>
    {unreadCount === null ? "Notifications" : unreadCount === 0 ? "No unread notifications" : `${String(unreadCount)} unread notifications`}
  </button>,
}));

const admin: AuthUser = {
  id: "admin-1", name: "Elaine Campbell", email: "elaine@example.test",
  role: "admin", platformRole: "none", venueId: "venue-a",
};
const routers: ReturnType<typeof createMemoryRouter>[] = [];

function GuardedCorrection({ save }: { readonly save: () => Promise<void> }): React.ReactElement {
  const user = useAuthStore((state) => state.user);
  const [owned, setOwned] = useState("210");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const saveCorrection = async (): Promise<void> => {
    setBusy(true);
    try { await save(); setOwned("200"); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  };
  if (user === null) return <h1>Signed out</h1>;
  return <DashboardLayout activeView="inventory"><div id="inventory-correction">
    <InventoryNavigationGuard dirty={owned !== "200"} busy={busy} />
    <label>Owned<input disabled={busy} value={owned} onChange={(event) => { setOwned(event.target.value); }} /></label>
    <button type="button" disabled={busy} onClick={() => { void saveCorrection(); }}>Save correction</button>
    {failed ? <p role="alert">Save failed</p> : null}
  </div></DashboardLayout>;
}

function renderGuardedShell(save: () => Promise<void> = () => Promise.resolve()): void {
  const router = createMemoryRouter([{ path: "/dashboard", element: <GuardedCorrection save={save} /> }], {
    initialEntries: ["/dashboard?view=inventory"],
  });
  routers.push(router);
  render(<RouterProvider router={router} />);
}

function CurrentRoute(): React.ReactElement {
  const location = useLocation();
  return <output aria-label="Current route">{location.pathname}{location.search}</output>;
}

describe("a bare shell for the wall display (goal 19 S8)", () => {
  it("draws no header, no nav and no account menu around a page that asks for none", () => {
    render(<MemoryRouter initialEntries={["/hallkeeper/today?register=wall"]}><DashboardLayout chrome="none">
      <h1>The Day Board</h1>
    </DashboardLayout></MemoryRouter>);
    expect(screen.getByRole("heading", { level: 1, name: "The Day Board" })).toBeTruthy();
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByRole("link", { name: "Diary" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Sign Out/iu })).toBeNull();
    expect(screen.getByRole("main")).toBeTruthy();
  });
});

function renderShell({ path = "/dashboard?view=inventory", onViewChange }: {
  readonly path?: string;
  readonly onViewChange?: (view: DashboardView) => void;
} = {}): void {
  render(<MemoryRouter initialEntries={[path]}><DashboardLayout activeView="inventory" onViewChange={onViewChange}>
    <h1>Inventory workspace</h1><button type="button">Workspace action</button><CurrentRoute />
  </DashboardLayout></MemoryRouter>);
}

// A refusal's "Use another account" is a lazy chunk (ProtectedRoute.tsx);
// until it arrives the screen shows a disabled, busy stand-in. Load the chunk
// before any spec, and find the real button by `busy: false`, so no spec can
// click the stand-in while a busy machine is still transforming the module.
beforeAll(async () => { await import("../../auth/ClerkExitButton.js"); });

/** The refusal's real exit button, never the stand-in shown while it loads. */
function findRefusalExit(): Promise<HTMLElement> {
  return screen.findByRole("button", { name: "Use another account", busy: false });
}

beforeEach(() => {
  vi.clearAllMocks();
  forgetKnownVenueNames();
  mocks.venue.mockResolvedValue({ name: "Trades Hall" });
  mocks.unreadCount.mockResolvedValue(0);
  mocks.nights.mockResolvedValue({ nights: [], more: false, toLookThrough: 0 });
  mocks.subscribe.mockReturnValue(() => undefined);
  mocks.signOut.mockResolvedValue(undefined);
  mocks.bypass.mockReturnValue(false);
  useAuthStore.getState().setUser(admin);
});
afterEach(() => { cleanup(); for (const router of routers.splice(0)) router.dispose(); useAuthStore.getState().setUser(null); forgetProposalMemory(); forgetAllDeskWords(); forgetNightsWaiting(); });

describe("DashboardLayout navigation", () => {
  it("keeps the primary destinations immediate and secondary destinations behind More", async () => {
    const onViewChange = vi.fn();
    renderShell({ onViewChange });
    expect(await screen.findByText("Trades Hall")).toBeDefined();
    expect(screen.getByRole("link", { name: "Plan" }).getAttribute("href")).toBe("/plan");
    expect(screen.getByRole("link", { name: "Diary" }).getAttribute("href")).toBe("/diary");
    expect(screen.getByRole("link", { name: "Hallkeeper" }).getAttribute("href")).toBe("/hallkeeper/today");
    expect(screen.getByRole("button", { name: "Inventory" }).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("button", { name: "Enquiries" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Messages" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(await screen.findByRole("button", { name: "No unread notifications" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Venue settings" }));
    expect(onViewChange).toHaveBeenCalledWith("settings");
    expect(screen.getByRole("button", { name: "More" }).getAttribute("aria-expanded")).toBe("false");
  });

  // The board keeps the day that somebody has moved it to for as long as it stands. Its own link would change nothing there.
  it.each(["/hallkeeper/today", "/hallkeeper/rooms"])("opens the Day Board afresh from %s, by the address that forwards to it", async (path) => {
    renderShell({ path });
    await screen.findByText("Trades Hall");
    const link = screen.getByRole("link", { name: "Hallkeeper" });
    expect(link.getAttribute("aria-current")).toBe("page");
    expect(link.getAttribute("href")).toBe("/hallkeeper");
  });

  it("routes a secondary destination when the shell is used outside DashboardPage", async () => {
    renderShell({ path: "/diary" });
    await screen.findByText("Trades Hall");
    expect(screen.getByRole("link", { name: "Diary" }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: "Enquiries" }));
    expect(screen.getByLabelText("Current route").textContent).toBe("/dashboard?view=enquiries");
  });

  // A button is no link, so it says where it leads for the page's code to be
  // asked for before the press (lib/route-ahead.ts).
  it("names the address each button opens, and the same one it goes to", async () => {
    renderShell({ path: "/diary" });
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const opens = [...document.querySelectorAll<HTMLElement>("[data-opens]")];
    expect(opens.map((button) => button.textContent)).toEqual(expect.arrayContaining(["Rota", "Inventory", "Enquiries", "Proposals", "Clients"]));
    for (const link of document.querySelectorAll(".dashboard-layout-more-links button")) expect(link.getAttribute("data-opens"), link.textContent ?? "").not.toBeNull();
    const proposals = screen.getByRole("button", { name: "Proposals" });
    fireEvent.click(proposals);
    expect(screen.getByLabelText("Current route").textContent).toBe(proposals.dataset["opens"]);
  });

  it("dismisses the disclosure on Escape and returns focus to its trigger", async () => {
    renderShell();
    await screen.findByText("Trades Hall");
    const more = screen.getByRole("button", { name: "More" });
    fireEvent.click(more);
    screen.getByRole("button", { name: "Enquiries" }).focus();
    fireEvent.keyDown(document.activeElement ?? document, { key: "Escape" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(more);
  });

  it("dismisses on outside focus and never leaves both disclosures open", async () => {
    renderShell();
    await screen.findByText("Trades Hall");
    const more = screen.getByRole("button", { name: "More" });
    fireEvent.click(more);
    act(() => { screen.getByRole("button", { name: "Workspace action" }).focus(); });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("button", { name: "Sign Out" })).toBeDefined();
    fireEvent.pointerDown(screen.getByRole("main"));
    expect(screen.queryByRole("button", { name: "Sign Out" })).toBeNull();
  });

  // Venue stock is a venue-administration surface: admin and manager only
  // (goal 18 §6 decision 6b took the hallkeeper's edit). The platform tools
  // stay behind platformRole regardless of venue role.
  it.each(["staff", "hallkeeper", "planner", "sales", "caterer"])("preserves the venue inventory and platform boundaries for %s", async (role) => {
    useAuthStore.getState().setUser({ ...admin, role });
    renderShell();
    await screen.findByText("Trades Hall");
    expect(screen.queryByRole("button", { name: "Inventory" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.queryByRole("button", { name: "Admin" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Capture Factory" })).toBeNull();
    // A caterer is event-scoped: the venue dashboard offers it nothing.
    if (role === "caterer") expect(screen.queryByRole("button", { name: "Enquiries" })).toBeNull();
  });

  it("offers a venue manager the stock the API lets it write", async () => {
    useAuthStore.getState().setUser({ ...admin, role: "manager" });
    renderShell();
    await screen.findByText("Trades Hall");
    expect(screen.getByRole("button", { name: "Inventory" })).toBeDefined();
  });

  it("offers sales the commercial tabs its APIs admit, and not stock", async () => {
    useAuthStore.getState().setUser({ ...admin, role: "sales" });
    renderShell();
    await screen.findByText("Trades Hall");
    expect(screen.queryByRole("button", { name: "Inventory" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    // Proposals, the CRM pipeline and the priced analytics all gate on
    // canManageCommercial, which admits sales.
    expect(screen.getByRole("button", { name: "Proposals" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Pipeline" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Executive analytics" })).toBeDefined();
    // The Clients desk reads /clients, which gates on canReadClients — the
    // venue floor and sales (People Book design §6.7) — so the tab is offered.
    expect(screen.getByRole("button", { name: "Clients" })).toBeDefined();
    // The pending-review queue takes the review state machine's role set.
    expect(screen.queryByRole("button", { name: "Pending reviews" })).toBeNull();
  });

  it("says beside Nights how many are still to look through, asked for as the menu opens", async () => {
    mocks.nights.mockResolvedValue({ nights: [], more: false, toLookThrough: 2 });
    renderShell();
    await screen.findByText("Trades Hall");
    expect(mocks.nights).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(await screen.findByRole("button", { name: "Nights 2 to look through" })).toBeDefined();
    expect(mocks.nights.mock.calls.map(([venueId]: readonly unknown[]) => venueId)).toEqual(["venue-a"]);
    // Read again the next time it is opened: a colleague may have been through them.
    mocks.nights.mockResolvedValue({ nights: [], more: false, toLookThrough: 0 });
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(await screen.findByRole("button", { name: "Nights" })).toBeDefined();
  });

  it("says no number of nights that it could not read", async () => {
    mocks.nights.mockRejectedValue(new Error("offline"));
    renderShell();
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    await waitFor(() => { expect(mocks.nights).toHaveBeenCalledOnce(); });
    expect(screen.getByRole("button", { name: "Nights" })).toBeDefined();
  });

  it.each(["hallkeeper", "sales"])("offers %s no nights, and does not ask for their number", async (role) => {
    useAuthStore.getState().setUser({ ...admin, role });
    renderShell();
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("button", { name: "Enquiries" })).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Nights/u })).toBeNull();
    expect(mocks.nights).not.toHaveBeenCalled();
  });

  it("preserves platform tools without granting venue stock authority", async () => {
    useAuthStore.getState().setUser({ ...admin, role: "staff", platformRole: "admin" });
    renderShell();
    await screen.findByText("Trades Hall");
    expect(screen.queryByRole("button", { name: "Inventory" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("button", { name: "Admin" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Capture Factory" })).toBeDefined();
  });

  it("signs out of both Clerk and the local auth store", async () => {
    renderShell();
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
    expect(screen.getByText("elaine@example.test")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    expect(mocks.signOut).toHaveBeenCalledOnce();
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
  });

  it("lets go of the change record's set-aside entries, which can hold a person's note, when that person signs out", async () => {
    useActionLogStore.getState().reset();
    useActionLogStore.getState().beginLog("cfg-signed-out");
    const kept = {
      id: "00000000-0000-4000-8000-000000000123", actor: { kind: "operator" as const }, intent: "object.update",
      payload: { notes: "Table 5, seat 4: severe peanut allergy" }, inverse: { notes: "" },
      provenance: { surface: "planner" }, ts: "2026-12-11T10:00:00.000Z",
    };
    useActionLogStore.getState().setAsideAction("cfg-signed-out", kept, "refused", 120);
    renderShell();
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    expect(mocks.signOut).toHaveBeenCalledOnce();
    expect(useActionLogStore.getState().setAside).toEqual([]);
  });

  it("lets go of the set-aside entries too when the person discards kept layout changes to sign out", async () => {
    const mine = "venviewer:planner-draft:admin-1:cfg-1";
    localStorage.setItem(mine, JSON.stringify({ version: 1, updatedAtMs: Date.now(), hasUnsavedLocalChanges: true }));
    useActionLogStore.getState().reset();
    useActionLogStore.getState().beginLog("cfg-signed-out");
    useActionLogStore.getState().setAsideAction("cfg-signed-out", {
      id: "00000000-0000-4000-8000-000000000124", actor: { kind: "operator" as const }, intent: "object.update",
      payload: { notes: "Table 5, seat 4: severe peanut allergy" }, inverse: { notes: "" },
      provenance: { surface: "planner" }, ts: "2026-12-11T10:00:00.000Z",
    }, "refused", 120);
    try {
      renderShell();
      await screen.findByText("Trades Hall");
      fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
      fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
      fireEvent.click(await screen.findByRole("button", { name: "Discard and sign out" }));
      await waitFor(() => { expect(mocks.signOut).toHaveBeenCalledOnce(); });
      expect(useActionLogStore.getState().setAside).toEqual([]);
    } finally {
      localStorage.removeItem(mine);
    }
  });

  it("keeps local fixture sign-out independent from Clerk", async () => {
    mocks.bypass.mockReturnValue(true);
    renderShell();
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    expect(mocks.signOut).not.toHaveBeenCalled();
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
  });

  it("discards a prior venue response and clears the old identity while switching venues", async () => {
    let resolveOld: ((value: { name: string }) => void) | undefined;
    mocks.venue.mockImplementation((venueId: string) => venueId === "venue-a"
      ? new Promise<{ name: string }>((resolve) => { resolveOld = resolve; })
      : Promise.resolve({ name: "Current venue" }));
    renderShell();
    expect(screen.getByText("Opening venue…")).toBeDefined();
    // One line of the header, whatever it says: a second one moved the page below it on a phone.
    expect(document.querySelector(".dashboard-layout-venue")?.children).toHaveLength(1);
    act(() => { useAuthStore.getState().setUser({ ...admin, venueId: "venue-b" }); });
    expect(await screen.findByText("Current venue")).toBeDefined();
    await act(async () => { resolveOld?.({ name: "Old venue" }); await Promise.resolve(); });
    expect(screen.queryByText("Old venue")).toBeNull();
    await waitFor(() => { expect(screen.queryByText("Opening venue…")).toBeNull(); });
  });

  it.each([false, true])("guards the entire sign-out action and restores the stock field (local fixture: %s)", async (localFixture) => {
    mocks.bypass.mockReturnValue(localFixture);
    renderGuardedShell();
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    await screen.findByRole("dialog", { name: "Sign out with an unfinished correction?" });
    expect(useAuthStore.getState().user).toEqual(admin);
    expect(mocks.signOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByLabelText("Owned")); });
    expect(screen.getByLabelText<HTMLInputElement>("Owned").value).toBe("210");
    fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard and sign out" }));
    expect(await screen.findByRole("heading", { name: "Signed out" })).toBeDefined();
    expect(mocks.signOut).toHaveBeenCalledTimes(localFixture ? 0 : 1);
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
  });

  it("holds both auth changes until the in-flight stock save is confirmed", async () => {
    let confirm: (() => void) | undefined;
    const saved = new Promise<void>((resolve) => { confirm = resolve; });
    renderGuardedShell(() => saved);
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
    fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    await screen.findByRole("dialog", { name: "Saving your stock correction" });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Discard and sign out" }).disabled).toBe(true);
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user).toEqual(admin);
    await act(async () => { confirm?.(); await saved; });
    expect(await screen.findByRole("heading", { name: "Signed out" })).toBeDefined();
    expect(mocks.signOut).toHaveBeenCalledOnce();
  });

  it.each([false, true])("asks before signing out with proposal words not saved, keeping them on Cancel (local fixture: %s)", async (localFixture) => {
    mocks.bypass.mockReturnValue(localFixture);
    const words = { message: "Words not yet saved.", capacityNote: "", lines: [] };
    rememberDraft("admin-1", "p1", { composer: 1, start: 1, draft: words });
    updateKept("admin-1", () => ({ p2: [{ draft: words, composer: 2, why: null }] }));
    renderShell();
    await screen.findByText("Trades Hall");
    const account = screen.getByRole("button", { name: "Account: Elaine Campbell" });
    fireEvent.click(account);
    // As a click gives a button focus, in the menu that then closes.
    const signOutButton = screen.getByRole("button", { name: "Sign Out" });
    signOutButton.focus();
    fireEvent.click(signOutButton);
    const question = await screen.findByRole("dialog", { name: "Sign out with proposal words not saved?" });
    expect(question.textContent).toContain("What you wrote for 2 proposals is not saved yet. It is still on the Proposals desk; signing out loses it.");
    expect(useAuthStore.getState().user).toEqual(admin);
    expect(mocks.signOut).not.toHaveBeenCalled();
    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => { expect(document.activeElement).toBe(account); });
    expect(account.getAttribute("aria-expanded")).toBe("false");
    expect(recallDraft("admin-1", "p1")?.draft).toBe(words);
    fireEvent.click(account);
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard and sign out" }));
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
    expect(mocks.signOut).toHaveBeenCalledTimes(localFixture ? 0 : 1);
    expect(proposalsWithWords("admin-1")).toBe(0);
  });

  it("names every kind of words not finished with in one question at sign-out, and forgets them all on Discard", async () => {
    keepWords("admin-1", "email", "h1", { from: { bookingId: "h1", to: null, subject: "Your date", body: "Dear Jane," }, body: "My own words", taken: false });
    renderShell();
    await screen.findByText("Trades Hall");
    const ask = async (): Promise<HTMLElement> => {
      fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
      fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
      return screen.findByRole("dialog", { name: "Sign out with words not saved?" });
    };
    const alone = await ask();
    expect(alone.textContent).toContain("You have not finished with an email to a client. Signing out loses what you wrote.");
    fireEvent.click(within(alone).getByRole("button", { name: "Cancel" }));
    expect(recallWords("admin-1", "email", "h1")?.body).toBe("My own words");

    rememberDraft("admin-1", "p1", { composer: 1, start: 1, draft: { message: "Words not yet saved.", capacityNote: "", lines: [] } });
    const both = await ask();
    expect(both.textContent).toContain("You have not finished with one proposal and an email to a client. Signing out loses what you wrote.");
    fireEvent.click(within(both).getByRole("button", { name: "Discard and sign out" }));
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
    expect(recallWords("admin-1", "email", "h1")).toBeNull();
    expect(proposalsWithWords("admin-1")).toBe(0);
  });

  it("asks at sign-out about a message written and not sent, keeps it on Cancel, and forgets it on Discard", async () => {
    const messages = unsentWords<string>((words) => words === "" ? 0 : 1, () => "a message about a slot");
    messages.change("admin-1", "slot", () => "Yes, ten more is fine.");
    messages.change("someone-else", "slot", () => "Theirs.");
    try {
      renderShell();
      await screen.findByText("Trades Hall");
      const ask = async (): Promise<HTMLElement> => {
        fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
        fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
        return screen.findByRole("dialog", { name: "Sign out with words not saved?" });
      };
      const question = await ask();
      expect(question.textContent).toContain("You have not finished with a message about a slot. Signing out loses what you wrote.");
      fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
      expect(messages.recall("admin-1", "slot")).toBe("Yes, ten more is fine.");
      expect(mocks.signOut).not.toHaveBeenCalled();
      fireEvent.click(within(await ask()).getByRole("button", { name: "Discard and sign out" }));
      await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
      expect(messages.recall("admin-1", "slot")).toBeNull();
      expect(messages.recall("someone-else", "slot")).toBe("Theirs.");
    } finally {
      forgetUnsentWords();
    }
  });

  describe("with presses that are still on their way", () => {
    const calls = pressLines<PressInLine, null>((count) => `who was rung (${String(count)})`);
    /** Two presses, the second behind the first: the first is answered when a case says. */
    const twoOnTheirWay = (): { readonly second: ReturnType<typeof vi.fn<() => Promise<void>>>; readonly answered: () => Promise<void> } => {
      let answer: () => void = () => undefined;
      const second = vi.fn(() => Promise.resolve());
      calls.join("admin-1", "dinner", { send: () => new Promise<void>((done) => { answer = done; }) });
      calls.join("admin-1", "dinner", { send: second });
      return { second, answered: () => act(async () => { answer(); await new Promise((rested) => { setTimeout(rested, 0); }); }) };
    };
    const signOut = (): void => {
      fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
      fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    };

    it("asks before signing out over them, sends them all to whoever stays, and says when nothing is left to wait for", async () => {
      renderShell();
      await screen.findByText("Trades Hall");
      const { second, answered } = twoOnTheirWay();
      signOut();
      const question = await screen.findByRole("dialog", { name: "Sign out before everything is sent?" });
      expect(question.textContent).toContain("Still on its way: who was rung (2). If you sign out now, what has not been sent yet is not saved.");
      await answered();
      expect(second).toHaveBeenCalledOnce();
      // The question goes by what is so while it stands.
      const done = screen.getByRole("dialog", { name: "Sign out?" });
      expect(done.textContent).toContain("Nothing is on its way any more. The page says what came of it.");
      expect(mocks.signOut).not.toHaveBeenCalled();
      fireEvent.click(within(done).getByRole("button", { name: "Stay signed in" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      signOut();
      await waitFor(() => { expect(mocks.signOut).toHaveBeenCalledOnce(); });
    });

    it("sends none of what still waits once they have chosen to sign out", async () => {
      renderShell();
      await screen.findByText("Trades Hall");
      const { second, answered } = twoOnTheirWay();
      signOut();
      fireEvent.click(await screen.findByRole("button", { name: "Sign out now" }));
      await answered();
      await waitFor(() => { expect(mocks.signOut).toHaveBeenCalledOnce(); });
      expect(second).not.toHaveBeenCalled();
    });

    it("names them in the question about words that are not saved", async () => {
      keepWords("admin-1", "email", "h1", { from: { bookingId: "h1", to: null, subject: "Your date", body: "Dear Jane," }, body: "My own words", taken: false });
      renderShell();
      await screen.findByText("Trades Hall");
      const { second, answered } = twoOnTheirWay();
      signOut();
      const question = await screen.findByRole("dialog", { name: "Sign out with words not saved?" });
      expect(question.textContent).toContain("You have not finished with an email to a client. Signing out loses what you wrote.\nStill on its way: who was rung (2). If you sign out now, what has not been sent yet is not saved.");
      fireEvent.click(within(question).getByRole("button", { name: "Discard and sign out" }));
      await answered();
      expect([second.mock.calls.length, recallWords("admin-1", "email", "h1")]).toEqual([0, null]);
    });
  });

  it("asks at sign-out about a line of a setup sheet that was typed for and not changed, and forgets it on Discard", async () => {
    const work = openedWork({ key: "table", name: "Round table", qty: 12, notes: "" }, { version: 3, eventId: "e1", mayChange: true, made: [], lines: [], otherPlans: [] });
    lineWorks.change("admin-1", "layout|e1", () => new Map([["table", { ...work, draft: { ...work.draft, quantity: "13" } }]]));
    try {
      renderShell();
      await screen.findByText("Trades Hall");
      fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
      fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
      const question = await screen.findByRole("dialog", { name: "Sign out with words not saved?" });
      expect(question.textContent).toContain("You have not finished with a change to a line of a setup sheet. Signing out loses what you wrote.");
      fireEvent.click(within(question).getByRole("button", { name: "Discard and sign out" }));
      await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
      expect(lineWorks.recall("admin-1", "layout|e1")).toBeNull();
    } finally {
      forgetUnsentWords();
    }
  });

  it("asks before signing out with layout changes kept on this device, and takes them off it on Discard", async () => {
    const mine = "venviewer:planner-draft:admin-1:cfg-1";
    const theirs = "venviewer:planner-draft:someone-else:cfg-9";
    localStorage.setItem(mine, JSON.stringify({ version: 1, updatedAtMs: Date.now(), hasUnsavedLocalChanges: true }));
    localStorage.setItem(theirs, JSON.stringify({ version: 1, updatedAtMs: Date.now(), hasUnsavedLocalChanges: true }));
    try {
      renderShell();
      await screen.findByText("Trades Hall");
      fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
      fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
      const question = await screen.findByRole("dialog", { name: "Sign out with layout changes not saved?" });
      expect(question.textContent).toContain("Your changes to one layout are not saved yet. They are kept on this device; signing out removes them.");
      fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
      expect(localStorage.getItem(mine)).not.toBeNull();
      expect(mocks.signOut).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
      fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
      fireEvent.click(await screen.findByRole("button", { name: "Discard and sign out" }));
      await waitFor(() => { expect(mocks.signOut).toHaveBeenCalledOnce(); });
      expect(localStorage.getItem(mine)).toBeNull();
      // Only this person's: whoever else uses this browser keeps theirs.
      expect(localStorage.getItem(theirs)).not.toBeNull();
    } finally {
      localStorage.removeItem(mine);
      localStorage.removeItem(theirs);
    }
  });

  it("returns to the account button on Cancel when the click left focus on the page, as Safari's does", async () => {
    rememberDraft("admin-1", "p1", { composer: 1, start: 1, draft: { message: "Words not yet saved.", capacityNote: "", lines: [] } });
    renderShell();
    await screen.findByText("Trades Hall");
    const account = screen.getByRole("button", { name: "Account: Elaine Campbell" });
    fireEvent.click(account);
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Sign out with proposal words not saved?" })).getByRole("button", { name: "Cancel" }));
    await waitFor(() => { expect(document.activeElement).toBe(account); });
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it("signs out at once when the person has no words waiting, leaving another account's alone", async () => {
    const words = { message: "Someone else's words.", capacityNote: "", lines: [] };
    rememberDraft("someone-else", "p1", { composer: 1, start: 1, draft: words });
    renderShell();
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.signOut).toHaveBeenCalledOnce();
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
    expect(recallDraft("someone-else", "p1")?.draft).toBe(words);
    // Signed out, leaving the page is not held up by the words left on it.
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(false);
  });

  it("asks about proposal words once an unfinished correction has been discarded", async () => {
    rememberDraft("admin-1", "p1", { composer: 1, start: 1, draft: { message: "Words not yet saved.", capacityNote: "", lines: [] } });
    renderGuardedShell();
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    const correction = await screen.findByRole("dialog", { name: "Sign out with an unfinished correction?" });
    fireEvent.click(within(correction).getByRole("button", { name: "Discard and sign out" }));
    const question = await screen.findByRole("dialog", { name: "Sign out with proposal words not saved?" });
    expect(question.textContent).toContain("What you wrote for one proposal is not saved yet.");
    expect(mocks.signOut).not.toHaveBeenCalled();
    fireEvent.click(within(question).getByRole("button", { name: "Discard and sign out" }));
    expect(await screen.findByRole("heading", { name: "Signed out" })).toBeDefined();
    expect(mocks.signOut).toHaveBeenCalledOnce();
    expect(recallDraft("admin-1", "p1")).toBeNull();
  });

  it("asks the same from a refusal's Use another account inside the shell, and returns to it on Cancel", async () => {
    rememberDraft("admin-1", "p1", { composer: 1, start: 1, draft: { message: "Words not yet saved.", capacityNote: "", lines: [] } });
    render(<MemoryRouter initialEntries={["/dashboard?view=inventory"]}><DashboardLayout activeView="inventory">
      <ProtectedRoute allowedRoles={["hallkeeper"]}><h1>Hallkeeper page</h1></ProtectedRoute>
    </DashboardLayout></MemoryRouter>);
    await screen.findByText("Trades Hall");
    const other = await findRefusalExit();
    other.focus();
    fireEvent.click(other);
    const question = await screen.findByRole("dialog", { name: "Sign out with proposal words not saved?" });
    expect(mocks.signOut).not.toHaveBeenCalled();
    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    // A frame on, once the question has handed focus back, it is still there.
    await act(async () => { await new Promise((resolve) => { requestAnimationFrame(() => { resolve(undefined); }); }); });
    expect(document.activeElement).toBe(other);
    expect(useAuthStore.getState().user).toEqual(admin);
    fireEvent.click(other);
    fireEvent.click(await screen.findByRole("button", { name: "Discard and sign out" }));
    await waitFor(() => { expect(mocks.signOut).toHaveBeenCalledOnce(); });
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
    expect(recallDraft("admin-1", "p1")).toBeNull();
  });

  it.each([false, true])("signs out at once from a refusal outside the shell, where there is nothing to ask (local fixture: %s)", async (localFixture) => {
    mocks.bypass.mockReturnValue(localFixture);
    rememberDraft("admin-1", "p1", { composer: 1, start: 1, draft: { message: "Words not yet saved.", capacityNote: "", lines: [] } });
    render(<MemoryRouter initialEntries={["/hallkeeper/config-1"]}><ProtectedRoute allowedRoles={["hallkeeper"]}><h1>Sheet</h1></ProtectedRoute></MemoryRouter>);
    fireEvent.click(await findRefusalExit());
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.signOut).toHaveBeenCalledTimes(localFixture ? 0 : 1);
  });

  it("asks from a refusal outside the shell about layout changes kept on this device, and takes this person's off it on Discard", async () => {
    const mine = "venviewer:planner-draft:admin-1:cfg-1";
    const theirs = "venviewer:planner-draft:someone-else:cfg-9";
    localStorage.setItem(mine, JSON.stringify({ version: 1, updatedAtMs: Date.now(), hasUnsavedLocalChanges: true }));
    localStorage.setItem(theirs, JSON.stringify({ version: 1, updatedAtMs: Date.now(), hasUnsavedLocalChanges: true }));
    useActionLogStore.getState().reset();
    useActionLogStore.getState().beginLog("cfg-signed-out");
    useActionLogStore.getState().setAsideAction("cfg-signed-out", {
      id: "00000000-0000-4000-8000-000000000125", actor: { kind: "operator" as const }, intent: "object.update",
      payload: { notes: "Table 5, seat 4: severe peanut allergy" }, inverse: { notes: "" },
      provenance: { surface: "planner" }, ts: "2026-12-11T10:00:00.000Z",
    }, "refused", 120);
    try {
      render(<MemoryRouter initialEntries={["/hallkeeper/config-1"]}><ProtectedRoute allowedRoles={["hallkeeper"]}><h1>Sheet</h1></ProtectedRoute></MemoryRouter>);
      const other = await findRefusalExit();
      other.focus();
      fireEvent.click(other);
      const question = await screen.findByRole("dialog", { name: "Sign out with layout changes not saved?" });
      expect(question.textContent).toContain("Your changes to one layout are not saved yet. They are kept on this device; signing out removes them.");
      fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
      // Staying: nothing has gone, and the way out is still where it was.
      expect(localStorage.getItem(mine)).not.toBeNull();
      expect(mocks.signOut).not.toHaveBeenCalled();
      expect(useAuthStore.getState().user).toEqual(admin);
      await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });

      fireEvent.click(await findRefusalExit());
      fireEvent.click(await screen.findByRole("button", { name: "Discard and sign out" }));
      await waitFor(() => { expect(mocks.signOut).toHaveBeenCalledOnce(); });
      expect(localStorage.getItem(mine)).toBeNull();
      // Only this person's: whoever else uses this browser keeps theirs.
      expect(localStorage.getItem(theirs)).not.toBeNull();
      expect(useActionLogStore.getState().setAside).toEqual([]);
      await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
    } finally {
      localStorage.removeItem(mine);
      localStorage.removeItem(theirs);
    }
  });

  it("takes this person's expired layout work off the device from a refusal outside the shell, without a question", async () => {
    // Past its thirty days a kept draft is no longer offered back, so there is
    // nothing to ask about; it is still this person's, and still goes.
    const stale = "venviewer:planner-draft:admin-1:cfg-old";
    localStorage.setItem(stale, JSON.stringify({ version: 1, updatedAtMs: Date.now() - 31 * 24 * 60 * 60 * 1000, hasUnsavedLocalChanges: true }));
    try {
      render(<MemoryRouter initialEntries={["/hallkeeper/config-1"]}><ProtectedRoute allowedRoles={["hallkeeper"]}><h1>Sheet</h1></ProtectedRoute></MemoryRouter>);
      fireEvent.click(await findRefusalExit());
      await waitFor(() => { expect(mocks.signOut).toHaveBeenCalledOnce(); });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(localStorage.getItem(stale)).toBeNull();
    } finally {
      localStorage.removeItem(stale);
    }
  });

  it("asks from a refusal inside the shell with the local fixture too", async () => {
    mocks.bypass.mockReturnValue(true);
    rememberDraft("admin-1", "p1", { composer: 1, start: 1, draft: { message: "Words not yet saved.", capacityNote: "", lines: [] } });
    render(<MemoryRouter initialEntries={["/dashboard?view=inventory"]}><DashboardLayout activeView="inventory">
      <ProtectedRoute allowedRoles={["hallkeeper"]}><h1>Hallkeeper page</h1></ProtectedRoute>
    </DashboardLayout></MemoryRouter>);
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    const question = await screen.findByRole("dialog", { name: "Sign out with proposal words not saved?" });
    expect(useAuthStore.getState().user).toEqual(admin);
    fireEvent.click(within(question).getByRole("button", { name: "Discard and sign out" }));
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
    expect(recallDraft("admin-1", "p1")).toBeNull();
  });

  it("retains auth and the dirty correction after an unsuccessful held save", async () => {
    let rejectSave: ((reason: Error) => void) | undefined;
    const saved = new Promise<void>((_resolve, reject) => { rejectSave = reject; });
    renderGuardedShell(() => saved);
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
    fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    await screen.findByRole("dialog", { name: "Saving your stock correction" });
    await act(async () => { rejectSave?.(new Error("Network unavailable")); await saved.catch(() => undefined); });
    await screen.findByRole("dialog", { name: "Sign out with an unfinished correction?" });
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user).toEqual(admin);
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByLabelText("Owned")); });
    expect(screen.getByLabelText<HTMLInputElement>("Owned").value).toBe("210");
  });
});

// ---------------------------------------------------------------------------
// The unread count belongs on the row you can see
//
// NotificationCenter renders its badge inside the More popover, which is
// `hidden` until opened — so "unread count on the visible nav" was not met:
// nothing on screen said a change had landed. The chip below sits in the nav
// landmark itself.
//
// happy-dom applies no CSS, so these cases pin the STRUCTURE the widths rely
// on rather than a rendered layout: the chip is inside <nav>, it is reachable
// while the popover is closed (a `hidden` subtree is out of the accessibility
// tree, which is exactly why the badge was not), and the popover's own
// contents stay where they were. The widths are set because the nav is a grid
// row of its own below 960px and a flex row above it, and the chip must live
// on both.
// ---------------------------------------------------------------------------
describe("unread notifications on the visible nav", () => {
  const widths = [390, 1366];

  function atWidth(width: number, run: () => Promise<void>): Promise<void> {
    const previous = Object.getOwnPropertyDescriptor(window, "innerWidth");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    window.dispatchEvent(new Event("resize"));
    return run().finally(() => {
      if (previous === undefined) return;
      Object.defineProperty(window, "innerWidth", previous);
    });
  }

  for (const width of widths) {
    it(`shows the unread count in the nav row at ${String(width)}px, without opening anything`, async () => {
      mocks.unreadCount.mockResolvedValue(2);
      await atWidth(width, async () => {
        renderShell();
        const chip = await screen.findByRole("button", { name: "Notifications: 2 unread" });
        const navigation = screen.getByRole("navigation", { name: "Staff dashboard" });
        expect(navigation.contains(chip)).toBe(true);
        expect(chip.getAttribute("aria-expanded")).toBe("false");
        // The popover — and the count it states — is still closed.
        expect(screen.queryByRole("button", { name: "2 unread notifications" })).toBeNull();
        expect(mocks.unreadCount).toHaveBeenCalledTimes(1);
      });
    });
  }

  it("opens the popover from the chip with the list showing, and More on its links", async () => {
    mocks.unreadCount.mockResolvedValue(2);
    renderShell();
    const chip = await screen.findByRole("button", { name: "Notifications: 2 unread" });
    fireEvent.click(chip);
    // One number from one source: the panel says the chip's count.
    const panel = screen.getByRole("button", { name: "2 unread notifications" });
    expect(screen.getByRole("button", { name: "More" }).getAttribute("aria-expanded")).toBe("true");
    // The bell was pressed to read notifications, so they are already showing.
    expect(panel.getAttribute("data-expanded")).toBe("true");
    fireEvent.click(chip);
    expect(screen.queryByRole("button", { name: "2 unread notifications" })).toBeNull();

    // More was pressed to go somewhere: its links, with the list folded away.
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("button", { name: "2 unread notifications" }).getAttribute("data-expanded")).toBe("false");
    expect(screen.getByRole("heading", { level: 2, name: "Notifications" })).toBeDefined();
  });

  it.each([
    ["a press", (menu: HTMLElement) => { fireEvent.pointerDown(menu); }],
    ["the wheel", (menu: HTMLElement) => { fireEvent.wheel(menu); }],
    ["a key", (menu: HTMLElement) => { fireEvent.keyDown(menu); }],
    ["the focus", (menu: HTMLElement) => { fireEvent.focusIn(menu); }],
    ["a screen reader's scroll back up", (menu: HTMLElement) => { menu.scrollTop = 120; fireEvent.scroll(menu); }],
    ["a screen reader's scroll further down", (menu: HTMLElement) => { menu.scrollTop = 640; fireEvent.scroll(menu); }],
  ] as const)("brings the list up as it grows, and no more once the menu is used: %s", async (_how, use) => {
    const watching = new Map<Element, () => void>();
    vi.stubGlobal("ResizeObserver", class implements ResizeObserver {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe(element: Element): void { watching.set(element, () => { this.callback([], this); }); }
      unobserve(element: Element): void { watching.delete(element); }
      disconnect(): void { watching.clear(); }
    });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    mocks.unreadCount.mockResolvedValue(1);
    renderShell();
    const chip = await screen.findByRole("button", { name: "Notifications: 1 unread" });
    const block = screen.getByRole("heading", { level: 2, name: "Notifications", hidden: true }).parentElement;
    const menu = block?.parentElement;
    if (block === null || menu === null || menu === undefined) throw new Error("expected the list in its menu");
    // Nothing is laid out here: the list begins 444 px down a menu padded by
    // 18, of which 300 px show.
    let length = 1_000;
    menu.style.paddingTop = "18px";
    Object.defineProperties(menu, { clientHeight: { value: 300 }, scrollHeight: { get: () => length } });
    Object.defineProperty(block, "offsetTop", { value: 444 });
    fireEvent.click(chip);
    expect(menu.scrollTop).toBe(426);
    // Its own scroll is heard too, and is nobody's use of the menu.
    fireEvent.scroll(menu);
    // Nor is the browser's, which pulls the menu back to its end as the list
    // gets shorter: "Nothing waiting on you." once it is asked for, and then one comes.
    length = 504;
    menu.scrollTop = 204;
    fireEvent.scroll(menu);
    length = 1_000;
    act(() => { watching.get(block)?.(); });
    expect(menu.scrollTop).toBe(426);
    use(menu);
    menu.scrollTop = 0;
    act(() => { watching.get(block)?.(); });
    expect(menu.scrollTop).toBe(0);
  });

  it("gives the header the ivory register its notifications read", async () => {
    renderShell();
    await screen.findByText("Trades Hall");
    expect(screen.getByRole("banner").getAttribute("data-register")).toBe("ivory");
  });

  it("re-reads the count when the popover closes, because reading happens inside it", async () => {
    mocks.unreadCount.mockResolvedValue(2);
    renderShell();
    await screen.findByRole("button", { name: "Notifications: 2 unread" });
    expect(mocks.unreadCount).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    mocks.unreadCount.mockResolvedValue(0);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    await waitFor(() => { expect(screen.queryByRole("button", { name: /^Notifications:/u })).toBeNull(); });
    expect(mocks.unreadCount).toHaveBeenCalledTimes(2);
  });

  it("re-reads the count the moment the panel reads a notification", async () => {
    mocks.unreadCount.mockResolvedValue(2);
    renderShell();
    fireEvent.click(await screen.findByRole("button", { name: "Notifications: 2 unread" }));
    mocks.unreadCount.mockResolvedValue(1);
    fireEvent.click(screen.getByRole("button", { name: "2 unread notifications" }));
    expect(await screen.findByRole("button", { name: "Notifications: 1 unread" })).toBeDefined();
    expect(screen.getByRole("button", { name: "1 unread notifications" })).toBeDefined();
  });

  it("counts past a page: the exact number in its name, 99+ on the chip", async () => {
    mocks.unreadCount.mockResolvedValue(123);
    renderShell();
    const chip = await screen.findByRole("button", { name: "Notifications: 123 unread" });
    expect(chip.textContent).toBe("99+");
  });

  it("shows no chip when there is nothing unread, and none when the call fails", async () => {
    renderShell();
    await screen.findByText("Trades Hall");
    expect(screen.queryByRole("button", { name: /^Notifications:/u })).toBeNull();
    cleanup();
    mocks.unreadCount.mockRejectedValue(new Error("notifications unavailable"));
    renderShell();
    await screen.findByText("Trades Hall");
    expect(screen.queryByRole("button", { name: /^Notifications:/u })).toBeNull();
    expect(screen.getByRole("button", { name: "More" })).toBeDefined();
    // An unread number nobody could read is not stated anywhere.
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(await screen.findByRole("button", { name: "Notifications" })).toBeDefined();
  });

  it("re-reads the count when an inbox frame arrives for someone on the floor", async () => {
    let listener: ((event: { readonly kind: string }) => void) | null = null;
    mocks.subscribe.mockImplementation((next: (event: { readonly kind: string }) => void) => {
      listener = next;
      return () => { listener = null; };
    });
    renderShell();
    await screen.findByText("Trades Hall");
    await waitFor(() => { expect(mocks.unreadCount).toHaveBeenCalledTimes(1); });
    expect(listener).not.toBeNull();
    mocks.unreadCount.mockResolvedValue(3);
    act(() => { listener?.({ kind: "notification" }); });
    expect(await screen.findByRole("button", { name: "Notifications: 3 unread" })).toBeDefined();
  });

  it("opens no live channel for someone it could carry nothing to", async () => {
    useAuthStore.getState().setUser({ ...admin, id: "sales-1", role: "sales" });
    renderShell();
    await screen.findByText("Trades Hall");
    await waitFor(() => { expect(mocks.unreadCount).toHaveBeenCalled(); });
    // The count is still read, because the inbox belongs to everybody; the
    // socket is not opened, because no request frame is ever addressed here.
    expect(mocks.subscribe).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// T-635 N2, orientation: every page wears its own shell, so the header read
// the venue again on each move and showed "Your venue" and "Opening venue…";
// the tab said nothing of where you were; choosing a view left focus on a
// menu that had closed; and the wordmark sent a hallkeeper to the dashboard.
// ---------------------------------------------------------------------------
describe("DashboardLayout orientation", () => {
  function renderView(view: DashboardView, onViewChange?: (view: DashboardView) => void): ReturnType<typeof render> {
    return render(<MemoryRouter initialEntries={[`/dashboard?view=${view}`]}>
      <DashboardLayout activeView={view} onViewChange={onViewChange}><h2>{view} heading</h2></DashboardLayout>
    </MemoryRouter>);
  }

  it("shows a venue name already read at once on the next page, and still re-reads it", async () => {
    const first = renderView("proposals");
    expect(await screen.findByText("Trades Hall")).toBeDefined();
    first.unmount();

    mocks.venue.mockReturnValue(new Promise(() => undefined));
    render(<MemoryRouter initialEntries={["/diary"]}><DashboardLayout mainLabel="Diary"><h1>Diary</h1></DashboardLayout></MemoryRouter>);
    expect(screen.getByText("Trades Hall")).toBeDefined();
    expect(screen.queryByText("Your venue")).toBeNull();
    expect(screen.queryByText("Opening venue…")).toBeNull();
    expect(mocks.venue).toHaveBeenCalledTimes(2);
  });

  it("says a known name at once when the account's venue changes while the one before is still being read", async () => {
    renderView("proposals").unmount();
    await waitFor(() => { expect(mocks.venue).toHaveBeenCalledTimes(1); });
    mocks.venue.mockReturnValue(new Promise(() => undefined));
    useAuthStore.getState().setUser({ ...admin, venueId: "00000000-0000-4000-8000-0000000000ee" });
    renderView("proposals");
    expect(screen.getByText("Opening venue…")).toBeDefined();
    act(() => { useAuthStore.getState().setUser(admin); });
    expect(screen.getByText("Trades Hall")).toBeDefined();
    expect(screen.queryByText("Opening venue…")).toBeNull();
  });

  it("says in the header when an account is not connected to a venue, and reads no venue", () => {
    useAuthStore.getState().setUser({ ...admin, venueId: null });
    renderView("proposals");
    expect(screen.getByText("No venue yet")).toBeDefined();
    expect(mocks.venue).not.toHaveBeenCalled();
    cleanup();
    // A platform admin's own place is the platform.
    useAuthStore.getState().setUser({ ...admin, venueId: null, platformRole: "admin" });
    renderView("proposals");
    expect(screen.getByText("Venviewer Platform")).toBeDefined();
    expect(screen.queryByText("No venue yet")).toBeNull();
  });

  it("says the venue name is unavailable when it cannot be read, rather than a placeholder", async () => {
    mocks.venue.mockRejectedValue(new Error("offline"));
    renderView("proposals");
    expect(await screen.findByText("Venue name unavailable")).toBeDefined();
  });

  describe("a venue name that could not be read", () => {
    const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

    it("is asked for again every half minute, saying so all the while, until it is read", async () => {
      mocks.venue.mockRejectedValue(new Error("offline"));
      renderView("proposals");
      await pass(0);
      expect(screen.getByText("Venue name unavailable")).toBeDefined();
      await pass(29_999);
      expect(mocks.venue).toHaveBeenCalledTimes(1);
      // One that stays out is not asked for a second time beside itself, and the words do not go back to "Opening venue…".
      let answer = (_venue: { readonly name: string }): void => undefined;
      mocks.venue.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      await pass(1);
      expect(mocks.venue).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Venue name unavailable")).toBeDefined();
      expect(screen.queryByText("Opening venue…")).toBeNull();
      await pass(60_000);
      expect(mocks.venue).toHaveBeenCalledTimes(2);
      answer({ name: "Trades Hall" });
      await pass(0);
      expect(screen.getByText("Trades Hall")).toBeDefined();
      expect(screen.queryByText("Venue name unavailable")).toBeNull();
      await pass(120_000);
      expect(mocks.venue).toHaveBeenCalledTimes(2);
    });

    it("is asked for as soon as the connection is back or the page is looked at again, and not while nobody looks", async () => {
      mocks.venue.mockRejectedValue(new Error("offline"));
      renderView("proposals");
      await pass(0);
      const seen = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      await pass(90_000);
      window.dispatchEvent(new Event("online"));
      await pass(0);
      expect(mocks.venue).toHaveBeenCalledTimes(1);
      seen.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      await pass(0);
      expect(mocks.venue).toHaveBeenCalledTimes(2);
      mocks.venue.mockResolvedValue({ name: "Trades Hall" });
      window.dispatchEvent(new Event("online"));
      await pass(0);
      expect(mocks.venue).toHaveBeenCalledTimes(3);
      expect(screen.getByText("Trades Hall")).toBeDefined();
    });

    it("is not said to be missing where an earlier page has read it: the name stays", async () => {
      const first = renderView("proposals");
      await pass(0);
      first.unmount();
      mocks.venue.mockRejectedValue(new Error("offline"));
      renderView("proposals");
      await pass(0);
      expect(mocks.venue).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Trades Hall")).toBeDefined();
      expect(screen.queryByText("Venue name unavailable")).toBeNull();
    });

    it("is not asked for any more once the page has gone", async () => {
      mocks.venue.mockRejectedValue(new Error("offline"));
      const { unmount } = renderView("proposals");
      await pass(0);
      unmount();
      window.dispatchEvent(new Event("online"));
      await pass(90_000);
      expect(mocks.venue).toHaveBeenCalledTimes(1);
    });
  });

  it("names the workspace and the tab after the view", async () => {
    renderView("proposals");
    expect(screen.getByRole("main", { name: "Proposals" })).toBeDefined();
    await screen.findByText("Trades Hall");
    await waitFor(() => { expect(document.title).toBe("Proposals · Trades Hall — Venviewer"); });
  });

  it("names the tab after a page's own name outside the dashboard", async () => {
    render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DashboardLayout mainLabel="The Day Board"><h1>Today</h1></DashboardLayout></MemoryRouter>);
    await screen.findByText("Trades Hall");
    await waitFor(() => { expect(document.title).toBe("The Day Board · Trades Hall — Venviewer"); });
  });

  // The planner has no title of its own. With "Sign in" put back on the tab, a screen reader would say it for the planner.
  it("leaves the app's own name on the tab as it goes, and not the title of the page before it", async () => {
    document.title = "Sign in - Venviewer";
    const { unmount } = renderView("proposals");
    await waitFor(() => { expect(document.title).toBe("Proposals · Trades Hall — Venviewer"); });
    unmount();
    expect(document.title).toBe("Venviewer");
  });

  it("moves focus to the workspace, named after the new view, when the view changes, not on arrival", async () => {
    const { rerender } = renderView("proposals");
    await screen.findByText("Trades Hall");
    expect(document.activeElement).toBe(document.body);

    // A card's heading first, as Proposals has: focus is not sent to it.
    rerender(<MemoryRouter initialEntries={["/dashboard?view=pipeline"]}>
      <DashboardLayout activeView="pipeline"><h2>New deal</h2></DashboardLayout>
    </MemoryRouter>);
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("main", { name: "Pipeline" })); });
  });

  it("leaves focus where a new view placed it", async () => {
    function FindAClient(): React.ReactElement {
      const input = useRef<HTMLInputElement>(null);
      useEffect(() => { input.current?.focus(); }, []);
      return <input ref={input} aria-label="Find a client" />;
    }
    const { rerender } = renderView("proposals");
    await screen.findByText("Trades Hall");

    rerender(<MemoryRouter initialEntries={["/dashboard?view=search"]}>
      <DashboardLayout activeView="search"><FindAClient /></DashboardLayout>
    </MemoryRouter>);
    expect(document.activeElement).toBe(screen.getByLabelText("Find a client"));
    // Past the frame a moved focus would have waited for.
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    expect(document.activeElement).toBe(screen.getByLabelText("Find a client"));
  });

  it("takes the keyboard itself when Find is put away and what had it is gone", async () => {
    // As the Enquiries desk: the button pressed before Find opened gives way
    // to the enquiry it asked for, while Find is open over it.
    let land = (): void => undefined;
    function Desk(): React.ReactElement {
      const [landed, setLanded] = useState(false);
      land = () => { setLanded(true); };
      return landed ? <h2>Client 9</h2> : <button type="button">Open the longest unanswered</button>;
    }
    render(<MemoryRouter initialEntries={["/dashboard?view=enquiries"]}>
      <DashboardLayout activeView="enquiries"><Desk /></DashboardLayout>
    </MemoryRouter>);
    await screen.findByText("Trades Hall");
    const button = screen.getByRole("button", { name: "Open the longest unanswered" });
    const find = async (): Promise<HTMLElement> => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "k", ctrlKey: true });
      return within(await screen.findByRole("dialog", { name: "Find" })).getByRole("combobox");
    };

    button.focus();
    fireEvent.keyDown(await find(), { key: "Escape" });
    expect(document.activeElement).toBe(button);

    const field = await find();
    act(() => { land(); });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Find" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("main", { name: "Enquiries" }));
  });

  it("forgets the venue names read once someone signs out", async () => {
    mocks.bypass.mockReturnValue(true);
    const first = renderView("proposals");
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "Account: Elaine Campbell" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    first.unmount();

    useAuthStore.getState().setUser(admin);
    mocks.venue.mockReturnValue(new Promise(() => undefined));
    renderView("proposals");
    expect(screen.getByText("Opening venue…")).toBeDefined();
    expect(screen.queryByText("Trades Hall")).toBeNull();
  });

  it("takes a hallkeeper home to their day from the wordmark", async () => {
    useAuthStore.getState().setUser({ ...admin, role: "hallkeeper" });
    render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DashboardLayout mainLabel="The Day Board"><h1>Today</h1></DashboardLayout></MemoryRouter>);
    await screen.findByText("Trades Hall");
    expect(screen.getByRole("link", { name: "Venviewer" }).getAttribute("href")).toBe("/hallkeeper/today");
  });
});

// The route admits whoever opensDiary admits (router.tsx); the header link and
// Find must offer the Diary to exactly those people, or a platform admin with a
// planner role is let in but never shown the way (#295's review, D1).
describe("the Diary is offered exactly to whom its route admits", () => {
  const cases = USER_ROLES.flatMap((role) => PLATFORM_ROLES.map((platformRole) => ({
    role, platformRole, offered: opensDiary({ role, platformRole }),
  })));

  it("covers both answers, including a planner who is a platform admin", () => {
    expect(cases.some((c) => c.offered) && cases.some((c) => !c.offered)).toBe(true);
    expect(cases.find((c) => c.role === "planner" && c.platformRole === "admin")?.offered).toBe(true);
    expect(cases.find((c) => c.role === "planner" && c.platformRole === "none")?.offered).toBe(false);
  });

  it.each(cases)("$role with platform role $platformRole: offered $offered", async ({ role, platformRole, offered }) => {
    useAuthStore.getState().setUser({ ...admin, role, platformRole });
    renderShell();
    await screen.findByText(/Trades Hall|Venviewer Platform/u);
    expect(screen.queryByRole("link", { name: "Diary" }) !== null).toBe(offered);
    fireEvent.click(screen.getByRole("button", { name: "Find" }));
    // Find lists a page as "<name>, page, <note>"; with nothing to offer it draws no list.
    const find = await screen.findByRole("dialog", { name: "Find" });
    const found = within(find).queryByRole("listbox", { name: "Found" });
    expect(found !== null && within(found).queryByRole("option", { name: /^Diary, page/u }) !== null).toBe(offered);
  });
});
