import { beside, storageOver, withGlobals } from "./beside.js";

// ---------------------------------------------------------------------------
// Studio's own code, run where it stands and never copied: its reader of a
// room, its reader of the groups that move as one, and what it writes itself.
// ---------------------------------------------------------------------------

export interface DrawnPiece { readonly id: string; readonly slug: string; readonly seats: readonly DrawnPiece[]; readonly stacked?: readonly unknown[] }
interface PlanLink {
  readonly hallKey: string;
  readonly catalogue: Readonly<Record<string, { readonly slug: string; readonly id: string }>>;
  decode(snapshot: unknown): readonly DrawnPiece[] | null;
  seedHall(): unknown;
  snapshotFrom(specs: readonly Readonly<Record<string, unknown>>[], rev?: number): unknown;
}
interface PieceGroups {
  load(layout: readonly { readonly id: string }[], live: boolean): boolean;
  change(indices: readonly number[], join: boolean): boolean;
}

export const link = await beside<PlanLink>("studio/plan-link.js");
const { pieceGroups } = await beside<{ readonly pieceGroups: () => PieceGroups }>("studio/pieceGroups.js");

const GROUPS_KEY = `${link.hallKey}/piece-groups`;

/** Studio's own reader over the text of a room; a text it cannot parse it does not read either. */
export function studioReads(room: string): readonly DrawnPiece[] | null {
  try {
    return link.decode(JSON.parse(room));
  } catch {
    return null;
  }
}

/** Whether Studio takes the text as the record of the pieces that move as one, beside a room it can read. */
export function studioTakesGroups(room: string, groups: string | null): boolean {
  const kept = new Map([[link.hallKey, room], ...(groups === null ? [] : [[GROUPS_KEY, groups] as const])]);
  return withGlobals({ localStorage: storageOver(kept) }, () => pieceGroups().load(studioReads(room) ?? [], true));
}

/** The record Studio itself writes when these pieces are grouped, or their group is undone. */
export function studioGroups(room: string, groups: string | null, indices: readonly number[], join: boolean): string | null {
  const kept = new Map([[link.hallKey, room], ...(groups === null ? [] : [[GROUPS_KEY, groups] as const])]);
  return withGlobals({ localStorage: storageOver(kept) }, () => {
    const made = pieceGroups();
    made.load(studioReads(room) ?? [], true);
    made.change(indices, join);
    return kept.get(GROUPS_KEY) ?? null;
  });
}

/** An id of a kind of furniture, by Studio's own list of it. */
export function kind(slug: string): string {
  const known = link.catalogue[slug];
  if (known === undefined) throw new Error(`Studio has no ${slug}`);
  return known.id;
}
