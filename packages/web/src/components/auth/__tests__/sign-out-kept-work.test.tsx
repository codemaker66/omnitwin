import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enqueueEventDayTaskStatus, listPendingEventDayOps } from "../../../lib/event-day-offline-queue.js";
import { enqueueProgress, listPendingProgress } from "../../../lib/progress-sync-queue.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { emptyDeviceStores, silenceDevice } from "../../../test/device-store.js";
import { ELAINE, GRAHAM, signIn, workOf } from "../../../test/floor-people.js";
import { DashboardLayout, forgetKnownVenueNames } from "../../dashboard/DashboardLayout.js";
import { useSignOutKeptWork } from "../sign-out-kept-work.js";

// ---------------------------------------------------------------------------
// Signing out with work still waiting on this device: the person is told how
// much of theirs waits and when it goes, can have it tried once more, and is
// never kept from signing out.
// ---------------------------------------------------------------------------

vi.mock("../../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../../test/device-store.js")).withDeviceStores(await importOriginal()));
const mocks = vi.hoisted(() => ({ send: vi.fn<(person: string) => Promise<void>>(), venue: vi.fn(), unreadCount: vi.fn() }));
vi.mock("../../../lib/send-kept-work.js", () => ({ sendKeptWork: mocks.send }));
vi.mock("@clerk/react", () => ({ useClerk: () => ({}) }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.venue }));
vi.mock("../../../api/notifications.js", () => ({ getUnreadNotificationCount: mocks.unreadCount }));
vi.mock("../../../lib/e2e-auth-bypass.js", () => ({ isE2EAuthBypassEnabled: () => true, isE2ELiveSocketEnabled: () => false }));
vi.mock("../../dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));

const TASK = "00000000-0000-4000-8000-000000000012";
const signedOut = vi.fn();
const STATUS = { status: "done" as const, expectedStatus: "todo" as const, idempotencyKey: "elaine-1" };
const ONE = "One change you made on this tablet has not been sent. It stays here under your name, and is sent when you sign in here again.";
const TWO = "2 changes you made on this tablet have not been sent. They stay here under your name, and are sent when you sign in here again."
  + " A check on a setup sheet that is over twelve hours old by then is asked about on its sheet first.";

function WayOut(): React.ReactElement {
  const person = useAuthStore((state) => state.user?.id ?? null);
  const [stayed, setStayed] = useState(false);
  const kept = useSignOutKeptWork(person, () => { setStayed(true); });
  return <div>
    <button type="button" onClick={() => { kept.askFirst(signedOut); }}>Leave</button>
    {stayed && <p>Stayed</p>}
    {kept.question}
  </div>;
}

const leave = (): void => { fireEvent.click(screen.getByRole("button", { name: "Leave" })); };
const question = (): Promise<HTMLElement> => screen.findByRole("dialog", { name: "Sign out with work not sent yet?" });
const press = (name: string): void => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name })); };
const hers = (): Promise<void> => enqueueEventDayTaskStatus(TASK, STATUS, workOf(ELAINE));

beforeEach(() => {
  signedOut.mockReset();
  mocks.send.mockReset().mockResolvedValue(undefined);
  mocks.venue.mockResolvedValue({ name: "Test venue" });
  mocks.unreadCount.mockResolvedValue(0);
  signIn(ELAINE);
});
afterEach(async () => {
  cleanup();
  signIn(null);
  vi.useRealTimers();
  await emptyDeviceStores();
});

describe("signing out with work that waits on this device", () => {
  it("goes at once when nothing of this person's waits, whoever else's does", async () => {
    await enqueueEventDayTaskStatus(TASK, STATUS, workOf(GRAHAM));
    render(<WayOut />);
    leave();
    await waitFor(() => { expect(signedOut).toHaveBeenCalledTimes(1); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says how much of theirs waits and when it goes, and signs out on their word with nothing taken off", async () => {
    await hers();
    await enqueueProgress("sheet", "table", true, null, workOf(ELAINE));
    await enqueueProgress("sheet", "lectern", true, null, workOf(GRAHAM));
    render(<WayOut />);
    leave();
    expect(within(await question()).getByText(TWO)).toBeTruthy();
    expect(signedOut).not.toHaveBeenCalled();
    press("Sign out");
    expect(signedOut).toHaveBeenCalledTimes(1);
    expect(await listPendingEventDayOps()).toHaveLength(1);
    expect(await listPendingProgress()).toHaveLength(2);
  });

  it("stays signed in when they choose to", async () => {
    await hers();
    render(<WayOut />);
    leave();
    expect(within(await question()).getByText(ONE)).toBeTruthy();
    press("Stay signed in");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(signedOut).not.toHaveBeenCalled();
  });

  it("tries once more on their word, and says so once everything is sent", async () => {
    await hers();
    mocks.send.mockImplementation(async () => { await emptyDeviceStores(); });
    render(<WayOut />);
    leave();
    const asked = await question();
    // Pressed from the keyboard, which stands on the button.
    act(() => { within(asked).getByRole("button", { name: "Try sending now" }).focus(); });
    press("Try sending now");
    const done = await screen.findByRole("dialog", { name: "Sign out?" });
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(ELAINE.id);
    expect(within(done).getByText("Everything you did on this tablet has been sent.")).toBeTruthy();
    expect(within(done).queryByRole("button", { name: "Try sending now" })).toBeNull();
    // The pressed button has gone: the keyboard is in the dialog all the same.
    await waitFor(() => { expect(done.contains(document.activeElement)).toBe(true); });
    press("Sign out");
    expect(signedOut).toHaveBeenCalledTimes(1);
  });

  it("says what could not be sent, and offers the same again", async () => {
    await hers();
    render(<WayOut />);
    leave();
    await question();
    press("Try sending now");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Not everything could be sent just now. Nothing is lost: try again, or sign out and sign in here later.");
    expect(within(await question()).getByText(ONE)).toBeTruthy();
    press("Try sending now");
    await waitFor(() => { expect(mocks.send).toHaveBeenCalledTimes(2); });
  });

  it("lets them go while a try is on its way", async () => {
    await hers();
    mocks.send.mockReturnValue(new Promise(() => undefined));
    render(<WayOut />);
    leave();
    await question();
    press("Try sending now");
    const sending = screen.getByRole("button", { name: "Sending…" });
    expect(sending.getAttribute("aria-busy")).toBe("true");
    // Not switched off, which would drop the keyboard to the page behind.
    expect(sending).toHaveProperty("disabled", false);
    press("Sending…");
    expect(mocks.send.mock.calls.length).toBeLessThanOrEqual(1);
    press("Sign out");
    expect(signedOut).toHaveBeenCalledTimes(1);
  });

  it("does not wait for a tablet that never says what it holds", async () => {
    await hers();
    render(<WayOut />);
    vi.useFakeTimers();
    silenceDevice("everything");
    leave();
    leave();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_100); });
    expect(signedOut).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is not shown to somebody else who signs in while it is open", async () => {
    await hers();
    render(<WayOut />);
    leave();
    await question();
    signIn(GRAHAM);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(signedOut).not.toHaveBeenCalled();
  });

  it("is asked by the staff header's Sign Out", async () => {
    forgetKnownVenueNames();
    await hers();
    render(<MemoryRouter initialEntries={["/dashboard"]}><DashboardLayout activeView="inventory"><h1>Inventory</h1></DashboardLayout></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Account: Elaine" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    expect(within(await question()).getByText(ONE)).toBeTruthy();
    expect(useAuthStore.getState().user?.id).toBe(ELAINE.id);
    press("Sign out");
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
    expect(await listPendingEventDayOps()).toHaveLength(1);
  });
});
