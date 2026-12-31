import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VenueRequest } from "@omnitwin/types";
import { listVenueRequests } from "../requests.js";
import { ApiError } from "../client.js";
import { _resetTokenGetterForTests } from "../auth-bridge.js";

// ---------------------------------------------------------------------------
// The server answers a venue's requests a page at a time, newest first. The
// open work past the first page is the oldest there is, so a list that stopped
// at one page would leave out what has waited longest.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-00000000a001";
const PAGE = 200;

function requestAt(n: number): VenueRequest {
  const at = new Date(Date.parse("2026-10-10T12:00:00.000Z") - n * 60_000).toISOString();
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, venueId: VENUE, bookingId: null, eventId: null,
    roomId: "00000000-0000-4000-8000-0000000000a1", roomName: "Grand Hall", kind: "chairs", quantity: 10, urgency: "soon",
    detail: null, requestedByUserId: "00000000-0000-4000-8000-0000000000aa", requestedByName: "Morag", requestedByRole: "client",
    audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null, state: "sent",
    outcome: null, outcomeNote: null, escalationDueAt: null, escalatedAt: null, acknowledgedAt: null, acceptedAt: null,
    resolvedAt: null, threadId: null, handoverToUserId: null, handoverToName: null, handedOverAt: null, underwayAt: null,
    reopenedAt: null, createdAt: at, updatedAt: at,
  };
}

const requests = (count: number): readonly VenueRequest[] => Array.from({ length: count }, (_, n) => requestAt(n));
const answer = (rows: readonly VenueRequest[]): Response => new Response(JSON.stringify({ data: rows }));
const refusal = (status: number, code: string): Response => new Response(JSON.stringify({ error: "No.", code }), { status });

const fetchMock = vi.fn<typeof fetch>();
const asked = (): readonly URLSearchParams[] => fetchMock.mock.calls.map(([url]) =>
  new URL(typeof url === "string" ? url : url instanceof URL ? url.href : url.url).searchParams);

/** A server that knows how to read on: the page after the request named. */
function serve(all: readonly VenueRequest[]): void {
  fetchMock.mockImplementation(() => {
    const older = asked().at(-1)?.get("olderThan") ?? null;
    const from = older === null ? 0 : all.findIndex((request) => request.id === older) + 1;
    return Promise.resolve(answer(all.slice(from, from + PAGE)));
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  _resetTokenGetterForTests();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("listVenueRequests", () => {
  it("reads on past a full page until everything open has been read, in the server's order", async () => {
    const all = requests(PAGE * 2 + 3);
    serve(all);
    const read = await listVenueRequests(VENUE);
    expect(read.map((request) => request.id)).toEqual(all.map((request) => request.id));
    expect(asked().map((query) => query.get("olderThan"))).toEqual([null, all[PAGE - 1]?.id, all[PAGE * 2 - 1]?.id]);
    for (const query of asked()) {
      expect(query.get("status")).toBe("open");
      expect(query.get("limit")).toBe(String(PAGE));
    }
  });

  it("asks once for a short list, and once more only when the last page was exactly full", async () => {
    serve(requests(12));
    expect(await listVenueRequests(VENUE)).toHaveLength(12);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockClear();
    serve(requests(PAGE));
    expect(await listVenueRequests(VENUE)).toHaveLength(PAGE);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps to one booking on every page", async () => {
    serve(requests(PAGE + 1));
    await listVenueRequests(VENUE, { status: "all", bookingId: "booking-1" });
    expect(asked().map((query) => [query.get("status"), query.get("bookingId")])).toEqual([["all", "booking-1"], ["all", "booking-1"]]);
  });

  it("counts a request once when somebody finishes one between two pages and the rows move up", async () => {
    const all = requests(PAGE + 5);
    fetchMock.mockResolvedValueOnce(answer(all.slice(0, PAGE))).mockResolvedValueOnce(answer(all.slice(PAGE - 1)));
    const read = await listVenueRequests(VENUE);
    expect(new Set(read.map((request) => request.id)).size).toBe(read.length);
    expect(read).toHaveLength(PAGE + 5);
  });

  it("fails as a whole when a later page does: a list cut short would hide the longest wait", async () => {
    fetchMock.mockResolvedValueOnce(answer(requests(PAGE))).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(listVenueRequests(VENUE)).rejects.toBeInstanceOf(ApiError);
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(answer(requests(PAGE))).mockResolvedValueOnce(refusal(400, "REQUEST_NOT_IN_VENUE"));
    await expect(listVenueRequests(VENUE)).rejects.toMatchObject({ status: 400, code: "REQUEST_NOT_IN_VENUE" });
  });

  it("shows what one page holds, as before, while the server is one release behind and cannot read on", async () => {
    fetchMock.mockResolvedValueOnce(answer(requests(PAGE))).mockResolvedValueOnce(refusal(400, "VALIDATION_ERROR"));
    expect(await listVenueRequests(VENUE)).toHaveLength(PAGE);
    // The first page refused is a refusal.
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(refusal(400, "VALIDATION_ERROR"));
    await expect(listVenueRequests(VENUE)).rejects.toMatchObject({ status: 400 });
  });

  it("stops when a page brings nothing it had not read", async () => {
    const full = requests(PAGE);
    fetchMock.mockImplementation(() => Promise.resolve(answer(full)));
    expect(await listVenueRequests(VENUE)).toHaveLength(PAGE);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
