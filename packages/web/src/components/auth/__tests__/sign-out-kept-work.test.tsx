import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client.js";
import { removeKeptRow } from "../../../lib/event-day-kept.js";
import { enqueueEventDayTaskStatus, listPendingEventDayOps } from "../../../lib/event-day-offline-queue.js";
import { nightStore } from "../../../lib/night-kept.js";
import { nightOutbox } from "../../../lib/night-outbox.js";
import { enqueueProgress, listPendingProgress, type QueuedProgressOp } from "../../../lib/progress-sync-queue.js";
import { openRefusedWork, REFUSED_WORK_DBS } from "../../../lib/refused-work.js";
import { rememberShownScope } from "../../../lib/sheet-scope-memory.js";
import { sendSheetTicks } from "../../../lib/sheet-tick-sender.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { emptyDeviceStores, failStoreWrites, setDeviceKeepsWork, silenceDevice } from "../../../test/device-store.js";
import { ELAINE, GRAHAM, signIn, workOf } from "../../../test/floor-people.js";
import { KEPT_NIGHT, keepClose } from "../../../test/night-rows.js";
import { nightVenue } from "../../../test/night-venue.js";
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
const mocks = vi.hoisted(() => ({ send: vi.fn<(person: string) => Promise<void>>(), venue: vi.fn(), unreadCount: vi.fn(), closeNight: vi.fn() }));
vi.mock("../../../lib/send-kept-work.js", () => ({ sendKeptWork: mocks.send }));
vi.mock("../../../api/night-close.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/night-close.js")>(), closeNight: mocks.closeNight,
}));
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
const LOST = "One change of yours that was not recorded is on this page only: this device could not keep it, and it is lost when you sign out."
  + " It can be read on the Day Board first: open the line about the night.";
const ONE_REFUSED = "One change of yours was not recorded. It is named on the page you made it on, with what you can do about it.";
const NOT_THAT_NIGHT = new ApiError(409, "That night can no longer be written on.", "NIGHT_OVER");
/** This suite has one outbox for all its cases: what was refused is taken off it at the end of one, as on the Day Board. */
const forgetRefused = async (): Promise<void> => { for (const { id } of nightOutbox().state().rows) await nightOutbox().remove(id); };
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
  mocks.closeNight.mockReset();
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

  it("counts what they pressed on a night with the rest, and nothing of a colleague's", async () => {
    await hers();
    await keepClose(ELAINE, "her-close");
    await keepClose(GRAHAM, "his-close");
    render(<WayOut />);
    leave();
    expect(within(await question()).getByText(
      "2 changes you made on this device have not been sent. They stay here under your name, and are sent when you sign in here again.")).toBeTruthy();
  });

  it("asks also where the close of a night is all that waits, and never says that nothing does while it is still here", async () => {
    await hers();
    await keepClose(ELAINE, "her-close");
    // The rest gets through, and the night does not.
    mocks.send.mockImplementationOnce(landed);
    render(<WayOut />);
    leave();
    await question();
    press("Try sending now");
    await screen.findByRole("alert");
    expect(within(await question()).getByText(ONE)).toBeTruthy();
    press("Stay signed in");
    leave();
    expect(within(await question()).getByText(ONE)).toBeTruthy();
    // The venue has it: the outbox takes it off the device.
    mocks.send.mockImplementationOnce(() => nightStore().delete("her-close"));
    press("Try sending now");
    expect(within(await screen.findByRole("dialog", { name: "Sign out?" })).getByText(NONE_WAITS)).toBeTruthy();
    expect(signedOut).not.toHaveBeenCalled();
  });

  it("says that a press on a night was not taken, once nothing waits", async () => {
    await hers();
    await keepClose(ELAINE, "her-close", { code: "NIGHT_OVER", message: "That night can no longer be written on.", at: "2027-06-06T08:00:00.000Z" });
    mocks.send.mockImplementation(landed);
    render(<WayOut />);
    leave();
    expect(within(await question()).getByText(ONE)).toBeTruthy();
    press("Try sending now");
    const done = await screen.findByRole("dialog", { name: "Sign out?" });
    // A close has no words to copy: true of whatever was refused is that its page says what can be done.
    expect(within(done).getByText(`${NONE_WAITS} ${ONE_REFUSED}`)).toBeTruthy();
  });

  it("says that a press this device could not keep is lost with the page, and lets it go first", async () => {
    failStoreWrites("omnitwin-night/presses", true);
    mocks.closeNight.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    await nightOutbox().close({ venueId: ELAINE.venueId, day: KEPT_NIGHT });
    await hers();
    render(<WayOut />);
    leave();
    const asked = await question();
    expect(within(asked).getByText("2 changes you made on this device have not been sent. 1 of them is on this page only: this device could not keep it, and it is lost when you sign out."
      + " The rest stays here under your name, and is sent when you sign in here again.")).toBeTruthy();
    mocks.send.mockImplementationOnce(landed);
    press("Try sending now");
    expect((await screen.findByRole("alert")).textContent).toBe("Not everything could be sent just now. Try again, or stay signed in until nothing waits.");
    expect(within(await question()).getByText(
      "One change you made on this device has not been sent. It is on this page only: this device could not keep it, and it is lost when you sign out.")).toBeTruthy();
    // The connection is back.
    mocks.closeNight.mockResolvedValue(nightVenue(ELAINE).night(KEPT_NIGHT));
    mocks.send.mockImplementationOnce(() => nightOutbox().send());
    press("Try sending now");
    expect(within(await screen.findByRole("dialog", { name: "Sign out?" })).getByText(NONE_WAITS)).toBeTruthy();
  });

  it("asks before a press is lost that the venue refused and this device could not keep, whether or not anything waits", async () => {
    failStoreWrites("omnitwin-night/presses", true);
    mocks.closeNight.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    await nightOutbox().close({ venueId: ELAINE.venueId, day: KEPT_NIGHT });
    render(<WayOut />);
    leave();
    await question();
    // The venue answers now, and does not take it: from here on nothing waits.
    mocks.closeNight.mockRejectedValue(NOT_THAT_NIGHT);
    mocks.send.mockImplementation(() => nightOutbox().send());
    press("Try sending now");
    expect(within(await screen.findByRole("dialog", { name: "Sign out?" })).getByText(`${NONE_WAITS} ${LOST}`)).toBeTruthy();
    press("Stay signed in");
    leave();
    expect(within(await screen.findByRole("dialog", { name: "Sign out?" })).getByText(`${NONE_WAITS} ${LOST}`)).toBeTruthy();
    press("Stay signed in");
    await hers();
    leave();
    expect(within(await question()).getByText(`${ONE} ${LOST}`)).toBeTruthy();
    press("Try sending now");
    // Never "Nothing is lost" here, nor to wait: the one that was refused waits for nothing.
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Not everything could be sent just now. Try again, or stay signed in and read on the Day Board what was not recorded.");
    expect(signedOut).not.toHaveBeenCalled();
    press("Sign out");
    expect(signedOut).toHaveBeenCalledTimes(1);
    await forgetRefused();
  });

  it("asks about such a press also in a browser that keeps nothing", async () => {
    setDeviceKeepsWork(false);
    mocks.closeNight.mockRejectedValue(NOT_THAT_NIGHT);
    await nightOutbox().close({ venueId: ELAINE.venueId, day: KEPT_NIGHT });
    await waitFor(() => { expect(nightOutbox().state().rows.map((row) => row.refused?.code)).toEqual(["NIGHT_OVER"]); });
    render(<WayOut />);
    leave();
    expect(within(await screen.findByRole("dialog", { name: "Sign out?" })).getByText(`${NONE_WAITS} ${LOST}`)).toBeTruthy();
    expect(signedOut).not.toHaveBeenCalled();
    await forgetRefused();
  });

  it("asks about it, and claims nothing more, where the device never says what it holds", async () => {
    failStoreWrites("omnitwin-night/presses", true);
    mocks.closeNight.mockRejectedValue(NOT_THAT_NIGHT);
    await nightOutbox().close({ venueId: ELAINE.venueId, day: KEPT_NIGHT });
    await waitFor(() => { expect(nightOutbox().state().rows.map((row) => row.refused?.code)).toEqual(["NIGHT_OVER"]); });
    render(<WayOut />);
    vi.useFakeTimers();
    silenceDevice("everything");
    leave();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_100); });
    expect(within(screen.getByRole("dialog", { name: "Sign out?" })).getByText(
      `This device does not say whether anything you did on it is waiting to be sent. ${LOST}`)).toBeTruthy();
    expect(signedOut).not.toHaveBeenCalled();
    await forgetRefused();
  });

  it("says beside a press that waits on this page that the device does not say what else does", async () => {
    failStoreWrites("omnitwin-night/presses", true);
    mocks.closeNight.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    await nightOutbox().close({ venueId: ELAINE.venueId, day: KEPT_NIGHT });
    render(<WayOut />);
    vi.useFakeTimers();
    silenceDevice("everything");
    leave();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_100); });
    expect(within(screen.getByRole("dialog", { name: "Sign out with work not sent yet?" })).getByText(
      "One change you made on this device has not been sent. It is on this page only: this device could not keep it, and it is lost when you sign out."
      + " This device does not say whether anything else you did on it is waiting to be sent.")).toBeTruthy();
    vi.useRealTimers();
    silenceDevice("nothing");
    // The venue has it now: nothing of this case waits in the next.
    mocks.closeNight.mockResolvedValue(nightVenue(ELAINE).night(KEPT_NIGHT));
    await nightOutbox().send();
    await waitFor(() => { expect(nightOutbox().state().rows).toEqual([]); });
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
    expect(within(done).getByText(`${NONE_WAITS} ${ONE_REFUSED}`)).toBeTruthy();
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
    expect(within(done).getByText(`${NONE_WAITS} 2 changes of yours were not recorded. They are named on the pages you made them on, with what you can do about them.`)).toBeTruthy();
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

  it("names each kind that waits by what it is: a task and a night, a check that may go, and one that waits for its author's word", async () => {
    await hers();
    await keepClose(ELAINE, "her-close");
    await check(TABLE, 10);
    await check(LECTERN, 13 * 60);
    render(<WayOut />);
    leave();
    const asked = await question();
    expect(asked.querySelector("#confirm-modal-message")?.textContent?.split("\n\n")).toEqual([
      "2 changes you made on this device have not been sent. They stay here under your name, and are sent when you sign in here again.", MAY_GO, WAITS_FOR_HER,
    ]);
    expect(within(asked).getByRole("button", { name: "Try sending now" })).toBeTruthy();
  });

  it("does not count a check with the press that is lost with the page, nor says it is lost", async () => {
    failStoreWrites("omnitwin-night/presses", true);
    mocks.closeNight.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    await nightOutbox().close({ venueId: ELAINE.venueId, day: KEPT_NIGHT });
    await check(TABLE, 10);
    render(<WayOut />);
    leave();
    const asked = await question();
    expect(asked.querySelector("#confirm-modal-message")?.textContent?.split("\n\n")).toEqual([
      "One change you made on this device has not been sent. It is on this page only: this device could not keep it, and it is lost when you sign out.", MAY_GO,
    ]);
    // The venue has it now: nothing of this case waits in the next.
    mocks.closeNight.mockResolvedValue(nightVenue(ELAINE).night(KEPT_NIGHT));
    await nightOutbox().send();
    await waitFor(() => { expect(nightOutbox().state().rows).toEqual([]); });
  });

  it("never says that nothing is lost while a press the venue refused goes with the page, where only a check for her word is left", async () => {
    failStoreWrites("omnitwin-night/presses", true);
    mocks.closeNight.mockRejectedValue(NOT_THAT_NIGHT);
    await nightOutbox().close({ venueId: ELAINE.venueId, day: KEPT_NIGHT });
    await waitFor(() => { expect(nightOutbox().state().rows.map((row) => row.refused?.code)).toEqual(["NIGHT_OVER"]); });
    await hers();
    await check(LECTERN, 13 * 60);
    mocks.send.mockImplementation(landed);
    render(<WayOut />);
    leave();
    expect(within(await question()).getByText(`${ONE} ${WAITS_FOR_HER} ${LOST}`)).toBeTruthy();
    press("Try sending now");
    expect((await screen.findByRole("alert")).textContent).toBe("Not everything could be sent just now. What waits for your word stays here until you open its sheet."
      + " Read on the Day Board, before you sign out, what was not recorded.");
    const left = await question();
    expect(within(left).getByText(`${WAITS_FOR_HER} ${LOST}`)).toBeTruthy();
    expect(within(left).queryByRole("button", { name: "Try sending now" })).toBeNull();
    expect(within(left).getByRole("button", { name: /^Open the sheet with/u })).toBeTruthy();
    await forgetRefused();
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
