import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Configuration } from "../../api/configurations.js";
import { memoryBackend, withBackend, type CacheBackend } from "../../lib/idb-cache.js";
import { emptyGuestList, type GuestList } from "../../lib/guest-list/model.js";
import { PORTRAIT_PRUNE_GRACE_MS, createGuestListStore, type GuestListStore, type GuestPhotoStore } from "../../lib/guest-list/store.js";
import { useGuestListStore } from "../../stores/guest-list-store.js";
import { GuestListPage } from "../GuestListPage.js";

// ---------------------------------------------------------------------------
// The guest list page and the portraits kept on the device. A fresh open removes
// every portrait no stored guest uses (a deleted guest's, or one replaced,
// re-framed or removed), keeping any stored in the last hour; it removes nothing
// when the stored list could not be read, and nothing when the planner comes back
// to the list in the same visit, where Undo can still bring a portrait back. The
// plan's read is stubbed; the list lives in a memory store.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  getPublicConfig: vi.fn<(configId: string, signal?: AbortSignal) => Promise<Configuration>>(),
}));
vi.mock("../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../api/configurations.js")>(),
  getPublicConfig: mocks.getPublicConfig,
}));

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

async function storeHolding(list: GuestList, backend: CacheBackend = memoryBackend()): Promise<GuestListStore> {
  const store = createGuestListStore(withBackend<unknown>(backend));
  expect((await store.save(list, null)).kind).toBe("saved");
  return store;
}

function photoStoreSpy(): GuestPhotoStore & { readonly prunePlan: Mock<GuestPhotoStore["prunePlan"]> } {
  return {
    put: vi.fn<GuestPhotoStore["put"]>().mockResolvedValue(true),
    get: vi.fn<GuestPhotoStore["get"]>().mockResolvedValue(null),
    remove: vi.fn<GuestPhotoStore["remove"]>().mockResolvedValue(undefined),
    erasePlan: vi.fn<GuestPhotoStore["erasePlan"]>().mockResolvedValue(undefined),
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
});
