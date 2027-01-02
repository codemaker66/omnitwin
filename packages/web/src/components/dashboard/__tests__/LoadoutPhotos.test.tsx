import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client.js";
import * as loadoutsApi from "../../../api/loadouts.js";
import type { LoadoutDetail as LoadoutDetailData, LoadoutDetailPhoto } from "../../../api/loadouts.js";
import { uploadFile } from "../../../api/uploads.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { forgetAllDeskWords, unsavedWordsNamed } from "../desk-words.js";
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
const name = "Dinner reset";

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
  if (line === undefined) throw new Error(`No upload row for ${filename}`);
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
  vi.useRealTimers();
  vi.resetAllMocks();
  act(() => { forgetAllDeskWords(); });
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
    expect(useToastStore.getState().toasts.map((toast) => toast.message)).toContain(`stage.jpg: ${said.textContent ?? ""}`);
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

const captions = (): (string | null)[] => onServer.map((one) => one.caption);
const captionField = (filename: string): HTMLInputElement => screen.getByRole<HTMLInputElement>("textbox", { name: `Caption for ${filename}` });
/** The next caption save, held until the case lets it go; let go, it reaches the server as any other does. */
function holdCaption(): () => void {
  const saving = held<undefined>();
  const save = vi.mocked(loadoutsApi.updatePhoto).getMockImplementation();
  if (save === undefined) throw new Error("The server's stand-in is not set");
  vi.mocked(loadoutsApi.updatePhoto).mockImplementationOnce(async (loadout, id, data) => { await saving.promise; return save(loadout, id, data); });
  return () => { saving.resolve(undefined); };
}

describe("a caption written while something else saves", () => {
  it("is saved in its turn, though the next one is opened and written meanwhile", async () => {
    onServer = [...onServer, photo("file-of-side.jpg", "side.jpg", "Side door")];
    const adding = held<LoadoutDetailPhoto>();
    vi.mocked(loadoutsApi.addPhoto).mockReturnValueOnce(adding.promise);
    await open();
    drop("stage.jpg");
    await settle();
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    fireEvent.blur(typeCaption("Side door", "Locked after six"));
    await settle();
    // The photo is still on its way: neither is saved yet, and both are still on the page.
    expect(captions()).toEqual(["Main entrance", "Side door"]);
    expect(screen.getByRole("button", { name: "Keep the main route clear" })).toBeTruthy();

    adding.resolve(link("file-of-stage.jpg"));
    await waitFor(() => { expect(captions()).toEqual(["Keep the main route clear", "Locked after six", null]); });
    await waitFor(() => { expect(screen.queryByText("Saving…")).toBeNull(); });
    expect(screen.queryByRole("textbox", { name: /^Caption for/ })).toBeNull();
    expect(unsavedWordsNamed(OPS.id)).toEqual([]);
  });

  it("keeps what is typed in it after its save went, and saves that too", async () => {
    await open();
    const letGo = holdCaption();
    typeCaption("Main entrance", "Keep the main route clear");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.change(captionField("main.jpg"), { target: { value: "Keep the main route clear, both sides" } });
    letGo();
    await waitFor(() => { expect(captions()).toEqual(["Keep the main route clear"]); });
    await settle();
    expect(captionField("main.jpg").value).toBe("Keep the main route clear, both sides");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(captions()).toEqual(["Keep the main route clear, both sides"]); });
  });

  it("saves the words put back while a changed caption was still going", async () => {
    await open();
    const letGo = holdCaption();
    typeCaption("Main entrance", "Keep the main route clear");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.change(captionField("main.jpg"), { target: { value: "Main entrance" } });
    fireEvent.blur(captionField("main.jpg"));
    letGo();
    await waitFor(() => { expect(loadoutsApi.updatePhoto).toHaveBeenCalledTimes(2); });
    await settle();
    expect(captions()).toEqual(["Main entrance"]);
  });

  it("is sent once, however often it is left or its Save is pressed", async () => {
    await open();
    const letGo = holdCaption();
    const field = typeCaption("Main entrance", "Keep the main route clear");
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.blur(field);
    letGo();
    await waitFor(() => { expect(captions()).toEqual(["Keep the main route clear"]); });
    await settle();
    expect(loadoutsApi.updatePhoto).toHaveBeenCalledTimes(1);
  });

  it("is not saved for the next person to sign in", async () => {
    const adding = held<LoadoutDetailPhoto>();
    vi.mocked(loadoutsApi.addPhoto).mockReturnValueOnce(adding.promise);
    await open();
    drop("stage.jpg");
    await settle();
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    act(() => { useAuthStore.getState().setUser(NEXT_PERSON); });
    adding.resolve(link("file-of-stage.jpg"));
    await settle();
    expect(loadoutsApi.updatePhoto).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain("Keep the main route clear");
  });
});

describe("a caption that did not save", () => {
  const refuse = (): void => { vi.mocked(loadoutsApi.updatePhoto).mockRejectedValueOnce(new ApiError(403, "You cannot change this loadout", "FORBIDDEN")); };

  it("stays with its photo, marked, and opens again as it was written", async () => {
    refuse();
    await open();
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    await screen.findByTestId("loadout-action-error");
    fireEvent.keyDown(captionField("main.jpg"), { key: "Tab" });
    cleanup();
    // The page is left and opened again.
    await open();
    expect(screen.getByText("Not saved yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep the main route clear" }));
    expect(captionField("main.jpg").value).toBe("Keep the main route clear");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(captions()).toEqual(["Keep the main route clear"]); });
    await waitFor(() => { expect(screen.queryByText("Not saved yet")).toBeNull(); });
  });

  it("is asked about at Sign Out until it is saved or let go with Escape", async () => {
    refuse();
    await open();
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    await screen.findByTestId("loadout-action-error");
    expect(unsavedWordsNamed(OPS.id)).toEqual(["a photo's caption"]);
    fireEvent.keyDown(captionField("main.jpg"), { key: "Escape" });
    expect(unsavedWordsNamed(OPS.id)).toEqual([]);
    expect(screen.getByRole("button", { name: "Main entrance" })).toBeTruthy();
  });

  it("is saved when only the answer was lost and the loadout, read again, has it", async () => {
    await open();
    vi.mocked(loadoutsApi.updatePhoto).mockImplementationOnce((_loadout, id) => {
      onServer = onServer.map((one) => (one.id === id ? { ...one, caption: "Keep the main route clear" } : one));
      return Promise.reject(new ApiError(0, "Failed to fetch", "NETWORK_ERROR"));
    });
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    await waitFor(() => { expect(screen.queryByRole("textbox", { name: "Caption for main.jpg" })).toBeNull(); });
    expect(screen.getByRole("button", { name: "Keep the main route clear" })).toBeTruthy();
    expect(screen.queryByTestId("loadout-action-error")).toBeNull();
    expect(unsavedWordsNamed(OPS.id)).toEqual([]);
  });

  it("is not called unsaved when neither the answer nor the page came", async () => {
    await open();
    vi.mocked(loadoutsApi.updatePhoto).mockRejectedValueOnce(new ApiError(0, "Failed to fetch", "NETWORK_ERROR"));
    vi.mocked(loadoutsApi.getLoadout).mockRejectedValueOnce(new ApiError(0, "Failed to fetch", "NETWORK_ERROR"));
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    const said = await screen.findByTestId("loadout-action-error");
    // Nobody has read it since: a colleague's newer words may stand there, which a second save would replace.
    expect(said.textContent).toBe("No answer came, so the caption “Keep the main route clear” for main.jpg may or may not be saved. You can save it again.");
    expect(captionField("main.jpg").value).toBe("Keep the main route clear");
    cleanup();
    await open();
    expect(screen.getByText("May not be saved")).toBeTruthy();
    expect(screen.queryByText("Not saved yet")).toBeNull();
  });

  it("is said beside a colleague's newer caption when that is what the loadout, read again, has", async () => {
    await open();
    vi.mocked(loadoutsApi.updatePhoto).mockImplementationOnce((_loadout, id) => {
      onServer = onServer.map((one) => (one.id === id ? { ...one, caption: "Doors open at five" } : one));
      return Promise.reject(new ApiError(0, "Failed to fetch", "NETWORK_ERROR"));
    });
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    const said = await screen.findByTestId("loadout-action-error");
    expect(said.textContent).toBe("No answer came about the caption “Keep the main route clear” for main.jpg. "
      + "It was changed elsewhere and now says “Doors open at five”. Yours is kept here, and saving it again replaces that.");
    expect(captionField("main.jpg").value).toBe("Keep the main route clear");
    // Let go, it leaves the colleague's in its place.
    await settle();
    fireEvent.keyDown(captionField("main.jpg"), { key: "Escape" });
    expect(screen.getByRole("button", { name: "Doors open at five" })).toBeTruthy();
  });

  it("is said, and let go, when its photo is no longer on the loadout", async () => {
    refuse();
    await open();
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    await screen.findByTestId("loadout-action-error");
    cleanup();
    onServer = [];
    await open();
    const said = await screen.findByTestId("loadout-action-error");
    expect(said.textContent).toContain("main.jpg is no longer on this loadout");
    expect(said.textContent).toContain("Keep the main route clear");
    expect(unsavedWordsNamed(OPS.id)).toEqual([]);
  });

  it("goes with its photo when the person removes that", async () => {
    refuse();
    vi.mocked(loadoutsApi.deletePhoto).mockImplementation((_loadout, id) => { onServer = onServer.filter((one) => one.id !== id); return Promise.resolve(undefined); });
    await open();
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    await screen.findByTestId("loadout-action-error");
    fireEvent.click(screen.getByRole("button", { name: "Remove main.jpg" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Remove Photo" })).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(screen.queryByRole("button", { name: "Remove main.jpg" })).toBeNull(); });
    expect(unsavedWordsNamed(OPS.id)).toEqual([]);
    expect(screen.queryByTestId("loadout-action-error")).toBeNull();
  });
});

describe("a loadout left while a change to it is on its way, and opened again", () => {
  it("shows the caption being saved, sends it once, and shows it as saved without the old one coming back", async () => {
    await open();
    const letGo = holdCaption();
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    await settle();
    cleanup();
    await open();
    expect(screen.getByText("Saving…")).toBeTruthy();
    expect(screen.queryByText("Not saved yet")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Keep the main route clear" }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Saving…" }).disabled).toBe(true);
    fireEvent.blur(captionField("main.jpg"));
    await settle();
    expect(loadoutsApi.updatePhoto).toHaveBeenCalledTimes(1);

    // Saved, and the page's own read has not come yet.
    const again = held<LoadoutDetailData>();
    vi.mocked(loadoutsApi.getLoadout).mockReturnValueOnce(again.promise);
    letGo();
    await waitFor(() => { expect(screen.queryByText("Saving…")).toBeNull(); });
    await settle();
    expect(screen.getByRole("button", { name: "Keep the main route clear" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Main entrance" })).toBeNull();
    expect(unsavedWordsNamed(OPS.id)).toEqual([]);
    again.resolve({ ...detail(), photos: [photo("file-of-main.jpg", "main.jpg", "Keep the main route clear, both sides")] });
    expect(await screen.findByRole("button", { name: "Keep the main route clear, both sides" })).toBeTruthy();
  });

  it("marks the caption not saved once it is refused, and it can be sent again", async () => {
    await open();
    const saving = held<LoadoutDetailPhoto>();
    vi.mocked(loadoutsApi.updatePhoto).mockReturnValueOnce(saving.promise);
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    await settle();
    cleanup();
    await open();
    saving.reject(new ApiError(403, "You cannot change this loadout", "FORBIDDEN"));
    expect(await screen.findByText("Not saved yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep the main route clear" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(captions()).toEqual(["Keep the main route clear"]); });
  });

  it("does not send a caption still waiting its turn there over the one written since", async () => {
    const adding = held<LoadoutDetailPhoto>();
    vi.mocked(loadoutsApi.addPhoto).mockReturnValueOnce(adding.promise);
    await open();
    drop("stage.jpg");
    await settle();
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    await settle();
    cleanup();
    await open();
    fireEvent.blur(typeCaption("Keep the main route clear", "Doors open at five"));
    await waitFor(() => { expect(captions()).toEqual(["Doors open at five"]); });
    adding.resolve(link("file-of-stage.jpg"));
    await settle();
    expect(captions()).toEqual(["Doors open at five", null]);
    expect(unsavedWordsNamed(OPS.id)).toEqual([]);
  });

  it("ends on the words written last, though they are those of the first save again and the page was left in between", async () => {
    await open();
    const [first, second] = [holdCaption(), holdCaption()];
    typeCaption("Main entrance", "Doors open at five");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    for (const words of ["Doors open at six", "Doors open at five"]) {
      fireEvent.change(captionField("main.jpg"), { target: { value: words } });
      fireEvent.blur(captionField("main.jpg"));
      await settle();
    }
    first();
    await waitFor(() => { expect(loadoutsApi.updatePhoto).toHaveBeenCalledTimes(2); });
    // The one on record is the first save's: the last one's own words still wait their turn, and are said to.
    expect(captions()).toEqual(["Doors open at five"]);
    expect(unsavedWordsNamed(OPS.id)).toEqual(["a photo's caption"]);
    expect(screen.getByText("Saving…")).toBeTruthy();
    cleanup();
    second();
    await waitFor(() => { expect(loadoutsApi.updatePhoto).toHaveBeenCalledTimes(3); });
    await settle();
    expect(captions()).toEqual(["Doors open at five"]);
    expect(unsavedWordsNamed(OPS.id)).toEqual([]);
  });

  it("shows the captions written for it when it cannot be opened any more, until the person lets them go", async () => {
    await open();
    vi.mocked(loadoutsApi.updatePhoto).mockRejectedValueOnce(new ApiError(403, "You cannot change this loadout", "FORBIDDEN"));
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    await screen.findByTestId("loadout-action-error");
    cleanup();
    vi.mocked(loadoutsApi.getLoadout).mockRejectedValue(new ApiError(404, "Loadout not found", "NOT_FOUND"));
    render(<LoadoutDetail venueId="venue-1" spaceId="space-1" loadoutId="loadout-1" onBack={() => undefined} onDeleted={() => undefined} />);
    const gone = within(await screen.findByTestId("loadout-detail-error"));
    expect(gone.getByText("main.jpg: “Keep the main route clear”")).toBeTruthy();
    expect(unsavedWordsNamed(OPS.id)).toEqual(["a photo's caption"]);
    fireEvent.click(gone.getByRole("button", { name: "Discard these captions" }));
    expect(unsavedWordsNamed(OPS.id)).toEqual([]);
    expect(gone.queryByText(/Keep the main route clear/u)).toBeNull();
  });

  it("shows a photo that was still being put on it", async () => {
    const adding = held<LoadoutDetailPhoto>();
    vi.mocked(loadoutsApi.addPhoto).mockReturnValueOnce(adding.promise);
    await open();
    drop("stage.jpg");
    await settle();
    cleanup();
    await open();
    expect(screen.queryByRole("button", { name: "Remove stage.jpg" })).toBeNull();
    adding.resolve(link("file-of-stage.jpg"));
    expect(await screen.findByRole("button", { name: "Remove stage.jpg" })).toBeTruthy();
  });

  it("does not say that a photo has gone while the caption written for it is on its way", async () => {
    await open();
    const saving = held<LoadoutDetailPhoto>();
    vi.mocked(loadoutsApi.updatePhoto).mockReturnValueOnce(saving.promise);
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    await settle();
    cleanup();
    onServer = [];
    await open();
    expect(screen.queryByTestId("loadout-action-error")).toBeNull();
    saving.reject(new ApiError(404, "Photo not found", "NOT_FOUND"));
    const said = await screen.findByTestId("loadout-action-error");
    expect(said.textContent).toContain("main.jpg is no longer on this loadout");
    expect(said.textContent).toContain("Keep the main route clear");
  });
});

describe("a loadout whose read never answers", () => {
  const never = (): Promise<LoadoutDetailData> => new Promise(() => undefined);
  const wait = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

  it("does not hold the next change for ever, and says that the page may be behind", async () => {
    await open();
    vi.useFakeTimers();
    vi.mocked(loadoutsApi.getLoadout).mockImplementationOnce(never);
    drop("stage.jpg");
    await wait(10);
    expect(linked()).toEqual(["main.jpg", "stage.jpg"]);
    fireEvent.blur(typeCaption("Main entrance", "Keep the main route clear"));
    await wait(10);
    expect(captions()[0]).toBe("Main entrance");
    await wait(20_000);
    expect(captions()[0]).toBe("Keep the main route clear");
  });

  it("offers another try when nothing is on the page yet, and still opens if the answer comes", async () => {
    vi.useFakeTimers();
    const late = held<LoadoutDetailData>();
    vi.mocked(loadoutsApi.getLoadout).mockReturnValueOnce(late.promise);
    render(<LoadoutDetail venueId="venue-1" spaceId="space-1" loadoutId="loadout-1" onBack={() => undefined} onDeleted={() => undefined} />);
    await wait(20_000);
    expect(screen.getByTestId("loadout-detail-error").textContent).toContain("No answer has come");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    late.resolve(detail());
    await wait(10);
    expect(screen.getByRole("heading", { name })).toBeTruthy();
  });
});

describe("the order of a loadout's photos", () => {
  const move = (filename: string, way: "up" | "down"): HTMLButtonElement =>
    screen.getByRole<HTMLButtonElement>("button", { name: `Move ${filename} ${way}` });
  /** Each photo's moves that can be pressed now, in the order on screen. */
  const offered = (): string[] => screen.getAllByRole<HTMLButtonElement>("button", { name: /^Move .+ (?:up|down)$/u })
    .filter((button) => !button.disabled).map((button) => button.getAttribute("aria-label") ?? "");

  beforeEach(() => {
    onServer = [...onServer, photo("file-of-stage.jpg", "stage.jpg")];
    onServer = [...onServer, photo("file-of-bar.jpg", "bar.jpg")];
    vi.mocked(loadoutsApi.reorderPhotos).mockImplementation((_loadout, ids) => {
      onServer = ids.flatMap((id) => onServer.filter((one) => one.id === id));
      return Promise.resolve(onServer);
    });
  });

  it("moves the photo that was pressed one place up or down", async () => {
    await open();
    expect(move("bar.jpg", "up").textContent).toBe("Move Up");
    fireEvent.click(move("bar.jpg", "up"));
    await waitFor(() => { expect(offered()).toEqual(["Move main.jpg down", "Move bar.jpg up", "Move bar.jpg down", "Move stage.jpg up"]); });
    expect(linked()).toEqual(["main.jpg", "bar.jpg", "stage.jpg"]);
    expect(vi.mocked(loadoutsApi.reorderPhotos).mock.lastCall?.[0]).toBe("loadout-1");

    expect(move("main.jpg", "down").textContent).toBe("Move Down");
    fireEvent.click(move("main.jpg", "down"));
    await waitFor(() => { expect(offered()).toEqual(["Move bar.jpg down", "Move main.jpg up", "Move main.jpg down", "Move stage.jpg up"]); });
    expect(linked()).toEqual(["bar.jpg", "main.jpg", "stage.jpg"]);
  });

  it("offers no move past the first place or the last, and none while an order is being saved", async () => {
    const saving = held<LoadoutDetailPhoto[]>();
    vi.mocked(loadoutsApi.reorderPhotos).mockReturnValueOnce(saving.promise);
    await open();
    const ends = ["Move main.jpg down", "Move stage.jpg up", "Move stage.jpg down", "Move bar.jpg up"];
    expect(offered()).toEqual(ends);

    fireEvent.click(move("stage.jpg", "up"));
    await waitFor(() => { expect(offered()).toEqual([]); });
    saving.resolve(onServer);
    await waitFor(() => { expect(offered()).toEqual(ends); });
  });
});
