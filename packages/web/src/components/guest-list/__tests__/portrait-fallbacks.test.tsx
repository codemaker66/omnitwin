import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { HostGuideTable } from "../../../lib/guest-list/paper.js";
import { GuestAvatar } from "../GuestAvatar.js";
import { TableRingPrint } from "../TableRingPrint.js";

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

const TABLE: HostGuideTable = {
  id: uuid(1),
  number: 1,
  name: "",
  shape: "round",
  seats: 4,
  guests: [
    { id: uuid(101), seat: 1, name: "Sarah Taylor", initials: "S. T.", party: "", photoId: uuid(501) },
    { id: uuid(102), seat: 2, name: "Daniel Lindsay", initials: "D. L.", party: "", photoId: null },
  ],
};

afterEach(cleanup);

describe("the printed ring's portraits", () => {
  it("draw each portrait over its guest's monogram, so a portrait not drawn prints as the monogram", () => {
    const { container } = render(<TableRingPrint table={TABLE} photoUrls={new Map([[uuid(501), "blob:local-portrait-501"]])} />);
    const seats = [...container.querySelectorAll(".gp-ring__seat")];
    expect(seats[0]?.querySelector(".gp-ring__monogram")?.textContent).toBe("ST");
    expect(seats[0]?.querySelector(".gp-ring__img")).not.toBeNull();
    expect(seats[1]?.querySelector(".gp-ring__monogram")?.textContent).toBe("DL");
    expect(seats[1]?.querySelector(".gp-ring__img")).toBeNull();
  });

  it("drop a portrait this browser cannot draw, leaving its monogram", () => {
    const { container } = render(<TableRingPrint table={TABLE} photoUrls={new Map([[uuid(501), "blob:local-portrait-501"]])} />);
    const picture = container.querySelector(".gp-ring__img");
    expect(picture).not.toBeNull();
    if (picture !== null) fireEvent.error(picture);
    expect(container.querySelector(".gp-ring__img")).toBeNull();
    expect(container.querySelector(".gp-ring__seat .gp-ring__monogram")?.textContent).toBe("ST");
  });
});

describe("GuestAvatar", () => {
  it("gives way to the monogram when its portrait cannot be drawn, and shows a new portrait when one comes", () => {
    const { container, rerender } = render(<GuestAvatar guestName="Sarah Taylor" photoUrl="blob:local-portrait-1" />);
    const picture = container.querySelector(".gl-avatar__img");
    expect(picture).not.toBeNull();
    if (picture !== null) fireEvent.error(picture);
    expect(container.querySelector(".gl-avatar__img")).toBeNull();
    expect(container.querySelector(".gl-avatar__monogram")?.textContent).toBe("ST");
    expect(container.querySelector(".gl-avatar")?.getAttribute("data-has-photo")).toBeNull();

    rerender(<GuestAvatar guestName="Sarah Taylor" photoUrl="blob:local-portrait-2" />);
    expect(container.querySelector(".gl-avatar__img")?.getAttribute("src")).toBe("blob:local-portrait-2");
  });
});
