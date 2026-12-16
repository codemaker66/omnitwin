import { describe, expect, it } from "vitest";
import { afterSavedInDrawer, popMove, pushMove, withoutHeld, type MoveSnapshot, type UndoEntry } from "../undo-stack.js";

function entry(id: string, atMs: number): UndoEntry {
  return {
    bookingId: id,
    title: `Booking ${id}`,
    before: { spaceId: "a", startsAt: "2026-09-18T17:00:00.000Z", endsAt: "2026-09-18T23:00:00.000Z" },
    after: { spaceId: "b", startsAt: "2026-09-18T18:00:00.000Z", endsAt: "2026-09-19T00:00:00.000Z" },
    atMs,
  };
}

describe("undo stack", () => {
  it("pushes and pops in LIFO order without mutating inputs", () => {
    const first = pushMove([], entry("1", 1));
    const second = pushMove(first, entry("2", 2));
    expect(first).toHaveLength(1);
    const { entry: popped, stack } = popMove(second);
    expect(popped?.bookingId).toBe("2");
    expect(stack).toHaveLength(1);
    expect(second).toHaveLength(2);
  });

  it("caps the history at the limit, dropping the oldest", () => {
    let stack: readonly UndoEntry[] = [];
    for (let i = 0; i < 25; i += 1) stack = pushMove(stack, entry(String(i), i), 20);
    expect(stack).toHaveLength(20);
    expect(stack[0]?.bookingId).toBe("5");
  });

  it("popping an empty stack yields null", () => {
    expect(popMove([]).entry).toBeNull();
  });
});

describe("rollbackOverride (review P1 — failed PATCH must not clobber a newer move)", () => {
  const snapshotA = { spaceId: "a", startsAt: "2026-09-18T17:00:00.000Z", endsAt: "2026-09-18T23:00:00.000Z" };
  const snapshotB = { spaceId: "b", startsAt: "2026-09-18T18:00:00.000Z", endsAt: "2026-09-19T00:00:00.000Z" };

  it("removes the override when it is still the one this call wrote", async () => {
    const { rollbackOverride } = await import("../undo-stack.js");
    const map = new Map([["booking-1", snapshotA]]);
    const next = rollbackOverride(map, "booking-1", snapshotA);
    expect(next.has("booking-1")).toBe(false);
    expect(map.has("booking-1")).toBe(true); // input untouched
  });

  it("leaves a NEWER override in place when an older PATCH fails", async () => {
    const { rollbackOverride } = await import("../undo-stack.js");
    // PATCH-1 wrote A, the user re-dragged and PATCH-2 wrote B, then PATCH-1 failed.
    const map = new Map([["booking-1", snapshotB]]);
    const next = rollbackOverride(map, "booking-1", snapshotA);
    expect(next.get("booking-1")).toBe(snapshotB);
    expect(next).toBe(map); // no-op returns the same map
  });
});

describe("an Undo outdated by a save from the drawer", () => {
  it("goes when the booking no longer stands where this board's last move of it left it, and stays otherwise", () => {
    const stack = [entry("1", 1), entry("2", 2), entry("1", 3)];
    const whereLeft = { id: "1", spaceId: "b", startsAt: "2026-09-18T18:00:00+00:00", endsAt: "2026-09-19T00:00:00.000Z" };
    expect(afterSavedInDrawer(stack, whereLeft)).toBe(stack);
    expect(afterSavedInDrawer(stack, { ...whereLeft, spaceId: "c" })).toEqual([entry("2", 2)]);
    expect(afterSavedInDrawer(stack, { ...whereLeft, id: "3", spaceId: "c" })).toBe(stack);
  });
});

describe("what the board holds of its own writes", () => {
  it("lets go only of what is held whose own read has landed, and keeps the same map when nothing goes", () => {
    const moved: MoveSnapshot = { spaceId: "b", startsAt: "2026-09-18T18:00:00.000Z", endsAt: "2026-09-19T00:00:00.000Z" };
    const movedAgain: MoveSnapshot = { ...moved, startsAt: "2026-09-18T18:15:00.000Z" };
    const held = new Map([["1", moved], ["2", movedAgain]]);
    expect(withoutHeld(held, new Set())).toBe(held);
    expect(withoutHeld(held, new Set([{ ...moved }]))).toBe(held);
    expect([...withoutHeld(held, new Set([moved])).keys()]).toEqual(["2"]);
  });
});
