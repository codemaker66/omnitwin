import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ZodType } from "zod";

const client = vi.hoisted(() => ({ get: vi.fn<(path: string, schema: ZodType, signal?: AbortSignal) => Promise<unknown>>() }));
vi.mock("../client.js", () => ({ api: { get: client.get } }));

const { getOpenUrgentIssues } = await import("../event-day-ops.js");

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function issue(n: number, loggedAt: string): Record<string, unknown> {
  return { id: uuid(9000 + n), eventId: uuid(n), words: "Lift is stuck: Nobody inside.", loggedAt, spaceId: null };
}

beforeEach(() => { client.get.mockReset(); });

// The Day Board's question about every event on its day at once.
describe("getOpenUrgentIssues", () => {
  it("asks for the events named, and takes an answer that says more than this page knows of", async () => {
    client.get.mockImplementation((_path, schema) => Promise.resolve(schema.parse([{ ...issue(1, "2026-11-14T18:40:00.000Z"), seenBy: 3 }])));
    const signal = new AbortController().signal;
    expect(await getOpenUrgentIssues([uuid(1), uuid(2)], signal)).toEqual([issue(1, "2026-11-14T18:40:00.000Z")]);
    expect(client.get.mock.calls.map(([path, , with_]) => [path, with_])).toEqual([
      [`/events/urgent-issues?eventIds=${uuid(1)}%2C${uuid(2)}`, signal],
    ]);
  });

  it("asks a hundred at a time, and puts the newest first across them", async () => {
    client.get
      .mockResolvedValueOnce([issue(1, "2026-11-14T17:00:00.000Z"), issue(2, "2026-11-14T09:00:00.000Z")])
      .mockResolvedValueOnce([issue(101, "2026-11-14T18:00:00.000Z")]);
    const read = await getOpenUrgentIssues(Array.from({ length: 101 }, (_, n) => uuid(n + 1)));
    expect(client.get.mock.calls.map(([path]) => decodeURIComponent(path).split(",").length)).toEqual([100, 1]);
    expect(read.map((one) => one.eventId)).toEqual([uuid(101), uuid(1), uuid(2)]);
  });

  it("asks nothing for a day with no events", async () => {
    expect(await getOpenUrgentIssues([])).toEqual([]);
    expect(client.get).not.toHaveBeenCalled();
  });
});
