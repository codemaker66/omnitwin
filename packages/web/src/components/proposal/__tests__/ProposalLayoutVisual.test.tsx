import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MAX_PROPOSAL_LAYOUT_ITEMS, type ProposalLayoutSnapshot } from "@omnitwin/types";
import { ProposalLayoutVisual } from "../ProposalLayoutVisual.js";
import { layoutCaption } from "../proposal-document-format.js";

afterEach(() => { cleanup(); });

function snapshot(overrides: Partial<ProposalLayoutSnapshot> = {}): ProposalLayoutSnapshot {
  return {
    roomWidthM: 20,
    roomLengthM: 10,
    items: [
      { shape: "round", kind: "table", xM: 4, zM: 3, widthM: 1.8, depthM: 1.8, rotationDeg: 0 },
      { shape: "rect", kind: "chair", xM: 4, zM: 4.5, widthM: 0.45, depthM: 0.45, rotationDeg: 0 },
      { shape: "rect", kind: "stage", xM: 10, zM: 1, widthM: 6, depthM: 3, rotationDeg: 90 },
    ],
    ...overrides,
  };
}

describe("ProposalLayoutVisual", () => {
  it("renders an accessible read-only SVG plan with room + footprints", () => {
    const { container } = render(<ProposalLayoutVisual snapshot={snapshot()} />);
    const svg = screen.getByTestId("proposal-layout-visual");
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toMatch(/1 tables, 1 seats, room about 20\.0 by 10\.0 metres/);

    // Round table → ellipse; rect items → rect; plus the room rect.
    expect(container.querySelectorAll("ellipse").length).toBe(1);
    expect(container.querySelectorAll("rect").length).toBe(1 + 2);
  });

  it("draws the room and each kind of piece in the client document's colours", () => {
    const items: ProposalLayoutSnapshot["items"] = [
      ...snapshot().items,
      { shape: "rect", kind: "other", xM: 15, zM: 8, widthM: 2, depthM: 0.6, rotationDeg: 0 },
    ];
    const { container } = render(<ProposalLayoutVisual snapshot={snapshot({ items })} />);
    const drawn = Array.from(container.querySelectorAll("rect, ellipse"))
      .map((shape) => [shape.getAttribute("fill"), shape.getAttribute("stroke")]);
    expect(drawn).toEqual([
      ["#ffffff", "#55655c"], // the room
      ["#f3dcc9", "#94491f"], // the table
      ["#e5dec9", "#55655c"], // the chair
      ["#e3e3db", "#545e59"], // the stage
      ["#e3e3db", "#747f6f"], // anything else
    ]);
  });

  // A layout's turn is about the axis pointing up. Seen from above with the depth running down the page, +45 degrees
  // takes a piece's right-hand end up the page, which an SVG, whose positive angles go clockwise, writes as -45.
  it("turns rectangular footprints around their centre, the way the room itself has them", () => {
    const { container } = render(
      <ProposalLayoutVisual snapshot={snapshot({
        items: [{ shape: "rect", kind: "stage", xM: 10, zM: 5, widthM: 6, depthM: 3, rotationDeg: 45 }],
      })} />,
    );
    const rects = Array.from(container.querySelectorAll("rect"));
    const rotated = rects.find((r) => (r.getAttribute("transform") ?? "").includes("rotate(-45 "));
    expect(rotated).toBeDefined();
  });

  // Blake's decision of 5 December 2026: a new version gives no size for the Trades Hall Reception Room.
  it("gives no room size for a version saved with its size withheld, and draws it the same", () => {
    const { container } = render(<ProposalLayoutVisual snapshot={snapshot({ roomWidthM: 9.6, roomLengthM: 12, roomSizeWithheld: true })} />);
    const label = screen.getByTestId("proposal-layout-visual").getAttribute("aria-label");
    expect(label).toBe("Read-only top-down plan of the proposed layout: 1 tables, 1 seats.");
    expect(label).not.toMatch(/room about|metres/u);
    expect(container.querySelectorAll("ellipse").length).toBe(1);
    expect(container.querySelectorAll("rect").length).toBe(1 + 2);
  });

  it("states the drawn floor's size for another room, and keeps what a version saved before says", () => {
    render(<ProposalLayoutVisual snapshot={snapshot({ roomWidthM: 13.1, roomLengthM: 6.9 })} />);
    expect(screen.getByTestId("proposal-layout-visual").getAttribute("aria-label"))
      .toBe("Read-only top-down plan of the proposed layout: 1 tables, 1 seats, room about 13.1 by 6.9 metres.");
    cleanup();
    // A Reception Room version saved before the decision carries no flag: it reads as it was sent.
    render(<ProposalLayoutVisual snapshot={snapshot({ roomWidthM: 13.4, roomLengthM: 11.2 })} />);
    expect(screen.getByTestId("proposal-layout-visual").getAttribute("aria-label"))
      .toBe("Read-only top-down plan of the proposed layout: 1 tables, 1 seats, room about 13.4 by 11.2 metres.");
  });

  it("draws the room by its own corners where the version kept them, and as a plain rectangle where it did not", () => {
    const outline = [{ xM: 0, zM: 0 }, { xM: 20, zM: 0 }, { xM: 20, zM: 10 }, { xM: 7, zM: 10 }, { xM: 7, zM: 7 }, { xM: 0, zM: 7 }];
    const { container } = render(<ProposalLayoutVisual snapshot={snapshot({ outline })} />);
    const room = container.querySelector("polygon");
    // 680 across for 20 metres is 34 to the metre, inside a margin of 16.
    expect(room?.getAttribute("points")).toBe("16,16 696,16 696,356 254,356 254,254 16,254");
    expect(container.querySelectorAll("rect").length).toBe(2);
    expect(layoutCaption(snapshot({ outline }))).toBe("Seen from above, to scale.");
    cleanup();

    const older = render(<ProposalLayoutVisual snapshot={snapshot()} />);
    expect(older.container.querySelector("polygon")).toBeNull();
    expect(older.container.querySelectorAll("rect").length).toBe(3);
    expect(layoutCaption(snapshot())).toBe("Seen from above, to scale. The room is drawn as a plain rectangle of its full length and width.");
  });

  it("says when pieces of the layout are not in the drawing, to the eye and to a screen reader", () => {
    const chairs: ProposalLayoutSnapshot["items"] = Array.from({ length: MAX_PROPOSAL_LAYOUT_ITEMS }, () => (
      { shape: "rect", kind: "chair", xM: 4, zM: 4.5, widthM: 0.45, depthM: 0.45, rotationDeg: 0 }
    ));
    const outline = [{ xM: 0, zM: 0 }, { xM: 20, zM: 0 }, { xM: 20, zM: 10 }];
    const said = [
      [snapshot({ outline, items: chairs, itemsOmitted: 442 }), " Only the first 800 of its 1,242 pieces are drawn."],
      [snapshot({ outline, items: chairs, itemsOmitted: 0 }), ""],
      // Saved before the rest were counted: it may hold more, and nobody can say how many.
      [snapshot({ outline, items: chairs }), " Only the first 800 pieces are drawn, and the layout may hold more."],
      [snapshot({ outline }), ""],
    ] as const;
    for (const [drawn, words] of said) {
      expect(layoutCaption(drawn)).toBe(`Seen from above, to scale.${words}`);
      render(<ProposalLayoutVisual snapshot={drawn} />);
      expect(screen.getByTestId("proposal-layout-visual").getAttribute("aria-label")?.endsWith(`by 10.0 metres.${words}`)).toBe(true);
      cleanup();
    }
  });

  it("renders nothing when there are no items", () => {
    const { container } = render(<ProposalLayoutVisual snapshot={snapshot({ items: [] })} />);
    expect(container.querySelector("svg")).toBeNull();
  });

  it("renders nothing for a degenerate room", () => {
    const { container } = render(<ProposalLayoutVisual snapshot={snapshot({ roomWidthM: 0 })} />);
    expect(container.querySelector("svg")).toBeNull();
  });
});
