// ---------------------------------------------------------------------------
// A form open on a record that somebody else may change too.
//
// When the record is read again, or a save is refused because it changed,
// each field stands in one of three ways. A box nobody touched takes what is
// stored now. A box whose stored value has not moved, or has come to what was
// typed, stays as typed. A box typed in, over a value that has changed under
// it, is the person's to settle: both are shown in full and nothing is saved
// until they choose (SavedOrYours).
// ---------------------------------------------------------------------------

/** Whether two states of the record say the same in one field. */
export type SameField<T> = (field: keyof T, one: T, other: T) => boolean;

export interface FieldStanding<K> {
  /** Untouched here and changed there: these take what is stored now. */
  readonly take: readonly K[];
  /** Typed here and changed there: the person chooses. */
  readonly ask: readonly K[];
}

export function fieldStanding<T, K extends keyof T>(
  fields: readonly K[],
  same: SameField<T>,
  { shown, now, typed }: { readonly shown: T; readonly now: T; readonly typed: T },
): FieldStanding<K> {
  const moved = fields.filter((field) => !same(field, now, shown));
  return {
    take: moved.filter((field) => same(field, typed, shown)),
    ask: moved.filter((field) => !same(field, typed, shown) && !same(field, typed, now)),
  };
}
