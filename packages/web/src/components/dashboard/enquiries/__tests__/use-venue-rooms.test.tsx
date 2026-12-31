import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getVenue, type VenueDetail } from "../../../../api/spaces.js";
import { useVenueRooms } from "../use-venue-rooms.js";

// ---------------------------------------------------------------------------
// The desk asked each venue once. When that one reading failed, an open
// enquiry had no room, no photograph and no word of a room that is too small
// until the page was loaded again (T-1096). A venue that could not be read
// is now asked for again while the desk is in view. The times stand in figures.
// ---------------------------------------------------------------------------

vi.mock("../../../../api/spaces.js", () => ({ getVenue: vi.fn() }));

const HERE = "00000000-0000-4000-8000-0000000000f1";
const THERE = "00000000-0000-4000-8000-0000000000f2";
const HALL = "00000000-0000-4000-8000-0000000000a1";
const NO_ANSWER = new Error("no signal");

const ask = vi.mocked(getVenue);
const venue = (id: string, slug = "trades-hall"): VenueDetail => ({
  id, name: "Trades Hall Glasgow", slug, address: "85 Glassford Street", logoUrl: null, brandColour: null,
  spaces: [{ id: HALL, venueId: id, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }],
});
const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const desk = (...ids: readonly string[]) => renderHook(({ venues }) => useVenueRooms(venues), { initialProps: { venues: ids } });

/** Whether the tab is in view, as the page is told of it. */
function show(state: "visible" | "hidden"): void {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  ask.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the rooms of the venues on the desk", () => {
  it("are read once for each venue, however often the desk is drawn and whatever the connection does", async () => {
    ask.mockImplementation((id) => Promise.resolve(venue(id, id === HERE ? "trades-hall" : "another-venue")));
    const { result, rerender } = desk(HERE, HERE);
    expect(result.current.venueOf(HERE)).toBeUndefined();
    expect(result.current.roomOf({ venueId: HERE, spaceId: HALL })).toBeUndefined();
    await pass(0);
    expect(result.current.venueOf(HERE)).toEqual({ name: "Trades Hall Glasgow", published: true, rooms: new Map([[HALL, { name: "Grand Hall", slug: "grand-hall" }]]) });
    expect(result.current.roomOf({ venueId: HERE, spaceId: HALL })?.name).toBe("Grand Hall");

    rerender({ venues: [THERE, HERE] });
    await pass(0);
    expect(result.current.venueOf(THERE)?.published).toBe(false);
    window.dispatchEvent(new Event("online"));
    show("visible");
    await pass(90_000);
    expect(ask.mock.calls.map(([id]) => id)).toEqual([HERE, THERE]);
  });

  it("are asked for again every half minute when they could not be read, and nothing is drawn anew meanwhile", async () => {
    ask.mockRejectedValueOnce(NO_ANSWER).mockRejectedValueOnce(NO_ANSWER).mockResolvedValueOnce(venue(HERE));
    const { result } = desk(HERE);
    await pass(0);
    const unread = result.current;
    expect(unread.venueOf(HERE)).toBeNull();
    expect(unread.roomOf({ venueId: HERE, spaceId: HALL })).toBeNull();
    await pass(29_999);
    expect(ask).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(result.current).toBe(unread);
    await pass(30_000);
    expect(result.current.venueOf(HERE)?.published).toBe(true);
    await pass(90_000);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("are asked for at once when the connection is back and when the desk is shown again, and not from out of view", async () => {
    ask.mockRejectedValue(NO_ANSWER);
    const { result } = desk(HERE);
    await pass(0);
    window.dispatchEvent(new Event("online"));
    await pass(0);
    expect(ask).toHaveBeenCalledTimes(2);

    show("hidden");
    window.dispatchEvent(new Event("online"));
    await pass(60_000);
    expect(ask).toHaveBeenCalledTimes(2);

    ask.mockResolvedValue(venue(HERE));
    show("visible");
    await pass(0);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(result.current.roomOf({ venueId: HERE, spaceId: HALL })?.name).toBe("Grand Hall");
  });

  it("count as unread when they are long in coming, and still count when they come", async () => {
    let answer: (read: VenueDetail) => void = () => undefined;
    ask.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const { result } = desk(HERE);
    await pass(4_999);
    expect(result.current.venueOf(HERE)).toBeUndefined();
    await pass(1);
    expect(result.current.venueOf(HERE)).toBeNull();
    await act(async () => { answer(venue(HERE)); await Promise.resolve(); });
    expect(result.current.venueOf(HERE)?.published).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("are asked for anew where no answer comes at all, as on a line that has died, and the old question is let go", async () => {
    const answers: ((read: VenueDetail) => void)[] = [];
    ask.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    const { result } = desk(HERE);
    await pass(5_000);
    window.dispatchEvent(new Event("online"));
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls.map(([, signal]) => signal?.aborted)).toEqual([true, false]);
    // One that has only just gone out is left to come.
    show("visible");
    expect(ask).toHaveBeenCalledTimes(2);

    await act(async () => { answers[0]?.(venue(HERE)); await Promise.resolve(); });
    expect(result.current.venueOf(HERE)).toBeNull();
    // Half a minute after it was first said to be unread, and every half minute from there.
    await pass(60_000);
    expect(ask).toHaveBeenCalledTimes(4);
    await act(async () => { answers[3]?.(venue(HERE)); await Promise.resolve(); });
    expect(result.current.venueOf(HERE)?.published).toBe(true);
    await pass(90_000);
    expect(ask).toHaveBeenCalledTimes(4);
  });

  it("are asked for again only where they are missing, and by nobody once the desk is left", async () => {
    ask.mockImplementation((id) => id === HERE ? Promise.resolve(venue(id)) : Promise.reject(NO_ANSWER));
    const { result, unmount } = desk(HERE, THERE);
    await pass(0);
    await pass(30_000);
    expect(result.current.venueOf(HERE)?.published).toBe(true);
    expect(result.current.venueOf(THERE)).toBeNull();
    expect(ask.mock.calls.map(([id]) => id)).toEqual([HERE, THERE, THERE]);
    unmount();
    window.dispatchEvent(new Event("online"));
    await pass(60_000);
    expect(ask).toHaveBeenCalledTimes(3);
  });
});
