// ---------------------------------------------------------------------------
// A form that was open while someone else saved.
//
// A form sends only the fields a person changed, and with each the value it
// was showing (`expected`). Under the row's lock, a field that now holds
// neither the value shown nor the value sent was changed by someone else in
// between: the save is refused whole and the form shows both, rather than one
// person's correction taking the place of another's without a word.
//
// A field that already holds the value sent is no conflict: that is how a
// save looks when its answer was lost and the person presses Save again.
// ---------------------------------------------------------------------------

/** One field of a save: what the form showed, what it sends, what is stored. */
export interface ShownValue {
  readonly field: string;
  /** False when the form did not say what it was showing (an older page). */
  readonly told: boolean;
  readonly storedAsShown: boolean;
  readonly storedAsSent: boolean;
}

/** The fields someone else changed after the form showed them. */
export function changedSinceShown(values: readonly ShownValue[]): readonly string[] {
  return values.filter((value) => value.told && !value.storedAsShown && !value.storedAsSent).map((value) => value.field);
}
