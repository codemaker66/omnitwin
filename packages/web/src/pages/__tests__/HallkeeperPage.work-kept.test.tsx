import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperSheetV2Schema, type HallkeeperSheetV2 } from "@omnitwin/types";
import { HallkeeperPage } from "../HallkeeperPage.js";
import { getAuthToken } from "../../api/client.js";
import { listPendingProgress } from "../../lib/progress-sync-queue.js";
import { emptyDeviceStores, failDeviceWrites, setDeviceKeepsWork } from "../../test/device-store.js";

// ---------------------------------------------------------------------------
// The hallkeeper sheet: a tick is never lost without a word.
//
// The sheet's real queue runs here over a stand-in device (test/device-store):
// one that keeps what it is given, as a tablet's browser does, unless a case
// takes its storage away or makes its writes fail. The "server" keeps one set
// of ticked rows per sheet, as the API's set-state PATCH does. What is
// asserted is what a hallkeeper would see and what the device still holds.
// ---------------------------------------------------------------------------

vi.mock("../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));
vi.mock("../../api/client.js", () => ({ getAuthToken: vi.fn().mockResolvedValue(null) }));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({
  useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }),
}));

const CONFIG_A = "00000000-0000-4000-8000-00000000000a";
const ROW_KEY = "furniture|Centre|Round table|0";
const OTHER_ROW_KEY = "furniture|Centre|Lectern|0";
const ONE_PENDING = "1 offline edit pending sync";
const NOT_SAVED = "That check could not be saved. Your previous check has been restored; please try again.";

function sheet(configId: string): HallkeeperSheetV2 {
  return HallkeeperSheetV2Schema.parse({
    config: { id: configId, name: "First dinner", guestCount: 8, layoutStyle: "dinner-rounds" },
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
    webViewUrl: `https://example.test/hallkeeper/${configId}`,
    generatedAt: "2026-09-07T08:00:00.000Z",
    approval: null,
  });
}

interface Write {
  readonly rowKey: string;
  readonly checked: boolean;
}

/** What the server does with a write: take it, or answer otherwise. */
type Answer = "take" | Response;

interface VenueServer {
  /** Every write that reached the server, in the order it arrived. */
  readonly writes: Write[];
  readonly ticked: (rowKey?: string) => boolean;
}

function unavailable(): Response {
  return new Response(null, { status: 503 });
}

/** The API, as far as one sheet's ticks go. A write the server takes sets the
 *  row and answers 200; `onWrite` may answer otherwise for the nth write. */
function serve(onWrite?: (write: Write, nth: number) => Answer | Promise<Answer>): VenueServer {
  const ticks = new Set<string>();
  const writes: Write[] = [];
  const json = (data: unknown): Response => new Response(JSON.stringify({ data }), { status: 200 });
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith("/v2")) return json(sheet(CONFIG_A));
    if (!url.endsWith("/progress")) throw new Error(`Unexpected request: ${url}`);
    if (init?.method === "PATCH") {
      const body = JSON.parse(typeof init.body === "string" ? init.body : "{}") as Write;
      const write: Write = { rowKey: body.rowKey, checked: body.checked };
      writes.push(write);
      const answer = await (onWrite?.(write, writes.length) ?? "take");
      if (answer !== "take") return answer;
      if (write.checked) ticks.add(write.rowKey);
      else ticks.delete(write.rowKey);
      return json({ configId: CONFIG_A, eventId: null, rowKey: write.rowKey, checked: write.checked });
    }
    const checked: Record<string, string> = {};
    for (const rowKey of ticks) checked[rowKey] = "2026-09-07T08:00:00.000Z";
    return json({ configId: CONFIG_A, eventId: null, linkedEvents: 0, checked });
  }));
  return { writes, ticked: (rowKey = ROW_KEY) => ticks.has(rowKey) };
}

function mount(): void {
  render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG_A}`]}>
    <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
  </MemoryRouter>);
}

function row(checked: boolean): Promise<HTMLElement> {
  return screen.findByRole("checkbox", { name: /Round table/u, checked });
}

/** Long enough for anything already set in motion to reach the server. */
async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });
}

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.mocked(getAuthToken).mockResolvedValue(null);
  await emptyDeviceStores();
});

describe("a tick is called waiting only once the device has kept it", () => {
  it("takes a tick back, and says so, on a device with no storage that outlasts the page", async () => {
    setDeviceKeepsWork(false);
    const server = serve(() => unavailable());
    mount();
    fireEvent.click(await row(false));

    expect(await screen.findByText(NOT_SAVED)).toBeTruthy();
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    // Never the badge that says it waits to be sent: nothing does.
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
    expect(await listPendingProgress()).toEqual([]);
    expect(server.ticked()).toBe(false);
  });

  it("still saves a tick the server takes on such a device", async () => {
    setDeviceKeepsWork(false);
    const server = serve();
    mount();
    fireEvent.click(await row(false));

    await waitFor(() => { expect(server.ticked()).toBe(true); });
    await settle();
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });

  it("takes a tick back, and says so, when the device's write does not commit", async () => {
    failDeviceWrites(true);
    serve(() => unavailable());
    mount();
    fireEvent.click(await row(false));

    expect(await screen.findByText(NOT_SAVED)).toBeTruthy();
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
  });

  it("says a tick waits once the device has kept it", async () => {
    serve(() => unavailable());
    mount();
    fireEvent.click(await row(false));

    expect(await screen.findByRole("status", { name: ONE_PENDING })).toBeTruthy();
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: true }),
    ]);
  });
});
