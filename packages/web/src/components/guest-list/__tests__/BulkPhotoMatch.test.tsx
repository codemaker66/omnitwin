import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Guest } from "../../../lib/guest-list/model.js";
import { keyboardAsDrawn } from "../../../test/each-drawing.js";
import { BulkPhotoMatch, type BulkOutcome, type BulkPhotoMatchProps, type BulkProgress } from "../BulkPhotoMatch.js";

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

const GUESTS: readonly Guest[] = [
  { id: uuid(1), name: "Sarah Taylor", party: "", tableId: null, seat: null },
  { id: uuid(2), name: "Alex Smith", party: "", tableId: null, seat: null },
  { id: uuid(3), name: "Alex Smith", party: "", tableId: null, seat: null },
];

const TWO_GUESTS: readonly Guest[] = [
  { id: uuid(11), name: "Sarah Taylor", party: "", tableId: null, seat: null },
  { id: uuid(12), name: "Mark Khan", party: "", tableId: null, seat: null },
];

/** No file refused, for any reason. */
const NONE_REFUSED: BulkOutcome["refused"] = { "too-large": 0, "not-an-image": 0, "decode-failed": 0, "encode-failed": 0 };

function picture(name: string): File {
  return new File([new Uint8Array([0xff, 0xd8, 0xff])], name, { type: "image/jpeg" });
}

/** Chooses these files in the panel's file field. */
function choose(files: readonly File[]): void {
  const input = screen.getByLabelText("Choose guest portrait files");
  const list: Record<number | "length" | "item", unknown> = { length: files.length, item: (i: number) => files[i] ?? null };
  files.forEach((file, i) => { list[i] = file; });
  Object.defineProperty(input, "files", { value: list, configurable: true });
  fireEvent.change(input);
}

afterEach(cleanup);

describe("BulkPhotoMatch", () => {
  it("matches exact filenames, reports ambiguous/unmatched counts without guessing, and applies only exact matches", async () => {
    const onApply = vi.fn<BulkPhotoMatchProps["onApply"]>().mockResolvedValue({ attached: 1, refused: NONE_REFUSED, notKept: 0, stoppedAt: null });
    const onClose = vi.fn();

    render(<BulkPhotoMatch guests={GUESTS} onApply={onApply} onClose={onClose} />);
    // The panel opens with the keyboard on its heading.
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Match guest photos" }));

    const input = screen.getByLabelText("Choose guest portrait files");
    const sarah = new File([new Uint8Array([0xff, 0xd8, 0xff])], "Sarah_Taylor.jpg", { type: "image/jpeg" });
    const dup = new File([new Uint8Array([0xff, 0xd8, 0xff])], "Alex_Smith.jpg", { type: "image/jpeg" });
    const unknown = new File([new Uint8Array([0xff, 0xd8, 0xff])], "IMG_001.jpg", { type: "image/jpeg" });

    Object.defineProperty(input, "files", {
      value: {
        length: 3,
        item: (i: number) => [sarah, dup, unknown][i] ?? null,
        0: sarah,
        1: dup,
        2: unknown,
      },
      configurable: true,
    });
    fireEvent.change(input);

    expect(screen.getByText("1 portrait matched by guest name.")).toBeTruthy();
    expect(screen.getByText(/1 file had more than one possible guest and 1 file had no match/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Attach 1 photo" }));
    await waitFor(() => { expect(onApply).toHaveBeenCalledTimes(1); });
    const [matches, progress] = onApply.mock.calls[0] ?? [];
    expect(matches).toEqual([{ file: sarah, guestId: uuid(1) }]);
    expect(typeof progress?.done).toBe("function");
    expect(typeof progress?.stopped).toBe("function");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says why each file was left out and which portraits last only for this visit, and stays open until Done", async () => {
    const onApply = vi.fn<BulkPhotoMatchProps["onApply"]>().mockResolvedValue({
      attached: 1,
      refused: { ...NONE_REFUSED, "too-large": 2, "not-an-image": 1 },
      notKept: 1,
      stoppedAt: null,
    });
    const onClose = vi.fn();
    render(<BulkPhotoMatch guests={TWO_GUESTS} onApply={onApply} onClose={onClose} />);
    choose([picture("Sarah_Taylor.jpg"), picture("Mark_Khan.heic")]);
    const onDone = keyboardAsDrawn(() => screen.queryByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "Attach 2 photos" }));

    expect(await screen.findByText("1 portrait was attached.")).toBeTruthy();
    expect(screen.getByText("2 files are over 15 MB and were left out. A smaller copy will work.")).toBeTruthy();
    expect(screen.getByText("1 file is not a picture this page can read (JPEG, PNG, WebP, AVIF or GIF) and was left out.")).toBeTruthy();
    expect(screen.getByText("1 portrait could not be kept on this device, so it lasts only for this visit.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    // The outcome's Done takes the keyboard as the run ends, in the drawing that shows it.
    expect(onDone()).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("takes no new files while it works, says so, and keeps the run's own count", async () => {
    let finish: (outcome: BulkOutcome) => void = () => undefined;
    const onApply = vi.fn<BulkPhotoMatchProps["onApply"]>((_matches, progress) => {
      progress.done(1);
      return new Promise<BulkOutcome>((resolve) => { finish = resolve; });
    });
    const onClose = vi.fn();
    const { container } = render(<BulkPhotoMatch guests={TWO_GUESTS} onApply={onApply} onClose={onClose} />);
    choose([picture("Sarah_Taylor.jpg"), picture("Mark_Khan.jpg")]);
    fireEvent.click(screen.getByRole("button", { name: "Attach 2 photos" }));
    expect(await screen.findByText("Preparing portraits: 1 of 2")).toBeTruthy();

    // A pick and a drop during the run are not taken, and the planner is told.
    choose([picture("Sarah_Taylor.jpg"), picture("Mark_Khan.jpg"), picture("Sarah_Taylor.png")]);
    const dropzone = container.querySelector(".gl-dropzone");
    expect(dropzone).not.toBeNull();
    if (dropzone !== null) {
      const dropped = picture("Mark_Khan.png");
      fireEvent.drop(dropzone, { dataTransfer: { files: { length: 1, item: () => dropped, 0: dropped } } });
    }
    expect(screen.getByText("Still preparing these portraits. Add more once they are done.")).toBeTruthy();
    expect(screen.getByText("Preparing portraits: 1 of 2")).toBeTruthy();
    expect(onApply).toHaveBeenCalledTimes(1);

    finish({ attached: 2, refused: NONE_REFUSED, notKept: 0, stoppedAt: null });
    await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1); });
  });

  it("counts the files as they are prepared, and Stop asks the page to start no further file", async () => {
    let given: BulkProgress | undefined;
    let finish: (outcome: BulkOutcome) => void = () => undefined;
    const onApply = vi.fn<BulkPhotoMatchProps["onApply"]>((_matches, progress) => {
      given = progress;
      progress.done(1);
      return new Promise<BulkOutcome>((resolve) => { finish = resolve; });
    });
    render(<BulkPhotoMatch guests={TWO_GUESTS} onApply={onApply} onClose={vi.fn()} />);
    choose([picture("Sarah_Taylor.jpg"), picture("Mark_Khan.jpg")]);
    fireEvent.click(screen.getByRole("button", { name: "Attach 2 photos" }));

    expect(await screen.findByText("Preparing portraits: 1 of 2")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close" }).hasAttribute("disabled")).toBe(true);
    // Stop takes Attach's place, and the keyboard with it.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Stop" }));
    expect(given?.stopped()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(given?.stopped()).toBe(true);

    finish({ attached: 1, refused: NONE_REFUSED, notKept: 0, stoppedAt: 1 });
    expect(await screen.findByText("Stopped after 1 file; the rest were not attached.")).toBeTruthy();
  });
});
