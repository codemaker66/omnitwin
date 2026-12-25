import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Notification } from "@omnitwin/types";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { NotificationCenter } from "../NotificationCenter.js";

// The panel inside the dashboard's More popover. The unread number belongs to
// the shell (one number, one source, one chip); this panel says it in words,
// lists the newest unread, and reloads when the list is opened and when the
// live channel says the inbox changed, for the people that channel can reach.

const mocks = vi.hoisted(() => ({ list: vi.fn(), markRead: vi.fn(), subscribe: vi.fn() }));
vi.mock("../../../api/notifications.js", () => ({
  listNotifications: mocks.list,
  markNotificationRead: mocks.markRead,
}));
vi.mock("../../../lib/requests-live.js", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/requests-live.js")>("../../../lib/requests-live.js");
  return { listensForFloorRequests: actual.listensForFloorRequests, subscribeRequestsLive: mocks.subscribe };
});

const hallkeeper: AuthUser = {
  id: "hk-1", name: "Elaine", email: "elaine@example.test",
  role: "hallkeeper", platformRole: "none", venueId: "venue-a",
};

const REFRESHMENTS = "00000000-0000-4000-8000-00000000b001";
const LECTERN = "00000000-0000-4000-8000-00000000b002";

function notification(
  id: string,
  title: string,
  severity: Notification["severity"] = "urgent",
): Notification {
  return {
    id,
    changeId: null,
    eventId: null,
    venueId: "00000000-0000-4000-8000-00000000a001",
    audienceRole: "hallkeeper",
    recipientUserId: null,
    title,
    body: "Elaine asked · Now",
    severity,
    actionPath: "/hallkeeper/today",
    readAt: null,
    createdAt: "2026-09-26T10:00:00.000Z",
  };
}

function deferred<T>(): { readonly promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** The shell owns whether the list shows; this stands in for it. */
function Shell({ unreadCount, onUnreadChanged }: {
  readonly unreadCount: number | null;
  readonly onUnreadChanged: () => void;
}): ReactElement {
  const [expanded, setExpanded] = useState(false);
  return (
    <NotificationCenter unreadCount={unreadCount} onUnreadChanged={onUnreadChanged}
      expanded={expanded} onExpandedChange={setExpanded} />
  );
}

function renderCenter(unreadCount: number | null, onUnreadChanged = vi.fn()): ReturnType<typeof vi.fn> {
  render(<MemoryRouter><Shell unreadCount={unreadCount} onUnreadChanged={onUnreadChanged} /></MemoryRouter>);
  return onUnreadChanged;
}

/** Another tab comes in front of the page, or the page comes back. */
function show(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.mockResolvedValue([notification(REFRESHMENTS, "Refreshments × 6 · Grand Hall")]);
  mocks.subscribe.mockReturnValue(() => undefined);
  useAuthStore.getState().setUser(hallkeeper);
});
afterEach(() => { cleanup(); show("visible"); useAuthStore.getState().setUser(null); });

describe("NotificationCenter", () => {
  it("says the shell's count in words and shows no second chip", async () => {
    renderCenter(23);
    const trigger = await screen.findByRole("button", { name: "23 unread notifications" });
    // The words carry the number; there is no separate badge beside them.
    expect(trigger.textContent).toBe("23 unread notifications");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("states no number while the count is unknown", async () => {
    renderCenter(null);
    expect(await screen.findByRole("button", { name: "Notifications" })).toBeDefined();
  });

  it("tells the shell when a notification is read", async () => {
    mocks.markRead.mockResolvedValue({ ...notification(REFRESHMENTS, "Refreshments × 6 · Grand Hall"), readAt: "2026-09-26T10:01:00.000Z" });
    const onUnreadChanged = renderCenter(1);
    fireEvent.click(await screen.findByRole("button", { name: "1 unread notification" }));
    fireEvent.click(await screen.findByRole("button", { name: "Mark read: Refreshments × 6 · Grand Hall" }));
    await waitFor(() => { expect(onUnreadChanged).toHaveBeenCalledTimes(1); });
    expect(await screen.findByText("Nothing waiting on you.")).toBeDefined();
  });

  it("says so when a read does not go through, and keeps the notification to try again", async () => {
    mocks.markRead.mockRejectedValueOnce(new Error("offline"));
    const onUnreadChanged = renderCenter(1);
    fireEvent.click(await screen.findByRole("button", { name: "1 unread notification" }));
    const item = (await screen.findByRole("heading", { level: 3, name: "Refreshments × 6 · Grand Hall" })).closest("li");
    if (item === null) throw new Error("expected the notification's list item");
    fireEvent.click(within(item).getByRole("button", { name: "Mark read: Refreshments × 6 · Grand Hall" }));
    expect((await within(item).findByRole("alert")).textContent).toBe("Could not mark this read. Try again.");
    expect(onUnreadChanged).not.toHaveBeenCalled();

    // The same button tries again, and the message goes with the success.
    mocks.markRead.mockResolvedValueOnce({ ...notification(REFRESHMENTS, "Refreshments × 6 · Grand Hall"), readAt: "2026-09-26T10:01:00.000Z" });
    fireEvent.click(within(item).getByRole("button", { name: "Mark read: Refreshments × 6 · Grand Hall" }));
    expect(await screen.findByText("Nothing waiting on you.")).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onUnreadChanged).toHaveBeenCalledTimes(1);
  });

  it("names each tone in words beside its dot", async () => {
    mocks.list.mockResolvedValue([
      notification(REFRESHMENTS, "Refreshments × 6 · Grand Hall", "urgent"),
      notification(LECTERN, "Lectern moved · Saloon", "attention"),
      notification("00000000-0000-4000-8000-00000000b003", "Floor plan approved", "info"),
    ]);
    renderCenter(3);
    fireEvent.click(await screen.findByRole("button", { name: "3 unread notifications" }));
    const items = await screen.findAllByRole("listitem");
    expect(items.map((item) => item.querySelector(".vv-notification-tone")?.textContent)).toEqual([
      "Urgent", "Needs attention", "Update",
    ]);
  });

  it("asks again when the list is opened, and keeps what it shows while it asks", async () => {
    renderCenter(1);
    const trigger = await screen.findByRole("button", { name: "1 unread notification" });
    expect(mocks.list).toHaveBeenCalledTimes(1);

    const reload = deferred<Notification[]>();
    mocks.list.mockReturnValueOnce(reload.promise);
    fireEvent.click(trigger);
    expect(mocks.list).toHaveBeenCalledTimes(2);
    // Still the list from before, with Refresh saying it is working.
    expect(screen.getByRole("heading", { level: 3, name: "Refreshments × 6 · Grand Hall" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Refresh notifications" }).getAttribute("aria-busy")).toBe("true");

    await act(async () => {
      reload.resolve([notification(LECTERN, "Lectern moved · Saloon", "attention")]);
      await reload.promise;
    });
    expect(screen.getByRole("heading", { level: 3, name: "Lectern moved · Saloon" })).toBeDefined();
    expect(screen.queryByRole("heading", { level: 3, name: "Refreshments × 6 · Grand Hall" })).toBeNull();
  });

  it("lets only the newest answer write the list", async () => {
    renderCenter(1);
    fireEvent.click(await screen.findByRole("button", { name: "1 unread notification" }));
    await screen.findByRole("heading", { level: 3, name: "Refreshments × 6 · Grand Hall" });

    const older = deferred<Notification[]>();
    const newer = deferred<Notification[]>();
    mocks.list.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    fireEvent.click(screen.getByRole("button", { name: "Refresh notifications" }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh notifications" }));

    await act(async () => {
      newer.resolve([notification(LECTERN, "Lectern moved · Saloon", "attention")]);
      await newer.promise;
    });
    await act(async () => {
      older.resolve([notification(REFRESHMENTS, "Refreshments × 6 · Grand Hall")]);
      await older.promise;
    });
    expect(screen.getByRole("heading", { level: 3, name: "Lectern moved · Saloon" })).toBeDefined();
    expect(screen.queryByRole("heading", { level: 3, name: "Refreshments × 6 · Grand Hall" })).toBeNull();
  });

  it("does not bring back a notification read while an older list was on its way", async () => {
    mocks.markRead.mockResolvedValue({ ...notification(REFRESHMENTS, "Refreshments × 6 · Grand Hall"), readAt: "2026-09-26T10:01:00.000Z" });
    renderCenter(1);
    fireEvent.click(await screen.findByRole("button", { name: "1 unread notification" }));
    await screen.findByRole("heading", { level: 3, name: "Refreshments × 6 · Grand Hall" });

    // A reload leaves before the read lands and answers after it.
    const stale = deferred<Notification[]>();
    mocks.list.mockReturnValueOnce(stale.promise);
    fireEvent.click(screen.getByRole("button", { name: "Refresh notifications" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark read: Refreshments × 6 · Grand Hall" }));
    expect(await screen.findByText("Nothing waiting on you.")).toBeDefined();

    await act(async () => {
      stale.resolve([notification(REFRESHMENTS, "Refreshments × 6 · Grand Hall")]);
      await stale.promise;
    });
    expect(screen.queryByRole("heading", { level: 3, name: "Refreshments × 6 · Grand Hall" })).toBeNull();
    expect(screen.getByText("Nothing waiting on you.")).toBeDefined();
  });

  it("keeps the list when a reload fails and says it may be out of date", async () => {
    renderCenter(1);
    fireEvent.click(await screen.findByRole("button", { name: "1 unread notification" }));
    await screen.findByRole("heading", { level: 3, name: "Refreshments × 6 · Grand Hall" });

    mocks.list.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh notifications" }));
    expect(await screen.findByText("Could not refresh; this list may be out of date.")).toBeDefined();
    expect(screen.getByRole("heading", { level: 3, name: "Refreshments × 6 · Grand Hall" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Refresh notifications" }));
    await waitFor(() => { expect(screen.queryByText("Could not refresh; this list may be out of date.")).toBeNull(); });
  });

  it("says when the first load fails, and Refresh tries again", async () => {
    mocks.list.mockRejectedValueOnce(new Error("offline"));
    renderCenter(null);
    const trigger = await screen.findByRole("button", { name: "Notifications unavailable" });
    // Opening asks again; let that fail too, to see the failure said.
    mocks.list.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(trigger);
    expect(await screen.findByText("Notifications could not be loaded.")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Refresh notifications" }));
    expect(await screen.findByRole("heading", { level: 3, name: "Refreshments × 6 · Grand Hall" })).toBeDefined();
  });

  it("reloads the list when an inbox frame arrives, for someone on the floor", async () => {
    let listener: ((event: { readonly kind: string }) => void) | null = null;
    mocks.subscribe.mockImplementation((next: (event: { readonly kind: string }) => void) => {
      listener = next;
      return () => { listener = null; };
    });
    renderCenter(1);
    await screen.findByRole("button", { name: "1 unread notification" });
    expect(mocks.list).toHaveBeenCalledTimes(1);
    act(() => { listener?.({ kind: "notification" }); });
    await waitFor(() => { expect(mocks.list).toHaveBeenCalledTimes(2); });
  });

  it("reads once, when a hidden page is looked at, for all that landed meanwhile", async () => {
    let listener: ((event: { readonly kind: string }) => void) | null = null;
    mocks.subscribe.mockImplementation((next: (event: { readonly kind: string }) => void) => {
      listener = next;
      return () => { listener = null; };
    });
    renderCenter(1);
    await screen.findByRole("button", { name: "1 unread notification" });
    act(() => { show("hidden"); });
    act(() => { for (const kind of ["notification", "reconnected", "notification"]) listener?.({ kind }); });
    expect(mocks.list).toHaveBeenCalledTimes(1);
    act(() => { show("visible"); });
    await waitFor(() => { expect(mocks.list).toHaveBeenCalledTimes(2); });
    act(() => { show("hidden"); show("visible"); });
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });

  it("opens no live channel for someone it could carry nothing to", async () => {
    useAuthStore.getState().setUser({ ...hallkeeper, id: "planner-1", role: "planner", venueId: null });
    renderCenter(0);
    await screen.findByRole("button", { name: "No unread notifications" });
    expect(mocks.subscribe).not.toHaveBeenCalled();
  });
});

describe("when more is waiting than one page", () => {
  /** How many the server sends at a time. */
  const PAGE = 12;
  const COULD_NOT_LOAD = "Notifications could not be loaded.";
  const LOADING = "Loading notifications…";
  const NOTHING = "Nothing waiting on you.";
  const OUT_OF_DATE = "Could not refresh; this list may be out of date.";

  /** The unread the server holds, newest first. */
  let inbox: Notification[] = [];

  function request(place: number): string {
    return `Request ${String(place)}`;
  }

  function unread(count: number): Notification[] {
    return Array.from({ length: count }, (_, index) =>
      notification(`00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, request(index + 1)));
  }

  /** What the server sends when asked now: its newest, with no total. */
  function page(): Notification[] {
    return inbox.slice(0, PAGE);
  }

  /** The list open, with both of its requests answered: the first load's and the opening's. */
  async function openList(): Promise<void> {
    renderCenter(inbox.length);
    fireEvent.click(await screen.findByRole("button", { name: /unread notifications$/u }));
    // The list asks just after it is drawn, so on a slow machine it is seen at rest before it has asked.
    await waitFor(() => { expect(mocks.list).toHaveBeenCalledTimes(2); });
    await settle();
    expect(refreshButton().getAttribute("aria-busy")).toBe("false");
    expect(mocks.list).toHaveBeenCalledTimes(2);
  }

  function refreshButton(): HTMLElement {
    return screen.getByRole("button", { name: "Refresh notifications" });
  }

  function shown(place: number): HTMLElement | null {
    return screen.queryByRole("heading", { level: 3, name: request(place) });
  }

  /** Marks these read one after another, each gone from the list before the next. */
  async function markRead(first: number, last = first): Promise<void> {
    for (let place = first; place <= last; place += 1) {
      fireEvent.click(screen.getByRole("button", { name: `Mark read: ${request(place)}` }));
      await waitFor(() => { expect(shown(place)).toBeNull(); });
    }
  }

  /** Every answer on its way lands, and so does the answer to whatever that made the list ask. */
  async function settle(): Promise<void> {
    for (let round = 0; round < 10; round += 1) {
      await act(async () => { await Promise.resolve(); });
    }
  }

  beforeEach(() => {
    inbox = [];
    mocks.list.mockImplementation(() => Promise.resolve(page()));
    mocks.markRead.mockImplementation((id: string) => {
      const read = inbox.find((item) => item.id === id);
      if (read === undefined) return Promise.reject(new Error("not among the unread"));
      inbox = inbox.filter((item) => item !== read);
      return Promise.resolve({ ...read, readAt: "2026-09-26T10:01:00.000Z" });
    });
  });
  afterEach(() => {
    mocks.list.mockReset();
    mocks.markRead.mockReset();
  });

  it("goes on to the next ones when the last on the page is read, and says nothing is waiting only when nothing is", async () => {
    inbox = unread(13);
    await openList();
    await markRead(1, 11);

    const next = deferred<Notification[]>();
    mocks.list.mockReturnValueOnce(next.promise);
    await markRead(12);
    // Said with the drawing itself; the question goes out just after it.
    expect(screen.queryByText(NOTHING)).toBeNull();
    expect(screen.getByText(LOADING)).toBeDefined();
    await waitFor(() => { expect(mocks.list).toHaveBeenCalledTimes(3); });

    // It comes without anybody pressing Refresh.
    await act(async () => {
      next.resolve(page());
      await next.promise;
    });
    expect(shown(13)).not.toBeNull();
    expect(screen.queryByText(LOADING)).toBeNull();

    // That answer was not a whole page, so it was all there is.
    await markRead(13);
    expect(screen.getByText(NOTHING)).toBeDefined();
    await settle();
    expect(screen.getByText(NOTHING)).toBeDefined();
    expect(mocks.list).toHaveBeenCalledTimes(3);
  });

  it("asks once more after exactly one full page, and then says that nothing is waiting", async () => {
    inbox = unread(12);
    await openList();
    await markRead(1, 12);
    await settle();
    expect(mocks.list).toHaveBeenCalledTimes(3);
    expect(screen.getByText(NOTHING)).toBeDefined();
    expect(screen.queryByText(LOADING)).toBeNull();
  });

  it("says that the next ones could not be loaded, and tries again only when asked", async () => {
    inbox = unread(13);
    await openList();
    await markRead(1, 11);

    // One failure, then answers: a list that asked again by itself would show the thirteenth here.
    // The failure is held back until the list is seen asking, as it is over a real connection.
    const failing = deferred<Notification[]>();
    mocks.list.mockReturnValueOnce(failing.promise);
    await markRead(12);
    await waitFor(() => { expect(refreshButton().getAttribute("aria-busy")).toBe("true"); });
    await act(async () => {
      failing.reject(new Error("offline"));
      await failing.promise.catch(() => undefined);
    });
    await settle();
    expect(screen.queryByText(NOTHING)).toBeNull();
    expect(screen.getByText(COULD_NOT_LOAD)).toBeDefined();
    expect(screen.queryByText(OUT_OF_DATE)).toBeNull();
    expect(shown(13)).toBeNull();
    expect(mocks.list).toHaveBeenCalledTimes(3);

    fireEvent.click(refreshButton());
    await waitFor(() => { expect(shown(13)).not.toBeNull(); });
    expect(screen.queryByText(COULD_NOT_LOAD)).toBeNull();
    expect(mocks.list).toHaveBeenCalledTimes(4);
  });

  it("stops when the server keeps sending what was already read", async () => {
    inbox = unread(12);
    const same = page();
    // The same twelve every time. Past six requests it gives in, so that a list that never stops
    // fails this case rather than hanging it.
    let asked = 0;
    mocks.list.mockImplementation(() => {
      asked += 1;
      return Promise.resolve(asked <= 6 ? same : []);
    });
    await openList();
    await markRead(1, 12);
    await settle();
    expect(mocks.list).toHaveBeenCalledTimes(3);
    expect(screen.getByText(COULD_NOT_LOAD)).toBeDefined();
    expect(screen.queryByText(NOTHING)).toBeNull();
    expect(screen.queryByText(LOADING)).toBeNull();
  });

  it("asks again when the last ones were read while a refresh was out", async () => {
    inbox = unread(13);
    await openList();

    const refresh = deferred<Notification[]>();
    const madeFrom = page();
    mocks.list.mockReturnValueOnce(refresh.promise);
    fireEvent.click(refreshButton());
    await markRead(1, 12);
    await settle();
    expect(screen.queryByText(NOTHING)).toBeNull();
    expect(screen.getByText(LOADING)).toBeDefined();
    // The two of opening the list, and Refresh: nothing more while its answer is out.
    expect(mocks.list).toHaveBeenCalledTimes(3);

    await act(async () => {
      refresh.resolve(madeFrom);
      await refresh.promise;
    });
    await settle();
    expect(shown(13)).not.toBeNull();
    expect(mocks.list).toHaveBeenCalledTimes(4);
  });

  it("does not say that nothing is waiting once it has heard that something landed", async () => {
    let listener: ((event: { readonly kind: string }) => void) | null = null;
    mocks.subscribe.mockImplementation((next: (event: { readonly kind: string }) => void) => {
      listener = next;
      return () => { listener = null; };
    });
    await openList();
    expect(screen.getByText(NOTHING)).toBeDefined();

    const landed = deferred<Notification[]>();
    mocks.list.mockReturnValueOnce(landed.promise);
    inbox = unread(1);
    act(() => { listener?.({ kind: "notification" }); });
    expect(mocks.list).toHaveBeenCalledTimes(3);
    expect(screen.queryByText(NOTHING)).toBeNull();
    expect(screen.getByText(LOADING)).toBeDefined();

    await act(async () => {
      landed.resolve(page());
      await landed.promise;
    });
    expect(shown(1)).not.toBeNull();
    expect(screen.queryByText(LOADING)).toBeNull();
  });

  it("keeps its word while it asks again after the connection came back", async () => {
    let listener: ((event: { readonly kind: string }) => void) | null = null;
    mocks.subscribe.mockImplementation((next: (event: { readonly kind: string }) => void) => {
      listener = next;
      return () => { listener = null; };
    });
    await openList();
    const again = deferred<Notification[]>();
    mocks.list.mockReturnValueOnce(again.promise);
    act(() => { listener?.({ kind: "reconnected" }); });
    // Nothing says that something landed, only that something may have.
    expect(mocks.list).toHaveBeenCalledTimes(3);
    expect(screen.getByText(NOTHING)).toBeDefined();
    expect(screen.queryByText(LOADING)).toBeNull();
    await act(async () => {
      again.resolve([]);
      await again.promise;
    });
    expect(screen.getByText(NOTHING)).toBeDefined();
  });

  it("goes on to the next ones with the menu closed as well", async () => {
    inbox = unread(13);
    await openList();
    await markRead(1, 11);
    const last = deferred<Notification>();
    mocks.markRead.mockReturnValueOnce(last.promise);
    fireEvent.click(screen.getByRole("button", { name: `Mark read: ${request(12)}` }));
    fireEvent.click(screen.getByRole("button", { name: /unread notifications$/u }));
    expect(screen.queryByRole("button", { name: "Refresh notifications" })).toBeNull();
    expect(mocks.list).toHaveBeenCalledTimes(2);

    const [read] = inbox.filter((item) => item.title === request(12));
    if (read === undefined) throw new Error("the twelfth is not there");
    inbox = inbox.filter((item) => item !== read);
    await act(async () => {
      last.resolve({ ...read, readAt: "2026-09-26T10:01:00.000Z" });
      await last.promise;
    });
    await settle();
    expect(mocks.list).toHaveBeenCalledTimes(3);
  });

  it("says only that it could not be read when an empty list fails to refresh", async () => {
    await openList();
    expect(screen.getByText(NOTHING)).toBeDefined();

    mocks.list.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(refreshButton());
    await settle();
    expect(screen.queryByText(NOTHING)).toBeNull();
    expect(screen.queryByText(OUT_OF_DATE)).toBeNull();
    expect(screen.getByText(COULD_NOT_LOAD)).toBeDefined();
  });
});
