import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileUploader } from "../FileUploader.js";
import { ConfirmModal } from "../ConfirmModal.js";
import { uploadFile, type UploadProgress } from "../../../api/uploads.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";

vi.mock("../../../api/uploads.js", () => ({ uploadFile: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  act(() => { useAuthStore.getState().logout(); });
  useToastStore.setState({ toasts: [] });
});

const UPLOADER = { id: "u1", email: "", role: "staff", platformRole: "none" as const, venueId: "venue-1", name: "Catherine Tait" };
const NEXT_PERSON = { ...UPLOADER, id: "u2", name: "Fiona Grant" };

describe("shared operation feedback", () => {
  it("tracks upload bytes and removes activity when the request succeeds", async () => {
    let finish: ((result: { fileId: string; publicUrl: string | null }) => void) | undefined;
    let report: ((progress: UploadProgress) => void) | undefined;
    vi.mocked(uploadFile).mockImplementation((_file, _context, _id, onProgress) => {
      report = onProgress;
      return new Promise((resolve) => { finish = resolve; });
    });
    const onUploaded = vi.fn();
    const { container } = render(<FileUploader context="venue" contextId="venue-1" onUploaded={onUploaded} />);
    const input = container.querySelector("input");
    if (input === null) throw new Error("Upload input missing");
    fireEvent.change(input, { target: { files: [new File(["image"], "hall.jpg", { type: "image/jpeg" })] } });
    expect(screen.getByRole("status").textContent).toBe("Uploading 0%");
    act(() => { report?.({ loaded: 3, total: 5, percent: 60 }); });
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("60");
    await act(async () => { finish?.({ fileId: "photo-1", publicUrl: null }); await Promise.resolve(); });
    expect(await screen.findByText("Done")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect(onUploaded).toHaveBeenCalledWith("photo-1", "hall.jpg", null);
  });

  it("replaces failed upload motion with an actionable error", async () => {
    vi.mocked(uploadFile).mockRejectedValue(new Error("Connection lost"));
    const { container } = render(<FileUploader context="venue" contextId="venue-1" onUploaded={vi.fn()} />);
    const input = container.querySelector("input");
    if (input === null) throw new Error("Upload input missing");
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(["image"], "hall.jpg", { type: "image/jpeg" })] } });
      await Promise.resolve();
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("Connection lost");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("says a photograph is too large to the person who gave it, by its name, and uploads the others", async () => {
    vi.mocked(uploadFile).mockResolvedValue({ fileId: "photo-1", publicUrl: null });
    act(() => { useAuthStore.getState().setUser(UPLOADER); });
    const { container } = render(<FileUploader context="venue" contextId="venue-1" onUploaded={vi.fn()} />);
    const input = container.querySelector("input");
    if (input === null) throw new Error("Upload input missing");
    const large = new File([new Uint8Array(10 * 1024 * 1024 + 1)], "too-large.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [large, new File(["image"], "hall.jpg", { type: "image/jpeg" })] } });
    expect(await screen.findByText("Done")).toBeTruthy();
    // No row is made for it, so the notice is all there is: it stays until it is dismissed.
    expect(useToastStore.getState().toasts.map(({ message, person, stays }) => ({ message, person, stays }))).toEqual([
      { message: "too-large.jpg exceeds 10 MB limit", person: UPLOADER.id, stays: true },
    ]);
    expect(vi.mocked(uploadFile).mock.calls.map((call) => call[0].name)).toEqual(["hall.jpg"]);
  });

  it("names what it skips, once for each reason, and uploads the rest", async () => {
    vi.mocked(uploadFile).mockResolvedValue({ fileId: "photo-1", publicUrl: null });
    act(() => { useAuthStore.getState().setUser(UPLOADER); });
    const { container } = render(<FileUploader context="venue" contextId="venue-1" onUploaded={vi.fn()} />);
    const input = container.querySelector("input");
    if (input === null) throw new Error("Upload input missing");
    const file = (name: string, type: string, bytes = 1): File => new File([new Uint8Array(bytes)], name, { type });
    const OVER = 10 * 1024 * 1024 + 1;
    const notices = (): readonly (readonly [string, string | undefined, true | undefined])[] => useToastStore.getState().toasts.map(({ message, person, stays }) => [message, person, stays]);
    fireEvent.change(input, { target: { files: [
      file("holiday.heic", "image/heic"), file("hall.jpg", "image/jpeg"), file("plan.pdf", "application/pdf"),
      file("a.gif", "image/gif"), file("b.gif", "image/gif"), file("wide.png", "image/png", OVER), file("tall.png", "image/png", OVER),
    ] } });
    expect(await screen.findByText("Done")).toBeTruthy();
    expect(notices()).toEqual([
      ["Skipped holiday.heic, plan.pdf and 2 others: use JPEG, PNG or WebP photographs.", UPLOADER.id, true],
      ["wide.png and tall.png exceed the 10 MB limit", UPLOADER.id, true],
    ]);
    expect(vi.mocked(uploadFile).mock.calls.map((call) => call[0].name)).toEqual(["hall.jpg"]);

    useToastStore.setState({ toasts: [] });
    fireEvent.change(input, { target: { files: [file("holiday.heic", "image/heic")] } });
    expect(notices()).toEqual([["Skipped holiday.heic: use JPEG, PNG or WebP photographs.", UPLOADER.id, true]]);
  });

  it("says that nothing was added when what was dropped is no file", () => {
    act(() => { useAuthStore.getState().setUser(UPLOADER); });
    render(<FileUploader context="venue" contextId="venue-1" onUploaded={vi.fn()} />);
    fireEvent.drop(screen.getByRole("button", { name: "Upload photos" }), { dataTransfer: { files: [] } });
    expect(useToastStore.getState().toasts.map(({ message, person, stays }) => [message, person, stays])).toEqual([
      ["Nothing was added: that was not a file. Use JPEG, PNG or WebP photographs of up to 10 MB each.", UPLOADER.id, true],
    ]);
  });

  describe("a failed upload says so in a notice naming the file, for the person who made it alone", () => {
    /** Picks a photograph; its upload stays out until the returned function fails it. */
    function startUpload(): (error: Error) => Promise<void> {
      let fail: (error: Error) => void = () => undefined;
      vi.mocked(uploadFile).mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
      const { container } = render(<FileUploader context="venue" contextId="venue-1" onUploaded={vi.fn()} />);
      const input = container.querySelector("input");
      if (input === null) throw new Error("Upload input missing");
      fireEvent.change(input, { target: { files: [new File(["image"], "hall.jpg", { type: "image/jpeg" })] } });
      return async (error) => {
        for (let turn = 0; turn < 6; turn += 1) {
          await act(async () => { if (turn === 0) fail(error); await Promise.resolve(); });
        }
      };
    }

    it("shows it to the person still signed in, stamped with them", async () => {
      act(() => { useAuthStore.getState().setUser(UPLOADER); });
      const failIt = startUpload();
      await failIt(new Error("Connection lost"));
      // Its row says the same and stays, so the notice goes by itself.
      expect(useToastStore.getState().toasts.map((toast) => [toast.message, toast.person, toast.stays])).toEqual([["Failed to upload hall.jpg", "u1", undefined]]);
    });

    it("shows it to nobody once another person has signed in by the time it fails", async () => {
      act(() => { useAuthStore.getState().setUser(UPLOADER); });
      const failIt = startUpload();
      act(() => { useAuthStore.getState().logout(); });
      act(() => { useAuthStore.getState().setUser(NEXT_PERSON); });
      await failIt(new Error("Connection lost"));
      expect(useToastStore.getState().toasts).toEqual([]);
    });
  });

  describe("an upload is read out once, and not again at every percent", () => {
    interface Upload {
      readonly report: (percent: number) => void;
      readonly fail: (error: Error) => void;
    }

    /** Picks photographs. Each upload that begins is caught, in turn, and stays out until it is failed. */
    function startUploads(...names: readonly string[]): readonly Upload[] {
      const uploads: Upload[] = [];
      vi.mocked(uploadFile).mockImplementation((_file, _context, _id, onProgress) => new Promise((_resolve, reject) => {
        uploads.push({
          report: (percent) => { act(() => { onProgress?.({ loaded: percent, total: 100, percent }); }); },
          fail: reject,
        });
      }));
      const { container } = render(<FileUploader context="venue" contextId="venue-1" onUploaded={vi.fn()} />);
      const input = container.querySelector("input");
      if (input === null) throw new Error("Upload input missing");
      fireEvent.change(input, { target: { files: names.map((name) => new File(["image"], name, { type: "image/jpeg" })) } });
      return uploads;
    }

    function upload(uploads: readonly Upload[], index: number): Upload {
      const one = uploads[index];
      if (one === undefined) throw new Error(`Upload ${String(index)} has not begun`);
      return one;
    }

    /** What a screen reader is given to read of a status: its text without what is hidden from it. */
    function readOut(status: HTMLElement): string {
      const copy = status.cloneNode(true) as HTMLElement;
      for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
      return (copy.textContent ?? "").trim();
    }

    it("says once that a photograph is uploading, while the figure on the screen goes up", () => {
      const uploads = startUploads("hall.jpg");
      const { report } = upload(uploads, 0);
      const said = new Set([readOut(screen.getByRole("status"))]);
      for (let percent = 1; percent <= 100; percent += 1) {
        report(percent);
        const status = screen.getByRole("status");
        said.add(readOut(status));
        expect(status.textContent).toBe(`Uploading ${String(percent)}%`);
        expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(String(percent));
      }
      expect([...said]).toEqual(["Uploading"]);
      expect(screen.getByRole("progressbar", { name: "Uploading" }).getAttribute("aria-valuenow")).toBe("100");
    });

    it("shows a whole number, whatever part of the photograph has gone", () => {
      const uploads = startUploads("hall.jpg");
      upload(uploads, 0).report(33.4);
      expect(screen.getByRole("status").textContent).toBe("Uploading 33%");
    });

    it("says each photograph's upload once when two go up together", () => {
      const uploads = startUploads("hall.jpg", "stairs.jpg");
      const said = new Set<string>();
      for (const [first, second] of [[10, 5], [40, 35], [90, 70]] as const) {
        upload(uploads, 0).report(first);
        upload(uploads, 1).report(second);
        const statuses = screen.getAllByRole("status");
        expect(statuses.map((status) => status.textContent)).toEqual([`Uploading ${String(first)}%`, `Uploading ${String(second)}%`]);
        for (const status of statuses) said.add(readOut(status));
      }
      expect([...said]).toEqual(["Uploading"]);
    });

    it("says again that it is uploading after a retry", async () => {
      const uploads = startUploads("hall.jpg");
      upload(uploads, 0).report(45);
      await act(async () => { upload(uploads, 0).fail(new Error("Connection lost")); await Promise.resolve(); });
      expect((await screen.findByRole("alert")).textContent).toBe("Connection lost");
      expect(screen.queryByRole("status")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(uploads).toHaveLength(2);
      expect(screen.queryByRole("alert")).toBeNull();
      const status = screen.getByRole("status");
      expect(status.textContent).toBe("Uploading 0%");
      expect(readOut(status)).toBe("Uploading");
    });
  });

  it("marks confirmation work busy and clears the indicator after settling", () => {
    const props = { title: "Confirm change", message: "Apply this change?", onConfirm: vi.fn(), onCancel: vi.fn() };
    const { rerender } = render(<ConfirmModal {...props} inFlight />);
    const working = screen.getByRole("button", { name: "Working…" });
    expect(working.getAttribute("aria-busy")).toBe("true");
    expect(working.querySelector("[data-activity-indicator]")).not.toBeNull();
    rerender(<ConfirmModal {...props} />);
    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(confirm.getAttribute("aria-busy")).toBe("false");
    expect(confirm.querySelector("[data-activity-indicator]")).toBeNull();
  });
});
