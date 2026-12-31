import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperSheetV2Schema, SCOTTISH_GANGWAY_GUIDANCE } from "@omnitwin/types";
import { HallkeeperPage } from "../HallkeeperPage.js";
import { emptyDeviceStores } from "../../test/device-store.js";
import { ELAINE, signIn } from "../../test/floor-people.js";

// ---------------------------------------------------------------------------
// The setup sheet whole, as a hallkeeper opens it and as it is printed: "1b"
// in its list of tight gangways is "1b" on its plan, on the screen and on the
// paper alike. Two tables without a number stand at the window wall, and the
// words are the same for both: only the mark says at which of them the usher
// is to stand.
// ---------------------------------------------------------------------------

vi.mock("../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));
vi.mock("../../api/client.js", () => ({ getAuthToken: () => Promise.resolve("Elaine") }));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({
  useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }),
}));

const SHEET = "00000000-0000-4000-8000-00000000000a";
const place = (n: number, x: number, decisionNote?: string) => ({
  id: `gangway:zMin:g-${String(n)}+wall:zMin`, gangway: "the window wall", widthM: 0.62, guidance: SCOTTISH_GANGWAY_GUIDANCE, pieceIds: [],
  sides: ["the window wall", "the round's chairs"], location: { kind: "segment", from: { x, z: 0 }, to: { x, z: 0.62 } },
  status: "approved", reviewer: "Graham Hall", decidedAt: "2026-06-19T09:40:00.000Z", ...(decisionNote === undefined ? {} : { decisionNote }),
});
const sheet = HallkeeperSheetV2Schema.parse({
  config: { id: SHEET, name: "First dinner", guestCount: 100, layoutStyle: "dinner-rounds" },
  venue: { name: "Test venue", address: "Test address", timezone: "Europe/London" },
  space: { name: "Test room", widthM: 20, lengthM: 10, heightM: 6 },
  timing: null, instructions: null, diagramUrl: null,
  floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 10 }, { x: 0, z: 10 }], objects: [] },
  gangwayReview: { items: [place(1, 5), place(2, 12, "An usher stands here from 22:00"), place(3, 17)] },
  approval: { version: 2, approvedAt: "2026-06-19T10:00:00.000Z", approverName: "Graham Hall" },
  phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [{ key: "furniture|Centre|Round table|0", name: "Round table", category: "table", qty: 1, afterDepth: 0, isAccessory: false, notes: "" }] }] }],
  totals: { entries: [], totalRows: 1, totalItems: 1 },
  webViewUrl: `https://example.test/hallkeeper/${SHEET}`, generatedAt: "2026-06-19T10:00:00.000Z",
});

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn((input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return Promise.resolve(new Response(JSON.stringify({ data: url.endsWith("/v2") ? sheet : { configId: SHEET, eventId: null, linkedEvents: 0, checked: {} } }), { status: 200 }));
  }));
  signIn(ELAINE);
});
afterEach(async () => {
  cleanup();
  signIn(null);
  vi.unstubAllGlobals();
  await emptyDeviceStores();
});

const PAPER = ".hk-print-only";
/** What is read in the elements of one of the two: the page as it is on the screen, or the part that is only printed. */
const said = (selector: string, printed: boolean): (string | null)[] =>
  [...document.querySelectorAll(selector)].filter((one) => (one.closest(PAPER) !== null) === printed).map((one) => one.textContent);

describe("the tight gangways of a setup sheet", () => {
  it.each([["on the screen", false], ["on the printed page", true]])("have one name in the list and on the plan, %s", async (_where, printed) => {
    render(<MemoryRouter initialEntries={[`/hallkeeper/${SHEET}`]}><Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes></MemoryRouter>);
    await screen.findByRole("checkbox", { name: /Round table/u });
    expect(said(".rev-plan__plate", printed)).toEqual(["1a", "1b", "1c"]);
    expect(said(".hk-changes__mark", printed)).toEqual(["1a, 1c", "1b"]);
    expect(said(".hk-changes__list li", printed)[1]).toMatch(/^1b The window wall: 0\.62 m, .*An usher stands here from 22:00$/u);
  });
});
