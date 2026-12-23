import { CreateManagedOnboardingSchema } from "@omnitwin/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

// T-685: the planner reads the venue list and a venue's rooms as soon as its
// address is recognised and again in its bootstrap. { shared: true } makes
// those one request. These pin what that promises: readers within 30 s share
// one request; a shared read never carries the visitor's sign-in (both lists
// are public and the same for everyone); any venue or room write in this tab
// makes the next read fresh, whether the write succeeded or not; a failure is
// never shared; and nothing is shared unless the caller asks.

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
vi.stubGlobal("fetch", fetchMock);

// Imported after stubbing fetch so the modules bind to the mock.
const { setTokenGetter, _resetTokenGetterForTests } = await import("../auth-bridge.js");
const spaces = await import("../spaces.js");
const onboarding = await import("../onboarding.js");

const venue = { id: "venue-1", name: "Trades Hall", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null };
const room = { id: "space-1", venueId: venue.id, name: "Grand Hall", slug: "grand-hall", widthM: "30", lengthM: "15", heightM: "12", floorPlanOutline: [] };

function jsonResponse(data: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(data), headers: new Headers() } as Response;
}

/** Answers the two lists with their data and every write with `writeStatus`. */
function answer(writeStatus = 200): void {
  fetchMock.mockImplementation((url, init) => {
    if ((init?.method ?? "GET") !== "GET") {
      if (writeStatus >= 300) return Promise.resolve(jsonResponse({ error: "Refused" }, writeStatus));
      return Promise.resolve(jsonResponse({ data: url.includes("/spaces") ? room : venue }));
    }
    if (url.endsWith("/venues")) return Promise.resolve(jsonResponse({ data: [venue] }));
    if (url.endsWith(`/venues/${venue.id}/spaces`)) return Promise.resolve(jsonResponse({ data: [room] }));
    return Promise.resolve(jsonResponse({ error: "Not found" }, 404));
  });
}

function reads(suffix: string): number {
  return fetchMock.mock.calls.filter(([url, init]) => (init?.method ?? "GET") === "GET" && url.endsWith(suffix)).length;
}
const venueReads = (): number => reads("/venues");
const roomReads = (): number => reads(`/venues/${venue.id}/spaces`);

function authorization(call: number): string | null {
  return new Headers(fetchMock.mock.calls[call]?.[1]?.headers).get("Authorization");
}

const signedIn = (): void => { setTokenGetter(() => Promise.resolve("token-of-a-planner")); };

const onboardingInput = CreateManagedOnboardingSchema.parse({
  organisationName: "Trades Hall", existingVenueId: "00000000-0000-4000-8000-000000000021",
  ownerInvite: { email: "owner@example.com" }, entitlement: { planKey: "managed" },
});

/** Every web-side write that changes a venue or room row the lists show. */
const writers: readonly (readonly [string, () => Promise<unknown>])[] = [
  ["updateVenue", () => spaces.updateVenue(venue.id, { name: "Trades Hall of Glasgow" })],
  ["createVenue", () => spaces.createVenue({ name: "City Rooms", slug: "city-rooms", address: "1 George Square" })],
  ["deleteVenue", () => spaces.deleteVenue(venue.id)],
  ["createSpace", () => spaces.createSpace(venue.id, { name: "Saloon", slug: "saloon", heightM: 4, floorPlanOutline: [] })],
  ["updateSpace", () => spaces.updateSpace(venue.id, room.id, { name: "The Grand Hall" })],
  ["deleteSpace", () => spaces.deleteSpace(venue.id, room.id)],
  ["restoreSpace", () => spaces.restoreSpace(venue.id, room.id)],
  ["createManagedOnboarding", () => onboarding.createManagedOnboarding(onboardingInput)],
];

async function readBoth(): Promise<void> {
  await spaces.listVenues({ shared: true });
  await spaces.listSpaces(venue.id, { shared: true });
}

beforeEach(() => {
  fetchMock.mockReset();
  _resetTokenGetterForTests();
  spaces.forgetSharedLists();
  answer();
});

describe("the planner's shared lists", () => {
  it("make one request for every reader of a list", async () => {
    const [first, second] = await Promise.all([spaces.listVenues({ shared: true }), spaces.listVenues({ shared: true })]);
    await spaces.listVenues({ shared: true });
    expect(first).toEqual([venue]);
    expect(second).toEqual([venue]);
    expect(venueReads()).toBe(1);
  });

  it("give each reader its own array", async () => {
    const first = await spaces.listVenues({ shared: true });
    first.length = 0;
    expect(await spaces.listVenues({ shared: true })).toEqual([venue]);
  });

  it("keep each venue's rooms apart", async () => {
    await spaces.listSpaces(venue.id, { shared: true });
    await spaces.listSpaces("venue-2", { shared: true }).catch(() => undefined);
    await spaces.listSpaces(venue.id, { shared: true });
    expect(roomReads()).toBe(1);
    expect(reads("/venues/venue-2/spaces")).toBe(1);
  });

  it("never carry the visitor's sign-in", async () => {
    signedIn();
    await readBoth();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(authorization(0)).toBeNull();
    expect(authorization(1)).toBeNull();
  });

  it("are read again once 30 s have passed since they arrived", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-11-07T10:00:00.000Z"));
      await spaces.listVenues({ shared: true });
      vi.setSystemTime(new Date("2026-11-07T10:00:30.000Z"));
      await spaces.listVenues({ shared: true });
      expect(venueReads()).toBe(1);
      vi.setSystemTime(new Date("2026-11-07T10:00:30.001Z"));
      await spaces.listVenues({ shared: true });
      expect(venueReads()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never share a failure", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "Unavailable" }, 503));
    await expect(spaces.listVenues({ shared: true })).rejects.toMatchObject({ status: 503 });
    await expect(spaces.listVenues({ shared: true })).resolves.toEqual([venue]);
    expect(venueReads()).toBe(2);
  });

  it.each(writers)("are read afresh after %s succeeds", async (_name, write) => {
    await readBoth();
    // The onboarding sample's answer is not its real shape; the server took the write all the same.
    await write().catch(() => undefined);
    await readBoth();
    expect(venueReads()).toBe(2);
    expect(roomReads()).toBe(2);
  });

  it.each(writers)("are read afresh after %s fails", async (_name, write) => {
    answer(500);
    await readBoth();
    await expect(write()).rejects.toMatchObject({ status: 500 });
    await readBoth();
    expect(venueReads()).toBe(2);
    expect(roomReads()).toBe(2);
  });
});

describe("lists read without { shared: true }", () => {
  it("are read every time, with the sign-in, as before", async () => {
    signedIn();
    await spaces.listVenues();
    await spaces.listVenues();
    await spaces.listSpaces(venue.id);
    expect(venueReads()).toBe(2);
    expect(roomReads()).toBe(1);
    expect(authorization(0)).toBe("Bearer token-of-a-planner");
    expect(authorization(2)).toBe("Bearer token-of-a-planner");
  });

  it("neither join a shared read nor are joined by one", async () => {
    await spaces.listVenues({ shared: true });
    await spaces.listVenues();
    await spaces.listVenues({ shared: true });
    expect(venueReads()).toBe(2);
  });
});

// The API gives twenty venues to a page, so a registry of more showed only
// the first twenty, with nothing to say that there were others.
describe("a venue list longer than one page", () => {
  const many = Array.from({ length: 245 }, (_unused, index) => ({ ...venue, id: `venue-${String(index + 1)}`, slug: `venue-${String(index + 1)}` }));

  function answerPages(rows: readonly (typeof venue)[], total = rows.length): void {
    fetchMock.mockImplementation((url) => {
      const query = new URL(url, "https://api.example.test").searchParams;
      const offset = Number(query.get("offset") ?? "0");
      const page = rows.slice(offset, offset + Number(query.get("limit") ?? "20"));
      return Promise.resolve(jsonResponse({ data: page, meta: { total, limit: page.length, offset } }));
    });
  }

  it.each([false, true])("is read to its end (shared: %s), each venue once and in order", async (shared) => {
    answerPages(many);
    const venues = await spaces.listVenues({ shared });
    expect(venues.map((one) => one.id)).toEqual(many.map((one) => one.id));
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("asks once while everything fits in the first answer", async () => {
    answerPages(many.slice(0, 20));
    expect(await spaces.listVenues()).toHaveLength(20);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops when a page comes back empty, though the count says there is more", async () => {
    answerPages(many.slice(0, 30), 40);
    expect(await spaces.listVenues()).toHaveLength(30);
  });

  it("fails as a whole when a later page fails: a short list never passes for all of it", async () => {
    answerPages(many);
    const paged = fetchMock.getMockImplementation();
    fetchMock.mockImplementation((url, init) => url.includes("offset=120") ? Promise.resolve(jsonResponse({ error: "Unavailable" }, 503)) : paged?.(url, init) ?? Promise.reject(new Error("no answer")));
    await expect(spaces.listVenues()).rejects.toMatchObject({ status: 503 });
  });
});
