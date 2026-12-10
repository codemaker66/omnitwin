import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Guest, KitTable } from "../../../lib/guest-list/model.js";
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
});
