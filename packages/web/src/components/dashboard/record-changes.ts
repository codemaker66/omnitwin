// ---------------------------------------------------------------------------
// What a person has changed on a record and not saved, kept apart from the
// record itself. The record can then be read again underneath, with a
// colleague's newer values in every field the person left alone, while what
// they typed stays. Each change remembers what the record said when it was
// first made, so a field that both have changed can be told from one that
// only the person has.
// ---------------------------------------------------------------------------

export interface Change<Fields> {
  readonly field: keyof Fields;
  /** What the record said when the person first changed it. */
  readonly was: Fields[keyof Fields];
  readonly now: Fields[keyof Fields];
}
export type Changes<Fields> = readonly Change<Fields>[];

/** Values a form holds: words, numbers, and lists of them. */
function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function fieldsOf<Fields extends object>(part: Partial<Fields>): readonly (keyof Fields)[] {
  return Object.keys(part) as (keyof Fields)[];
}

/** The changes that still differ from the record as it stands. */
export function unsavedChanges<Fields extends object>(record: Fields, changes: Changes<Fields>): Changes<Fields> {
  return changes.filter(({ field, now }) => !same(now, record[field]));
}

/** The record with the person's changes on top: what their form shows. */
export function withChanges<Fields extends object>(record: Fields, changes: Changes<Fields>): Fields {
  return changes.reduce<Fields>((made, { field, now }) => ({ ...made, [field]: now }), record);
}

/** The changes once `patch` has been typed over what the form shows. A field
 *  put back to what is recorded is no longer a change. */
export function changeRecord<Fields extends object>(record: Fields, changes: Changes<Fields>, patch: Partial<Fields>): Changes<Fields> {
  const typed = fieldsOf(patch);
  const next = { ...withChanges(record, changes), ...patch };
  const made = [
    ...changes.map(({ field, was }) => ({ field, was, now: next[field] })),
    ...typed.filter((field) => !changes.some((change) => change.field === field)).map((field) => ({ field, was: record[field], now: next[field] })),
  ];
  return unsavedChanges(record, made);
}

/** The person's changes to fields that somebody else has changed since. */
export function changedByBoth<Fields extends object>(record: Fields, changes: Changes<Fields>): Changes<Fields> {
  return unsavedChanges(record, changes).filter(({ field, was }) => !same(was, record[field]));
}
