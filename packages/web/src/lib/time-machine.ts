import type { Action } from "@omnitwin/types";
import type { AuditLogEntry } from "../api/action-log.js";
import type { ActionContext } from "./action-log.js";
import { asJson } from "./action-log.js";
import { LAYOUT_RESTORE_INTENT } from "./action-log-intents.js";
import { ReplayDeltaSchema, applyDelta, replayActions, type ReplayObject } from "./action-log-replay.js";
import { changeHistoryRows } from "./change-history-model.js";

// ---------------------------------------------------------------------------
// time-machine — the payoff of the G4 Action log (03 §1).
//
// Deep undo, version restore and session replay are not three features. They
// are three questions asked of one engine, because the audit trail already
// holds every mutation AND its exact inverse in server order:
//
//   documentAtOrdinal  — "what did the room look like at this point?"
//   timelineMarkers    — "which points can I travel to?"
//   planRestore        — "put the room back to that point."
//
// The load-bearing decision: restoring never rewrites history. It APPENDS a
// single `layout.restore` Action whose delta moves the live document to the
// historical state and whose inverse brings it back. So the trail stays
// append-only, a restore is itself auditable, and a restore can be undone
// like any other gesture. Deep undo is then just travel to an older ordinal
// — unbounded by the 100-entry in-memory undo cap, because the trail, not
// the browser tab, is the truth.
//
// Pure: no store reads, no I/O. Ids and timestamps arrive via ActionContext.
// ---------------------------------------------------------------------------

const ACTOR_LABEL: Record<string, string> = {
  operator: "Operator",
  ai: "AI",
  system: "System",
};

export interface DocumentAtOrdinal {
  readonly objects: readonly ReplayObject[];
  /** The newest ordinal actually applied (server ordinals are sparse, so
   *  this can be lower than the ordinal asked for). 0 when nothing applied. */
  readonly appliedThrough: number;
  readonly issues: readonly string[];
}

/** Reconstruct the document as it stood immediately after `ordinal`.
 *  Inclusive of that ordinal; everything after it is ignored.
 *
 *  `base` is the document the trail started FROM — the objects a saved
 *  configuration was loaded with. It is not optional in spirit: a reopened
 *  configuration's trail contains only the gestures made since it loaded
 *  (loadConfiguration emits no Action for the loaded objects), so omitting
 *  the base reconstructs a room missing its pre-existing furniture. It
 *  defaults to empty only so a session that genuinely started from an empty
 *  room needs no ceremony. */
export function documentAtOrdinal(
  entries: readonly AuditLogEntry[],
  ordinal: number,
  base: readonly ReplayObject[] = [],
): DocumentAtOrdinal {
  // Filter, never sort — sorting would silently repair a broken trail and
  // hide exactly the order violation the replay gate exists to catch.
  const upTo = entries.filter((entry) => entry.ordinal <= ordinal);
  const result = replayActions(upTo, base);
  let appliedThrough = 0;
  for (const entry of upTo) {
    if (entry.ordinal > appliedThrough) appliedThrough = entry.ordinal;
  }
  return { objects: result.objects, appliedThrough, issues: result.issues };
}

export interface DerivedBase {
  /** The document the trail began from. */
  readonly base: readonly ReplayObject[];
  /** False when something in the trail could not be reversed, so the base
   *  is a best effort rather than a faithful reconstruction. */
  readonly exact: boolean;
  readonly reason?: string;
}

/** Recover the room the trail STARTED from, by walking it backwards.
 *
 *  Why this exists: `loadConfiguration` writes a saved layout's objects
 *  straight into the store and emits no Action for them, so a reopened
 *  configuration's trail contains only what happened since. Replaying that
 *  from an empty room loses every piece of pre-existing furniture.
 *
 *  The fix needs no server change, because the trail already carries an
 *  inverse for every mutation: apply those inverses newest-to-oldest to the
 *  LIVE document and you arrive at the document the trail began from. That
 *  base then anchors every forward reconstruction.
 *
 *  Honest limit: a fold summary (`log.*`) has no inverse, so nothing before
 *  it can be recovered — reported via `exact: false` rather than quietly
 *  producing a plausible-looking wrong room. */
export function deriveBaseFromLive(
  live: readonly ReplayObject[],
  entries: readonly AuditLogEntry[],
): DerivedBase {
  let objects: readonly ReplayObject[] = live.map((object) => ({ ...object }));
  let exact = true;
  let reason: string | undefined;
  const discarded: string[] = [];

  // Newest first: undoing the most recent change first is the only order in
  // which each recorded inverse describes the state it is applied to.
  const newestFirst = [...entries].sort((a, b) => b.ordinal - a.ordinal);

  for (const item of newestFirst) {
    if (item.intent.startsWith("log.")) {
      exact = false;
      reason = `the trail was summarized at change ${String(item.ordinal)}; nothing before that point can be recovered from it`;
      break;
    }
    // history.undo/redo records describe a navigation, not a document
    // delta — the gesture they moved through is itself in the trail, so
    // reversing them too would double-count.
    if (item.intent.startsWith("history.")) continue;
    if (item.inverse === null) {
      exact = false;
      reason = `change ${String(item.ordinal)} carries no inverse, so the room before it cannot be reconstructed`;
      break;
    }
    const inverse = ReplayDeltaSchema.safeParse(item.inverse);
    if (!inverse.success) continue; // another surface's record — no document effect
    objects = applyDelta(objects, inverse.data, item.ordinal, discarded);
  }

  return reason === undefined ? { base: objects, exact } : { base: objects, exact, reason };
}

export interface TimelineMarker {
  readonly ordinal: number;
  readonly title: string;
  /** Operator-reported clock, as recorded — never server-verified. */
  readonly when: string;
  readonly whenNote: string;
  readonly actorLabel: string;
  /** True when the gesture added or removed objects, false for adjustments.
   *  Lets the scrubber weight structural moments more heavily than nudges. */
  readonly structural: boolean;
}

function isStructural(entry: AuditLogEntry): boolean {
  return entry.intent === "object.place"
    || entry.intent === "object.remove"
    || entry.intent === "layout.restore";
}

/** The travellable points on the trail, newest first. Log-management records
 *  (fold summaries) are excluded — a summary is not a state you can visit. */
export function timelineMarkers(entries: readonly AuditLogEntry[]): readonly TimelineMarker[] {
  const meaningful = entries.filter((entry) => !entry.intent.startsWith("log."));
  const byOrdinal = new Map(meaningful.map((entry) => [entry.ordinal, entry]));
  // changeHistoryRows already owns the claim-safe titling and clock
  // formatting (and returns newest-first) — reuse it rather than restating
  // those rules, so the scrubber and the history panel can never disagree.
  return changeHistoryRows(meaningful).map((row) => {
    const entry = byOrdinal.get(row.ordinal);
    return {
      ordinal: row.ordinal,
      title: row.title,
      when: row.when,
      whenNote: row.whenNote,
      actorLabel: entry === undefined ? "Operator" : ACTOR_LABEL[entry.actor.kind] ?? entry.actor.kind,
      structural: entry !== undefined && isStructural(entry),
    };
  });
}

interface RestoreDelta {
  readonly label: string;
  readonly targetOrdinal: number;
  readonly added: readonly { readonly object: ReplayObject; readonly index: number }[];
  readonly removed: readonly { readonly object: ReplayObject; readonly index: number }[];
  readonly updated: readonly {
    readonly id: string;
    readonly before: Record<string, unknown>;
    readonly after: Record<string, unknown>;
  }[];
}

/** Field-level diff of two versions of the same object: only what changed. */
function changedFields(
  from: ReplayObject,
  to: ReplayObject,
): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(from), ...Object.keys(to)]);
  keys.delete("id");
  for (const key of keys) {
    if (JSON.stringify(from[key]) === JSON.stringify(to[key])) continue;
    before[key] = from[key];
    after[key] = to[key];
  }
  return Object.keys(after).length === 0 ? null : { before, after };
}

/** Plan the restore of `current` to the historical `target`.
 *  Returns null when they already match — no empty audit noise. */
export function planRestore(
  current: readonly ReplayObject[],
  target: readonly ReplayObject[],
  context: ActionContext,
  meta: { readonly targetOrdinal: number },
): Action | null {
  const currentById = new Map(current.map((object, index) => [object.id, { object, index }]));
  const targetById = new Map(target.map((object, index) => [object.id, { object, index }]));

  const removed = current
    .map((object, index) => ({ object, index }))
    .filter((placed) => !targetById.has(placed.object.id));
  const added = target
    .map((object, index) => ({ object, index }))
    .filter((placed) => !currentById.has(placed.object.id));

  const updated: RestoreDelta["updated"] = [...targetById.entries()].flatMap(([id, targetPlaced]) => {
    const currentPlaced = currentById.get(id);
    if (currentPlaced === undefined) return [];
    const diff = changedFields(currentPlaced.object, targetPlaced.object);
    return diff === null ? [] : [{ id, before: diff.before, after: diff.after }];
  });

  if (removed.length === 0 && added.length === 0 && updated.length === 0) return null;

  const label = `Restore to change ${String(meta.targetOrdinal)}`;
  const forward: RestoreDelta = { label, targetOrdinal: meta.targetOrdinal, added, removed, updated };
  // The inverse is the mirror: what the restore removed comes back, what it
  // added goes away, and every field patch is flipped.
  const backward: RestoreDelta = {
    label,
    targetOrdinal: meta.targetOrdinal,
    added: removed,
    removed: added,
    updated: updated.map((patch) => ({ id: patch.id, before: patch.after, after: patch.before })),
  };

  return {
    id: context.makeId(),
    actor: context.actor,
    intent: LAYOUT_RESTORE_INTENT,
    payload: asJson(forward),
    inverse: asJson(backward),
    provenance: { surface: context.surface, tool: "time-machine" },
    ts: context.now(),
  };
}
