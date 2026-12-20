import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Loadout, LoadoutDetail as LoadoutDetailData, LoadoutDetailPhoto, LoadoutPhoto } from "../../../api/loadouts.js";
import type { Space } from "../../../api/spaces.js";
import { LoadoutDetail } from "../LoadoutDetail.js";
import { LoadoutsView } from "../LoadoutsView.js";
import { clientFailure, unreadableAnswer } from "../../../test/client-failure.js";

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
  useAuthStore: (selector: (state: typeof authState) => unknown): unknown => selector(authState),
}));

vi.mock("../../../stores/toast-store.js", () => ({
  useToastStore: (selector: (state: { readonly addToast: typeof mocks.addToast }) => unknown): unknown =>
    selector({ addToast: mocks.addToast }),
}));

vi.mock("../../shared/FileUploader.js", () => ({
  FileUploader: (props: { readonly onUploaded: (fileId: string, filename: string) => void }) => (
    <button
      type="button"
      onClick={() => { props.onUploaded("00000000-0000-4000-8000-000000008099", "uploaded.jpg"); }}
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
});

describe("LoadoutsView", () => {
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

  it("keeps create-loadout failures inside the modal", async () => {
    mocks.createLoadout.mockRejectedValueOnce(new Error("create rejected"));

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
    mocks.updatePhoto.mockRejectedValueOnce(new Error("caption write rejected"));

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
    ["a photo linked", "addPhoto", "POST", async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Mock upload" }));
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
