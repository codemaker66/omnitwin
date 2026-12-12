import { describe, expect, it } from "vitest";
import { emptyGuestList, type Guest, type GuestList, type KitTable } from "../model.js";
import { partyStarts, seatNumbers, seatParty } from "../party-seating.js";

const table: KitTable = { id: "t1", number: 1, name: "", seats: 8 };
const second = { ...table, id: "t2", number: 2 };
const guest = (id: string, seat: number | null = null, tableId: string | null = seat === null ? null : table.id): Guest =>
  ({ id, name: id, party: "", tableId, seat });
const base: GuestList = {
  ...emptyGuestList("plan", "2026-12-01T00:00:00Z"),
  guests: [guest("a"), guest("b", 4), guest("c", 8, "t2"), guest("d", 5)],
  tables: [table, second],
};

describe("a party at a table", () => {
  it("wraps round seat 1 in the planner's chosen order without disturbing other guests", () => {
    const seated = seatParty(base, ["c", "a", "b"], { tableId: table.id, first: 8 });
    expect(seated.guests).toEqual([guest("a", 1), guest("b", 2), guest("c", 8), guest("d", 5)]);
    expect(seated.guests[3]).toBe(base.guests[3]);
    expect(seated.changedSincePrint).toBe(true);
    expect(base.guests[0]?.seat).toBeNull();
    expect(base.changedSincePrint).toBe(false);
    expect(seatParty(seated, ["a", "b"], null).guests).toEqual([guest("a"), guest("b"), guest("c", 8), guest("d", 5)]);
  });

  it("can reuse its own seats and treats an unchanged position as a no-op", () => {
    const seated = seatParty(base, ["a", "b"], { tableId: table.id, first: 3 });
    expect(seated.guests[1]).toBe(base.guests[1]);
    expect(seatParty(seated, ["a", "b"], { tableId: table.id, first: 3 })).toBe(seated);
    expect(seatParty(seated, ["b", "a"], { tableId: table.id, first: 3 }).guests.slice(0, 2))
      .toEqual([guest("a", 4), guest("b", 3)]);
  });

  it("refuses a stale destination, ambiguous parties and bad seat numbers without partial changes", () => {
    const target = { tableId: table.id, first: 6 };
    const ids = ["a", "b"];
    expect(partyStarts(table, base.guests, new Set(ids))).toContain(6);
    const changed = { ...base, guests: [...base.guests, guest("new", 7)] };
    expect(seatParty(changed, ids, target)).toBe(changed);
    expect(seatParty(base, ids, { ...target, tableId: "gone" })).toBe(base);
    for (const first of [-1, 0, 1.2, 5, 9, Infinity, NaN]) {
      expect(seatParty(base, ids, { ...target, first })).toBe(base);
    }
    for (const bad of [[], ["a", "a"], ["b", "gone"]]) {
      expect(seatParty(base, bad, target)).toBe(base);
      expect(seatParty(base, bad, null)).toBe(base);
    }
  });

  it("respects the ends of long charts", () => {
    expect(seatNumbers({ ...table, seats: 14 }, 12, 3)).toEqual([12, 13, 14]);
    expect(seatNumbers({ ...table, seats: 14 }, 13, 3)).toEqual([]);
    const top = { ...table, shape: "top-table" as const };
    expect(seatNumbers(top, 8, 2)).toEqual([]);
  });

  it("finds precisely the consecutive free runs in all 256 eight-seat arrangements", () => {
    for (let bits = 0; bits < 256; bits++) {
      const pattern = Array.from({ length: 8 }, (_, i) => (bits & (1 << i)) === 0 ? "." : "x");
      const row = pattern.join("");
      const held = pattern.flatMap((s, i) => s === "x" ? [guest(String(i), i + 1)] : []);
      for (let n = 1; n <= 9; n++) {
        const ids = new Set(Array.from({ length: n }, (_, i) => `p${String(i)}`));
        const expected = n > 8 ? [] : pattern.flatMap((_, i) => (row + row).startsWith(".".repeat(n), i) ? [i + 1] : []);
        expect(partyStarts(table, held, ids)).toEqual(expected);
      }
    }
  });
});
