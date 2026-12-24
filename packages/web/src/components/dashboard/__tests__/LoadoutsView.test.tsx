import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Loadout, LoadoutDetail as LoadoutDetailData, LoadoutDetailPhoto, LoadoutPhoto } from "../../../api/loadouts.js";
import type { Space } from "../../../api/spaces.js";
import { ApiError } from "../../../api/client.js";
import { forgetAllDeskWords } from "../desk-words.js";
import { LoadoutDetail } from "../LoadoutDetail.js";
import { LoadoutsView } from "../LoadoutsView.js";
import { bareAnswer, clientFailure, cutOffFailure, jsonAnswer, unreadableAnswer } from "../../../test/client-failure.js";

const VENUE_ID = "00000000-0000-4000-8000-000000008001";
const SPACE_ID = "00000000-0000-4000-8000-000000008002";
const LOADOUT_ID = "00000000-0000-4000-8000-000000008003";
const PHOTO_ID = "00000000-0000-4000-8000-000000008004";
const NOW = "2026-06-19T11:00:00.000Z";

const { authState, mocks } = vi.hoisted(() => ({
  authState: {
    user: {
      id: "00000000-0000-4000-8000-000000008010",
      email: "ops@tradeshall.test",
      role: "staff",
      platformRole: "none",
      venueId: "00000000-0000-4000-8000-000000008001",
      name: "Ops",
    } as {
      readonly id: string;
      readonly email: string;
      readonly role: string;
      readonly platformRole: "none" | "operator" | "admin";
      readonly venueId: string | null;
      readonly name: string;
    } | null,
  },
  mocks: {
    addPhoto: vi.fn(),
    createLoadout: vi.fn(),
    deleteLoadout: vi.fn(),
    deletePhoto: vi.fn(),
    getLoadout: vi.fn(),
    listLoadouts: vi.fn(),
    reorderPhotos: vi.fn(),
    updateLoadout: vi.fn(),
    updatePhoto: vi.fn(),
    listSpaces: vi.fn(),
    addToast: vi.fn(),
  },
}));

vi.mock("../../../api/loadouts.js", () => ({
  addPhoto: mocks.addPhoto,
  createLoadout: mocks.createLoadout,
  deleteLoadout: mocks.deleteLoadout,
  deletePhoto: mocks.deletePhoto,
  getLoadout: mocks.getLoadout,
  listLoadouts: mocks.listLoadouts,
  reorderPhotos: mocks.reorderPhotos,
  updateLoadout: mocks.updateLoadout,
  updatePhoto: mocks.updatePhoto,
}));

vi.mock("../../../api/spaces.js", () => ({
  listSpaces: mocks.listSpaces,
}));

vi.mock("../../../stores/auth-store.js", () => ({
  useAuthStore: Object.assign((selector: (state: typeof authState) => unknown): unknown => selector(authState), { getState: () => authState }),
}));

vi.mock("../../../stores/toast-store.js", () => ({
  useToastStore: (selector: (state: { readonly addToast: typeof mocks.addToast }) => unknown): unknown =>
    selector({ addToast: mocks.addToast }),
}));

vi.mock("../../shared/FileUploader.js", () => ({
  FileUploader: (props: { readonly onUploaded: (fileId: string, filename: string, person: string | null) => Promise<void> }) => (
    <button
      type="button"
      onClick={() => { void props.onUploaded("00000000-0000-4000-8000-000000008099", "uploaded.jpg", authState.user?.id ?? null); }}
    >
      Mock upload
    </button>
  ),
}));

function spaceFixture(overrides: Partial<Space> = {}): Space {
  return {
    id: SPACE_ID,
    venueId: VENUE_ID,
    name: "Reception Room",
    slug: "reception-room",
    widthM: "12",
    lengthM: "8",
    heightM: "4",
    floorPlanOutline: [],
    loadoutCount: 1,
    ...overrides,
  };
}

function loadoutFixture(overrides: Partial<Loadout> = {}): Loadout {
  return {
    id: LOADOUT_ID,
    name: "Dinner reset reference",
    description: "Reference pack",
    createdAt: NOW,
    photoCount: 1,
    coverFileKey: null,
    ...overrides,
  };
}

function photoFixture(overrides: Partial<LoadoutPhoto> = {}): LoadoutPhoto {
  return {
    id: PHOTO_ID,
    fileId: "00000000-0000-4000-8000-000000008005",
    caption: "Main entrance",
    sortOrder: 0,
    fileKey: "private/venues/v/loadouts/l/main.jpg",
    filename: "main.jpg",
    contentType: "image/jpeg",
    ...overrides,
  };
}

const SIGNED_READ_URL =
  "https://account.r2.cloudflarestorage.com/private-uploads/private/venues/v/loadouts/l/main.jpg?X-Amz-Signature=test";

function detailPhotoFixture(overrides: Partial<LoadoutDetailPhoto> = {}): LoadoutDetailPhoto {
  return { ...photoFixture(), readUrl: SIGNED_READ_URL, ...overrides };
}

function detailFixture(overrides: Partial<LoadoutDetailData> = {}): LoadoutDetailData {
  return {
    id: LOADOUT_ID,
    venueId: VENUE_ID,
    spaceId: SPACE_ID,
    name: "Dinner reset reference",
    description: "Reference pack",
    createdAt: NOW,
    updatedAt: NOW,
    photos: [detailPhotoFixture()],
    ...overrides,
  };
}

beforeEach(() => {
  authState.user = {
    id: "00000000-0000-4000-8000-000000008010",
    email: "ops@tradeshall.test",
    role: "staff",
    platformRole: "none",
    venueId: VENUE_ID,
    name: "Ops",
  };

  mocks.addPhoto.mockReset();
  mocks.createLoadout.mockReset();
  mocks.deleteLoadout.mockReset();
  mocks.deletePhoto.mockReset();
  mocks.getLoadout.mockReset();
  mocks.listLoadouts.mockReset();
  mocks.reorderPhotos.mockReset();
  mocks.updateLoadout.mockReset();
  mocks.updatePhoto.mockReset();
  mocks.listSpaces.mockReset();
  mocks.addToast.mockReset();

  mocks.listSpaces.mockResolvedValue([spaceFixture()]);
  mocks.listLoadouts.mockResolvedValue([loadoutFixture()]);
  mocks.createLoadout.mockResolvedValue(detailFixture());
  mocks.getLoadout.mockResolvedValue(detailFixture());
  mocks.updateLoadout.mockResolvedValue(detailFixture({ name: "Updated setup" }));
  mocks.updatePhoto.mockResolvedValue(photoFixture({ caption: "Updated caption" }));
  mocks.deletePhoto.mockResolvedValue(undefined);
  mocks.deleteLoadout.mockResolvedValue(undefined);
  mocks.addPhoto.mockResolvedValue(photoFixture({ filename: "uploaded.jpg" }));
  mocks.reorderPhotos.mockResolvedValue([photoFixture()]);
});

afterEach(() => {
  cleanup();
  forgetAllDeskWords();
});

describe("LoadoutsView", () => {
  it("names a caption that did not save, and opens its loadout again", async () => {
    mocks.updatePhoto.mockRejectedValueOnce(new Error("caption write rejected"));
    render(<LoadoutsView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Open reference loadout/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Main entrance" }));
    fireEvent.change(screen.getByLabelText("Caption for main.jpg"), { target: { value: "Keep main route clear" } });
    fireEvent.blur(screen.getByLabelText("Caption for main.jpg"));
    await screen.findByTestId("loadout-action-error");
    fireEvent.click(screen.getByRole("button", { name: /Back to loadouts/ }));

    expect(within(screen.getByRole("status")).getByText(/not confirmed as saved/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^main\.jpg on / }));
    expect(await screen.findByRole("button", { name: "Keep main route clear" })).toBeTruthy();
  });


  it("does not name a caption that is still being saved, and names it once it has failed", async () => {
    let refuse: (error: Error) => void = () => undefined;
    mocks.updatePhoto.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    render(<LoadoutsView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Open reference loadout/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Main entrance" }));
    fireEvent.change(screen.getByLabelText("Caption for main.jpg"), { target: { value: "Keep main route clear" } });
    fireEvent.blur(screen.getByLabelText("Caption for main.jpg"));
    fireEvent.click(screen.getByRole("button", { name: /Back to loadouts/ }));
    await screen.findByRole("button", { name: /^Open reference loadout/ });
    expect(screen.queryByText(/not confirmed as saved/)).toBeNull();

    refuse(new Error("caption write rejected"));
    expect(await screen.findByText(/not confirmed as saved/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /^main\.jpg on / })).toBeTruthy();
  });

  it("shows a no-venue state instead of spinning forever", () => {
    authState.user = {
      id: "00000000-0000-4000-8000-000000008010",
      email: "ops@tradeshall.test",
      role: "staff",
      platformRole: "none",
      venueId: null,
      name: "Ops",
    };

    render(<LoadoutsView />);

    expect(screen.getByText("No venue assigned")).toBeTruthy();
    expect(mocks.listSpaces).not.toHaveBeenCalled();
  });

  it("surfaces room-list failures with a retry path", async () => {
    mocks.listSpaces
      .mockRejectedValueOnce(new Error("spaces offline"))
      .mockResolvedValueOnce([spaceFixture()]);

    render(<LoadoutsView />);

    const error = await screen.findByTestId("loadout-spaces-error");
    expect(error.textContent).toContain("spaces offline");
    fireEvent.click(screen.getByRole("button", { name: "Retry rooms" }));

    expect(await screen.findByRole("button", { name: "Reception Room" })).toBeTruthy();
    expect(mocks.listSpaces).toHaveBeenCalledTimes(2);
  });

  it("surfaces loadout-list failures with a retry path", async () => {
    mocks.listLoadouts
      .mockRejectedValueOnce(new Error("loadouts offline"))
      .mockResolvedValueOnce([loadoutFixture()]);

    render(<LoadoutsView />);

    const error = await screen.findByTestId("loadouts-list-error");
    expect(error.textContent).toContain("loadouts offline");
    fireEvent.click(screen.getByRole("button", { name: "Retry loadouts" }));

    expect(await screen.findByRole("button", { name: "Open reference loadout Dinner reset reference" })).toBeTruthy();
  });

  it("says a loadout that was made is made, once, even when the list then cannot be read (dash-ops-4)", async () => {
    mocks.listLoadouts
      .mockResolvedValueOnce([loadoutFixture()])
      .mockRejectedValueOnce(new Error("loadouts offline"));
    render(<LoadoutsView />);
    fireEvent.click(await screen.findByRole("button", { name: "New loadout" }));
    fireEvent.change(screen.getByLabelText("Name *"), { target: { value: "Wedding reset" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect((await screen.findByTestId("loadouts-list-error")).textContent).toContain("loadouts offline");
    expect(mocks.createLoadout).toHaveBeenCalledTimes(1);
    expect(mocks.addToast.mock.calls).toEqual([["Loadout created", "success"]]);
    expect(screen.queryByRole("dialog", { name: "New reference loadout" })).toBeNull();
  });

  it("never shows a room the loadouts of the room left before they arrived (dash-ops-4)", async () => {
    const SALOON = "00000000-0000-4000-8000-000000008020";
    mocks.listSpaces.mockResolvedValue([spaceFixture(), spaceFixture({ id: SALOON, name: "Saloon", slug: "saloon" })]);
    let answerFirst = (_items: readonly Loadout[]): void => undefined;
    mocks.listLoadouts.mockImplementation((_venue: string, spaceId: string) => spaceId === SPACE_ID
      ? new Promise<readonly Loadout[]>((resolve) => { answerFirst = resolve; })
      : Promise.resolve([loadoutFixture({ id: "00000000-0000-4000-8000-000000008021", name: "Saloon drinks" })]));
    render(<LoadoutsView />);
    fireEvent.click(await screen.findByRole("button", { name: "Saloon" }));
    expect(await screen.findByRole("button", { name: "Open reference loadout Saloon drinks" })).toBeTruthy();

    // The first room's slow answer arrives late, and is not shown.
    answerFirst([loadoutFixture()]);
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.queryByRole("button", { name: "Open reference loadout Dinner reset reference" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open reference loadout Saloon drinks" })).toBeTruthy();
  });

  // Answered 2xx, though in a shape this page cannot read: the loadout is made. It is never told as failed over a
  // filled form that a second press would make twice.
  it("says a loadout the API made is made, and closes its form, though the answer could not be read", async () => {
    mocks.createLoadout.mockRejectedValueOnce(await clientFailure(unreadableAnswer(201), "POST"));
    render(<LoadoutsView />);
    fireEvent.click(await screen.findByRole("button", { name: "New loadout" }));
    fireEvent.change(screen.getByLabelText("Name *"), { target: { value: "Wedding reset" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "New reference loadout" })).toBeNull(); });
    expect(mocks.createLoadout).toHaveBeenCalledTimes(1);
    expect(mocks.addToast.mock.calls).toEqual([["Loadout created", "success"]]);
    expect(screen.queryByTestId("loadout-create-error")).toBeNull();
    await waitFor(() => { expect(mocks.listLoadouts).toHaveBeenCalledTimes(2); });
  });

  // No clear answer: the API may have made it before what stands in front of it gave up. The list says whether it did,
  // so that a second press never makes it twice.
  describe("a create that no clear answer came to", () => {
    const MADE = loadoutFixture({ id: "00000000-0000-4000-8000-000000008030", name: "Wedding reset", description: null });
    const create = async (): Promise<void> => {
      render(<LoadoutsView />);
      await screen.findByRole("button", { name: "Open reference loadout Dinner reset reference" });
      fireEvent.click(screen.getByRole("button", { name: "New loadout" }));
      fireEvent.change(screen.getByLabelText("Name *"), { target: { value: "Wedding reset" } });
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
    };
    const IN_DOUBT = "No clear answer came, so “Wedding reset” may or may not have been made. Try again: it is made only if the list does not show it.";
    const OTHER_WORDS = "“Wedding reset” is on the list, but with the description sent first. The description as it stands here is not saved. Cancel leaves the list as it is; Create makes another, as written here.";

    it.each([
      ["a bare 502", () => clientFailure(bareAnswer(502), "POST")],
      ["a dropped connection", () => Promise.resolve(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))],
      ["a page that is not the API's, or an answer cut off", () => cutOffFailure("POST")],
    ])("goes on as made when the list has it after %s", async (_case, failure) => {
      mocks.createLoadout.mockRejectedValueOnce(await failure());
      mocks.listLoadouts.mockResolvedValueOnce([loadoutFixture()]).mockResolvedValue([loadoutFixture(), MADE]);
      await create();
      await waitFor(() => { expect(screen.queryByRole("dialog", { name: "New reference loadout" })).toBeNull(); });
      expect(mocks.createLoadout).toHaveBeenCalledTimes(1);
      expect(mocks.addToast.mock.calls).toEqual([["“Wedding reset” is on the list", "success"]]);
      expect(await screen.findByRole("button", { name: "Open reference loadout Wedding reset" })).toBeTruthy();
    });

    it("says it may or may not be made when the list does not have it, and looks again before a second press makes one", async () => {
      mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
      await create();
      expect((await screen.findByTestId("loadout-create-error")).textContent).toContain(IN_DOUBT);
      expect(mocks.addToast).not.toHaveBeenCalled();
      // It landed late: the second press finds it, and makes no other.
      mocks.listLoadouts.mockResolvedValue([loadoutFixture(), MADE]);
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() => { expect(screen.queryByRole("dialog", { name: "New reference loadout" })).toBeNull(); });
      expect(mocks.createLoadout).toHaveBeenCalledTimes(1);
    });

    it("makes it on a second press when the list still does not have it", async () => {
      mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
      await create();
      await screen.findByTestId("loadout-create-error");
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() => { expect(mocks.addToast.mock.calls).toEqual([["Loadout created", "success"]]); });
      expect(mocks.createLoadout).toHaveBeenCalledTimes(2);
    });

    it("makes nothing on a second press while the list cannot be read, and says so", async () => {
      mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
      await create();
      await screen.findByTestId("loadout-create-error");
      mocks.listLoadouts.mockRejectedValueOnce(new Error("loadouts offline"));
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() => {
        expect(screen.getByTestId("loadout-create-error").textContent)
          .toContain("No clear answer came to say whether “Wedding reset” was made, and the list could not be read. Try again: it is made only if the list does not show it.");
      });
      expect(mocks.createLoadout).toHaveBeenCalledTimes(1);
    });

    it("tells the person who made it, by name, once the desk has been left", async () => {
      let fail: (error: Error) => void = () => undefined;
      mocks.createLoadout.mockImplementationOnce(() => new Promise((_resolve, reject: (error: Error) => void) => { fail = reject; }));
      await create();
      await waitFor(() => { expect(mocks.createLoadout).toHaveBeenCalledTimes(1); });
      cleanup();
      fail(await clientFailure(bareAnswer(502), "POST"));
      await waitFor(() => {
        expect(mocks.addToast.mock.calls).toEqual([["No clear answer came to say whether the loadout “Wedding reset” was made", "error", { person: authState.user?.id, stay: true }]]);
      });
    });

    // One of that name in another room is another loadout: the one in doubt is looked for in its own room alone.
    it("makes one of the same name in another room, whatever the first room's list shows by then", async () => {
      const OTHER_ROOM_ID = "00000000-0000-4000-8000-000000008031";
      mocks.listSpaces.mockResolvedValue([spaceFixture(), spaceFixture({ id: OTHER_ROOM_ID, name: "Saloon", slug: "saloon" })]);
      mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
      await create();
      await screen.findByTestId("loadout-create-error");
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      // The first room's landed late; the other room has none.
      mocks.listLoadouts.mockImplementation((_venue: string, room: string) => Promise.resolve(room === SPACE_ID ? [loadoutFixture(), MADE] : []));
      fireEvent.click(screen.getByRole("button", { name: "Saloon" }));
      await screen.findByText("No reference loadouts yet.");
      fireEvent.click(screen.getByRole("button", { name: "New loadout" }));
      fireEvent.change(screen.getByLabelText("Name *"), { target: { value: "Wedding reset" } });
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() => { expect(mocks.addToast.mock.calls).toEqual([["Loadout created", "success"]]); });
      expect(mocks.createLoadout.mock.calls.map((call): unknown[] => call.slice(1, 3))).toEqual([[SPACE_ID, "Wedding reset"], [OTHER_ROOM_ID, "Wedding reset"]]);
    });

    // The one of that name that stood there before is not the one sent.
    it("does not take an older loadout of the same name for it", async () => {
      mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
      mocks.listLoadouts.mockResolvedValue([loadoutFixture(), MADE]);
      await create();
      expect((await screen.findByTestId("loadout-create-error")).textContent).toContain(IN_DOUBT);
    });

    // New loadout works while the list loads and after it failed: what stood in it before is then not known.
    describe("sent before the room's list was on the page", () => {
      const NAMESAKE = "No clear answer came, so “Wedding reset” may or may not have been made. The list shows a loadout of that name, which may be an older one: look at it before you try again, which makes another.";
      const createUnlisted = async (): Promise<void> => {
        mocks.listLoadouts.mockRejectedValueOnce(new Error("loadouts offline"));
        render(<LoadoutsView />);
        await screen.findByTestId("loadouts-list-error");
        mocks.addToast.mockClear();
        fireEvent.click(screen.getByRole("button", { name: "New loadout" }));
        fireEvent.change(screen.getByLabelText("Name *"), { target: { value: "Wedding reset" } });
        fireEvent.click(screen.getByRole("button", { name: "Create" }));
      };

      it("is not called made because an older loadout has its name, and makes another only once that was said", async () => {
        mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
        mocks.listLoadouts.mockResolvedValue([loadoutFixture(), MADE]);
        await createUnlisted();
        expect((await screen.findByTestId("loadout-create-error")).textContent).toBe(NAMESAKE);
        // The list on the page has the one they are asked to look at.
        expect(await screen.findByRole("button", { name: "Open reference loadout Wedding reset" })).toBeTruthy();
        expect(mocks.addToast).not.toHaveBeenCalled();
        expect(mocks.createLoadout).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole("button", { name: "Create" }));
        await waitFor(() => { expect(mocks.addToast.mock.calls).toEqual([["Loadout created", "success"]]); });
        expect(mocks.createLoadout).toHaveBeenCalledTimes(2);
      });

      it("is not called made while the list was still loading either", async () => {
        mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
        mocks.listLoadouts.mockReturnValueOnce(new Promise(() => undefined)).mockResolvedValue([loadoutFixture(), MADE]);
        render(<LoadoutsView />);
        await screen.findByText("Loading setup packs…");
        fireEvent.click(screen.getByRole("button", { name: "New loadout" }));
        fireEvent.change(screen.getByLabelText("Name *"), { target: { value: "Wedding reset" } });
        fireEvent.click(screen.getByRole("button", { name: "Create" }));
        expect((await screen.findByTestId("loadout-create-error")).textContent).toBe(NAMESAKE);
        expect(mocks.addToast).not.toHaveBeenCalled();
      });

      it("is found when it landed late on a list that had none of its name", async () => {
        mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
        mocks.listLoadouts.mockResolvedValue([loadoutFixture()]);
        await createUnlisted();
        expect((await screen.findByTestId("loadout-create-error")).textContent).toBe(IN_DOUBT);
        mocks.listLoadouts.mockResolvedValue([loadoutFixture(), MADE]);
        fireEvent.click(screen.getByRole("button", { name: "Create" }));
        await waitFor(() => { expect(mocks.addToast.mock.calls).toEqual([["“Wedding reset” is on the list", "success"]]); });
        expect(mocks.createLoadout).toHaveBeenCalledTimes(1);
      });

      it("makes nothing on the next press when only then the list shows one of its name", async () => {
        mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
        mocks.listLoadouts.mockRejectedValue(new Error("loadouts offline"));
        await createUnlisted();
        expect((await screen.findByTestId("loadout-create-error")).textContent).toBe(IN_DOUBT);
        mocks.listLoadouts.mockResolvedValue([loadoutFixture(), MADE]);
        fireEvent.click(screen.getByRole("button", { name: "Create" }));
        await waitFor(() => { expect(screen.getByTestId("loadout-create-error").textContent).toBe(NAMESAKE); });
        expect(await screen.findByRole("button", { name: "Open reference loadout Wedding reset" })).toBeTruthy();
        expect(mocks.createLoadout).toHaveBeenCalledTimes(1);
        expect(mocks.addToast).not.toHaveBeenCalled();
        // That was said, so one more press makes another.
        fireEvent.click(screen.getByRole("button", { name: "Create" }));
        await waitFor(() => { expect(mocks.addToast.mock.calls).toEqual([["Loadout created", "success"]]); });
        expect(mocks.createLoadout).toHaveBeenCalledTimes(2);
      });

      it("is known for the one sent when the list had none of its name before a second create was lost too", async () => {
        mocks.createLoadout.mockRejectedValue(await clientFailure(bareAnswer(502), "POST"));
        mocks.listLoadouts.mockRejectedValue(new Error("loadouts offline"));
        await createUnlisted();
        await screen.findByTestId("loadout-create-error");
        mocks.listLoadouts.mockResolvedValueOnce([loadoutFixture()]).mockResolvedValue([loadoutFixture(), MADE]);
        fireEvent.click(screen.getByRole("button", { name: "Create" }));
        await waitFor(() => { expect(mocks.addToast.mock.calls).toEqual([["“Wedding reset” is on the list", "success"]]); });
        expect(mocks.createLoadout).toHaveBeenCalledTimes(2);
      });
    });

    // The one in doubt is looked for by the name it was sent with.
    it("makes one of another name when the name was changed since, whatever the list shows of the first", async () => {
      mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
      await create();
      await screen.findByTestId("loadout-create-error");
      mocks.listLoadouts.mockResolvedValue([loadoutFixture(), MADE]);
      fireEvent.change(screen.getByLabelText("Name *"), { target: { value: "Ceilidh reset" } });
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() => { expect(mocks.addToast.mock.calls).toEqual([["Loadout created", "success"]]); });
      expect(mocks.createLoadout.mock.calls.map((call): unknown => call[2])).toEqual(["Wedding reset", "Ceilidh reset"]);
    });

    // Cancel is off while a create works, so the look for it cannot last for ever.
    it("gives up a list that does not come after fifteen seconds, says so, and lets go of the form", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
        mocks.listLoadouts.mockResolvedValueOnce([loadoutFixture()]).mockReturnValue(new Promise(() => undefined));
        await create();
        await waitFor(() => { expect(mocks.listLoadouts).toHaveBeenCalledTimes(2); });
        await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
        expect((await screen.findByTestId("loadout-create-error")).textContent).toBe(IN_DOUBT);
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Cancel" }).disabled).toBe(false);
        fireEvent.click(screen.getByRole("button", { name: "Create" }));
        await waitFor(() => { expect(mocks.listLoadouts).toHaveBeenCalledTimes(3); });
        await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
        expect((await screen.findByTestId("loadout-create-error")).textContent)
          .toBe("No clear answer came to say whether “Wedding reset” was made, and the list could not be read. Try again: it is made only if the list does not show it.");
        expect(mocks.createLoadout).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("says so of a description taken out since, and makes none without a word", async () => {
      mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
      await create();
      await screen.findByTestId("loadout-create-error");
      mocks.listLoadouts.mockResolvedValue([loadoutFixture(), { ...MADE, description: "Top table by the door" }]);
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() => { expect(screen.getByTestId("loadout-create-error").textContent).toBe(OTHER_WORDS); });
      expect(mocks.addToast).not.toHaveBeenCalled();
      expect(mocks.createLoadout).toHaveBeenCalledTimes(1);
    });

    it("keeps a description changed since on the form when the first one landed late, and says that it is not saved", async () => {
      mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
      await create();
      await screen.findByTestId("loadout-create-error");
      mocks.listLoadouts.mockResolvedValue([loadoutFixture(), MADE]);
      fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Top table by the windows" } });
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() => { expect(screen.getByTestId("loadout-create-error").textContent).toBe(OTHER_WORDS); });
      expect(screen.getByLabelText<HTMLTextAreaElement>("Description").value).toBe("Top table by the windows");
      expect(mocks.addToast).not.toHaveBeenCalled();
      expect(mocks.createLoadout).toHaveBeenCalledTimes(1);
      expect(await screen.findByRole("button", { name: "Open reference loadout Wedding reset" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() => { expect(mocks.addToast.mock.calls).toEqual([["Loadout created", "success"]]); });
      expect(mocks.createLoadout.mock.calls[1]?.slice(2)).toEqual(["Wedding reset", "Top table by the windows"]);
    });

    // The desk can be left while the list is looked at again, and nothing on it is read then.
    it.each([
      ["the first one is on the list with another description", true, "“Wedding reset” is on the list, but with the description sent first: your last change to it is not saved"],
      ["the list shows one of its name that may be older", false, "No clear answer came to say whether the loadout “Wedding reset” was made"],
    ])("tells the person, by name, when the desk was left as they tried again and %s", async (_case, listShown, notice) => {
      if (!listShown) mocks.listLoadouts.mockRejectedValue(new Error("loadouts offline"));
      mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
      render(<LoadoutsView />);
      await (listShown ? screen.findByRole("button", { name: "Open reference loadout Dinner reset reference" }) : screen.findByTestId("loadouts-list-error"));
      fireEvent.click(screen.getByRole("button", { name: "New loadout" }));
      fireEvent.change(screen.getByLabelText("Name *"), { target: { value: "Wedding reset" } });
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
      await screen.findByTestId("loadout-create-error");
      mocks.addToast.mockClear();
      let show: (items: Loadout[]) => void = () => undefined;
      const looks = mocks.listLoadouts.mock.calls.length;
      mocks.listLoadouts.mockImplementation(() => new Promise((resolve: (items: Loadout[]) => void) => { show = resolve; }));
      fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Top table by the windows" } });
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() => { expect(mocks.listLoadouts).toHaveBeenCalledTimes(looks + 1); });
      cleanup();
      show([loadoutFixture(), MADE]);
      await waitFor(() => { expect(mocks.addToast.mock.calls).toEqual([[notice, "error", { person: authState.user?.id, stay: true }]]); });
      expect(mocks.createLoadout).toHaveBeenCalledTimes(1);
    });

    it("tells the person, by name, when the desk was left as they tried again and the list could not be read", async () => {
      mocks.createLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "POST"));
      await create();
      await screen.findByTestId("loadout-create-error");
      let fail: (error: Error) => void = () => undefined;
      const looks = mocks.listLoadouts.mock.calls.length;
      mocks.listLoadouts.mockImplementation(() => new Promise((_resolve, reject: (error: Error) => void) => { fail = reject; }));
      fireEvent.click(screen.getByRole("button", { name: "Create" }));
      await waitFor(() => { expect(mocks.listLoadouts).toHaveBeenCalledTimes(looks + 1); });
      cleanup();
      fail(new Error("loadouts offline"));
      await waitFor(() => {
        expect(mocks.addToast.mock.calls).toEqual([["No clear answer came to say whether the loadout “Wedding reset” was made", "error", { person: authState.user?.id, stay: true }]]);
      });
    });
  });

  // What is typed while it works would be in neither the loadout nor, once it is made, the form.
  it("takes no typing while a loadout is being made, and takes it again when it was refused", async () => {
    let refuse: (error: Error) => void = () => undefined;
    mocks.createLoadout.mockImplementationOnce(() => new Promise((_resolve, reject: (error: Error) => void) => { refuse = reject; }));
    render(<LoadoutsView />);
    await screen.findByRole("button", { name: "Open reference loadout Dinner reset reference" });
    fireEvent.click(screen.getByRole("button", { name: "New loadout" }));
    fireEvent.change(screen.getByLabelText("Name *"), { target: { value: "Wedding reset" } });
    const held = (): boolean[] => [screen.getByLabelText<HTMLInputElement>("Name *").readOnly, screen.getByLabelText<HTMLTextAreaElement>("Description").readOnly];
    expect(held()).toEqual([false, false]);
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => { expect(held()).toEqual([true, true]); });
    refuse(await clientFailure(jsonAnswer({ error: "Not yours", code: "FORBIDDEN" }, 403), "POST"));
    await waitFor(() => { expect(held()).toEqual([false, false]); });
    expect(screen.getByLabelText<HTMLInputElement>("Name *").value).toBe("Wedding reset");
  });

  it("keeps create-loadout failures inside the modal", async () => {
    mocks.createLoadout.mockRejectedValueOnce(new ApiError(400, "create rejected", "VALIDATION_ERROR"));

    render(<LoadoutsView />);

    // The button is drawn at once and works once a room is chosen.
    const newLoadout = await screen.findByRole("button", { name: "New loadout" });
    await waitFor(() => { expect(newLoadout).toHaveProperty("disabled", false); });
    fireEvent.click(newLoadout);
    fireEvent.change(screen.getByLabelText("Name *"), { target: { value: "Wedding reset" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    const error = await screen.findByTestId("loadout-create-error");
    expect(error.textContent).toContain("create rejected");
    expect(screen.getByRole("dialog", { name: "New reference loadout" })).toBeTruthy();
  });
});

describe("LoadoutDetail", () => {
  it("surfaces loadout-detail failures with retry", async () => {
    mocks.getLoadout
      .mockRejectedValueOnce(new Error("detail unavailable"))
      .mockResolvedValueOnce(detailFixture());

    render(
      <LoadoutDetail
        venueId={VENUE_ID}
        spaceId={SPACE_ID}
        loadoutId={LOADOUT_ID}
        onBack={() => undefined}
        onDeleted={() => undefined}
      />,
    );

    const error = await screen.findByTestId("loadout-detail-error");
    expect(error.textContent).toContain("detail unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("heading", { name: "Dinner reset reference" })).toBeTruthy();
  });

  it("keeps failed detail mutations visible", async () => {
    mocks.updatePhoto.mockRejectedValueOnce(new ApiError(400, "caption write rejected", "VALIDATION_ERROR"));

    render(
      <LoadoutDetail
        venueId={VENUE_ID}
        spaceId={SPACE_ID}
        loadoutId={LOADOUT_ID}
        onBack={() => undefined}
        onDeleted={() => undefined}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Main entrance" }));
    fireEvent.change(screen.getByLabelText("Caption for main.jpg"), { target: { value: "Keep main route clear" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(mocks.updatePhoto).toHaveBeenCalledWith(LOADOUT_ID, PHOTO_ID, { caption: "Keep main route clear" });
    });
    // Said once the refusal has been drawn.
    const error = await screen.findByTestId("loadout-action-error");
    expect(error.textContent).toContain("caption write rejected");
  });
});

// Each change to a loadout that the API answered 2xx went through, though in a shape this page cannot read: it goes on
// as done and the loadout is read again. Never "Failed to…", nor the client's words beside it.
describe("LoadoutDetail never tells a change the API took as failed", () => {
  const SIDE_ID = "00000000-0000-4000-8000-000000008014";
  it.each([
    ["a new name", "updateLoadout", "PATCH", async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
      fireEvent.change(screen.getByLabelText("Loadout name"), { target: { value: "Wedding reset" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    }],
    ["a caption", "updatePhoto", "PATCH", async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Main entrance" }));
      fireEvent.change(screen.getByLabelText("Caption for main.jpg"), { target: { value: "Keep main route clear" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    }],
    ["a new order", "reorderPhotos", "POST", async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Move main.jpg down" }));
    }],
  ] as const)("goes on with %s as done", async (_change, call, method, change) => {
    mocks.getLoadout.mockResolvedValue(detailFixture({
      photos: [detailPhotoFixture(), detailPhotoFixture({ id: SIDE_ID, filename: "side.jpg", caption: "Side door", sortOrder: 1 })],
    }));
    mocks[call].mockRejectedValueOnce(await clientFailure(unreadableAnswer(), method));
    render(<LoadoutDetail venueId={VENUE_ID} spaceId={SPACE_ID} loadoutId={LOADOUT_ID} onBack={() => undefined} onDeleted={() => undefined} />);
    await change();
    await waitFor(() => { expect(mocks.getLoadout).toHaveBeenCalledTimes(2); });
    expect(mocks[call]).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("loadout-action-error")).toBeNull();
    expect(mocks.addToast.mock.calls.filter(([, kind]) => kind === "error")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// T-635 N5, item 15: leaving a caption field keeps what was typed, and the
// delete says what it does (the loadout is only marked deleted).
// ---------------------------------------------------------------------------
// No clear answer came to a change: the loadout read again says whether it was made. It is never told as failed.
describe("LoadoutDetail looks before it says how a change without a clear answer went", () => {
  const SIDE_ID = "00000000-0000-4000-8000-000000008014";
  const side = detailPhotoFixture({ id: SIDE_ID, filename: "side.jpg", caption: "Side door", sortOrder: 1 });
  const before = detailFixture({ photos: [detailPhotoFixture(), side] });
  const errorToasts = (): unknown[] => mocks.addToast.mock.calls.filter(([, kind]) => kind === "error");
  const CHANGES = [
    ["a new name", "updateLoadout", "PATCH", async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
      fireEvent.change(screen.getByLabelText("Loadout name"), { target: { value: "Wedding reset" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    }, detailFixture({ name: "Wedding reset", photos: [detailPhotoFixture(), side] }),
    "No clear answer came, so this name may or may not be saved. You can save it again."],
    ["a new order", "reorderPhotos", "POST", async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Move main.jpg down" }));
    }, detailFixture({ photos: [side, detailPhotoFixture()] }),
    "No clear answer came, so the new order may or may not be saved. You can move the photo again."],
    ["a removed photo", "deletePhoto", "DELETE", async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Remove main.jpg" }));
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }));
    }, detailFixture({ photos: [side] }),
    "No clear answer came, so this photo may or may not be removed. You can remove it again."],
  ] as const;
  const open = (onDeleted: () => void = () => undefined): void => {
    render(<LoadoutDetail venueId={VENUE_ID} spaceId={SPACE_ID} loadoutId={LOADOUT_ID} onBack={() => undefined} onDeleted={onDeleted} />);
  };

  it.each(CHANGES)("goes on with %s as done when the loadout shows it", async (_change, call, method, change, after) => {
    mocks.getLoadout.mockResolvedValueOnce(before).mockResolvedValue(after);
    mocks[call].mockRejectedValueOnce(await clientFailure(bareAnswer(502), method));
    open();
    await change();
    await waitFor(() => { expect(mocks.getLoadout).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(screen.queryByRole("button", { name: "Save" })).toBeNull(); });
    expect(mocks[call]).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("loadout-action-error")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(errorToasts()).toEqual([]);
  });

  it.each(CHANGES)("says %s may or may not be made when the loadout does not show it", async (_change, call, method, change, _after, said) => {
    mocks.getLoadout.mockResolvedValue(before);
    mocks[call].mockRejectedValueOnce(await clientFailure(bareAnswer(502), method));
    open();
    await change();
    expect((await screen.findByTestId("loadout-action-error")).textContent).toContain(said);
    expect(errorToasts()).toEqual([]);
  });

  it.each(CHANGES)("looks for %s in the loadout when a page that is not the API's came back, or an answer cut off", async (_change, call, method, change, after) => {
    mocks.getLoadout.mockResolvedValueOnce(before).mockResolvedValue(after);
    mocks[call].mockRejectedValueOnce(await cutOffFailure(method));
    open();
    await change();
    await waitFor(() => { expect(mocks.getLoadout).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(screen.queryByRole("button", { name: "Save" })).toBeNull(); });
    expect(screen.queryByTestId("loadout-action-error")).toBeNull();
    expect(errorToasts()).toEqual([]);
  });

  // A caption is kept with its photo until it is on record (LoadoutPhotos.test.tsx), so it has words of its own.
  const CAPTION = "Keep main route clear";
  const saveCaption = async (): Promise<void> => {
    fireEvent.click(await screen.findByRole("button", { name: "Main entrance" }));
    fireEvent.change(screen.getByLabelText("Caption for main.jpg"), { target: { value: CAPTION } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  };
  it.each([
    ["no clear answer came", () => clientFailure(bareAnswer(502), "PATCH")],
    ["a page that is not the API's came back, or an answer cut off", () => cutOffFailure("PATCH")],
  ])("goes on with a caption as saved when the loadout shows it, though %s", async (_case, unheard) => {
    mocks.getLoadout.mockResolvedValueOnce(before).mockResolvedValue(detailFixture({ photos: [detailPhotoFixture({ caption: CAPTION }), side] }));
    mocks.updatePhoto.mockRejectedValueOnce(await unheard());
    open();
    await saveCaption();
    expect(await screen.findByRole("button", { name: CAPTION })).toBeTruthy();
    await waitFor(() => { expect(screen.queryByText("Saving…")).toBeNull(); });
    expect(screen.queryByText(/Not saved yet|May not be saved/u)).toBeNull();
    expect(screen.queryByTestId("loadout-action-error")).toBeNull();
    expect(mocks.updatePhoto).toHaveBeenCalledTimes(1);
    expect(errorToasts()).toEqual([]);
  });

  it("keeps a caption the loadout does not show, and says once what came of it", async () => {
    mocks.getLoadout.mockResolvedValue(before);
    mocks.updatePhoto.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "PATCH"));
    open();
    await saveCaption();
    expect((await screen.findByTestId("loadout-action-error")).textContent)
      .toBe(`The caption “${CAPTION}” for main.jpg is not saved. No clear answer came back (error 502).`);
    expect(screen.getByLabelText<HTMLInputElement>("Caption for main.jpg").value).toBe(CAPTION);
  });

  it("says it may or may not be made when the loadout cannot be read again either", async () => {
    const [, call, method, change, , said] = CHANGES[0];
    mocks.getLoadout.mockResolvedValueOnce(before).mockRejectedValue(new Error("detail unavailable"));
    mocks[call].mockRejectedValueOnce(await clientFailure(bareAnswer(502), method));
    open();
    await change();
    expect((await screen.findByTestId("loadout-action-error")).textContent).toContain(said);
    expect(errorToasts()).toEqual([]);
  });

  const deleteIt = async (): Promise<void> => {
    fireEvent.click(await screen.findByRole("button", { name: "Delete Loadout" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
  };
  const GONE = (): Promise<ApiError> => clientFailure(jsonAnswer({ error: "Loadout not found", code: "NOT_FOUND" }, 404), "GET");

  it("goes on as deleted when the API no longer has the loadout", async () => {
    const onDeleted = vi.fn();
    mocks.getLoadout.mockResolvedValueOnce(before).mockRejectedValueOnce(await GONE());
    mocks.deleteLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "DELETE"));
    open(onDeleted);
    await deleteIt();
    await waitFor(() => { expect(onDeleted).toHaveBeenCalledTimes(1); });
    expect(errorToasts()).toEqual([]);
  });

  it("goes on as deleted when a second delete finds it gone", async () => {
    const onDeleted = vi.fn();
    mocks.deleteLoadout.mockRejectedValueOnce(await GONE());
    open(onDeleted);
    await deleteIt();
    await waitFor(() => { expect(onDeleted).toHaveBeenCalledTimes(1); });
    expect(errorToasts()).toEqual([]);
  });

  it("says a delete may or may not be made while the API still has the loadout", async () => {
    const onDeleted = vi.fn();
    mocks.deleteLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "DELETE"));
    open(onDeleted);
    await deleteIt();
    expect((await screen.findByTestId("loadout-action-error")).textContent)
      .toContain("No clear answer came, so this loadout may or may not be deleted. You can delete it again.");
    expect(onDeleted).not.toHaveBeenCalled();
    expect(errorToasts()).toEqual([]);
  });

  // Only the API's own answer that it has no such loadout says that it is deleted.
  it.each([
    ["the connection is down", () => Promise.resolve(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))],
    ["a server's failure comes back", () => clientFailure(bareAnswer(502), "GET")],
    ["a 404 that is not the API's comes back", () => clientFailure(bareAnswer(404), "GET")],
  ])("never takes the loadout for deleted when it cannot be read: %s", async (_case, unread) => {
    const onDeleted = vi.fn();
    mocks.getLoadout.mockResolvedValueOnce(before).mockRejectedValue(await unread());
    mocks.deleteLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "DELETE"));
    open(onDeleted);
    await deleteIt();
    expect((await screen.findByTestId("loadout-action-error")).textContent)
      .toContain("No clear answer came, so this loadout may or may not be deleted. You can delete it again.");
    expect(onDeleted).not.toHaveBeenCalled();
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("says a delete may or may not be made when the loadout's own reading gives no answer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mocks.getLoadout.mockResolvedValueOnce(before).mockReturnValue(new Promise(() => undefined));
      mocks.deleteLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "DELETE"));
      open();
      await deleteIt();
      await waitFor(() => { expect(mocks.getLoadout).toHaveBeenCalledTimes(2); });
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect((await screen.findByTestId("loadout-action-error")).textContent)
        .toContain("No clear answer came, so this loadout may or may not be deleted. You can delete it again.");
    } finally {
      vi.useRealTimers();
    }
  });

  // Back works while a change is saving, and what the page would have said is then read by nobody.
  describe("once the page has been left while the change was on its way", () => {
    const person = authState.user?.id;
    const LEFT = [
      [...CHANGES[0], "No clear answer came to say whether “Dinner reset reference” was renamed “Wedding reset”"],
      [...CHANGES[1], "No clear answer came to say whether the new photo order of “Dinner reset reference” was saved"],
      [...CHANGES[2], "No clear answer came to say whether main.jpg was removed from “Dinner reset reference”"],
      ["a deleted loadout", "deleteLoadout", "DELETE", () => deleteIt(), null, "", "No clear answer came to say whether “Dinner reset reference” was deleted"],
    ] as const;
    const leaveThenFail = async (call: (typeof LEFT)[number][1], change: () => Promise<void>, failure: Error): Promise<void> => {
      let fail: (error: Error) => void = () => undefined;
      mocks[call].mockImplementationOnce(() => new Promise((_resolve, reject: (error: Error) => void) => { fail = reject; }));
      const page = render(<LoadoutDetail venueId={VENUE_ID} spaceId={SPACE_ID} loadoutId={LOADOUT_ID} onBack={() => undefined} onDeleted={() => undefined} />);
      await change();
      await waitFor(() => { expect(mocks[call]).toHaveBeenCalledTimes(1); });
      page.unmount();
      fail(failure);
    };

    it.each(LEFT)("tells the person who made it, by name, of %s with no clear answer", async (_change, call, method, change, _after, _said, notice) => {
      mocks.getLoadout.mockResolvedValue(before);
      await leaveThenFail(call, change, await clientFailure(bareAnswer(502), method));
      await waitFor(() => { expect(mocks.addToast.mock.calls).toEqual([[notice, "error", { person, stay: true }]]); });
    });

    it("tells them after fifteen seconds when the loadout's own reading gives no answer", async () => {
      const [, call, method, change, , , notice] = LEFT[0];
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        mocks.getLoadout.mockResolvedValueOnce(before).mockReturnValue(new Promise(() => undefined));
        await leaveThenFail(call, change, await clientFailure(bareAnswer(502), method));
        await waitFor(() => { expect(mocks.getLoadout).toHaveBeenCalledTimes(2); });
        await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
        await waitFor(() => { expect(mocks.addToast.mock.calls).toEqual([[notice, "error", { person, stay: true }]]); });
      } finally {
        vi.useRealTimers();
      }
    });

    it("says nothing is in doubt when the loadout, read again, shows the change", async () => {
      const [, call, method, change, after] = CHANGES[0];
      mocks.getLoadout.mockResolvedValueOnce(before).mockResolvedValue(after);
      await leaveThenFail(call, change, await clientFailure(bareAnswer(502), method));
      await waitFor(() => { expect(mocks.getLoadout).toHaveBeenCalledTimes(2); });
      await act(async () => { await Promise.resolve(); });
      expect(mocks.addToast).not.toHaveBeenCalled();
    });

    it("still says that a change was refused", async () => {
      const [, call, method, change] = CHANGES[0];
      mocks.getLoadout.mockResolvedValue(before);
      await leaveThenFail(call, change, await clientFailure(jsonAnswer({ error: "Not yours", code: "FORBIDDEN" }, 403), method));
      await waitFor(() => { expect(mocks.addToast.mock.calls).toEqual([["Failed to update name", "error"]]); });
    });
  });

  it("takes a photo the API no longer has as removed", async () => {
    mocks.getLoadout.mockResolvedValueOnce(before).mockResolvedValue(detailFixture({ photos: [side] }));
    mocks.deletePhoto.mockRejectedValueOnce(await clientFailure(jsonAnswer({ error: "Photo not found", code: "NOT_FOUND" }, 404), "DELETE"));
    open();
    await CHANGES[2][3]();
    await waitFor(() => { expect(mocks.addToast.mock.calls).toEqual([["Photo removed", "success"]]); });
    expect(screen.queryByTestId("loadout-action-error")).toBeNull();
  });

  // The API answers the same for the photo and for the loadout, and a deleted loadout keeps its photos.
  it("does not call a photo removed when it is the loadout that is gone", async () => {
    mocks.getLoadout.mockResolvedValueOnce(before).mockRejectedValue(await GONE());
    mocks.deletePhoto.mockRejectedValueOnce(await clientFailure(jsonAnswer({ error: "Loadout not found", code: "NOT_FOUND" }, 404), "DELETE"));
    open();
    await CHANGES[2][3]();
    expect((await screen.findByTestId("loadout-action-error")).textContent).toBe("Loadout not found");
    expect(mocks.addToast.mock.calls).toEqual([["Failed to delete photo", "error"]]);
  });

  it("says a photo may or may not be removed when nothing tells which of the two is gone", async () => {
    mocks.getLoadout.mockResolvedValueOnce(before).mockRejectedValue(new Error("detail unavailable"));
    mocks.deletePhoto.mockRejectedValueOnce(await clientFailure(jsonAnswer({ error: "Photo not found", code: "NOT_FOUND" }, 404), "DELETE"));
    open();
    await CHANGES[2][3]();
    expect((await screen.findByTestId("loadout-action-error")).textContent).toBe(CHANGES[2][5]);
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("takes no typing in the name while it is being saved", async () => {
    let answer: (saved: LoadoutDetailData) => void = () => undefined;
    mocks.updateLoadout.mockImplementationOnce(() => new Promise((resolve: (saved: LoadoutDetailData) => void) => { answer = resolve; }));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
    const field = screen.getByLabelText<HTMLInputElement>("Loadout name");
    fireEvent.change(field, { target: { value: "Wedding reset" } });
    expect(field.readOnly).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(field.readOnly).toBe(true); });
    answer(detailFixture({ name: "Wedding reset" }));
    await waitFor(() => { expect(screen.queryByLabelText("Loadout name")).toBeNull(); });
  });
});

describe("LoadoutDetail keeps what is typed and says what a delete does", () => {
  function renderDetail(): void {
    render(
      <LoadoutDetail
        venueId={VENUE_ID}
        spaceId={SPACE_ID}
        loadoutId={LOADOUT_ID}
        onBack={() => undefined}
        onDeleted={() => undefined}
      />,
    );
  }

  it("saves a caption when the field loses focus", async () => {
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Main entrance" }));
    const field = screen.getByLabelText("Caption for main.jpg");
    fireEvent.change(field, { target: { value: "Keep main route clear" } });
    fireEvent.blur(field);
    await waitFor(() => {
      expect(mocks.updatePhoto).toHaveBeenCalledWith(LOADOUT_ID, PHOTO_ID, { caption: "Keep main route clear" });
    });
    expect(mocks.updatePhoto).toHaveBeenCalledTimes(1);
  });

  it("closes an unchanged caption without saving it", async () => {
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Main entrance" }));
    fireEvent.blur(screen.getByLabelText("Caption for main.jpg"));
    expect(screen.queryByLabelText("Caption for main.jpg")).toBeNull();
    expect(mocks.updatePhoto).not.toHaveBeenCalled();
  });

  it("leaves the save to the Save button when focus moves to it", async () => {
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Main entrance" }));
    const field = screen.getByLabelText("Caption for main.jpg");
    fireEvent.change(field, { target: { value: "Keep main route clear" } });
    const save = screen.getByRole("button", { name: "Save" });
    fireEvent.blur(field, { relatedTarget: save });
    expect(mocks.updatePhoto).not.toHaveBeenCalled();
    fireEvent.click(save);
    await waitFor(() => { expect(mocks.updatePhoto).toHaveBeenCalledTimes(1); });
  });

  // T-1045: Save on a name that nobody changed sent the one the field was opened with, over a colleague's newer one.
  const FIRST_NAME = "Dinner reset reference";
  const THEIR_NAME = "Winter dinner reset";

  /** Opens "Edit name" on the first name, then saves a caption: that reads the page again, which has a colleague's name by now. */
  async function openNameThenReadTheirs(): Promise<void> {
    const caption = "Keep main route clear";
    mocks.getLoadout.mockResolvedValueOnce(detailFixture())
      .mockResolvedValue(detailFixture({ name: THEIR_NAME, photos: [detailPhotoFixture({ caption })] }));
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
    fireEvent.click(screen.getByRole("button", { name: "Main entrance" }));
    const field = screen.getByLabelText("Caption for main.jpg");
    fireEvent.change(field, { target: { value: caption } });
    fireEvent.blur(field);
    expect(await screen.findByRole("button", { name: caption })).toBeTruthy();
    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false); });
    expect(mocks.getLoadout).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText<HTMLInputElement>("Loadout name").value).toBe(FIRST_NAME);
  }

  /** The field is closed on the colleague's name, and nothing was sent, read or said for it. */
  async function expectTheirsAndNothingSent(): Promise<void> {
    expect(await screen.findByRole("heading", { name: THEIR_NAME })).toBeTruthy();
    expect(mocks.updateLoadout).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Loadout name")).toBeNull();
    expect(mocks.getLoadout).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("loadout-action-error")).toBeNull();
    expect(mocks.addToast).not.toHaveBeenCalled();
  }

  it("sends no name that nobody changed, and shows the one a colleague gave meanwhile", async () => {
    await openNameThenReadTheirs();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await expectTheirsAndNothingSent();
  });

  it("does the same for Enter, and for spaces typed round the same name", async () => {
    await openNameThenReadTheirs();
    fireEvent.keyDown(screen.getByLabelText("Loadout name"), { key: "Enter" });
    await expectTheirsAndNothingSent();

    fireEvent.click(screen.getByRole("button", { name: "Edit name" }));
    fireEvent.change(screen.getByLabelText("Loadout name"), { target: { value: `  ${THEIR_NAME} ` } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await expectTheirsAndNothingSent();
  });

  // The server may have the new name, so the first one is a change by then.
  it("sends the first name again after a save whose answer was lost", async () => {
    mocks.getLoadout.mockResolvedValueOnce(detailFixture()).mockRejectedValue(new Error("detail unavailable"));
    mocks.updateLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "PATCH"));
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
    fireEvent.change(screen.getByLabelText("Loadout name"), { target: { value: "Wedding reset" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByTestId("loadout-action-error")).textContent)
      .toBe("No clear answer came, so this name may or may not be saved. You can save it again.");

    fireEvent.change(screen.getByLabelText("Loadout name"), { target: { value: FIRST_NAME } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(screen.queryByLabelText("Loadout name")).toBeNull(); });
    expect(mocks.updateLoadout.mock.calls).toEqual([
      [VENUE_ID, SPACE_ID, LOADOUT_ID, { name: "Wedding reset" }],
      [VENUE_ID, SPACE_ID, LOADOUT_ID, { name: FIRST_NAME }],
    ]);
  });

  // Two answers and both readings lost: the page still shows the first name, from before either save.
  it("does not call the first name saved by what the page showed before", async () => {
    const lost = await clientFailure(bareAnswer(502), "PATCH");
    mocks.getLoadout.mockResolvedValueOnce(detailFixture()).mockRejectedValue(new Error("detail unavailable"));
    mocks.updateLoadout.mockRejectedValueOnce(lost).mockRejectedValueOnce(lost);
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
    for (const [index, name] of ["Wedding reset", FIRST_NAME].entries()) {
      fireEvent.change(screen.getByLabelText("Loadout name"), { target: { value: name } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => { expect(mocks.updateLoadout).toHaveBeenCalledTimes(index + 1); });
      await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false); });
      expect(screen.getByLabelText<HTMLInputElement>("Loadout name").value).toBe(name);
      expect(screen.getByTestId("loadout-action-error").textContent)
        .toBe("No clear answer came, so this name may or may not be saved. You can save it again.");
    }
  });

  it("sends the same name again when it says that it can be saved again", async () => {
    mocks.getLoadout.mockResolvedValueOnce(detailFixture()).mockRejectedValue(new Error("detail unavailable"));
    mocks.updateLoadout.mockRejectedValueOnce(await clientFailure(bareAnswer(502), "PATCH"));
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
    fireEvent.change(screen.getByLabelText("Loadout name"), { target: { value: "Wedding reset" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByTestId("loadout-action-error");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(screen.queryByLabelText("Loadout name")).toBeNull(); });
    expect(mocks.updateLoadout.mock.calls).toEqual([
      [VENUE_ID, SPACE_ID, LOADOUT_ID, { name: "Wedding reset" }],
      [VENUE_ID, SPACE_ID, LOADOUT_ID, { name: "Wedding reset" }],
    ]);
  });

  it("takes a change of capitals for a change", async () => {
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
    fireEvent.change(screen.getByLabelText("Loadout name"), { target: { value: "Dinner Reset Reference" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(screen.queryByLabelText("Loadout name")).toBeNull(); });
    expect(mocks.updateLoadout.mock.calls).toEqual([[VENUE_ID, SPACE_ID, LOADOUT_ID, { name: "Dinner Reset Reference" }]]);
  });

  it("sends a name that was changed", async () => {
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
    fireEvent.change(screen.getByLabelText("Loadout name"), { target: { value: "Wedding reset" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(screen.queryByLabelText("Loadout name")).toBeNull(); });
    expect(mocks.updateLoadout.mock.calls).toEqual([[VENUE_ID, SPACE_ID, LOADOUT_ID, { name: "Wedding reset" }]]);
  });

  it("takes away what was said of an earlier try when the field, opened anew, is saved untouched", async () => {
    mocks.updateLoadout.mockRejectedValueOnce(new ApiError(403, "Not yours", "FORBIDDEN"));
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Edit name" }));
    fireEvent.change(screen.getByLabelText("Loadout name"), { target: { value: "Wedding reset" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByTestId("loadout-action-error")).textContent).toBe("Not yours");
    fireEvent.keyDown(screen.getByLabelText("Loadout name"), { key: "Escape" });

    fireEvent.click(screen.getByRole("button", { name: "Edit name" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { name: FIRST_NAME })).toBeTruthy();
    expect(mocks.updateLoadout).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("loadout-action-error")).toBeNull();
  });

  it("previews a photo through the API's signed URL", async () => {
    renderDetail();
    const preview = await screen.findByRole("img", { name: "Main entrance" });
    expect(preview.getAttribute("src")).toBe(SIGNED_READ_URL);
  });

  it("shows the filename when the API gives no signed URL", async () => {
    mocks.getLoadout.mockResolvedValue(detailFixture({ photos: [detailPhotoFixture({ readUrl: null })] }));
    renderDetail();
    await screen.findByRole("button", { name: "Main entrance" });
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getAllByText("main.jpg").length).toBeGreaterThan(0);
  });

  // The nightly clean-up deletes the file of a photo that is on no loadout (T-668).
  it("says before a photo is removed that its file is then deleted for good", async () => {
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Remove main.jpg" }));
    expect(within(screen.getByRole("dialog", { name: "Remove Photo" }))
      .getByText("Remove this photo from the loadout? Its file is then deleted for good, within a few days.")).toBeTruthy();
  });

  // Master CI 43218818843 (12 Nov 2026): a photo's Remove stayed live while
  // a reorder was saving, so its confirm was dropped by the busy guard and the
  // dialog sat open with nothing sent. Remove now waits like Move Up and Down.
  it("holds a photo's Remove while another change to the loadout is saving", async () => {
    const second = detailPhotoFixture({ id: "00000000-0000-4000-8000-000000008006", filename: "side.jpg", caption: null, sortOrder: 1 });
    mocks.getLoadout.mockResolvedValue(detailFixture({ photos: [detailPhotoFixture(), second] }));
    let finishReorder: (photos: LoadoutPhoto[]) => void = () => undefined;
    mocks.reorderPhotos.mockReturnValueOnce(new Promise<LoadoutPhoto[]>((resolve) => { finishReorder = resolve; }));
    renderDetail();

    fireEvent.click(await screen.findByRole("button", { name: "Move main.jpg down" }));
    await waitFor(() => { expect(mocks.reorderPhotos).toHaveBeenCalledTimes(1); });
    const remove = screen.getByRole<HTMLButtonElement>("button", { name: "Remove main.jpg" });
    expect(remove.disabled).toBe(true);
    fireEvent.click(remove);
    expect(screen.queryByRole("dialog", { name: "Remove Photo" })).toBeNull();

    finishReorder([second, photoFixture({ sortOrder: 1 })]);
    await waitFor(() => {
      expect(screen.getByRole<HTMLButtonElement>("button", { name: "Remove main.jpg" }).disabled).toBe(false);
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove main.jpg" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Remove Photo" })).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(mocks.deletePhoto).toHaveBeenCalledWith(LOADOUT_ID, PHOTO_ID); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Remove Photo" })).toBeNull(); });
  });

  // Review of #412 (L1): a confirm already open when another change starts
  // (here an upload finishing and linking) waits and says so; it is never
  // dropped by the busy guard.
  it("holds an open Remove Photo confirm while an upload links, then removes", async () => {
    let finishLink: (photo: LoadoutPhoto) => void = () => undefined;
    mocks.addPhoto.mockReturnValueOnce(new Promise<LoadoutPhoto>((resolve) => { finishLink = resolve; }));
    renderDetail();

    fireEvent.click(await screen.findByRole("button", { name: "Remove main.jpg" }));
    const dialog = screen.getByRole("dialog", { name: "Remove Photo" });
    fireEvent.click(screen.getByRole("button", { name: "Mock upload" }));
    await waitFor(() => { expect(mocks.addPhoto).toHaveBeenCalledTimes(1); });

    const confirm = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Remove" });
    expect(confirm.disabled).toBe(true);
    expect(within(dialog).getByRole("status").textContent).toContain("Waiting for the other change to save");
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Cancel" }).disabled).toBe(false);

    finishLink(photoFixture({ id: "00000000-0000-4000-8000-000000008007", filename: "uploaded.jpg", sortOrder: 1 }));
    await waitFor(() => {
      expect(within(screen.getByRole("dialog", { name: "Remove Photo" })).getByRole<HTMLButtonElement>("button", { name: "Remove" }).disabled).toBe(false);
    });
    expect(within(screen.getByRole("dialog", { name: "Remove Photo" })).queryByRole("status")).toBeNull();
    fireEvent.click(within(screen.getByRole("dialog", { name: "Remove Photo" })).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(mocks.deletePhoto).toHaveBeenCalledWith(LOADOUT_ID, PHOTO_ID); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Remove Photo" })).toBeNull(); });
  });

  it("holds an open Delete Loadout confirm while an upload links, then deletes", async () => {
    let finishLink: (photo: LoadoutPhoto) => void = () => undefined;
    mocks.addPhoto.mockReturnValueOnce(new Promise<LoadoutPhoto>((resolve) => { finishLink = resolve; }));
    const onDeleted = vi.fn();
    render(
      <LoadoutDetail
        venueId={VENUE_ID}
        spaceId={SPACE_ID}
        loadoutId={LOADOUT_ID}
        onBack={() => undefined}
        onDeleted={onDeleted}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Delete Loadout" }));
    const dialog = screen.getByRole("dialog", { name: "Delete Loadout" });
    fireEvent.click(screen.getByRole("button", { name: "Mock upload" }));
    await waitFor(() => { expect(mocks.addPhoto).toHaveBeenCalledTimes(1); });

    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Delete" }).disabled).toBe(true);
    expect(within(dialog).getByRole("status").textContent).toContain("Waiting for the other change to save");

    finishLink(photoFixture({ id: "00000000-0000-4000-8000-000000008007", filename: "uploaded.jpg", sortOrder: 1 }));
    await waitFor(() => {
      expect(within(screen.getByRole("dialog", { name: "Delete Loadout" })).getByRole<HTMLButtonElement>("button", { name: "Delete" }).disabled).toBe(false);
    });
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete Loadout" })).getByRole("button", { name: "Delete" }));
    await waitFor(() => { expect(mocks.deleteLoadout).toHaveBeenCalledWith(VENUE_ID, SPACE_ID, LOADOUT_ID); });
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });

  it("says a deleted loadout's photos are kept, not that it cannot be undone", async () => {
    renderDetail();
    fireEvent.click(await screen.findByRole("button", { name: "Delete Loadout" }));
    const dialog = screen.getByRole("dialog", { name: "Delete Loadout" });
    expect(dialog.textContent).toContain("It stops showing among this room's loadouts. Its photos are kept, not erased.");
    expect(dialog.textContent).not.toContain("cannot be undone");
  });
});

// The signed preview URLs last five minutes; a lazy image scrolled into view
// later fails. One failed preview re-reads the loadout once for fresh URLs.
describe("LoadoutDetail preview URLs that expire", () => {
  const SECOND_PHOTO_ID = "00000000-0000-4000-8000-000000008006";
  const FRESH_URL = `${SIGNED_READ_URL}&fresh=1`;
  const SECOND_URL = "https://account.r2.cloudflarestorage.com/private-uploads/side.jpg?X-Amz-Signature=old";
  const SECOND_FRESH_URL = "https://account.r2.cloudflarestorage.com/private-uploads/side.jpg?X-Amz-Signature=fresh";

  function renderDetail(): void {
    render(
      <LoadoutDetail
        venueId={VENUE_ID}
        spaceId={SPACE_ID}
        loadoutId={LOADOUT_ID}
        onBack={() => undefined}
        onDeleted={() => undefined}
      />,
    );
  }

  function twoPhotos(first: string, second: string): LoadoutDetailData {
    return detailFixture({
      photos: [
        detailPhotoFixture({ readUrl: first }),
        detailPhotoFixture({ id: SECOND_PHOTO_ID, filename: "side.jpg", caption: "Side door", sortOrder: 1, readUrl: second }),
      ],
    });
  }

  it("re-reads the loadout once when a preview fails and shows the fresh URL", async () => {
    mocks.getLoadout.mockResolvedValueOnce(detailFixture());
    mocks.getLoadout.mockResolvedValueOnce(detailFixture({ photos: [detailPhotoFixture({ readUrl: FRESH_URL })] }));
    renderDetail();
    const preview = await screen.findByRole("img", { name: "Main entrance" });
    expect(mocks.getLoadout).toHaveBeenCalledTimes(1);

    fireEvent.error(preview);

    await waitFor(() => {
      expect(screen.getByRole("img", { name: "Main entrance" }).getAttribute("src")).toBe(FRESH_URL);
    });
    expect(mocks.getLoadout).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("main.jpg")).toBeNull();
  });

  it("makes a single re-read when two previews fail together, and renews both", async () => {
    mocks.getLoadout.mockResolvedValueOnce(twoPhotos(SIGNED_READ_URL, SECOND_URL));
    mocks.getLoadout.mockResolvedValueOnce(twoPhotos(FRESH_URL, SECOND_FRESH_URL));
    renderDetail();
    const first = await screen.findByRole("img", { name: "Main entrance" });
    const second = screen.getByRole("img", { name: "Side door" });

    fireEvent.error(first);
    fireEvent.error(second);

    await waitFor(() => {
      expect(screen.getByRole("img", { name: "Side door" }).getAttribute("src")).toBe(SECOND_FRESH_URL);
    });
    expect(screen.getByRole("img", { name: "Main entrance" }).getAttribute("src")).toBe(FRESH_URL);
    expect(mocks.getLoadout).toHaveBeenCalledTimes(2);
  });

  it("shows the filename, with no further read, when the fresh URL fails too", async () => {
    mocks.getLoadout.mockResolvedValueOnce(detailFixture());
    mocks.getLoadout.mockResolvedValueOnce(detailFixture({ photos: [detailPhotoFixture({ readUrl: FRESH_URL })] }));
    renderDetail();
    fireEvent.error(await screen.findByRole("img", { name: "Main entrance" }));
    await waitFor(() => {
      expect(screen.getByRole("img", { name: "Main entrance" }).getAttribute("src")).toBe(FRESH_URL);
    });

    fireEvent.error(screen.getByRole("img", { name: "Main entrance" }));

    await waitFor(() => { expect(screen.queryByRole("img")).toBeNull(); });
    expect(screen.getAllByText("main.jpg").length).toBeGreaterThan(0);
    expect(mocks.getLoadout).toHaveBeenCalledTimes(2);
  });

  it("shows the filename when the re-read returns the same URL", async () => {
    mocks.getLoadout.mockResolvedValueOnce(detailFixture());
    mocks.getLoadout.mockResolvedValueOnce(detailFixture());
    renderDetail();
    fireEvent.error(await screen.findByRole("img", { name: "Main entrance" }));
    await waitFor(() => { expect(screen.queryByRole("img")).toBeNull(); });
    expect(mocks.getLoadout).toHaveBeenCalledTimes(2);
  });

  it("shows the filename when the re-read itself fails", async () => {
    mocks.getLoadout.mockResolvedValueOnce(detailFixture());
    mocks.getLoadout.mockRejectedValueOnce(new Error("offline"));
    renderDetail();
    fireEvent.error(await screen.findByRole("img", { name: "Main entrance" }));
    await waitFor(() => { expect(screen.queryByRole("img")).toBeNull(); });
    expect(screen.getAllByText("main.jpg").length).toBeGreaterThan(0);
    expect(mocks.getLoadout).toHaveBeenCalledTimes(2);
  });

  it("ignores a late error from an old URL once the photo has a fresh one", async () => {
    mocks.getLoadout.mockResolvedValueOnce(detailFixture());
    mocks.getLoadout.mockResolvedValueOnce(detailFixture({ photos: [detailPhotoFixture({ readUrl: FRESH_URL })] }));
    renderDetail();
    fireEvent.error(await screen.findByRole("img", { name: "Main entrance" }));
    await waitFor(() => {
      expect(screen.getByRole("img", { name: "Main entrance" }).getAttribute("src")).toBe(FRESH_URL);
    });

    // An error event from the expired URL, delivered after the re-read.
    const preview = screen.getByRole("img", { name: "Main entrance" });
    preview.setAttribute("src", SIGNED_READ_URL);
    fireEvent.error(preview);
    expect(screen.getByRole("img", { name: "Main entrance" })).toBe(preview);

    // An error for the current URL is final.
    preview.setAttribute("src", FRESH_URL);
    fireEvent.error(preview);
    await waitFor(() => { expect(screen.queryByRole("img")).toBeNull(); });
    expect(screen.getAllByText("main.jpg").length).toBeGreaterThan(0);
  });

  it("keeps a write's fresh loadout when a slower quiet re-read answers after it", async () => {
    const OLD_PHOTO_URL = `${SIGNED_READ_URL}&older=1`;
    let answerStale: (detail: LoadoutDetailData) => void = () => undefined;
    mocks.getLoadout.mockResolvedValueOnce(detailFixture({ photos: [detailPhotoFixture({ readUrl: OLD_PHOTO_URL })] }));
    mocks.getLoadout.mockReturnValueOnce(new Promise<LoadoutDetailData>((resolve) => { answerStale = resolve; }));
    mocks.getLoadout.mockResolvedValueOnce(
      detailFixture({ photos: [detailPhotoFixture({ caption: "New caption", readUrl: FRESH_URL })] }),
    );
    renderDetail();

    // An image error starts a quiet re-read that stays pending.
    fireEvent.error(await screen.findByRole("img", { name: "Main entrance" }));
    await waitFor(() => { expect(mocks.getLoadout).toHaveBeenCalledTimes(2); });

    // A caption save runs its own full refresh, which answers first.
    fireEvent.click(screen.getByRole("button", { name: "Main entrance" }));
    fireEvent.change(screen.getByLabelText("Caption for main.jpg"), { target: { value: "New caption" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByRole("img", { name: "New caption" }).getAttribute("src")).toBe(FRESH_URL);
    });
    expect(mocks.getLoadout).toHaveBeenCalledTimes(3);

    // The stale quiet re-read answers with the old caption and an older URL.
    answerStale(detailFixture({ photos: [detailPhotoFixture({ caption: "Main entrance", readUrl: OLD_PHOTO_URL })] }));
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => { setTimeout(resolve, 20); });

    expect(screen.getByRole("img", { name: "New caption" }).getAttribute("src")).toBe(FRESH_URL);
    expect(screen.queryByRole("img", { name: "Main entrance" })).toBeNull();
  });

  it("does not show an older loadout when a newer detail load has already answered", async () => {
    const OTHER_ID = "00000000-0000-4000-8000-000000008020";
    let answerOlder: (detail: LoadoutDetailData) => void = () => undefined;
    mocks.getLoadout.mockReturnValueOnce(new Promise<LoadoutDetailData>((resolve) => { answerOlder = resolve; }));
    mocks.getLoadout.mockResolvedValueOnce(detailFixture({ id: OTHER_ID, name: "Newer loadout" }));
    const view = render(
      <LoadoutDetail venueId={VENUE_ID} spaceId={SPACE_ID} loadoutId={LOADOUT_ID} onBack={() => undefined} onDeleted={() => undefined} />,
    );
    view.rerender(
      <LoadoutDetail venueId={VENUE_ID} spaceId={SPACE_ID} loadoutId={OTHER_ID} onBack={() => undefined} onDeleted={() => undefined} />,
    );
    await screen.findByRole("heading", { name: "Newer loadout" });

    answerOlder(detailFixture({ name: "Older loadout" }));
    await new Promise((resolve) => { setTimeout(resolve, 20); });

    expect(screen.getByRole("heading", { name: "Newer loadout" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Older loadout" })).toBeNull();
  });

  it("does not show an error when an older detail load fails after a newer one answered", async () => {
    const OTHER_ID = "00000000-0000-4000-8000-000000008020";
    let failOlder: (error: Error) => void = () => undefined;
    mocks.getLoadout.mockReturnValueOnce(new Promise<LoadoutDetailData>((_resolve, reject) => { failOlder = reject; }));
    mocks.getLoadout.mockResolvedValueOnce(detailFixture({ id: OTHER_ID, name: "Newer loadout" }));
    const view = render(
      <LoadoutDetail venueId={VENUE_ID} spaceId={SPACE_ID} loadoutId={LOADOUT_ID} onBack={() => undefined} onDeleted={() => undefined} />,
    );
    view.rerender(
      <LoadoutDetail venueId={VENUE_ID} spaceId={SPACE_ID} loadoutId={OTHER_ID} onBack={() => undefined} onDeleted={() => undefined} />,
    );
    await screen.findByRole("heading", { name: "Newer loadout" });

    failOlder(new Error("older load failed"));
    await new Promise((resolve) => { setTimeout(resolve, 20); });

    expect(screen.getByRole("heading", { name: "Newer loadout" })).toBeTruthy();
    expect(screen.queryByTestId("loadout-detail-error")).toBeNull();
  });

  it("keeps the one re-read for the new detail load when an overtaken quiet re-read fails", async () => {
    let failStale: (error: Error) => void = () => undefined;
    mocks.getLoadout.mockResolvedValueOnce(detailFixture());
    mocks.getLoadout.mockReturnValueOnce(new Promise<LoadoutDetailData>((_resolve, reject) => { failStale = reject; }));
    mocks.getLoadout.mockResolvedValueOnce(detailFixture({ photos: [detailPhotoFixture({ caption: "New caption", readUrl: FRESH_URL })] }));
    mocks.getLoadout.mockResolvedValueOnce(detailFixture({ photos: [detailPhotoFixture({ caption: "New caption", readUrl: SECOND_FRESH_URL })] }));
    renderDetail();
    fireEvent.error(await screen.findByRole("img", { name: "Main entrance" }));
    await waitFor(() => { expect(mocks.getLoadout).toHaveBeenCalledTimes(2); });
    fireEvent.click(screen.getByRole("button", { name: "Main entrance" }));
    fireEvent.change(screen.getByLabelText("Caption for main.jpg"), { target: { value: "New caption" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByRole("img", { name: "New caption" }).getAttribute("src")).toBe(FRESH_URL);
    });

    failStale(new Error("stale re-read failed"));
    await new Promise((resolve) => { setTimeout(resolve, 20); });

    // The new detail load still has its one re-read.
    fireEvent.error(screen.getByRole("img", { name: "New caption" }));
    await waitFor(() => {
      expect(screen.getByRole("img", { name: "New caption" }).getAttribute("src")).toBe(SECOND_FRESH_URL);
    });
    expect(mocks.getLoadout).toHaveBeenCalledTimes(4);
  });
});
