// The layout's gangway review kept with the layout (lib/gangway-review-record; QoL E-03): the
// items as derived, the venue's stored decisions kept by id while they hold, written only when
// the review changes, never for a guest's preview, and before a submit.
import { TRADES_HALL_ROOMS, type GangwayReview } from "@omnitwin/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Space } from "../../api/spaces.js";
import { GRAND_HALL_RENDER_DIMENSIONS } from "../../constants/scale.js";
import { useDoorClearSpaceStore } from "../../stores/door-clear-space-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useRoomDimensionsStore } from "../../stores/room-dimensions-store.js";
import {
  GANGWAY_RECORD_DELAY_MS,
  GANGWAY_RECORD_RETRIES,
  GANGWAY_RECORD_RETRY_MS,
  GangwayReviewNotSavedError,
  isGangwayReviewNotSaved,
  LayoutChangedElsewhereError,
  layoutGangwayReview,
  recordGangwayReview,
  resetGangwayReviewRecordForTesting,
  retryGangwayReviewRecord,
  scheduleGangwayReviewRecord,
  storedGangwayReview,
  subscribeGangwayReviewNotSaved,
  type StoredLayout,
} from "../gangway-review-record.js";
import type { PlacedItem } from "../placement.js";
import { cardParamsFor, stampSetup } from "../setup-cards.js";

const HALL = GRAND_HALL_RENDER_DIMENSIONS;
/** The outermost chair's reach from a 6 ft round's centre: its ring radius and half a chair's depth. */
const CHAIR_REACH = 0.915 + 0.05 + 0.58;
/** The Grand Hall as production stores its row (T-773 R3: any other row is a room with no recorded doors). */
const GRAND_HALL_SPACE: Space = {
  id: "space-grand-hall", venueId: "venue-1", name: "Grand Hall", slug: "grand-hall",
  widthM: "21.14", lengthM: "10.59", heightM: "7",
  floorPlanOutline: [...TRADES_HALL_ROOMS[0].floorPlanOutline],
};

let counter = 0;
function ids(): string {
  counter += 1;
  return `rec-${String(counter)}`;
}

/**
 * A round whose outermost chair stands `gap` metres from the fireplace wall: a pinch when the gap is under
 * 1.1 m. The fireplace end is one of the Grand Hall's designated gangways with its doors kept clear (with the
 * door wall and a middle spine; the window wall is not), and the round stands off the spine.
 */
function offFireplaceWall(gap: number): readonly PlacedItem[] {
  const params = cardParamsFor("round");
  if (params === null) throw new Error("no round");
  return stampSetup(params, { x: -HALL.width / 2 + gap + CHAIR_REACH, z: -2.6 }, 0, ids).map((piece) => ({ ...piece, groupId: "group-fireplace" }));
}

/** A round whose outermost chair stands `gap` metres from the window wall, where Fill lays no gangway once the doors are kept clear. */
function offWindowWall(gap: number): readonly PlacedItem[] {
  const params = cardParamsFor("round");
  if (params === null) throw new Error("no round");
  return stampSetup(params, { x: 0, z: -HALL.length / 2 + gap + CHAIR_REACH }, 0, ids).map((piece) => ({ ...piece, groupId: "group-window" }));
}

/** The revision of the layout's pieces the fake API holds, and the tab with it, unless a case moves one on. */
const REVISION = 4;

/** A fake API: the layout's stored metadata and the revision of its pieces, and every write it took. */
function fakeApi(initial: Record<string, unknown> | null = null, revision = REVISION): {
  readonly read: (configId: string) => Promise<StoredLayout>;
  readonly write: (configId: string, metadata: { readonly gangwayReview?: GangwayReview | null }) => Promise<unknown>;
  readonly writes: { readonly configId: string; readonly review: GangwayReview | null | undefined }[];
  readonly reads: () => number;
  readonly readFor: string[];
} {
  let metadata: Record<string, unknown> | null = initial;
  let reads = 0;
  const readFor: string[] = [];
  const writes: { readonly configId: string; readonly review: GangwayReview | null | undefined }[] = [];
  return {
    read: (configId) => { reads += 1; readFor.push(configId); return Promise.resolve({ metadata, revision }); },
    write: (configId, next) => {
      writes.push({ configId, review: next.gangwayReview });
      metadata = { ...(metadata ?? {}), gangwayReview: next.gangwayReview };
      return Promise.resolve({ id: configId });
    },
    writes,
    reads: () => reads,
    readFor,
  };
}

beforeEach(() => {
  counter = 0;
  resetGangwayReviewRecordForTesting();
  useRoomDimensionsStore.setState({ dimensions: HALL, roomId: GRAND_HALL_SPACE.id });
  useEditorStore.setState({ configId: "cfg-1", isPublicPreview: false, space: GRAND_HALL_SPACE, spaceId: GRAND_HALL_SPACE.id,
    configRevision: REVISION, isDirty: false, isSaving: false });
  // As the planner's room hook sets it for the recorded Grand Hall: its doors, exits and walls' names.
  useDoorClearSpaceStore.getState().setRecordedRoom("grand-hall");
  usePlacementStore.setState({ placedItems: [...offFireplaceWall(0.8)] });
});

afterEach(() => {
  vi.useRealTimers();
  resetGangwayReviewRecordForTesting();
  useDoorClearSpaceStore.getState().setRoomSpaces(null);
});

describe("the review a layout holds", () => {
  it("names the pinch as the hall's staff do, open", () => {
    const review = layoutGangwayReview(usePlacementStore.getState().placedItems, HALL, "grand-hall", null);
    expect(review.items).toHaveLength(1);
    expect(review.items[0]).toMatchObject({ gangway: "the fireplace wall", status: "open" });
    expect(review.items[0]?.sides).toContain("the fireplace wall");
  });

  it("keeps the venue's decision on the same pinch, and reopens it once the pinch narrows past the tolerance", () => {
    const [open] = layoutGangwayReview(usePlacementStore.getState().placedItems, HALL, "grand-hall", null).items;
    if (open === undefined) throw new Error("no pinch");
    const decided: GangwayReview = { items: [{ ...open, status: "approved", reviewer: "Hallkeeper", decidedAt: "2026-10-26T09:00:00.000Z" }] };
    expect(layoutGangwayReview(usePlacementStore.getState().placedItems, HALL, "grand-hall", decided).items[0]?.status).toBe("approved");
    const narrower = offFireplaceWall(0.7).map((piece, i) => ({ ...piece, id: usePlacementStore.getState().placedItems[i]?.id ?? piece.id }));
    expect(layoutGangwayReview(narrower, HALL, "grand-hall", decided).items[0]?.status).toBe("open");
  });

  it("reads a stored review back, and nothing that is not one", () => {
    const review = layoutGangwayReview(usePlacementStore.getState().placedItems, HALL, "grand-hall", null);
    expect(storedGangwayReview({ instructions: {}, gangwayReview: review })).toEqual(review);
    expect(storedGangwayReview({ gangwayReview: { items: [{ id: "" }] } })).toBeNull();
    expect(storedGangwayReview(null)).toBeNull();
  });
});

describe("recording it with the layout", () => {
  it("writes the review once, then nothing while it stays the same", async () => {
    const api = fakeApi({ instructions: { specialInstructions: "Ceilidh" } });
    await recordGangwayReview(api);
    expect(api.writes).toHaveLength(1);
    expect(api.writes[0]?.review?.items).toHaveLength(1);
    await recordGangwayReview(api);
    expect(api.writes).toHaveLength(1);
  });

  it("keeps the venue's decision when it records again", async () => {
    const [open] = layoutGangwayReview(usePlacementStore.getState().placedItems, HALL, "grand-hall", null).items;
    if (open === undefined) throw new Error("no pinch");
    const api = fakeApi({ gangwayReview: { items: [{ ...open, status: "denied", reviewer: "Duty manager", decidedAt: "2026-10-26T09:00:00.000Z" }] } });
    // A second pinch elsewhere joins the review; the venue's decision on the first stays.
    usePlacementStore.setState({ placedItems: [...usePlacementStore.getState().placedItems, ...offFireplaceWall(0.8).map((piece) => ({ ...piece, z: piece.z + 4.8, groupId: "group-two" }))] });
    await recordGangwayReview(api);
    const written = api.writes[0]?.review?.items ?? [];
    expect(written.find((item) => item.id === open.id)?.status).toBe("denied");
    expect(written.filter((item) => item.status === "open")).toHaveLength(1);
  });

  it("writes nothing for a guest's preview", async () => {
    const api = fakeApi();
    useEditorStore.setState({ isPublicPreview: true });
    await recordGangwayReview(api);
    expect([api.reads(), api.writes.length]).toEqual([0, 0]);
  });

  // The venue is told apart a layout with nothing tight and one nobody measured, so a layout that is sent says which.
  it("writes that nothing is tight as the layout is sent, once, and never while it is drawn", async () => {
    vi.useFakeTimers();
    usePlacementStore.setState({ placedItems: [] });
    const api = fakeApi({ instructions: { specialInstructions: "Ceilidh" } });
    scheduleGangwayReviewRecord(api);
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    expect([api.reads(), api.writes.length]).toEqual([1, 0]);
    await recordGangwayReview(api);
    await recordGangwayReview(api);
    expect(api.writes.map((write) => write.review)).toEqual([{ items: [] }]);
  });

  it("clears a stored review whose pinches have all gone", async () => {
    const api = fakeApi();
    await recordGangwayReview(api);
    usePlacementStore.setState({ placedItems: [] });
    await recordGangwayReview(api);
    expect(api.writes.map((write) => write.review?.items.length)).toEqual([1, 0]);
  });

  it("refuses when the layout did not save, and writes nothing", async () => {
    const api = fakeApi();
    await expect(recordGangwayReview({ ...api, flush: () => Promise.resolve(false) })).rejects.toThrow(/did not save/u);
    expect(api.writes).toHaveLength(0);
  });

  // With no room read the planner holds the Grand Hall's size and no doors; opened in the 2D plan before its room
  // was read, it goes on holding what it held.
  it.each([["no room's", null], ["another room's", "space-saloon"]])("refuses while the size it would judge by is %s, and neither reads nor writes", async (_whose, roomId) => {
    useRoomDimensionsStore.setState({ roomId });
    const api = fakeApi();
    await expect(recordGangwayReview(api)).rejects.toThrow(/room has not been read/u);
    expect([api.reads(), api.writes.length]).toEqual([0, 0]);
  });

  it("records a moment after the pinches stop changing, once however many changes came", async () => {
    vi.useFakeTimers();
    const api = fakeApi();
    const flush = vi.fn(() => Promise.resolve(true));
    for (let i = 0; i < 3; i += 1) scheduleGangwayReviewRecord({ ...api, flush });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS - 1);
    expect(flush).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(api.writes).toHaveLength(1);
    // Pinches unchanged since that record cost nothing: no save, no read.
    scheduleGangwayReviewRecord({ ...api, flush });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(api.reads()).toBe(1);
  });

  // T-773 R3, the release lead's ruling A: the hall's doors, exits and walls' names are the recorded hall's alone,
  // read from the door store the room hook sets by isRecordedGrandHall, never from the space's slug.
  it("records a row with the hall's slug that is not the recorded hall as a room with no recorded doors", async () => {
    // A round 0.8 m off the window wall: the recorded hall lays no gangway there, so nothing is tight.
    usePlacementStore.setState({ placedItems: [...offWindowWall(0.8)] });
    const api = fakeApi();
    await recordGangwayReview(api);
    expect(api.writes.map((write) => write.review)).toEqual([{ items: [] }]);
    // An admin's edit of the hall's row, one corner moved 1 cm: the room hook sets no recorded room for it.
    resetGangwayReviewRecordForTesting();
    useEditorStore.setState({ space: { ...GRAND_HALL_SPACE, floorPlanOutline: GRAND_HALL_SPACE.floorPlanOutline.map((point, i) => (i === 0 ? { x: point.x + 0.01, y: point.y } : point)) } });
    useDoorClearSpaceStore.getState().setRecordedRoom(null);
    await recordGangwayReview(api);
    // Every wall carries a gangway where no doors are recorded, so the same round is a pinch, named by no hall wall.
    expect(api.writes).toHaveLength(2);
    expect(api.writes[1]?.review).toEqual(layoutGangwayReview(usePlacementStore.getState().placedItems, HALL, null, null));
    expect(api.writes[1]?.review?.items).toHaveLength(1);
  });
});

// A page keeps the layout it last read. Saved elsewhere since, the layout's list is the other page's: this one's would
// name tables that have moved, and a person who sends from here would send what they have not seen.
describe("a layout saved elsewhere since this page read it", () => {
  it("is refused to the person who sends it, with nothing written and no word of an unsaved check", async () => {
    const stored = { gangwayReview: { items: [] } };
    const api = fakeApi(stored, REVISION + 1);
    const refused = recordGangwayReview(api);
    await expect(refused).rejects.toBeInstanceOf(LayoutChangedElsewhereError);
    await expect(refused).rejects.toMatchObject({ configId: "cfg-1", revision: REVISION + 1 });
    expect([api.reads(), api.writes.length, isGangwayReviewNotSaved("cfg-1")]).toEqual([1, 0, false]);
  });

  it("is left as it is by a record made while drawing, which says nothing of it", async () => {
    vi.useFakeTimers();
    const heard = vi.fn();
    const stop = subscribeGangwayReviewNotSaved(heard);
    const api = fakeApi(null, REVISION + 1);
    scheduleGangwayReviewRecord(api);
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS + GANGWAY_RECORD_RETRY_MS * (GANGWAY_RECORD_RETRIES + 1));
    expect([api.reads(), api.writes.length, heard.mock.calls.length]).toEqual([1, 0, 0]);
    stop();
  });

  it.each([
    ["has landed", { configRevision: REVISION + 1 }],
    ["is on its way", { isSaving: true }],
  ])("is not taken for that while a save of this page's own %s: nothing older is written, and the send goes round again", async (_which, state) => {
    const api = fakeApi(null, REVISION + 1);
    const read: typeof api.read = (configId) => { useEditorStore.setState(state); return api.read(configId); };
    await expect(recordGangwayReview({ ...api, read })).resolves.toBe(false);
    expect(api.writes).toHaveLength(0);
  });
});

// A review that could not be saved was said nowhere until Submit refused. It is tried again by itself, for the layout
// that failed and only from a tab holding that layout as stored; once those tries are spent its layout is named for
// the review panel until a record of it succeeds. A record a person waits on (a submit, Try again) names it at once.
describe("a review that could not be saved with the layout", () => {
  /** The fake API, refusing its first `refusals` writes as a server that did not answer would. */
  function refusingWrites(refusals: number, revision = REVISION): ReturnType<typeof fakeApi> & { readonly tried: () => number } {
    const api = fakeApi(null, revision);
    let left = refusals;
    let tried = 0;
    return {
      ...api,
      write: (configId, metadata) => {
        tried += 1;
        if (left > 0) { left -= 1; return Promise.reject(new Error("Network error")); }
        return api.write(configId, metadata);
      },
      tried: () => tried,
    };
  }
  const flush = (): Promise<boolean> => Promise.resolve(true);

  it("is tried again by itself a while after it failed, and saved then, without a word meanwhile", async () => {
    vi.useFakeTimers();
    const heard = vi.fn();
    const stop = subscribeGangwayReviewNotSaved(heard);
    const api = refusingWrites(1);
    scheduleGangwayReviewRecord({ ...api, flush });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    expect(api.tried()).toBe(1);
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS - 1);
    expect(api.tried()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(api.tried()).toBe(2);
    expect(api.writes).toHaveLength(1);
    // A blip its own try mends is never put in front of the person.
    expect(heard).not.toHaveBeenCalled();
    expect(isGangwayReviewNotSaved("cfg-1")).toBe(false);
    stop();
  });

  it("names its layout once its own tries are spent, not before, and stops trying by itself", async () => {
    vi.useFakeTimers();
    const api = refusingWrites(Infinity);
    scheduleGangwayReviewRecord({ ...api, flush });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS + GANGWAY_RECORD_RETRY_MS * (GANGWAY_RECORD_RETRIES - 1));
    expect(api.tried()).toBe(GANGWAY_RECORD_RETRIES);
    expect(isGangwayReviewNotSaved("cfg-1")).toBe(false);
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS);
    expect(api.tried()).toBe(1 + GANGWAY_RECORD_RETRIES);
    expect(isGangwayReviewNotSaved("cfg-1")).toBe(true);
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS * 3);
    expect(api.tried()).toBe(1 + GANGWAY_RECORD_RETRIES);
    expect(isGangwayReviewNotSaved("cfg-1")).toBe(true);
  });

  it("rejects as a review that was not saved when the stored one cannot be read either, and names it at once", async () => {
    const api = fakeApi();
    await expect(recordGangwayReview({ ...api, read: () => Promise.reject(new Error("Network error")) }))
      .rejects.toBeInstanceOf(GangwayReviewNotSavedError);
    expect(isGangwayReviewNotSaved("cfg-1")).toBe(true);
    expect(api.writes).toHaveLength(0);
  });

  it("leaves a layout that did not save to its own save, and does not call that an unsaved aisle check", async () => {
    vi.useFakeTimers();
    const api = refusingWrites(0);
    const unsaved = vi.fn(() => Promise.resolve(false));
    scheduleGangwayReviewRecord({ ...api, flush: unsaved });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS + GANGWAY_RECORD_RETRY_MS * (GANGWAY_RECORD_RETRIES + 1));
    expect(unsaved).toHaveBeenCalledTimes(1);
    expect(isGangwayReviewNotSaved("cfg-1")).toBe(false);
  });

  it("is saved at once by Try again, with what the schedule was given, in place of the try still waiting", async () => {
    vi.useFakeTimers();
    const api = refusingWrites(1);
    const given = vi.fn(flush);
    scheduleGangwayReviewRecord({ ...api, flush: given });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    expect(api.tried()).toBe(1);
    await expect(retryGangwayReviewRecord()).resolves.toBe(true);
    expect([api.tried(), given.mock.calls.length, isGangwayReviewNotSaved("cfg-1")]).toEqual([2, 2, false]);
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS * 2);
    expect(api.tried()).toBe(2);
  });

  it("is cleared by the submit's own record of the same layout", async () => {
    const api = refusingWrites(1);
    await expect(recordGangwayReview(api)).rejects.toBeInstanceOf(GangwayReviewNotSavedError);
    expect(isGangwayReviewNotSaved("cfg-1")).toBe(true);
    await recordGangwayReview(api);
    expect(isGangwayReviewNotSaved("cfg-1")).toBe(false);
  });

  it("keeps a change's own pause when the change came while the failed write was out", async () => {
    vi.useFakeTimers();
    const api = fakeApi();
    let refuse: (reason: Error) => void = () => undefined;
    let first = true;
    const write: typeof api.write = (configId, metadata) => {
      if (!first) return api.write(configId, metadata);
      first = false;
      return new Promise((_resolve, reject) => { refuse = reject; });
    };
    scheduleGangwayReviewRecord({ ...api, write, flush });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    // A chair moved while the write is out asks for its own record, a moment after it.
    scheduleGangwayReviewRecord({ ...api, write, flush });
    refuse(new Error("Network error"));
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    expect(api.writes).toHaveLength(1);
  });

  it("tries again only for the layout that failed: another opened since is neither read nor written, and the one that failed is named", async () => {
    vi.useFakeTimers();
    const api = fakeApi();
    let refuse: (reason: Error) => void = () => undefined;
    let first = true;
    const read: typeof api.read = (configId) => {
      if (!first) return api.read(configId);
      first = false;
      api.readFor.push(configId);
      return new Promise((_resolve, reject) => { refuse = reject; });
    };
    scheduleGangwayReviewRecord({ ...api, read, flush });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    // cfg-1's read is out; the person opens cfg-2 in the same room, then the read fails.
    useEditorStore.setState({ configId: "cfg-2" });
    refuse(new Error("Network error"));
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS * (GANGWAY_RECORD_RETRIES + 1));
    expect(api.readFor).toEqual(["cfg-1"]);
    expect(api.writes).toHaveLength(0);
    // cfg-1's aisle check is still not saved, and is said when it is open again.
    expect(isGangwayReviewNotSaved("cfg-1")).toBe(true);
  });

  it("writes nothing by itself from a tab whose pieces are older than the server's, and says nothing of it", async () => {
    vi.useFakeTimers();
    const heard = vi.fn();
    const stop = subscribeGangwayReviewNotSaved(heard);
    const api = refusingWrites(1);
    let revision = REVISION;
    scheduleGangwayReviewRecord({ ...api, flush, read: async (configId) => ({ ...await api.read(configId), revision }) });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    // Another tab saves the layout before the try by itself comes: the server holds a later revision.
    revision += 1;
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS * (GANGWAY_RECORD_RETRIES + 1));
    // The first record was this tab's own (its person's change); the try made by itself read, and wrote nothing.
    expect([api.tried(), api.reads(), api.writes.length]).toEqual([1, 2, 0]);
    expect(heard).not.toHaveBeenCalled();
    stop();
  });

  it("does nothing by itself to a layout opened while its try waited behind another record, and names the layout it was for", async () => {
    vi.useFakeTimers();
    const api = refusingWrites(1);
    scheduleGangwayReviewRecord({ ...api, flush });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    expect(api.tried()).toBe(1);
    // A record the person asked for holds the queue (its save is slow) when the try by itself comes due.
    let saved: (done: boolean) => void = () => undefined;
    const slowSave = new Promise<boolean>((resolve) => { saved = resolve; });
    const asked = recordGangwayReview({ ...api, flush: () => slowSave });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS);
    // Before either runs on, the person opens cfg-2 in the same room.
    useEditorStore.setState({ configId: "cfg-2" });
    saved(true);
    await asked;
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS * 2);
    expect(api.readFor).toEqual(["cfg-1"]);
    expect(api.writes).toHaveLength(0);
    // cfg-1's aisle check is still not saved, so it is said when cfg-1 is open again; nothing is said of cfg-2.
    expect([isGangwayReviewNotSaved("cfg-1"), isGangwayReviewNotSaved("cfg-2")]).toEqual([true, false]);
  });

  it("keeps each layout's own mark: another layout's failure, its try by itself, or its success leaves it as it is", async () => {
    vi.useFakeTimers();
    const api = refusingWrites(Infinity);
    // cfg-1 changes, and its record and both its own tries fail while it is open.
    scheduleGangwayReviewRecord({ ...api, flush });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    // The person opens cfg-2 and sends it; that record fails too, and names cfg-2 at once.
    useEditorStore.setState({ configId: "cfg-2" });
    await expect(recordGangwayReview(api)).rejects.toBeInstanceOf(GangwayReviewNotSavedError);
    // cfg-1's own try comes due with cfg-2 open: cfg-1 is named, and cfg-2 stays named.
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS);
    expect([isGangwayReviewNotSaved("cfg-1"), isGangwayReviewNotSaved("cfg-2")]).toEqual([true, true]);
    // cfg-2's record succeeds: only cfg-2 is no longer named.
    const saving = fakeApi();
    await recordGangwayReview(saving);
    expect([isGangwayReviewNotSaved("cfg-1"), isGangwayReviewNotSaved("cfg-2")]).toEqual([true, false]);
    // And cfg-1's, once it is open again and saved.
    useEditorStore.setState({ configId: "cfg-1" });
    await recordGangwayReview(saving);
    expect([isGangwayReviewNotSaved("cfg-1"), isGangwayReviewNotSaved("cfg-2")]).toEqual([false, false]);
  });

  it("owes nothing more once a record of the layout succeeds: a try still waiting is called off", async () => {
    vi.useFakeTimers();
    const api = refusingWrites(1);
    scheduleGangwayReviewRecord({ ...api, flush });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    // The submit's own record saves it.
    await recordGangwayReview(api);
    expect(api.writes).toHaveLength(1);
    // The person opens another layout before the try would have come due: nothing is said of the saved one.
    useEditorStore.setState({ configId: "cfg-2" });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS * (GANGWAY_RECORD_RETRIES + 1));
    expect(isGangwayReviewNotSaved("cfg-1")).toBe(false);
    expect(api.readFor).toEqual(["cfg-1", "cfg-1"]);
  });

  it("names the layout whose try is still owed when another layout's change takes its place", async () => {
    vi.useFakeTimers();
    const api = refusingWrites(1);
    scheduleGangwayReviewRecord({ ...api, flush });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    useEditorStore.setState({ configId: "cfg-2" });
    // A change on cfg-2 asks for cfg-2's record before cfg-1's try came due.
    scheduleGangwayReviewRecord({ ...api, flush });
    expect(isGangwayReviewNotSaved("cfg-1")).toBe(true);
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    expect(api.writes.map((write) => write.configId)).toEqual(["cfg-2"]);
  });

  it("writes nothing by itself when a newer layout arrived while the stored one was read", async () => {
    vi.useFakeTimers();
    const api = refusingWrites(1);
    let first = true;
    const read: typeof api.read = (configId) => {
      if (first) { first = false; return api.read(configId); }
      // The pinches were worked out from this tab's pieces; another tab's save arrives here while they are read.
      useEditorStore.setState({ configRevision: REVISION + 1 });
      return Promise.resolve({ metadata: null, revision: REVISION + 1 });
    };
    scheduleGangwayReviewRecord({ ...api, read, flush });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS + GANGWAY_RECORD_RETRY_MS);
    expect([api.tried(), api.writes.length]).toEqual([1, 0]);
  });

  it("writes nothing by itself when the tab saved a newer layout while the stored one was read", async () => {
    vi.useFakeTimers();
    const api = refusingWrites(1);
    let first = true;
    const read: typeof api.read = (configId) => {
      if (first) { first = false; return api.read(configId); }
      // The server answers the revision the pinches were worked out from; this tab's own next save lands meanwhile.
      useEditorStore.setState({ configRevision: REVISION + 1 });
      return Promise.resolve({ metadata: null, revision: REVISION });
    };
    scheduleGangwayReviewRecord({ ...api, read, flush });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS + GANGWAY_RECORD_RETRY_MS);
    expect([api.tried(), api.writes.length]).toEqual([1, 0]);
  });

  it("does not start again from the beginning when its layout's room is no longer the one it holds: it names the layout", async () => {
    vi.useFakeTimers();
    const api = refusingWrites(1);
    scheduleGangwayReviewRecord({ ...api, flush });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    useRoomDimensionsStore.setState({ roomId: "space-saloon" });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS);
    expect(isGangwayReviewNotSaved("cfg-1")).toBe(true);
    useRoomDimensionsStore.setState({ roomId: GRAND_HALL_SPACE.id });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS + GANGWAY_RECORD_RETRY_MS * 3);
    expect(api.reads()).toBe(1);
  });

  it("writes nothing by itself while the tab has a change unsaved: that change asks for its own record", async () => {
    vi.useFakeTimers();
    const api = refusingWrites(1);
    scheduleGangwayReviewRecord({ ...api, flush });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_DELAY_MS);
    useEditorStore.setState({ isDirty: true });
    await vi.advanceTimersByTimeAsync(GANGWAY_RECORD_RETRY_MS);
    expect([api.tried(), api.writes.length]).toEqual([1, 0]);
  });
});

describe("the review judges the gangways Fill lays, its doors kept clear", () => {
  it("finds no pinch where Fill lays no gangway once the Grand Hall's doors are kept clear", () => {
    // With the doors kept clear Fill's gangways run along the fireplace and door walls and down the middle
    // (auto-fill-doors), not along the windows: a round 0.8 m off the window wall pinches no gangway it lays.
    expect(layoutGangwayReview(offWindowWall(0.8), HALL, "grand-hall", null).items).toEqual([]);
    // The fireplace end is one of its gangways, so the same round there is a pinch.
    expect(layoutGangwayReview(offFireplaceWall(0.8), HALL, "grand-hall", null).items).toHaveLength(1);
  });
});
