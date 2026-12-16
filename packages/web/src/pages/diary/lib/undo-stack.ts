// ---------------------------------------------------------------------------
// Undo stack (T-493; Canon §8 "undo-toast over confirm dialogs").
//
// Pure move history. Undo means PATCHing a booking back to its previous
// slot — there is no server-side undo, so this is honest client bookkeeping.
// Undo says where this board's move left the booking (`after`), and the API
// refuses it when someone else has moved the booking since (the owner's
// decision of 5 December 2026): Undo never moves a booking moved elsewhere.
// ---------------------------------------------------------------------------

export interface MoveSnapshot {
  readonly spaceId: string;
  readonly startsAt: string;
  readonly endsAt: string;
}

export interface UndoEntry {
  readonly bookingId: string;
  readonly title: string;
  readonly before: MoveSnapshot;
  readonly after: MoveSnapshot;
  readonly atMs: number;
}

export const UNDO_STACK_LIMIT = 20;

/**
 * Compare-and-delete for optimistic overrides (review P1): a failed PATCH may
 * only roll back the exact override IT wrote. If the user has already moved
 * the same booking again (a newer override object sits under the key), the
 * older failure must not clobber the newer intent.
 */
export function rollbackOverride<T>(
  overrides: ReadonlyMap<string, T>,
  bookingId: string,
  expected: T,
): ReadonlyMap<string, T> {
  if (overrides.get(bookingId) !== expected) return overrides;
  const next = new Map(overrides);
  next.delete(bookingId);
  return next;
}

export function pushMove(
  stack: readonly UndoEntry[],
  entry: UndoEntry,
  limit: number = UNDO_STACK_LIMIT,
): readonly UndoEntry[] {
  const next = [...stack, entry];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

export function popMove(stack: readonly UndoEntry[]): {
  readonly entry: UndoEntry | null;
  readonly stack: readonly UndoEntry[];
} {
  if (stack.length === 0) return { entry: null, stack };
  return { entry: stack[stack.length - 1] ?? null, stack: stack.slice(0, -1) };
}

function samePlace(left: MoveSnapshot, right: MoveSnapshot): boolean {
  return left.spaceId === right.spaceId
    && Date.parse(left.startsAt) === Date.parse(right.startsAt)
    && Date.parse(left.endsAt) === Date.parse(right.endsAt);
}

/**
 * The stack once a booking has been saved from the drawer on this page. If it
 * no longer stands where this board's last move of it left it, every Undo of
 * its moves is outdated by the person's own change and goes, so Undo never
 * meets that change as one made elsewhere; otherwise they all stay.
 */
export function afterSavedInDrawer(
  stack: readonly UndoEntry[],
  saved: MoveSnapshot & { readonly id: string },
): readonly UndoEntry[] {
  const last = [...stack].reverse().find((entry) => entry.bookingId === saved.id);
  if (last === undefined || samePlace(last.after, saved)) return stack;
  return stack.filter((entry) => entry.bookingId !== saved.id);
}
