import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Guest, KitTable } from "../../../lib/guest-list/model.js";
import type { CropAdjust } from "../../../lib/guest-list/photo-normalize.js";
import type { PhotoSaveOutcome } from "../../../lib/guest-list/use-guest-photos.js";
import { TableRing } from "../TableRing.js";

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

const TABLE_1: KitTable = { id: uuid(1), number: 1, name: "Top table", seats: 8, shape: "round" };

const EIGHT_GUESTS: readonly [number, Guest][] = [
  [1, { id: uuid(101), name: "Daniel Lindsay", party: "Groom's family", tableId: TABLE_1.id, seat: 1 }],
  [2, { id: uuid(102), name: "Sarah Taylor", party: "Bride's family", tableId: TABLE_1.id, seat: 2, photoId: uuid(502) }],
  [3, { id: uuid(103), name: "Mark Khan", party: "", tableId: TABLE_1.id, seat: 3 }],
  [4, { id: uuid(104), name: "Jane Reid", party: "Bride's family", tableId: TABLE_1.id, seat: 4 }],
  [5, { id: uuid(105), name: "Alice Wallace", party: "", tableId: TABLE_1.id, seat: 5 }],
  [6, { id: uuid(106), name: "Ben Nisbet", party: "", tableId: TABLE_1.id, seat: 6 }],
  [7, { id: uuid(107), name: "Eilidh Fraser", party: "Groom's family", tableId: TABLE_1.id, seat: 7 }],
  [8, { id: uuid(108), name: "Hannah Paterson", party: "", tableId: TABLE_1.id, seat: 8 }],
];

afterEach(cleanup);

describe("TableRing", () => {
  it("renders radial portraits, monograms and outward initials around the table", () => {
    const seated = new Map(EIGHT_GUESTS);
    const photoUrls = new Map([[uuid(502), "blob:https://venviewer.com/local-portrait-502"]]);

    render(
      <TableRing
        table={TABLE_1}
        seated={seated}
        photoUrls={photoUrls}
        moving={null}
        onChoose={() => undefined}
        onPlace={() => undefined}
      />,
    );

    const card = screen.getByTestId("table-ring");
    expect(within(card).getByText("Seating & Capacity")).toBeTruthy();
    expect(within(card).getByText("D. L.")).toBeTruthy();
    expect(within(card).getByText("S. T.")).toBeTruthy();
    expect(within(card).getByText("H. P.")).toBeTruthy();

    const seat2 = within(card).getByRole("button", { name: /Seat 2: Sarah Taylor/ });
    const img = seat2.querySelector("img");
    expect(img?.getAttribute("src")).toBe("blob:https://venviewer.com/local-portrait-502");

    // Switching to Names reveals compact first name + initial.
    fireEvent.click(within(card).getByRole("button", { name: "Names" }));
    expect(within(card).getByText("Sarah T.")).toBeTruthy();
  });

  it("opens the inline seat inspector on click and supports keyboard arrow walking", () => {
    const seated = new Map(EIGHT_GUESTS);
    const onChoose = vi.fn<(guestId: string) => void>();

    render(
      <TableRing
        table={TABLE_1}
        seated={seated}
        photoUrls={new Map()}
        moving={null}
        onChoose={onChoose}
        onPlace={() => undefined}
      />,
    );

    const seat1 = screen.getByRole("button", { name: /Seat 1: Daniel Lindsay/ });
    seat1.focus();
    fireEvent.keyDown(seat1, { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Seat 2: Sarah Taylor/ }));

    fireEvent.click(screen.getByRole("button", { name: /Seat 2: Sarah Taylor/ }));
    expect(screen.getByText("Seat 2 of 8")).toBeTruthy();
    expect(screen.getByText("Sarah Taylor")).toBeTruthy();
    expect(screen.getByText("Bride's family")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Move or swap" }));
    expect(onChoose).toHaveBeenCalledWith(uuid(102));
  });

  it("swaps two guests in one click when another guest is already chosen to move", () => {
    const seated = new Map(EIGHT_GUESTS);
    const onSwap = vi.fn<(a: string, b: string) => void>();

    render(
      <TableRing
        table={TABLE_1}
        seated={seated}
        photoUrls={new Map()}
        moving={uuid(101)}
        onChoose={() => undefined}
        onPlace={() => undefined}
        onSwap={onSwap}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Seat 2: Sarah Taylor — swap seats/ }));
    expect(onSwap).toHaveBeenCalledWith(uuid(101), uuid(102));
  });

  it("switches between round, rectangular and top-table shapes", () => {
    const onShapeChange = vi.fn();
    render(
      <TableRing
        table={TABLE_1}
        seated={new Map()}
        photoUrls={new Map()}
        moving={null}
        onChoose={() => undefined}
        onPlace={() => undefined}
        onShapeChange={onShapeChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "One-sided" }));
    expect(onShapeChange).toHaveBeenCalledWith("top-table");
  });

  it("caps inline seat stepper at 12 for round tables and allows up to 24 for long tables", () => {
    const onSeatsChange = vi.fn();
    const round12: KitTable = { id: uuid(1), number: 1, name: "", seats: 12, shape: "round" };
    const { rerender } = render(
      <TableRing
        table={round12}
        seated={new Map()}
        photoUrls={new Map()}
        moving={null}
        onChoose={() => undefined}
        onPlace={() => undefined}
        onSeatsChange={onSeatsChange}
      />,
    );

    expect(screen.getByText("12 / 12")).toBeTruthy();
    expect(screen.getByRole("button", { name: "More seats" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Fewer seats" }));
    expect(onSeatsChange).toHaveBeenCalledWith(11);

    const rect12: KitTable = { ...round12, shape: "rectangular" };
    rerender(
      <TableRing
        table={rect12}
        seated={new Map()}
        photoUrls={new Map()}
        moving={null}
        onChoose={() => undefined}
        onPlace={() => undefined}
        onSeatsChange={onSeatsChange}
      />,
    );
    expect(screen.getByText("12 / 24")).toBeTruthy();
    expect(screen.getByRole("button", { name: "More seats" }).hasAttribute("disabled")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "More seats" }));
    expect(onSeatsChange).toHaveBeenCalledWith(13);
  });

  it("closes the framing tools when another guest takes the inspected seat, so the earlier guest's file never frames them", async () => {
    const sarah: Guest = { id: uuid(102), name: "Sarah Taylor", party: "", tableId: TABLE_1.id, seat: 2, photoId: uuid(502) };
    const daniel: Guest = { id: uuid(101), name: "Daniel Lindsay", party: "", tableId: TABLE_1.id, seat: 1, photoId: uuid(501) };
    const photoUrls = new Map([
      [uuid(501), "blob:https://venviewer.com/local-portrait-501"],
      [uuid(502), "blob:https://venviewer.com/local-portrait-502"],
    ]);
    const onAttachPhoto = vi.fn<(guestId: string, file: Blob, adjust?: CropAdjust) => Promise<PhotoSaveOutcome>>()
      .mockResolvedValue({ ok: true, photoId: uuid(900), kept: true });
    const ring = (seated: ReadonlyMap<number, Guest>) => (
      <TableRing
        table={TABLE_1}
        seated={seated}
        photoUrls={photoUrls}
        moving={null}
        onChoose={() => undefined}
        onPlace={() => undefined}
        onAttachPhoto={onAttachPhoto}
      />
    );
    const { rerender } = render(ring(new Map([[1, daniel], [2, sarah]])));
    const card = screen.getByTestId("table-ring");
    fireEvent.click(within(card).getByRole("button", { name: /^Seat 2: Sarah Taylor/ }));
    const input = within(card).getByLabelText("Choose portrait for Sarah Taylor");
    const sarahsFile = new File([new Uint8Array([0xff, 0xd8, 0xff])], "sarah.jpg", { type: "image/jpeg" });
    Object.defineProperty(input, "files", { value: { length: 1, item: () => sarahsFile, 0: sarahsFile }, configurable: true });
    fireEvent.change(input);
    await waitFor(() => { expect(onAttachPhoto).toHaveBeenCalledTimes(1); });
    expect(await within(card).findByRole("button", { name: "Adjust framing" })).toBeTruthy();

    // A swap made elsewhere brings Daniel into seat 2 while it is inspected.
    rerender(ring(new Map([[1, { ...sarah, seat: 1 }], [2, { ...daniel, seat: 2 }]])));
    expect(within(card).getByText("Daniel Lindsay")).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Adjust framing" })).toBeNull();
    expect(onAttachPhoto).toHaveBeenCalledTimes(1);
  });

  it("attaches a pasted portrait once, to the guest of the seat the paste reached", async () => {
    const onAttachPhoto = vi.fn<(guestId: string, file: Blob, adjust?: CropAdjust) => Promise<PhotoSaveOutcome>>()
      .mockResolvedValue({ ok: true, photoId: uuid(901), kept: true });
    render(
      <TableRing
        table={TABLE_1}
        seated={new Map(EIGHT_GUESTS)}
        photoUrls={new Map()}
        moving={null}
        onChoose={() => undefined}
        onPlace={() => undefined}
        onAttachPhoto={onAttachPhoto}
      />,
    );
    const card = screen.getByTestId("table-ring");
    // Mark is inspected; the paste reaches Alice's seat, which has the focus.
    fireEvent.click(within(card).getByRole("button", { name: /^Seat 3: Mark Khan/ }));
    const picture = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "clip.png", { type: "image/png" });
    fireEvent.paste(within(card).getByRole("button", { name: /^Seat 5: Alice Wallace/ }), {
      clipboardData: { items: { length: 1, 0: { kind: "file", type: "image/png", getAsFile: () => picture } } },
    });
    await waitFor(() => { expect(onAttachPhoto).toHaveBeenCalledTimes(1); });
    expect(onAttachPhoto).toHaveBeenCalledWith(uuid(105), picture, undefined);
  });

  it("returns the keyboard to the seat after Done, and to Add photo after Remove photo", async () => {
    const onRemovePhoto = vi.fn<(guestId: string) => Promise<void>>().mockResolvedValue(undefined);
    const ring = (photoUrls: ReadonlyMap<string, string>) => (
      <TableRing
        table={TABLE_1}
        seated={new Map(EIGHT_GUESTS)}
        photoUrls={photoUrls}
        moving={null}
        onChoose={() => undefined}
        onPlace={() => undefined}
        onAttachPhoto={() => Promise.resolve({ ok: true, photoId: uuid(902), kept: true })}
        onRemovePhoto={onRemovePhoto}
      />
    );
    const { rerender } = render(ring(new Map([[uuid(502), "blob:https://venviewer.com/local-portrait-502"]])));
    const card = screen.getByTestId("table-ring");
    const seat2 = within(card).getByRole("button", { name: /^Seat 2: Sarah Taylor/ });
    fireEvent.click(seat2);
    fireEvent.click(within(card).getByRole("button", { name: "Done" }));
    expect(document.activeElement).toBe(seat2);

    fireEvent.click(seat2);
    fireEvent.click(within(card).getByRole("button", { name: "Remove photo" }));
    expect(onRemovePhoto).toHaveBeenCalledWith(uuid(102));
    // The portrait goes: its Remove button with it, and the keyboard is on the button that adds one.
    rerender(ring(new Map()));
    await waitFor(() => { expect(document.activeElement).toBe(within(card).getByRole("button", { name: "Add photo" })); });
  });

  it("says nothing when an attach was stopped by a delete or by leaving the page", async () => {
    const onAttachPhoto = vi.fn<(guestId: string, file: Blob, adjust?: CropAdjust) => Promise<PhotoSaveOutcome>>()
      .mockResolvedValue({ ok: false, reason: "stopped" });
    const onNotice = vi.fn<(words: string) => void>();
    render(
      <TableRing
        table={TABLE_1}
        seated={new Map(EIGHT_GUESTS)}
        photoUrls={new Map()}
        moving={null}
        onChoose={() => undefined}
        onPlace={() => undefined}
        onAttachPhoto={onAttachPhoto}
        onNotice={onNotice}
      />,
    );
    const card = screen.getByTestId("table-ring");
    fireEvent.click(within(card).getByRole("button", { name: /^Seat 3: Mark Khan/ }));
    const input = within(card).getByLabelText("Choose portrait for Mark Khan");
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], "mark.jpg", { type: "image/jpeg" });
    Object.defineProperty(input, "files", { value: { length: 1, item: () => file, 0: file }, configurable: true });
    fireEvent.change(input);
    await waitFor(() => { expect(onAttachPhoto).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(within(card).queryByText("Preparing portrait…")).toBeNull(); });
    expect(card.querySelector(".gl-ring-error")).toBeNull();
    expect(onNotice).not.toHaveBeenCalled();
  });
});
