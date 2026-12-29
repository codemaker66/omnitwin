import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { createMemoryRouter, Link, RouterProvider, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NoteAbout, NoteAboutRequest } from "@omnitwin/types";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { DashboardLayout, forgetKnownVenueNames } from "../DashboardLayout.js";
import { forgetAllDeskWords, recallWords } from "../desk-words.js";
import { forgetNoteRecords, useOpenRecord } from "../notes/note-records.js";

// ---------------------------------------------------------------------------
// "Write down" in the staff header: who has it, what it is opened on, when it
// is put away, and that what is written in it waits.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  venue: vi.fn(), unreadCount: vi.fn(),
  find: vi.fn<(venueId: string, asked: NoteAboutRequest) => Promise<NoteAbout>>(),
}));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.venue }));
vi.mock("../../../api/notifications.js", () => ({ getUnreadNotificationCount: mocks.unreadCount }));
vi.mock("../../../api/notes.js", () => ({ findNoteAbout: mocks.find }));
vi.mock("../../../lib/e2e-auth-bypass.js", () => ({ isE2EAuthBypassEnabled: () => true, isE2ELiveSocketEnabled: () => false }));
vi.mock("../NotificationCenter.js", () => ({ NotificationCenter: () => null }));

const VENUE = "00000000-0000-4000-8000-0000000000f1";
const DEAL = "00000000-0000-4000-8000-0000000000d1";
const staff: AuthUser = { id: "staff-1", name: "Fiona Coordinator", email: "fiona@example.test", role: "staff", platformRole: "none", venueId: VENUE };
const NOBODY: NoteAbout = { found: [], clear: false, named: false, more: false, newEnquiry: false };
const WORDS = "Sarah Jones, 07700 900123, wedding for 120 on 14 June 2027";
const routers: ReturnType<typeof createMemoryRouter>[] = [];

function Address(): ReactElement {
  const at = useLocation();
  return <output aria-label="Address">{at.pathname}{at.search}</output>;
}
function Page({ deal = null }: { readonly deal?: string | null }): ReactElement {
  useOpenRecord(deal === null ? null : { kind: "deal", id: deal });
  return <DashboardLayout activeView="enquiries"><h1>The desk</h1><Link to="/diary">The Diary from here</Link><Address /></DashboardLayout>;
}
function open(path = "/dashboard", deal: string | null = null, chrome = true): ReturnType<typeof createMemoryRouter> {
  const element = chrome ? <Page deal={deal} /> : <DashboardLayout chrome="none"><h1>The wall</h1></DashboardLayout>;
  const router = createMemoryRouter([{ path: "*", element }], { initialEntries: [path] });
  routers.push(router);
  render(<RouterProvider router={router} />);
  return router;
}
const control = (): HTMLElement => screen.getByRole("button", { name: /^Write down/u });
const box = (): HTMLElement | null => screen.queryByRole("dialog", { name: "Write down" });
const words = (): HTMLTextAreaElement => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "A call or a note" });

beforeEach(() => {
  vi.clearAllMocks();
  forgetKnownVenueNames();
  mocks.venue.mockResolvedValue({ name: "Trades Hall" });
  mocks.unreadCount.mockResolvedValue(0);
  mocks.find.mockResolvedValue(NOBODY);
  useAuthStore.getState().setUser(staff);
});
afterEach(() => {
  cleanup();
  for (const router of routers.splice(0)) router.dispose();
  forgetNoteRecords();
  forgetAllDeskWords();
  useAuthStore.getState().setUser(null);
});

describe("Write down in the header", () => {
  it("stands beside Find for everybody who may write on something at their venue, and for nobody else", () => {
    for (const role of ["admin", "manager", "staff", "sales", "hallkeeper"]) {
      useAuthStore.getState().setUser({ ...staff, role });
      open();
      expect(control().previousElementSibling, role).toBe(screen.getByRole("button", { name: "Find" }));
      cleanup();
    }
    for (const user of [{ ...staff, role: "planner" }, { ...staff, role: "client" }, { ...staff, role: "caterer" }, { ...staff, venueId: null }]) {
      useAuthStore.getState().setUser(user);
      open();
      expect(screen.queryByRole("button", { name: /^Write down/u }), `${user.role} at ${String(user.venueId)}`).toBeNull();
      cleanup();
    }
  });

  it("is not on the wall, which has no header", () => {
    open("/hallkeeper/today?register=wall", null, false);
    expect(screen.queryByRole("button", { name: /^Write down/u })).toBeNull();
  });

  it("opens in one press with the words' field ready, and gives the keyboard back when it is closed", async () => {
    open();
    control().focus();
    fireEvent.click(control());
    expect(document.activeElement).toBe(words());
    expect(control().getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => { expect(box()).toBeNull(); });
    expect(document.activeElement).toBe(control());
    // With nothing open on the page, nothing is asked about any record.
    expect(mocks.find).not.toHaveBeenCalled();
  });

  it("is about the record that is open on the page", async () => {
    open("/dashboard?view=pipeline", DEAL);
    fireEvent.click(control());
    await waitFor(() => { expect(mocks.find).toHaveBeenCalledTimes(1); });
    expect(mocks.find.mock.calls[0]?.slice(0, 2)).toEqual([VENUE, { on: { kind: "deal", id: DEAL } }]);
  });

  it("is put away when the page is left, says that something waits in it, and has it still", async () => {
    const router = open();
    fireEvent.click(control());
    fireEvent.change(words(), { target: { value: "120 chairs" } });
    await act(async () => { await router.navigate("/diary"); });
    expect(box()).toBeNull();
    const waiting = screen.getByRole("button", { name: "Write down, a note is waiting to be kept" });
    expect(waiting.hasAttribute("data-waits")).toBe(true);
    fireEvent.click(waiting);
    expect(words().value).toBe("120 chairs");
    // A page that only keeps its own address up to date does not take it away.
    await act(async () => { await router.navigate("/diary?date=2027-06-12", { replace: true }); });
    expect(box()).not.toBeNull();
  });

  it("is put away when another person signs in, who is shown none of it", async () => {
    open();
    fireEvent.click(control());
    fireEvent.change(words(), { target: { value: "120 chairs" } });
    act(() => { useAuthStore.getState().setUser({ ...staff, id: "staff-2", name: "Struan Lomond" }); });
    await waitFor(() => { expect(box()).toBeNull(); });
    expect(control().hasAttribute("data-waits")).toBe(false);
    fireEvent.click(control());
    expect(words().value).toBe("");
  });

  it("carries a new enquiry's words to Log a call, and puts none of them in the address", async () => {
    mocks.find.mockResolvedValue({ ...NOBODY, newEnquiry: true });
    open();
    fireEvent.click(control());
    fireEvent.change(words(), { target: { value: WORDS } });
    fireEvent.click(await within(box() ?? document.body).findByRole("button", { name: "This is a new enquiry" }));
    await waitFor(() => { expect(box()).toBeNull(); });
    const address = screen.getByRole("status", { name: "Address" }).textContent ?? "";
    const record = /^\/dashboard\?view=enquiries&call=([0-9a-f-]{36})$/u.exec(address)?.[1] ?? "";
    expect(record).not.toBe("");
    expect(recallWords(staff.id, "call", record)).toMatchObject({ venueId: VENUE, sentence: WORDS });
  });

  it("offers a hallkeeper no new enquiry: logging a call is the commercial team's", async () => {
    useAuthStore.getState().setUser({ ...staff, role: "hallkeeper" });
    mocks.find.mockResolvedValue({ ...NOBODY, newEnquiry: true });
    open();
    fireEvent.click(control());
    fireEvent.change(words(), { target: { value: WORDS } });
    await screen.findByRole("searchbox", { name: "Find who or what it is about" });
    expect(screen.queryByRole("button", { name: "This is a new enquiry" })).toBeNull();
  });
});
