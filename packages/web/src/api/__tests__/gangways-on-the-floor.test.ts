import { afterEach, describe, expect, it, vi } from "vitest";
import { getGangwaysPlan, getGangwaysWaiting, noSuchAddress } from "../gangways-on-the-floor.js";
import { ApiError } from "../client.js";

const CONFIG_ID = "00000000-0000-4000-8000-0000000000c1";
const fetchMock = vi.fn<typeof fetch>();

function answers(status: number, body: unknown): void {
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
}
const asked = (): string => {
  const input = fetchMock.mock.calls[0]?.[0];
  return new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input?.url ?? "").pathname;
};

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("the gangways that wait, as the server says", () => {
  it("are read from the reader's own venue: no venue is named", async () => {
    answers(200, { data: { layouts: [], total: 0 } });
    await expect(getGangwaysWaiting()).resolves.toEqual({ layouts: [], total: 0 });
    expect(asked()).toBe("/configurations/reviews/gangways-waiting");
  });

  it("leave nothing of a layout that the page has no name for", async () => {
    answers(200, {
      data: {
        reviewStatus: "submitted", timeZone: "Europe/London", layoutName: "Wedding, Grand Hall", event: null, roomName: "Grand Hall", guests: ["Ada Example"],
        version: { snapshotId: CONFIG_ID, version: 2, sentBy: null, sentAt: null, floorPlan: null, payload: { notes: "Nut allergy at table 5" } },
      },
    });
    const plan = await getGangwaysPlan(CONFIG_ID);
    expect(asked()).toBe(`/configurations/${CONFIG_ID}/review/gangways/plan`);
    expect(JSON.stringify(plan)).not.toMatch(/Ada Example|allergy/u);
  });
});

describe("a server from before them", () => {
  it("is told apart from a layout that is not there", async () => {
    answers(404, { error: "Route GET /configurations/reviews/gangways-waiting not found.", code: "NOT_FOUND" });
    const older: unknown = await getGangwaysWaiting().catch((failure: unknown) => failure);
    answers(404, { error: "Configuration not found", code: "NOT_FOUND" });
    const gone: unknown = await getGangwaysPlan(CONFIG_ID).catch((failure: unknown) => failure);
    expect([noSuchAddress(older), noSuchAddress(gone)]).toEqual([true, false]);
    expect(noSuchAddress(new ApiError(502, "Route GET / is down", "HTTP_502"))).toBe(false);
    expect(noSuchAddress(new Error("Route GET / not found."))).toBe(false);
  });
});
