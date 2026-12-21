import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperSheetV2Schema, type HallkeeperSheetV2 } from "@omnitwin/types";
import { HallkeeperPage } from "../HallkeeperPage.js";
import { ackProgress, listPendingProgress } from "../../lib/progress-sync-queue.js";

// ---------------------------------------------------------------------------
// A setup sheet whose layout's events change while it is open.
//
// A sheet opened with no event names none to the server, which chooses where
// the layout's ticks are kept again on every read and every write: the one
// event going ahead, or none when there are none or several. So the office
// cancelling one of two events, or booking the only cancelled one again,
// moves the ticks under a sheet that is open. The sheet follows the server
// and says so in words: where its checks now count, and where the earlier
// ones are. Nothing is moved unannounced, and what the sheet had waiting to
// send stays its own.
//
// The "server" below keeps one set of ticked rows for each event and one for
// none, and chooses between them as the API does (progressEventOf): from the
// events going ahead, the event named if it is one of them, else the only
// one, else none. The real page and the real offline queue run (in memory
// under happy-dom, which has no IndexedDB).
// ---------------------------------------------------------------------------

vi.mock("../../api/client.js", () => ({ getAuthToken: vi.fn().mockResolvedValue(null) }));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({
  useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }),
}));

const CONFIG = "00000000-0000-4000-8000-0000000000a1";
const EVENT_A = "00000000-0000-4000-8000-0000000000e1";
const EVENT_B = "00000000-0000-4000-8000-0000000000e2";
const ROW_KEY = "furniture|Centre|Round table|0";
const OTHER_ROW_KEY = "furniture|Centre|Lectern|0";
const ONE_PENDING = "1 offline edit pending sync";

const CHANGED = "The events on this layout changed after this sheet was opened.";
const ON_THE_EVENT = "Its checks now count on the event that is going ahead, and show what has been checked for it.";

function sheet(): HallkeeperSheetV2 {
  return HallkeeperSheetV2Schema.parse({
    config: { id: CONFIG, name: "Shared dinner", guestCount: 8, layoutStyle: "dinner-rounds" },
    venue: { name: "Test venue", address: "Test address", timezone: "Europe/London" },
    space: { name: "Test room", widthM: 21, lengthM: 10.5, heightM: 6 },
    timing: null,
    instructions: null,
    phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [{
      key: ROW_KEY, name: "Round table", category: "table", qty: 1,
      afterDepth: 0, isAccessory: false, notes: "",
    }, {
      key: OTHER_ROW_KEY, name: "Lectern", category: "other", qty: 1,
      afterDepth: 0, isAccessory: false, notes: "",
    }] }] }],
    totals: { entries: [], totalRows: 2, totalItems: 2 },
    diagramUrl: null,
    floorPlan: null,
    webViewUrl: `https://example.test/hallkeeper/${CONFIG}`,
    generatedAt: "2026-09-07T08:00:00.000Z",
    approval: null,
  });
}

type Standing = "going ahead" | "cancelled";

interface Venue {
  /** While true, a write is answered 503, as a server that is down answers it. */
  down: boolean;
  /** One of the layout's events changes standing: cancelled, or booked again. */
  readonly set: (eventId: string, standing: Standing) => void;
  /** Another sheet's tick, kept where the server keeps that sheet's ticks: an event, or none (null). */
  readonly tickOn: (eventId: string | null, rowKey: string) => void;
  /** The rows ticked for an event, or for none (null). */
  readonly kept: (eventId: string | null) => string[];
}

function venueServer(events: Record<string, Standing>): Venue {
  const standing = new Map<string, Standing>(Object.entries(events));
  const ticks = new Map<string, Set<string>>();
  const rowsOf = (eventId: string | null): Set<string> => {
    const key = eventId ?? "";
    const held = ticks.get(key) ?? new Set<string>();
    ticks.set(key, held);
    return held;
  };
  const scopeFor = (named: string | null): { readonly eventId: string | null; readonly linkedEvents: number } => {
    const ahead = [...standing].filter(([, state]) => state === "going ahead").map(([eventId]) => eventId);
    const eventId = named !== null && ahead.includes(named) ? named : ahead.length === 1 ? ahead[0] ?? null : null;
    return { eventId, linkedEvents: ahead.length };
  };
  const json = (data: unknown): Response => new Response(JSON.stringify({ data }), { status: 200 });
  const venue: Venue = {
    down: false,
    set: (eventId, state) => { standing.set(eventId, state); },
    tickOn: (eventId, rowKey) => { rowsOf(eventId).add(rowKey); },
    kept: (eventId) => [...rowsOf(eventId)],
  };
  vi.stubGlobal("fetch", vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const [path = "", search = ""] = url.split("?");
    if (path.endsWith("/v2")) return Promise.resolve(json(sheet()));
    if (!path.endsWith("/progress")) throw new Error(`Unexpected request: ${url}`);
    const scope = scopeFor(new URLSearchParams(search).get("eventId"));
    if (init?.method === "PATCH") {
      if (venue.down) return Promise.resolve(new Response(null, { status: 503 }));
      const body = JSON.parse(typeof init.body === "string" ? init.body : "{}") as { rowKey: string; checked: boolean };
      if (body.checked) rowsOf(scope.eventId).add(body.rowKey);
      else rowsOf(scope.eventId).delete(body.rowKey);
      return Promise.resolve(json({ configId: CONFIG, eventId: scope.eventId, rowKey: body.rowKey, checked: body.checked }));
    }
    const checked: Record<string, string> = {};
    for (const rowKey of rowsOf(scope.eventId)) checked[rowKey] = "2026-09-07T08:00:00.000Z";
    return Promise.resolve(json({ configId: CONFIG, ...scope, checked }));
  }));
  return venue;
}

/** The sheet at its address: opened for the event a search names, or for none. */
function mount(search = ""): void {
  render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG}${search}`]}>
    <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
  </MemoryRouter>);
}

function row(checked: boolean): Promise<HTMLElement> {
  return screen.findByRole("checkbox", { name: /Round table/u, checked });
}

function lectern(checked: boolean): Promise<HTMLElement> {
  return screen.findByRole("checkbox", { name: /Lectern/u, checked });
}

/**
 * The page is shown again, and reads the shared checks. One turn of the event
 * loop passes first: the page hears this through listeners its effects attach,
 * which React can run a turn after the rows are on screen.
 */
async function showAgain(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
}

/** Long enough for anything already set in motion to reach the server. */
async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });
}

function theChange(): Promise<HTMLElement> {
  return screen.findByText(/changed after this sheet was opened/u);
}

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  for (const queued of await listPendingProgress()) await ackProgress(queued.configId, queued.rowKey, queued.eventId ?? null);
});

describe("a setup sheet whose layout's events change while it is open", () => {
  it("says where its checks now count, and where the earlier ones are, when one of two events is cancelled, and shows a colleague's tick", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    mount();
    // Opened with no event on a layout serving two: its own tick is kept with no event.
    fireEvent.click(await row(false));
    await waitFor(() => { expect(venue.kept(null)).toEqual([ROW_KEY]); });

    venue.set(EVENT_A, "cancelled");
    // A colleague, on a sheet opened for the event left, ticks the lectern.
    venue.tickOn(EVENT_B, OTHER_ROW_KEY);
    await showAgain();

    const notice = await theChange();
    expect(notice.textContent).toBe(`${CHANGED} ${ON_THE_EVENT} Any checks made here before are kept with no event, and aren't shown.`);
    expect(notice.getAttribute("role")).toBe("alert");
    // The colleague's tick shows; this sheet's own earlier tick, kept with no event, does not.
    expect((await lectern(true)).getAttribute("aria-checked")).toBe("true");
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByText(/won't count on Today's rooms/u)).toBeNull();
    expect(venue.kept(null)).toEqual([ROW_KEY]);
  });

  it("says so too when the layout's only event, cancelled, is booked again, and shows a colleague's tick", async () => {
    const venue = venueServer({ [EVENT_A]: "cancelled" });
    mount();
    // No event goes ahead: its own tick is kept with no event.
    fireEvent.click(await row(false));
    await waitFor(() => { expect(venue.kept(null)).toEqual([ROW_KEY]); });

    venue.set(EVENT_A, "going ahead");
    // A colleague, on a sheet opened for the event, ticks the lectern.
    venue.tickOn(EVENT_A, OTHER_ROW_KEY);
    await showAgain();

    const notice = await theChange();
    expect(notice.textContent).toBe(`${CHANGED} ${ON_THE_EVENT} Any checks made here before are kept with no event, and aren't shown.`);
    expect((await lectern(true)).getAttribute("aria-checked")).toBe("true");
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    expect(venue.kept(null)).toEqual([ROW_KEY]);
  });

  it("says so at once when its own tick lands where the server now counts it", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    mount();
    await row(false);

    venue.set(EVENT_A, "cancelled");
    // No read of the shared checks has come yet: the tick itself is what finds the change.
    fireEvent.click(await lectern(false));

    const notice = await theChange();
    expect(notice.textContent).toBe(`${CHANGED} ${ON_THE_EVENT} Any checks made here before are kept with no event, and aren't shown.`);
    await waitFor(() => { expect(venue.kept(EVENT_B)).toEqual([OTHER_ROW_KEY]); });
    expect((await lectern(true)).getAttribute("aria-checked")).toBe("true");
  });

  it("names the event it was opened for as the one that is no longer going ahead", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    mount(`?eventId=${EVENT_A}`);
    fireEvent.click(await row(false));
    await waitFor(() => { expect(venue.kept(EVENT_A)).toEqual([ROW_KEY]); });

    venue.set(EVENT_A, "cancelled");
    await showAgain();

    const notice = await theChange();
    expect(notice.textContent).toBe(`${CHANGED} ${ON_THE_EVENT} Any checks made here before are kept with the event that is no longer going ahead, and aren't shown.`);
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    expect(venue.kept(EVENT_A)).toEqual([ROW_KEY]);
  });

  it("keeps a tick it had waiting to send as its own, and sends it to where the server counts it now", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    venue.down = true;
    mount();
    // The server is down: the tick waits on the device, with no event.
    fireEvent.click(await row(false));
    await screen.findByRole("status", { name: ONE_PENDING });

    venue.set(EVENT_A, "cancelled");
    await showAgain();
    await theChange();
    // It still shows as ticked and still counts as waiting.
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("status", { name: ONE_PENDING })).toBeTruthy();

    // The attempt the page just made has come back with the server still down.
    await settle();
    venue.down = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(venue.kept(EVENT_B)).toEqual([ROW_KEY]);
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
    await waitFor(() => { expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull(); });
  });
});
