import { StoredPlanDocumentV1Schema } from "@omnitwin/types/plan-document";
import { planStoredContentDigest } from "@omnitwin/types/plan-held";
import { rewritePlanRowTexts, rewriteStoredTexts } from "@omnitwin/types/plan-texts";
import { isRecord } from "../lib/guest-plan-notes.js";
import { withoutHalfTyped, type HalfTypedTexts } from "./people-erasure-half-typed.js";
import { deepWithoutNames, withoutNames } from "./people-erasure-text.js";

// ---------------------------------------------------------------------------
// An erased person's names out of a plan's own texts (T-993).
//
// A plan kept as one document holds its words twice: in the stored document
// (plan_documents) and on the rows of its pieces, which are written from it.
// An erasure rewords both, and they must still say the same afterwards: the
// check of plans compares them (plan-verify.ts), and the next save writes the
// rows from the document again.
//
// The word an erasure leaves can be longer than the name it stands for, so a
// text at the most its field holds can come out over it. Such a text is cut
// back to what its field holds, by one rule for the document and for the row:
// the shared one (rewriteStoredTexts and rewritePlanRowTexts).
//
// The planner's change history (action_log) holds the words of every piece that
// was placed, changed or removed, both ways: what the change did and what undoes
// it. Its pieces are the planner's own, so a label is `label` there and not
// `displayLabel`; each is held to its row's rule all the same, and a group's id
// goes on naming the group that the row names.
//
// A version of a plan that went to the venue holds the words a third time: the
// document as it was sent, frozen in the event sheet of that version (`plan`
// in the sheet's payload; docs/engineering/studio-bridge.md, section 6). It is
// reworded by the stored document's rule, not by the sheet's.
//
// Everything here is pure: people-erasure.ts reads the rows and writes them.
// ---------------------------------------------------------------------------

/** Their names taken out of one text; the text itself when it names nobody. */
const without = (names: readonly string[]) => (text: string): string => withoutNames(text, names) ?? text;

/**
 * A row's details without their names, in every text at any depth, by the rule
 * the stored document is held to; the same details when nothing changed. A
 * text that fitted its field before still fits it, and a group's id is still
 * one. A text over its field already is reworded and not cut: no document can
 * hold it, so the document keeps it as another service's word (`carried`),
 * which has no length, and the row must say the same. A note over its length
 * stays the held note it was.
 */
export function pieceDetailsWithoutNames<T>(details: T, names: readonly string[]): T {
  return rewritePlanRowTexts(details, without(names));
}

/** A piece as the change history holds it, whole or only what changed on it. */
function loggedPieceWithoutNames(piece: unknown, names: readonly string[]): unknown {
  const reworded = pieceDetailsWithoutNames(piece, names);
  if (reworded === piece || !isRecord(reworded) || !isRecord(piece)) return reworded;
  const label = piece["label"];
  if (typeof label !== "string" || reworded["label"] === label) return reworded;
  const onItsRow: { readonly displayLabel?: string } = pieceDetailsWithoutNames({ displayLabel: label }, names);
  // A label with nothing left of it is no label: none on the row, an empty one in the planner.
  return { ...reworded, label: onItsRow.displayLabel ?? "" };
}

/** The lists of a change, and where each of their entries holds a piece. */
const LOGGED_PIECES: ReadonlyMap<string, readonly string[]> = new Map([
  ["added", ["object"]], ["removed", ["object"]], ["updated", ["before", "after"]],
]);

/** The record with each value through `change`, or the same record when none changed. */
function mapped(record: Readonly<Record<string, unknown>>, change: (key: string, value: unknown) => unknown): unknown {
  const entries = Object.entries(record);
  const next = entries.map(([key, value]): [string, unknown] => [key, change(key, value)]);
  return next.some(([, value], index) => value !== entries[index]?.[1]) ? Object.fromEntries(next) : record;
}

/**
 * One side of a change in the planner's history (action_log payload or
 * inverse) without their names, the same value when it names them nowhere.
 * Each piece in it is held to the rule of its row; everything else loses the
 * names in every text at any depth. A text in which one of the names was left
 * half typed (`halfTyped`) loses that half first.
 */
export function loggedChangeWithoutNames(logged: unknown, names: readonly string[], halfTyped: HalfTypedTexts): unknown {
  const change = withoutHalfTyped(logged, halfTyped);
  if (!isRecord(change)) return deepWithoutNames(change, names);
  return mapped(change, (list, entries) => {
    const holds = LOGGED_PIECES.get(list);
    if (holds === undefined || !Array.isArray(entries)) return deepWithoutNames(entries, names);
    const before: readonly unknown[] = entries;
    const after = before.map((entry) => (isRecord(entry)
      ? mapped(entry, (key, value) => (holds.includes(key) ? loggedPieceWithoutNames(value, names) : deepWithoutNames(value, names)))
      : deepWithoutNames(entry, names)));
    return after.some((entry, index) => entry !== before[index]) ? after : before;
  });
}

/** What an erasure writes of a stored document. */
export interface RewordedPlanDocument {
  readonly document: unknown;
  /** The digest of the reworded document; null for one that cannot be read, which keeps the digest it has. */
  readonly contentDigest: string | null;
}

/**
 * A plan's stored document without their names, with its digest made again:
 * every text a person wrote on a piece or on what is stacked on it, and every
 * text at any depth of what the document keeps there for other services. The
 * result is still a stored document. Null when it names them nowhere.
 *
 * One that cannot be read as this version's document (a later version's, or
 * one damaged by hand) is reworded in every text at any depth, and no digest
 * is made for it: what cannot be read cannot be digested, and an erasure must
 * neither fail on it nor leave them named in it.
 */
export function planDocumentWithoutNames(document: unknown, names: readonly string[]): RewordedPlanDocument | null {
  const read = StoredPlanDocumentV1Schema.safeParse(document);
  if (!read.success) {
    const reworded = deepWithoutNames(document, names);
    return reworded === document ? null : { document: reworded, contentDigest: null };
  }
  const { stored, changed } = rewriteStoredTexts(read.data, without(names));
  return changed ? { document: stored, contentDigest: planStoredContentDigest(stored) } : null;
}

/**
 * A plan's saved revision, `reworded` being `payload` with their names out of
 * every text already. When it holds the plan's stored document (`document`,
 * beside the rows' `objects`), that document is reworded from the one it held
 * by the rule of the plan's own, so that one that could be read still can.
 */
export function planRevisionWithoutNames<T>(payload: T, reworded: T, names: readonly string[]): T {
  if (!isRecord(payload) || !isRecord(reworded)) return reworded;
  const held = planDocumentWithoutNames(payload["document"], names);
  return held === null ? reworded : { ...reworded, document: held.document };
}

/** What a saved revision says of its pieces, on their rows and in the stored document. */
const REVISION_PIECES: ReadonlySet<string> = new Set(["objects", "document"]);

/** A plan's saved revision without the halves of the texts that its history told (`halfTyped`), on its pieces alone: a half never says whose day-of contact it is. */
export function planRevisionWithoutHalfTyped<T>(payload: T, halfTyped: HalfTypedTexts): T {
  if (!isRecord(payload) || halfTyped.size === 0) return payload;
  return mapped(payload, (part, value) => (REVISION_PIECES.has(part) ? withoutHalfTyped(value, halfTyped) : value)) as T;
}

/** The parts of a frozen plan that are the venue's own: its name, its room's, and what it calls its furniture. */
const VENUES_OWN_PARTS: ReadonlySet<string> = new Set(["venue", "space", "catalogue"]);

/**
 * The plan frozen in a sheet version without their names; the same one when it names them nowhere.
 *
 * Its document is reworded by the stored document's own rule, so that one that could be read still can, and one that
 * could not is reworded in every text all the same. The venue's own parts stay as they were frozen: a room may be
 * called after somebody of the same name. Any other part, and a frozen plan of a shape this version does not know, is
 * reworded in every text at any depth, so that nothing unknown here can go on naming them. Its digest names the
 * version, not its words, so it stays when they change, as a sheet's source hash does.
 */
function frozenPlanWithoutNames(plan: unknown, names: readonly string[]): unknown {
  if (!isRecord(plan)) return deepWithoutNames(plan, names);
  const parts = Object.entries(plan);
  const reworded = parts.map(([part, value]): readonly [string, unknown] => {
    if (VENUES_OWN_PARTS.has(part)) return [part, value];
    if (part === "document") return [part, planDocumentWithoutNames(value, names)?.document ?? value];
    return [part, deepWithoutNames(value, names)];
  });
  return reworded.some(([, value], index) => value !== parts[index]?.[1]) ? Object.fromEntries(reworded) : plan;
}

/**
 * A sheet version's payload without their names; the same payload when no part of it changed.
 *
 * `rewordSheet` is given the payload less the plan frozen in it, and rewords that as it rewords any sheet. The frozen
 * plan is reworded apart from it, by frozenPlanWithoutNames above: the sheet's own schema does not know `plan`, so a
 * document whose label came out too long would pass there as one that can still be read.
 */
export function sheetPayloadWithoutNames(payload: unknown, rewordSheet: <T>(sheet: T) => T, names: readonly string[]): unknown {
  if (!isRecord(payload) || !Object.hasOwn(payload, "plan")) return rewordSheet(payload);
  const { plan: frozen, ...sheet } = payload;
  const reworded = rewordSheet(sheet);
  const plan = frozenPlanWithoutNames(frozen, names);
  return reworded === sheet && plan === frozen ? payload : { ...reworded, plan };
}
