import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Configuration } from "../../api/configurations.js";
import { memoryBackend, withBackend, type CacheBackend } from "../../lib/idb-cache.js";
import { emptyGuestList, type GuestList } from "../../lib/guest-list/model.js";
import type { NormalizePhotoResult } from "../../lib/guest-list/photo-normalize.js";
import {
  PORTRAIT_PRUNE_GRACE_MS,
  createGuestListStore,
  createGuestPhotoStore,
  stampOf,
  type GuestListStore,
  type GuestPhotoStore,
} from "../../lib/guest-list/store.js";
import { REMOVED_ELSEWHERE } from "../../components/guest-list/words.js";
import { useGuestListStore } from "../../stores/guest-list-store.js";
import { GuestListPage } from "../GuestListPage.js";

// ---------------------------------------------------------------------------
// The guest list page and the portraits kept on the device. A fresh open removes
// every portrait no stored guest uses (a deleted guest's, or one replaced,
// re-framed or removed), keeping any stored in the last hour; it removes nothing
// when the stored list could not be read, and nothing when the planner comes back
// to the list in the same visit, where Undo can still bring a portrait back. A
// removed portrait stays on the device for Undo; a run of portraits lands guest by
// guest and stops when asked; a delete stops any portrait still being prepared. The
// plan's read and the picture preparation are stubbed; the list lives in a memory store.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  getPublicConfig: vi.fn<(configId: string, signal?: AbortSignal) => Promise<Configuration>>(),
  normalize: vi.fn<(input: Blob) => Promise<NormalizePhotoResult>>(),
}));
vi.mock("../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../api/configurations.js")>(),
  getPublicConfig: mocks.getPublicConfig,
}));
vi.mock("../../lib/guest-list/photo-normalize.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../lib/guest-list/photo-normalize.js")>(),
  normalizeGuestPhoto: mocks.normalize,
}));

/** A portrait prepared on the device, as the stubbed preparation answers it. */
const PREPARED: NormalizePhotoResult = {
  ok: true,
  photo: { bytes: new Uint8Array([1, 2, 3]), contentType: "image/webp", width: 256, height: 256 },
};

function picture(name: string): File {
  return new File([new Uint8Array([0xff, 0xd8, 0xff])], name, { type: "image/jpeg" });
}

/** Chooses these files in a file field. */
function choose(input: HTMLElement, files: readonly File[]): void {
  const list: Record<number | "length" | "item", unknown> = { length: files.length, item: (i: number) => files[i] ?? null };
  files.forEach((file, i) => { list[i] = file; });
  Object.defineProperty(input, "files", { value: list, configurable: true });
  fireEvent.change(input);
}

const PLAN_ID = "3f2b8c1e-9d4a-4b6f-8a1c-2e7d5f0a9b34";
const PAGE = `/plan/${PLAN_ID}/guests?kit=on`;

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function listWithPortraits(): GuestList {
  return {
    ...emptyGuestList(PLAN_ID, new Date().toISOString()),
    guests: [
      { id: uuid(1), name: "Ada Canary", party: "", tableId: null, seat: null, photoId: uuid(501) },
      { id: uuid(2), name: "Ben Canary", party: "", tableId: null, seat: null },
    ],
  };
}

/** A list store holding `list`; with `photos`, it confirms where the list stands as it reads and saves, as the device's does. */
async function storeHolding(list: GuestList, backend: CacheBackend = memoryBackend(), photos?: GuestPhotoStore): Promise<GuestListStore> {
  const store = createGuestListStore(withBackend<unknown>(backend), undefined, photos);
  expect((await store.save(list, null)).kind).toBe("saved");
  return store;
}

function photoStoreSpy(): GuestPhotoStore & { readonly prunePlan: Mock<GuestPhotoStore["prunePlan"]> } {
  return {
    readView: vi.fn<GuestPhotoStore["readView"]>().mockResolvedValue(null),
    adoptView: vi.fn<GuestPhotoStore["adoptView"]>(),
    viewOf: vi.fn<GuestPhotoStore["viewOf"]>().mockReturnValue(null),
    putForList: vi.fn<GuestPhotoStore["putForList"]>().mockResolvedValue("kept"),
    get: vi.fn<GuestPhotoStore["get"]>().mockResolvedValue(null),
    remove: vi.fn<GuestPhotoStore["remove"]>().mockResolvedValue(undefined),
    release: vi.fn<GuestPhotoStore["release"]>().mockResolvedValue(undefined),
    clearPlan: vi.fn<GuestPhotoStore["clearPlan"]>().mockResolvedValue(true),
    erasePlan: vi.fn<GuestPhotoStore["erasePlan"]>().mockResolvedValue(true),
    prunePlan: vi.fn<GuestPhotoStore["prunePlan"]>().mockResolvedValue(undefined),
    sweepOrphans: vi.fn<GuestPhotoStore["sweepOrphans"]>().mockResolvedValue(undefined),
  };
}

function open(store: GuestListStore, photos: GuestPhotoStore): void {
  render(
    <MemoryRouter initialEntries={[PAGE]}>
      <Routes>
        <Route path="/plan/:code/guests" element={<><GuestListPage store={store} photoStore={photos} /><Link to="/elsewhere">Leave the list</Link></>} />
        <Route path="/elsewhere" element={<main data-testid="elsewhere"><Link to={PAGE}>Back to the list</Link></main>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.getPublicConfig.mockReset();
  mocks.getPublicConfig.mockRejectedValue(new Error("the room is not read in these cases"));
  mocks.normalize.mockReset();
  mocks.normalize.mockResolvedValue(PREPARED);
  window.localStorage.clear();
  useGuestListStore.getState().reset();
});

afterEach(() => {
  cleanup();
  useGuestListStore.getState().reset();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("the guest list page and the portraits kept on the device", () => {
  it("a fresh open removes every portrait no stored guest uses, keeping any stored in the last hour", async () => {
    const photos = photoStoreSpy();
    const store = await storeHolding(listWithPortraits());
    const before = Date.now();
    open(store, photos);
    await screen.findByTestId("guest-list-desk");
    await waitFor(() => { expect(photos.prunePlan).toHaveBeenCalledTimes(1); });
    const [planId, inUse, since] = photos.prunePlan.mock.calls[0] ?? [];
    expect(planId).toBe(PLAN_ID);
    expect([...(inUse ?? new Set<string>())]).toEqual([uuid(501)]);
    expect(since).toBeGreaterThanOrEqual(before - PORTRAIT_PRUNE_GRACE_MS);
    expect(since).toBeLessThanOrEqual(Date.now() - PORTRAIT_PRUNE_GRACE_MS);
  });

  it("removes nothing when the stored list could not be read, as it may use any portrait", async () => {
    const photos = photoStoreSpy();
    const backend = memoryBackend();
    await storeHolding(listWithPortraits(), backend);
    const refusing: CacheBackend = { ...backend, get: () => Promise.reject(new Error("storage refused")) };
    open(createGuestListStore(withBackend<unknown>(refusing)), photos);
    await screen.findByTestId("guest-list-desk");
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(photos.prunePlan).not.toHaveBeenCalled();
  });

  it("removes nothing when the planner comes back to the list in the same visit, where Undo can still bring a portrait back", async () => {
    const photos = photoStoreSpy();
    open(await storeHolding(listWithPortraits()), photos);
    await screen.findByTestId("guest-list-desk");
    await waitFor(() => { expect(photos.prunePlan).toHaveBeenCalledTimes(1); });

    fireEvent.click(screen.getByRole("link", { name: "Leave the list" }));
    await screen.findByTestId("elsewhere");
    fireEvent.click(screen.getByRole("link", { name: "Back to the list" }));
    await screen.findByTestId("guest-list-desk");
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(photos.prunePlan).toHaveBeenCalledTimes(1);
  });

  it("Remove photo leaves the portrait on the device, so Undo brings it back", async () => {
    const photos = createGuestPhotoStore(withBackend<unknown>(memoryBackend()));
    photos.adoptView(PLAN_ID, await photos.readView(PLAN_ID));
    expect(await photos.putForList(PLAN_ID, uuid(501), { bytes: new Uint8Array([1, 2, 3]), contentType: "image/webp" }, photos.viewOf(PLAN_ID))).toBe("kept");
    const remove = vi.spyOn(photos, "remove");
    open(await storeHolding(listWithPortraits(), undefined, photos), photos);
    await screen.findByTestId("guest-list-desk");

    fireEvent.click(screen.getByRole("button", { name: "Edit Ada Canary" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove photo" }));
    expect(await screen.findByText("Portrait removed.")).toBeTruthy();
    expect(useGuestListStore.getState().list?.guests[0]?.photoId ?? null).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(useGuestListStore.getState().list?.guests[0]?.photoId).toBe(uuid(501)); });
    expect(await photos.get(PLAN_ID, uuid(501))).not.toBeNull();
    expect(remove).not.toHaveBeenCalled();
  });

  it("a run of portraits lands guest by guest, counts a refusal by its reason, stops when asked, and one Undo takes it back", async () => {
    const photos = createGuestPhotoStore(withBackend<unknown>(memoryBackend()));
    const four: GuestList = {
      ...emptyGuestList(PLAN_ID, new Date().toISOString()),
      guests: ["Ada", "Ben", "Cal", "Dee"].map((given, i) => ({ id: uuid(i + 1), name: `${given} Canary`, party: "", tableId: null, seat: null })),
    };
    let third: (result: NormalizePhotoResult) => void = () => undefined;
    mocks.normalize
      .mockResolvedValueOnce(PREPARED)
      .mockResolvedValueOnce({ ok: false, reason: "too-large" })
      .mockImplementationOnce(() => new Promise<NormalizePhotoResult>((resolve) => { third = resolve; }));
    open(await storeHolding(four, undefined, photos), photos);
    await screen.findByTestId("guest-list-desk");

    fireEvent.click(screen.getByRole("button", { name: "Match photos" }));
    choose(screen.getByLabelText("Choose guest portrait files"), ["Ada_Canary.jpg", "Ben_Canary.jpg", "Cal_Canary.jpg", "Dee_Canary.jpg"].map(picture));
    fireEvent.click(screen.getByRole("button", { name: "Attach 4 photos" }));

    // The first portrait is on its guest while the third is still being prepared.
    await waitFor(() => { expect(mocks.normalize).toHaveBeenCalledTimes(3); });
    expect(useGuestListStore.getState().list?.guests[0]?.photoId).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    third(PREPARED);

    const matching = screen.getByRole("region", { name: "Match guest photos" });
    expect(await within(matching).findByText("2 portraits were attached.")).toBeTruthy();
    expect(within(matching).getByText("Stopped after 3 files; the rest were not attached.")).toBeTruthy();
    expect(within(matching).getByText("1 file is over 15 MB and was left out. A smaller copy will work.")).toBeTruthy();
    expect(mocks.normalize).toHaveBeenCalledTimes(3);
    const photoIds = (): readonly (string | null | undefined)[] => useGuestListStore.getState().list?.guests.map((guest) => guest.photoId) ?? [];
    expect(photoIds().map((photoId) => typeof photoId === "string")).toEqual([true, false, true, false]);

    fireEvent.click(within(matching).getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(photoIds().every((photoId) => photoId === undefined || photoId === null)).toBe(true); });
  });

  it("a run ends when another tab deletes the list: the page takes the removal up, and nothing of the list is left on the device", async () => {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photos = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    const putForList = vi.spyOn(photos, "putForList");
    const store = createGuestListStore(withBackend<unknown>(listBackend), undefined, photos);
    const four: GuestList = {
      ...emptyGuestList(PLAN_ID, new Date().toISOString()),
      guests: ["Ada", "Ben", "Cal", "Dee"].map((given, i) => ({ id: uuid(i + 1), name: `${given} Canary`, party: "", tableId: null, seat: null })),
    };
    expect((await store.save(four, null)).kind).toBe("saved");
    let second: (result: NormalizePhotoResult) => void = () => undefined;
    mocks.normalize
      .mockResolvedValueOnce(PREPARED)
      .mockImplementationOnce(() => new Promise<NormalizePhotoResult>((resolve) => { second = resolve; }));
    open(store, photos);
    await screen.findByTestId("guest-list-desk");

    fireEvent.click(screen.getByRole("button", { name: "Match photos" }));
    choose(screen.getByLabelText("Choose guest portrait files"), ["Ada_Canary.jpg", "Ben_Canary.jpg", "Cal_Canary.jpg", "Dee_Canary.jpg"].map(picture));
    fireEvent.click(screen.getByRole("button", { name: "Attach 4 photos" }));
    await waitFor(() => { expect(mocks.normalize).toHaveBeenCalledTimes(2); });
    expect(useGuestListStore.getState().list?.guests[0]?.photoId).toBeTruthy();

    // Another tab of the same plan deletes the list, with its own stores over the same device.
    const otherPhotos = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    await createGuestListStore(withBackend<unknown>(listBackend), undefined, otherPhotos).erase(PLAN_ID);
    // This tab's next save finds the list gone and takes the removal up.
    const before = useGuestListStore.getState().takeUps;
    await waitFor(() => { expect(useGuestListStore.getState().takeUps).toBeGreaterThan(before); }, { timeout: 4000 });
    // The page says the list has gone; with no guest left, the panel of the run has closed.
    expect(await screen.findByText(REMOVED_ELSEWHERE)).toBeTruthy();
    second(PREPARED);

    // The second portrait, begun for the deleted list, is refused by the store, and the run ends there.
    await waitFor(() => { expect(putForList).toHaveBeenCalledTimes(2); });
    expect(await Promise.all(putForList.mock.results.flatMap((result) => (result.type === "return" ? [result.value] : [])))).toEqual(["kept", "erased"]);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(mocks.normalize).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("region", { name: "Match guest photos" })).toBeNull();
    expect((await photoBackend.list()).map((row) => row.key).filter((key) => key.startsWith(`${PLAN_ID}:`))).toEqual([]);
  });

  it("a run ends when the list is changed in another tab: the portrait in hand is not kept, and the panel says why", async () => {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photos = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    const remove = vi.spyOn(photos, "remove");
    const store = createGuestListStore(withBackend<unknown>(listBackend), undefined, photos);
    const four: GuestList = {
      ...emptyGuestList(PLAN_ID, new Date().toISOString()),
      guests: ["Ada", "Ben", "Cal", "Dee"].map((given, i) => ({ id: uuid(i + 1), name: `${given} Canary`, party: "", tableId: null, seat: null })),
    };
    expect((await store.save(four, null)).kind).toBe("saved");
    let second: (result: NormalizePhotoResult) => void = () => undefined;
    mocks.normalize
      .mockResolvedValueOnce(PREPARED)
      .mockImplementationOnce(() => new Promise<NormalizePhotoResult>((resolve) => { second = resolve; }));
    open(store, photos);
    await screen.findByTestId("guest-list-desk");

    fireEvent.click(screen.getByRole("button", { name: "Match photos" }));
    choose(screen.getByLabelText("Choose guest portrait files"), ["Ada_Canary.jpg", "Ben_Canary.jpg", "Cal_Canary.jpg", "Dee_Canary.jpg"].map(picture));
    fireEvent.click(screen.getByRole("button", { name: "Attach 4 photos" }));
    await waitFor(() => { expect(mocks.normalize).toHaveBeenCalledTimes(2); });
    // The first portrait is on its guest and saved: this tab has nothing waiting.
    const other = createGuestListStore(withBackend<unknown>(listBackend), undefined, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
    const stored = async (): Promise<GuestList | null> => {
      const read = await other.open(PLAN_ID);
      return read.kind === "ready" ? read.list : null;
    };
    await waitFor(async () => { expect((await stored())?.guests[0]?.photoId).toBeTruthy(); }, { timeout: 4000 });

    // Another tab renames the list; this tab takes the change up as its window gains focus.
    const theirs = await stored();
    if (theirs === null) throw new Error("no list stored");
    expect((await other.save({ ...theirs, title: "Renamed elsewhere" }, stampOf(theirs))).kind).toBe("saved");
    const before = useGuestListStore.getState().takeUps;
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => { expect(useGuestListStore.getState().takeUps).toBeGreaterThan(before); });
    second(PREPARED);

    const matching = screen.getByRole("region", { name: "Match guest photos" });
    expect(await within(matching).findByText("Stopped after 1 file: the list was changed in another tab, so the rest were not attached.")).toBeTruthy();
    expect(within(matching).getByText("1 portrait was attached.")).toBeTruthy();
    // The second portrait was stored (the list was changed, not deleted), then taken back: only the first is kept.
    await waitFor(() => { expect(remove).toHaveBeenCalledTimes(1); });
    expect(mocks.normalize).toHaveBeenCalledTimes(2);
    expect((await photoBackend.list()).map((row) => row.key).filter((key) => key.startsWith(`${PLAN_ID}:`))).toHaveLength(1);
    expect(useGuestListStore.getState().list?.title).toBe("Renamed elsewhere");
  });

  it("a portrait whose guest left the list while it was prepared does not stay on the device", async () => {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photos = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    const store = createGuestListStore(withBackend<unknown>(listBackend), undefined, photos);
    const saved = await store.save(listWithPortraits(), null);
    if (saved.kind !== "saved") throw new Error(saved.kind);
    let prepared: (result: NormalizePhotoResult) => void = () => undefined;
    mocks.normalize.mockImplementationOnce(() => new Promise<NormalizePhotoResult>((resolve) => { prepared = resolve; }));
    const putForList = vi.spyOn(photos, "putForList");
    const remove = vi.spyOn(photos, "remove");
    open(store, photos);
    await screen.findByTestId("guest-list-desk");

    fireEvent.click(screen.getByRole("button", { name: "Edit Ben Canary" }));
    choose(screen.getByLabelText("Choose portrait for Ben Canary"), [picture("ben.jpg")]);
    await waitFor(() => { expect(mocks.normalize).toHaveBeenCalledTimes(1); });

    // Another tab takes Ben off the list; this tab takes the change up as its window gains focus.
    const other = createGuestListStore(withBackend<unknown>(listBackend), undefined, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
    const withoutBen: GuestList = { ...listWithPortraits(), guests: listWithPortraits().guests.filter((guest) => guest.id !== uuid(2)) };
    expect((await other.save(withoutBen, saved.stamp)).kind).toBe("saved");
    const before = useGuestListStore.getState().takeUps;
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => { expect(useGuestListStore.getState().takeUps).toBeGreaterThan(before); });
    prepared(PREPARED);

    // The list was not erased, so the portrait was stored; no guest has it, so it is taken back.
    await waitFor(() => { expect(remove).toHaveBeenCalledTimes(1); });
    expect(await putForList.mock.results[0]?.value).toBe("kept");
    expect((await photoBackend.list()).map((row) => row.key).filter((key) => key.startsWith(`${PLAN_ID}:`))).toEqual([]);
    expect(useGuestListStore.getState().list?.guests.map((guest) => guest.id)).toEqual([uuid(1)]);
  });

  it("a delete stops a portrait still being prepared, so nothing of the list is left on the device", async () => {
    const photoBackend = memoryBackend();
    const photos = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    let prepared: (result: NormalizePhotoResult) => void = () => undefined;
    mocks.normalize.mockImplementationOnce(() => new Promise<NormalizePhotoResult>((resolve) => { prepared = resolve; }));
    // The list store and the desk share one portrait store, as on the device: Delete runs through its erase.
    const store = createGuestListStore(withBackend<unknown>(memoryBackend()), undefined, photos);
    expect((await store.save(listWithPortraits(), null)).kind).toBe("saved");
    open(store, photos);
    await screen.findByTestId("guest-list-desk");

    fireEvent.click(screen.getByRole("button", { name: "Edit Ben Canary" }));
    choose(screen.getByLabelText("Choose portrait for Ben Canary"), [picture("ben.jpg")]);
    await waitFor(() => { expect(mocks.normalize).toHaveBeenCalledTimes(1); });

    const panel = screen.getByRole("complementary", { name: "The event" });
    fireEvent.click(within(panel).getByRole("button", { name: "Delete the list from this device" }));
    fireEvent.click(within(panel).getByRole("button", { name: /^Delete 2 names for good$/u }));
    prepared(PREPARED);

    expect(await screen.findByText("There are no guests on this list yet.")).toBeTruthy();
    expect((await store.open(PLAN_ID)).kind).toBe("new");
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    // Nothing of the list is left: no portrait of the plan, only its mark of erasure.
    expect((await photoBackend.list()).map((row) => row.key)).toEqual([`#erased:${PLAN_ID}`]);
  });
});
