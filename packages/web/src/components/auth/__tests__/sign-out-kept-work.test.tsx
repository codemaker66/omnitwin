import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeKeptRow } from "../../../lib/event-day-kept.js";
import { enqueueEventDayTaskStatus, listPendingEventDayOps } from "../../../lib/event-day-offline-queue.js";
import { enqueueProgress, listPendingProgress, type QueuedProgressOp } from "../../../lib/progress-sync-queue.js";
import { openRefusedWork, REFUSED_WORK_DBS } from "../../../lib/refused-work.js";
import { rememberShownScope } from "../../../lib/sheet-scope-memory.js";
import { sendSheetTicks } from "../../../lib/sheet-tick-sender.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { emptyDeviceStores, silenceDevice } from "../../../test/device-store.js";
import { ELAINE, GRAHAM, signIn, workOf } from "../../../test/floor-people.js";
import { LAYOUT, LECTERN, openSheetHall, TABLE } from "../../../test/sheet-hall.js";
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
const [DINNER, LUNCH] = ["00000000-0000-4000-8000-0000000000e1", "00000000-0000-4000-8000-0000000000e2"] as const;
const signedOut = vi.fn();
const STATUS = { status: "done" as const, expectedStatus: "todo" as const, idempotencyKey: "elaine-1" };
const ONE = "One change you made on this device has not been sent. It stays here under your name, and is sent when you sign in here again.";
const MAY_GO = "One change you made to a setup sheet has not been sent. It stays here under your name. When you sign in here again it is sent, unless"
  + " its row has changed since, its sheet is for another event or it is over twelve hours old. If so, its sheet shows where it stands.";
const WAITS_FOR_HER = "One change you made to a setup sheet waits on this device for your word: it is not sent by itself. Open its sheet to save it or remove it.";
const opened = vi.fn<(address: string) => void>();

function WayOut(): React.ReactElement {
  const person = useAuthStore((state) => state.user?.id ?? null);
  const [stayed, setStayed] = useState(false);
  const kept = useSignOutKeptWork(person, () => { setStayed(true); }, opened);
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
/** Checked on a setup sheet by Elaine, with no connection. */
const check = (rowKey: string, minutes: number, event: string | null = null): Promise<QueuedProgressOp> => enqueueProgress(LAYOUT, rowKey, true, event, workOf(ELAINE), {
  tappedAt: new Date(Date.now() - minutes * 60_000).toISOString(), quantity: 1, ...(event === null ? {} : { countsOn: event }),
});
const NONE_WAITS = "Nothing you did on this device is waiting to be sent.";
/** Takes what the queue holds off the device, as the server's yes does. */
const landed = async (): Promise<void> => { for (const row of await listPendingEventDayOps()) await removeKeptRow(row); };
/** As a page sets a refused change aside: kept there first, then off the queue. */
async function refusedByTheBoard(): Promise<void> {
  for (const op of await listPendingEventDayOps()) await openRefusedWork(REFUSED_WORK_DBS.eventDayBoard).setAside(op.queueKey, { op }, 409);
  await landed();
}

beforeEach(() => {
  signedOut.mockReset();
  opened.mockReset();
  mocks.send.mockReset().mockResolvedValue(undefined);
  mocks.venue.mockResolvedValue({ name: "Test venue" });
  mocks.unreadCount.mockResolvedValue(0);
  signIn(ELAINE);
});
afterEach(async () => {
  cleanup();
  signIn(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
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
    expect(within(await question()).getByText(`${ONE} ${MAY_GO}`)).toBeTruthy();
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

  it("tries once more on their word, and says so once nothing waits", async () => {
    await hers();
    mocks.send.mockImplementation(landed);
    render(<WayOut />);
    leave();
    const asked = await question();
    // Pressed from the keyboard, which stands on the button.
    act(() => { within(asked).getByRole("button", { name: "Try sending now" }).focus(); });
    press("Try sending now");
    const done = await screen.findByRole("dialog", { name: "Sign out?" });
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(ELAINE.id);
    expect(within(done).getByText(NONE_WAITS)).toBeTruthy();
    expect(within(done).queryByRole("button", { name: "Try sending now" })).toBeNull();
    // The pressed button has gone: the keyboard is in the dialog all the same.
    await waitFor(() => { expect(done.contains(document.activeElement)).toBe(true); });
    press("Sign out");
    expect(signedOut).toHaveBeenCalledTimes(1);
  });

  it("says that a change of theirs was refused before, once the rest is sent, and nothing of a colleague's", async () => {
    await openRefusedWork(REFUSED_WORK_DBS.dayBoard).setAside("observation:one", workOf(ELAINE), 409);
    await openRefusedWork(REFUSED_WORK_DBS.setupSheet).setAside("tick:one", { op: workOf(GRAHAM), item: null, sheet: null }, 409);
    await hers();
    mocks.send.mockImplementation(landed);
    render(<WayOut />);
    leave();
    await question();
    press("Try sending now");
    const done = await screen.findByRole("dialog", { name: "Sign out?" });
    expect(within(done).getByText(`${NONE_WAITS} One change of yours was not recorded. It is named on the page you made it on, to copy or discard.`)).toBeTruthy();
  });

  it("does not take the waiting change for sent when the board behind the question sets it aside", async () => {
    await openRefusedWork(REFUSED_WORK_DBS.setupSheet).setAside("tick:one", { op: workOf(ELAINE), item: null, sheet: null }, 409);
    await hers();
    render(<WayOut />);
    leave();
    await question();
    press("Try sending now");
    await screen.findByRole("alert");
    // The server refused it for good: the open board keeps it apart, and the next try finds an empty queue.
    await refusedByTheBoard();
    press("Try sending now");
    const done = await screen.findByRole("dialog", { name: "Sign out?" });
    expect(within(done).getByText(`${NONE_WAITS} 2 changes of yours were not recorded. They are named on the pages you made them on, to copy or discard.`)).toBeTruthy();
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

  it("does not say that a check goes by itself once somebody has cleared its row: it waits for its author's word, and here is the way to its sheet", async () => {
    const hall = openSheetHall();
    const tick = await check(TABLE, 30);
    hall.clear(TABLE, "Graham");
    mocks.send.mockImplementation(async () => { await sendSheetTicks(LAYOUT, [tick], { untaggedEventId: null, stays: () => undefined }); });
    render(<WayOut />);
    leave();
    // Nobody has asked the server yet.
    expect(within(await question()).getByText(MAY_GO)).toBeTruthy();
    press("Try sending now");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Not everything could be sent just now. Nothing is lost: what is left stays here until you open its sheet.");
    const asked = await question();
    expect(within(asked).getByText(WAITS_FOR_HER)).toBeTruthy();
    // Nothing is left that a try could send, and the keyboard is in the dialog all the same.
    expect(within(asked).queryByRole("button", { name: "Try sending now" })).toBeNull();
    await waitFor(() => { expect(asked.contains(document.activeElement)).toBe(true); });
    fireEvent.click(within(asked).getByRole("button", { name: /^Open the sheet with “Round table”, checked (yesterday )?at [0-9]{2}:[0-9]{2}$/u }));
    expect(opened).toHaveBeenCalledExactlyOnceWith(`/hallkeeper/${LAYOUT}`);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(signedOut).not.toHaveBeenCalled();
    expect(await listPendingProgress()).toHaveLength(1);
  });

  it("counts apart, with no answer from anybody, the checks that are too old or for another event than their sheet's, each sheet with its own way", async () => {
    await hers();
    await check(TABLE, 13 * 60);
    await check(LECTERN, 14 * 60);
    // The dinner has left the layout: this tablet showed its sheet with the lunch's checks since.
    await check(TABLE, 20, DINNER);
    rememberShownScope(LAYOUT, DINNER, LUNCH);
    // And one that may still go.
    await check(TABLE, 10, LUNCH);
    render(<WayOut />);
    leave();
    const asked = await question();
    expect(within(asked).getByText(`${ONE} ${MAY_GO} 3 changes you made to setup sheets wait on this device for your word: they are not sent by themselves. Open each sheet to save them or remove them.`)).toBeTruthy();
    const ways = within(asked).getAllByRole("button", { name: /^Open the sheet/u });
    expect(ways.map((way) => way.textContent?.replace(/(yesterday )?at [0-9]{2}:[0-9]{2}/u, "then"))).toEqual([
      "Open the sheet with “Round table”, checked then", "Open the sheet with “Round table”, checked then, and 1 more",
    ]);
    for (const way of [0, 1]) {
      const button = screen.getAllByRole("button", { name: /^Open the sheet/u })[way];
      if (button !== undefined) fireEvent.click(button);
      if (way === 0) { leave(); await question(); }
    }
    expect(opened.mock.calls).toEqual([[`/hallkeeper/${LAYOUT}?eventId=${DINNER}`], [`/hallkeeper/${LAYOUT}`]]);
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

  it("leads from the staff header to the sheet that waits for an answer, still signed in", async () => {
    forgetKnownVenueNames();
    await check(TABLE, 13 * 60, DINNER);
    render(<MemoryRouter initialEntries={["/dashboard"]}><DashboardLayout activeView="inventory"><h1>Inventory</h1></DashboardLayout><Address /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Account: Elaine" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    fireEvent.click(within(await question()).getByRole("button", { name: /^Open the sheet with “Round table”/u }));
    expect(screen.getByTestId("address").textContent).toBe(`/hallkeeper/${LAYOUT}?eventId=${DINNER}`);
    expect(useAuthStore.getState().user?.id).toBe(ELAINE.id);
  });
});

function Address(): React.ReactElement {
  const { pathname, search } = useLocation();
  return <p data-testid="address">{pathname}{search}</p>;
}
