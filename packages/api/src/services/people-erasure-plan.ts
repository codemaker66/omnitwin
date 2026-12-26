import { StoredPlanDocumentV1Schema } from "@omnitwin/types/plan-document";
import { planStoredContentDigest } from "@omnitwin/types/plan-held";
import { rewritePlanRowTexts, rewriteStoredTexts } from "@omnitwin/types/plan-texts";
import { isRecord } from "../lib/guest-plan-notes.js";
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

/** The rows a saved revision holds, `reworded` already: the details of each made again from what it held, by the rule of the plan's own rows. The same rows when nothing had changed. */
function heldRowsWithoutNames(rows: unknown, reworded: unknown, names: readonly string[]): unknown {
  if (rows === reworded || !Array.isArray(rows) || !Array.isArray(reworded)) return reworded;
  const before: readonly unknown[] = rows;
  return reworded.map((row: unknown, index): unknown => {
    const held = before[index];
    return isRecord(row) && isRecord(held) && Object.hasOwn(held, "metadata") ? { ...row, metadata: pieceDetailsWithoutNames(held["metadata"], names) } : row;
  });
}

/**
 * A plan's saved revision, `reworded` being `payload` with their names out of
 * every text already. When it holds the plan's stored document (`document`),
 * that document is reworded from the one it held by the rule of the plan's
 * own, so that one that could be read still can. So are the rows beside it
 * (`objects`) by the rule of the plan's own rows: the revision in which a
 * document plan took over from rows holds them whole, and is what the plan is
 * put back from by hand (docs/RUNBOOK.md).
 */
export function planRevisionWithoutNames<T>(payload: T, reworded: T, names: readonly string[]): T {
  if (!isRecord(payload) || !isRecord(reworded)) return reworded;
  const held = planDocumentWithoutNames(payload["document"], names);
  const rows = heldRowsWithoutNames(payload["objects"], reworded["objects"], names);
  if (held === null && rows === reworded["objects"]) return reworded;
  return { ...reworded, ...(rows === undefined ? {} : { objects: rows }), ...(held === null ? {} : { document: held.document }) };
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
