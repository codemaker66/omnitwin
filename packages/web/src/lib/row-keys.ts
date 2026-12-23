import { useState } from "react";

// ---------------------------------------------------------------------------
// Which row of a list is which, for a list whose rows have no id of their own.
//
// A row's own place on the page holds the keyboard, and in a date field the part
// of a date typed so far. Keyed by its number, a row taken out hands both to the
// row below it; keyed by what is in it, a row loses both whenever that changes.
// ---------------------------------------------------------------------------

interface Rows<T> {
  readonly list: readonly T[];
  readonly keys: readonly number[];
  readonly next: number;
}

/**
 * The rows after a change. A row that is still the same object keeps its key, and a list that has not changed its length
 * has had rows changed in place, which keep theirs. What is left between the unchanged rows at its head and its foot is
 * what was taken out or put in.
 */
export function rowsAfter<T>(before: Rows<T>, list: readonly T[]): Rows<T> {
  if (list.length === before.list.length) return { ...before, list };
  const shorter = Math.min(list.length, before.list.length);
  let head = 0;
  while (head < shorter && list[head] === before.list[head]) head += 1;
  let foot = 0;
  while (foot < shorter - head && list[list.length - 1 - foot] === before.list[before.list.length - 1 - foot]) foot += 1;
  const put = list.length - head - foot;
  return {
    list,
    keys: [
      ...before.keys.slice(0, head),
      ...Array.from({ length: put }, (_, at) => before.next + at),
      ...before.keys.slice(before.keys.length - foot),
    ],
    next: before.next + put,
  };
}

export function firstRows<T>(list: readonly T[]): Rows<T> {
  return rowsAfter({ list: [], keys: [], next: 0 }, list);
}

/** A key for each row of a list, which stays the row's own while others come and go and while what is in it changes. */
export function useRowKeys(list: readonly unknown[]): readonly number[] {
  const [rows, setRows] = useState(() => firstRows(list));
  if (rows.list === list) return rows.keys;
  const after = rowsAfter(rows, list);
  setRows(after);
  return after.keys;
}
