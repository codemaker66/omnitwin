import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client.js";
import * as loadoutsApi from "../../../api/loadouts.js";
import type { LoadoutDetail as LoadoutDetailData, LoadoutDetailPhoto } from "../../../api/loadouts.js";
import { uploadFile } from "../../../api/uploads.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { LoadoutDetail } from "../LoadoutDetail.js";

// ---------------------------------------------------------------------------
// Photos given to a loadout (T-994): the page with its own uploader, over a
// stand-in for the server that keeps what was linked. "Done" beside a photo
// means it is on the loadout; until then its row says where it stands.
// ---------------------------------------------------------------------------

vi.mock("../../../api/uploads.js", () => ({ uploadFile: vi.fn() }));
vi.mock("../../../api/loadouts.js", () => ({
  addPhoto: vi.fn(), deleteLoadout: vi.fn(), deletePhoto: vi.fn(), getLoadout: vi.fn(),
  reorderPhotos: vi.fn(), updateLoadout: vi.fn(), updatePhoto: vi.fn(),
}));

const OPS = { id: "u1", email: "", role: "staff", platformRole: "none" as const, venueId: "venue-1", name: "Catherine Tait" };
const NEXT_PERSON = { ...OPS, id: "u2", name: "Fiona Grant" };

let onServer: LoadoutDetailPhoto[] = [];
let name = "Dinner reset";

const photo = (fileId: string, filename: string, caption: string | null = null): LoadoutDetailPhoto => ({
  id: `photo-of-${fileId}`, fileId, caption, sortOrder: onServer.length, fileKey: `k/${filename}`, filename, contentType: "image/jpeg", readUrl: null,
});
const detail = (): LoadoutDetailData => ({
  id: "loadout-1", venueId: "venue-1", spaceId: "space-1", name, description: null,
  createdAt: "2026-06-19T11:00:00.000Z", updatedAt: "2026-06-19T11:00:00.000Z", photos: [...onServer],
});
const link = (fileId: string): LoadoutDetailPhoto => {
  const added = photo(fileId, fileId.replace("file-of-", ""));
  onServer = [...onServer, added];
  return added;
};
const linked = (): string[] => onServer.map((one) => one.filename);

/** A promise and the two ways it can end. */
function held<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (error: Error) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const settle = async (): Promise<void> => { await act(async () => { await new Promise((done) => { setTimeout(done, 5); }); }); };

function drop(...names: string[]): void {
  const files = names.map((one) => new File(["image"], one, { type: "image/jpeg" }));
  fireEvent.drop(screen.getByRole("button", { name: "Upload photos" }), { dataTransfer: { files } });
}

/** The uploader's own line for a file, whatever the grid below shows of it. */
function row(filename: string): HTMLElement {
  const line = screen.getAllByText(filename).map((node) => node.closest<HTMLElement>("[data-upload-row]")).find((node) => node !== null);
  if (line === undefined || line === null) throw new Error(`No upload row for ${filename}`);
  return line;
}

async function open(): Promise<void> {
  render(<LoadoutDetail venueId="venue-1" spaceId="space-1" loadoutId="loadout-1" onBack={() => undefined} onDeleted={() => undefined} />);
  await screen.findByRole("heading", { name });
}

function typeCaption(of: string, words: string): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: of }));
  const field = screen.getByRole("textbox", { name: /^Caption for/ });
  fireEvent.change(field, { target: { value: words } });
  return field;
}

beforeEach(() => {
  onServer = [];
  name = "Dinner reset";
  onServer = [photo("file-of-main.jpg", "main.jpg", "Main entrance")];
  act(() => { useAuthStore.getState().setUser(OPS); });
  useToastStore.setState({ toasts: [] });
  vi.mocked(uploadFile).mockImplementation((file) => Promise.resolve({ fileId: `file-of-${file.name}`, publicUrl: null }));
  vi.mocked(loadoutsApi.getLoadout).mockImplementation(() => Promise.resolve(detail()));
  vi.mocked(loadoutsApi.addPhoto).mockImplementation((_loadout, fileId) => Promise.resolve(link(fileId)));
  vi.mocked(loadoutsApi.updatePhoto).mockImplementation((_loadout, id, data) => {
    onServer = onServer.map((one) => (one.id === id ? { ...one, caption: data.caption ?? null } : one));
    const changed = onServer.find((one) => one.id === id);
    return changed === undefined ? Promise.reject(new ApiError(404, "Photo not found", "NOT_FOUND")) : Promise.resolve(changed);
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  act(() => { useAuthStore.getState().logout(); });
});

describe("photos dropped on a loadout", () => {
  it("are both on it, each once, when a caption was saving as they were dropped", async () => {
    const saving = held<LoadoutDetailPhoto>();
    vi.mocked(loadoutsApi.updatePhoto).mockReturnValueOnce(saving.promise);
    await open();
    typeCaption("Main entrance", "Keep the main route clear");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    drop("stage.jpg", "bar.jpg");
    await settle();
    // Uploaded, and waiting for the caption: neither is on the loadout, and neither says it is.
    expect(linked()).toEqual(["main.jpg"]);
    expect(screen.queryByText("Done")).toBeNull();
    expect(within(row("stage.jpg")).getByRole("status").textContent).toContain("Uploaded. Adding it");

    saving.resolve(photo("file-of-main.jpg", "main.jpg", "Keep the main route clear"));
    await waitFor(() => { expect(screen.getAllByText("Done")).toHaveLength(2); });
    expect(linked()).toEqual(["main.jpg", "stage.jpg", "bar.jpg"]);
    expect(screen.getByRole("button", { name: "Remove bar.jpg" })).toBeTruthy();
  });

  it("are not lost when that caption's save fails, and are not added twice", async () => {
    const saving = held<LoadoutDetailPhoto>();
    vi.mocked(loadoutsApi.updatePhoto).mockReturnValueOnce(saving.promise);
    await open();
    typeCaption("Main entrance", "Keep the main route clear");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    drop("stage.jpg");
    await settle();
    saving.reject(new ApiError(400, "That caption is too long", "VALIDATION_ERROR"));
    await waitFor(() => { expect(within(row("stage.jpg")).getByText("Done")).toBeTruthy(); });
    expect(linked()).toEqual(["main.jpg", "stage.jpg"]);
    expect(loadoutsApi.addPhoto).toHaveBeenCalledTimes(1);
    // What was said of the caption still stands, and so do its words.
    expect(screen.getByTestId("loadout-action-error").textContent).toContain("That caption is too long");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Caption for main.jpg" }).value).toBe("Keep the main route clear");
  });

  it("are sent one after another, and the page is read once for them all", async () => {
    let out = 0;
    let most = 0;
    vi.mocked(loadoutsApi.addPhoto).mockImplementation(async (_loadout, fileId) => {
      out += 1;
      most = Math.max(most, out);
      await new Promise((done) => { setTimeout(done, 1); });
      out -= 1;
      return link(fileId);
    });
    await open();
    drop("a.jpg", "b.jpg", "c.jpg");
    await waitFor(() => { expect(screen.getAllByText("Done")).toHaveLength(3); });
    expect(most).toBe(1);
    expect(linked()).toEqual(["main.jpg", "a.jpg", "b.jpg", "c.jpg"]);
    expect(loadoutsApi.getLoadout).toHaveBeenCalledTimes(2);
  });

  it("each keep their own row, two of the same name and size among them", async () => {
    vi.mocked(uploadFile).mockResolvedValueOnce({ fileId: "file-of-first", publicUrl: null }).mockRejectedValueOnce(new Error("Connection lost"));
    await open();
    drop("hall.jpg", "hall.jpg");
    await screen.findByText("Connection lost");
    expect(document.querySelectorAll("[data-upload-row]")).toHaveLength(2);
    expect(screen.getAllByText("Done")).toHaveLength(1);
  });
});

describe("a photo that could not be put on the loadout", () => {
  it("says so in its row, and trying again adds the same file with no second upload", async () => {
    vi.mocked(loadoutsApi.addPhoto).mockRejectedValueOnce(new ApiError(400, "File not found or does not belong to this loadout", "VALIDATION_ERROR"));
    await open();
    drop("stage.jpg");
    const said = await screen.findByText(/Uploaded, but not on this loadout/);
    expect(said.textContent).toContain("File not found or does not belong to this loadout");
    expect(row("stage.jpg").contains(said)).toBe(true);
    expect(screen.queryByText("Done")).toBeNull();
    expect(linked()).toEqual(["main.jpg"]);

    fireEvent.click(within(row("stage.jpg")).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(within(row("stage.jpg")).getByText("Done")).toBeTruthy(); });
    expect(uploadFile).toHaveBeenCalledTimes(1);
    expect(vi.mocked(loadoutsApi.addPhoto).mock.calls.map((call) => call[1])).toEqual(["file-of-stage.jpg", "file-of-stage.jpg"]);
    expect(linked()).toEqual(["main.jpg", "stage.jpg"]);
  });

  it("keeps its row when another photo's save reads the page again", async () => {
    vi.mocked(loadoutsApi.addPhoto).mockRejectedValueOnce(new ApiError(400, "Not this one", "VALIDATION_ERROR"));
    await open();
    drop("stage.jpg", "bar.jpg");
    await waitFor(() => { expect(within(row("bar.jpg")).getByText("Done")).toBeTruthy(); });
    await settle();
    expect(within(row("stage.jpg")).getByRole("alert").textContent).toContain("Not this one");
    expect(screen.getByRole("button", { name: "Remove bar.jpg" })).toBeTruthy();
  });

  it("is done when the answer was lost and the loadout, read again, has it", async () => {
    vi.mocked(loadoutsApi.addPhoto).mockImplementationOnce((_loadout, fileId) => {
      link(fileId);
      return Promise.reject(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    });
    await open();
    drop("stage.jpg");
    await waitFor(() => { expect(within(row("stage.jpg")).getByText("Done")).toBeTruthy(); });
    expect(loadoutsApi.addPhoto).toHaveBeenCalledTimes(1);
    expect(linked()).toEqual(["main.jpg", "stage.jpg"]);
  });

  it("says nobody can tell when neither the answer nor the page came, and claims neither", async () => {
    vi.mocked(loadoutsApi.addPhoto).mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    await open();
    vi.mocked(loadoutsApi.getLoadout).mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    drop("stage.jpg");
    const said = await screen.findByText(/No answer came/);
    expect(said.textContent).toBe("No answer came, so this photo may or may not be on this loadout. Trying again adds it only once.");
    expect(screen.queryByText("Done")).toBeNull();
    expect(screen.queryByText(/but not on this loadout/)).toBeNull();
    expect(useToastStore.getState().toasts.map((toast) => toast.message)).toContain(`stage.jpg: ${said.textContent}`);
  });

  it("is not added for the next person to sign in, though its upload ended after they did", async () => {
    const upload = held<{ fileId: string; publicUrl: string | null }>();
    vi.mocked(uploadFile).mockReturnValueOnce(upload.promise);
    await open();
    drop("stage.jpg");
    act(() => { useAuthStore.getState().setUser(NEXT_PERSON); });
    upload.resolve({ fileId: "file-of-stage.jpg", publicUrl: null });
    await settle();
    expect(loadoutsApi.addPhoto).not.toHaveBeenCalled();
    expect(linked()).toEqual(["main.jpg"]);
    expect(useToastStore.getState().toasts).toEqual([]);
  });

  it("is not added for the next person when they signed in while it waited its turn", async () => {
    const saving = held<LoadoutDetailPhoto>();
    vi.mocked(loadoutsApi.updatePhoto).mockReturnValueOnce(saving.promise);
    await open();
    typeCaption("Main entrance", "Keep the main route clear");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    drop("stage.jpg");
    await settle();
    act(() => { useAuthStore.getState().setUser(NEXT_PERSON); });
    saving.resolve(photo("file-of-main.jpg", "main.jpg", "Keep the main route clear"));
    await settle();
    expect(loadoutsApi.addPhoto).not.toHaveBeenCalled();
  });
});

describe("what is being typed while photos arrive", () => {
  it("a new name and a caption stay as typed when a photo's save reads the page again", async () => {
    const upload = held<{ fileId: string; publicUrl: string | null }>();
    vi.mocked(uploadFile).mockReturnValueOnce(upload.promise);
    await open();
    drop("stage.jpg");
    fireEvent.click(screen.getByRole("button", { name: "Edit name" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Loadout name" }), { target: { value: "Dinner reset, winter" } });
    typeCaption("Main entrance", "Keep the main route clear");
    upload.resolve({ fileId: "file-of-stage.jpg", publicUrl: null });
    await waitFor(() => { expect(screen.getByRole("button", { name: "Remove stage.jpg" })).toBeTruthy(); });
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Loadout name" }).value).toBe("Dinner reset, winter");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Caption for main.jpg" }).value).toBe("Keep the main route clear");
  });

  it("the next caption stays open when the one before it has saved", async () => {
    onServer = [...onServer, photo("file-of-side.jpg", "side.jpg", "Side door")];
    const saving = held<LoadoutDetailPhoto>();
    vi.mocked(loadoutsApi.updatePhoto).mockReturnValueOnce(saving.promise);
    await open();
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    typeCaption("Side door", "Locked after six");
    saving.resolve(photo("file-of-main.jpg", "main.jpg", "Keep the main route clear"));
    await settle();
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Caption for side.jpg" }).value).toBe("Locked after six");
  });

  it("a caption refused after the person moved on is said with its words", async () => {
    onServer = [...onServer, photo("file-of-side.jpg", "side.jpg", "Side door")];
    const saving = held<LoadoutDetailPhoto>();
    vi.mocked(loadoutsApi.updatePhoto).mockReturnValueOnce(saving.promise);
    await open();
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    typeCaption("Side door", "Locked after six");
    saving.reject(new ApiError(403, "You cannot change this loadout", "FORBIDDEN"));
    const said = await screen.findByTestId("loadout-action-error");
    expect(said.textContent).toContain("Keep the main route clear");
    expect(said.textContent).toContain("main.jpg");
    expect(said.textContent).toContain("You cannot change this loadout");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Caption for side.jpg" }).value).toBe("Locked after six");
  });
});

describe("a page that could not be read again after a change", () => {
  it("stays, says it may be behind, and is read again on a press", async () => {
    await open();
    vi.mocked(loadoutsApi.getLoadout).mockRejectedValueOnce(new ApiError(503, "Busy", "UNAVAILABLE"));
    drop("stage.jpg");
    const behind = await screen.findByText(/could not be read again/);
    expect(within(row("stage.jpg")).getByText("Done")).toBeTruthy();
    expect(screen.getByRole("heading", { name })).toBeTruthy();
    expect(screen.queryByTestId("loadout-detail-error")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Read it again" }));
    await waitFor(() => { expect(screen.getByRole("button", { name: "Remove stage.jpg" })).toBeTruthy(); });
    expect(behind.isConnected).toBe(false);
  });
});
