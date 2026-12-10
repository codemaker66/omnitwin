import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Guest } from "../../../lib/guest-list/model.js";
import { BulkPhotoMatch } from "../BulkPhotoMatch.js";

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

const GUESTS: readonly Guest[] = [
  { id: uuid(1), name: "Sarah Taylor", party: "", tableId: null, seat: null },
  { id: uuid(2), name: "Alex Smith", party: "", tableId: null, seat: null },
  { id: uuid(3), name: "Alex Smith", party: "", tableId: null, seat: null },
];

afterEach(cleanup);

describe("BulkPhotoMatch", () => {
  it("matches exact filenames, reports ambiguous/unmatched counts without guessing, and applies only exact matches", async () => {
    const onApply = vi.fn().mockResolvedValue({ attached: 1, failed: 0 });
    const onClose = vi.fn();

    render(<BulkPhotoMatch guests={GUESTS} onApply={onApply} onClose={onClose} />);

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
    expect(onApply).toHaveBeenCalledWith([{ file: sarah, guestId: uuid(1) }]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
