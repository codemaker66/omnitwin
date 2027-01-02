import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";

// ---------------------------------------------------------------------------
// The allow list: every field that goes from a document into Studio's room and
// from Studio's room into a document (contract 4.1, I5). It is written out and
// not read off the shared schema, so that a field the schema gains leaves no
// device until somebody has said here that it may. Until then it is a type
// error, in both directions, and a case holds the list to the schema besides.
// ---------------------------------------------------------------------------

export type SentPiece = PlanSentDocumentV1["room"]["pieces"][number];
export type SentMember = NonNullable<SentPiece["stacked"]>[number];
type SentSet = NonNullable<PlanSentDocumentV1["room"]["tableSets"]>[number];
/** One line for each field, no more and no fewer. */
export type Named<Record> = { readonly [Field in keyof Required<Record>]: true };

/** In the order Studio writes them. */
export const MEMBER_FIELDS: Named<SentMember> = {
  id: true, assetDefinitionId: true,
  positionX: true, positionY: true, positionZ: true, rotationX: true, rotationY: true, rotationZ: true, scale: true,
  sortOrder: true, groupId: true, clothed: true, clothStyle: true, tableSetting: true, chairStyle: true, centerpiece: true,
  notes: true, label: true,
};
/** A stack holds complete pieces, and no stack of their own. */
export const PIECE_FIELDS: Named<SentPiece> = { ...MEMBER_FIELDS, stacked: true };
export const SET_FIELDS: Named<SentSet> = { groupId: true, ids: true };

/** The named fields a record has, each by itself, and nothing else of it. One that is absent stays absent. */
export function fieldsOf(record: object, named: Readonly<Record<string, boolean>>): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.keys(named).flatMap((field): [string, unknown][] => {
    const value: unknown = Object.hasOwn(record, field) ? Reflect.get(record, field) : undefined;
    return value === undefined ? [] : [[field, value]];
  }));
}
