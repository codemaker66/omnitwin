import { SEATS_MAX, type Guest, type GuestList, type KitTable } from "./model.js";

/** A seating chart on this device, never a change to furniture in the shared room. */
export interface PartyTarget {
  readonly tableId: string;
  readonly first: number;
}

/** Without a recorded shape, show a round for up to twelve places. */
export function roundChart(table: KitTable & { readonly round?: boolean }): boolean {
  if (table.round !== undefined) return table.round;
  if ("shape" in table && table.shape !== undefined) return table.shape === "round";
  return table.seats <= 12;
}

export function seatNumbers(table: KitTable, first: number, count: number): number[] {
  if (!Number.isInteger(first) || first < 1 || first > table.seats || count < 1 || count > table.seats) return [];
  if (!roundChart(table) && first + count - 1 > table.seats) return [];
  return Array.from({ length: count }, (_, i) => ((first - 1 + i) % table.seats) + 1);
}

/**
 * Leave the party's existing seats available to the preview. A guest outside
 * the selection always keeps their seat, including when a run wraps past 12.
 */
export function partyStarts(table: KitTable, guests: readonly Guest[], party: ReadonlySet<string>): number[] {
  if (party.size === 0 || party.size > table.seats) return [];
  const held = new Set(guests.filter((guest) => guest.tableId === table.id && !party.has(guest.id)).map((g) => g.seat));
  const starts: number[] = [];
  for (let first = 1; first <= table.seats; first++) {
    const run = seatNumbers(table, first, party.size);
    if (run.length > 0 && !run.some((seat) => held.has(seat))) starts.push(first);
  }
  return starts;
}

/**
 * One whole party, in the requested order, or no change. Recheck against the
 * current list inside the store update, even if a preview succeeded earlier.
 * A null target puts only the selected guests back in the unseated list.
 */
export function seatParty(list: GuestList, ids: readonly string[], target: PartyTarget | null, round?: boolean): GuestList {
  const party = new Set(ids);
  if (party.size === 0 || party.size > SEATS_MAX || party.size !== ids.length) return list;
  const members = list.guests.filter((g) => party.has(g.id));
  if (members.length !== ids.length || new Set(members.map((g) => g.id)).size !== ids.length) return list;

  const assignments = new Map<string, number>();
  if (target !== null) {
    const found = list.tables.find((t) => t.id === target.tableId);
    if (found === undefined) return list;
    const table = { ...found, round };
    if (!partyStarts(table, list.guests, party).includes(target.first)) return list;
    const run = seatNumbers(table, target.first, ids.length);
    ids.forEach((id, i) => {
      const seat = run[i];
      if (seat !== undefined) assignments.set(id, seat);
    });
  }

  const tableId = target?.tableId ?? null;
  const guests = list.guests.map((guest) => {
    if (!party.has(guest.id)) return guest;
    const seat = assignments.get(guest.id) ?? null;
    if (guest.tableId === tableId && guest.seat === seat) return guest;
    return { ...guest, tableId, seat };
  });
  return guests.some((guest, i) => guest !== list.guests[i]) ? { ...list, guests, changedSincePrint: true } : list;
}
