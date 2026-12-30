import { beforeEach, describe, expect, it, vi } from "vitest";
import { HallkeeperSheetSummarySchema } from "@omnitwin/types";

const client = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../client.js", () => ({ api: { get: client.get } }));

const { getLinesSinceApproved, getSheetSummary } = await import("../hallkeeper-summary.js");

const CONFIG = "33333333-3333-4333-8333-333333333333";
const EVENT = "11111111-1111-4111-8111-111111111111";

beforeEach(() => { client.get.mockReset(); });

// The summary carries when setup starts only when asked (#454 round 1): older
// web code reads it with a strict schema, so the server sends the key only to
// the code that knows it. This page knows it, so it always asks.
describe("getSheetSummary", () => {
  it("asks for when setup starts, with the event the board arrived from", async () => {
    const signal = new AbortController().signal;
    await getSheetSummary(CONFIG, EVENT, signal);
    expect(client.get).toHaveBeenCalledWith(`/hallkeeper/${CONFIG}/summary?eventId=${EVENT}&setupFrom=true`, HallkeeperSheetSummarySchema, signal);
  });

  it("asks for when setup starts with no event too", async () => {
    await getSheetSummary(CONFIG, null);
    expect(client.get).toHaveBeenCalledWith(`/hallkeeper/${CONFIG}/summary?setupFrom=true`, HallkeeperSheetSummarySchema, undefined);
  });
});

describe("getLinesSinceApproved", () => {
  it("asks an event's sheet how many of its lines were changed, and says nothing where the server does not", async () => {
    const signal = new AbortController().signal;
    client.get.mockResolvedValueOnce({ changedLines: { lines: 2, numbers: 1 } });
    expect(await getLinesSinceApproved(CONFIG, EVENT, signal)).toEqual({ lines: 2, numbers: 1 });
    expect(client.get).toHaveBeenCalledWith(`/hallkeeper/${CONFIG}/summary?eventId=${EVENT}&changedLines=true`, HallkeeperSheetSummarySchema, signal);
    client.get.mockResolvedValueOnce({});
    expect(await getLinesSinceApproved(CONFIG, EVENT)).toBeNull();
  });
});
