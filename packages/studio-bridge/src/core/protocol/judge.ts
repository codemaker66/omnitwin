import type { PreviousSaveLanded } from "@omnitwin/types/plan-save";
import type { PlanListedText } from "@omnitwin/types/plan-texts";
import type { BridgeRecordV1, ComposeResult, PlanBase, UnansweredSave } from "../records/types.js";
import { notAskedAfter } from "../records/own-record.js";
import { asCopyWasRead, asGivenNow, newRecord, notesGoneFrom, withOwnNotes } from "./loaded.js";
import { canNameSomebody } from "./people.js";
import type { Loaded } from "./state.js";

// ---------------------------------------------------------------------------
// A copy on the device beside the server's version (contract 3.8 and 4.4).
//
// The rows of 3.8, as functions that change nothing and ask nothing. They go
// by digests, revisions and the saves nobody has answered, and never by a
// clock. A copy holds unsent work when a save of it is unanswered, or when the
// document it makes is not the one the bridge recorded for its base: whether
// somebody pressed anything is not asked.
// ---------------------------------------------------------------------------

/** What is known of the saves nobody has answered. At most one can have landed: they all named one revision. */
export type Fate =
  | { readonly kind: "nothing-owed" }
  | { readonly kind: "landed"; readonly save: UnansweredSave; readonly revision: number }
  /** None landed, and none can any more. */
  | { readonly kind: "none" }
  /** The server cannot say: nothing is taken from the person's copy on a guess. */
  | { readonly kind: "cannot-say" }
  /** Nobody has been asked. */
  | { readonly kind: "open" };

export type Verdict =
  /** Nothing of this plan is on the device: the server's version is placed. */
  | { readonly kind: "place" }
  /** The copy is the server's version. */
  | { readonly kind: "same" }
  /** Nothing unsent, and the server has another version. `notesOnly`: the same one, with notes or an event that this reader is shown and the copy was read without. */
  | { readonly kind: "bring-in"; readonly ownLastSave: boolean; readonly notesOnly: boolean }
  | { readonly kind: "send" }
  /** Sent against the revision the unanswered saves named, with their ids, even when it equals its base: accepted, it settles them; refused, the answer says which landed. */
  | { readonly kind: "settle" }
  /** The person chooses. */
  | { readonly kind: "choose" }
  /** Words were taken out since the copy was read. An unanswered save is asked after first, because which old words there are depends on it. */
  | { readonly kind: "ask-after" }
  /** 4.6 comes first, then this again. */
  | { readonly kind: "removed"; readonly fate: Fate };


/** The document the device's records make, by its digest. A copy that makes none is not the same as any version. */
export function copyDigest(copy: ComposeResult | null): string | null {
  return copy?.kind === "document" ? copy.digest : null;
}

/** What became of the unanswered saves, from what the server has said so far. */
function fateOf(record: BridgeRecordV1, server: PlanBase, landed: PreviousSaveLanded | null, lacksNote: boolean): Fate {
  const [first] = record.unanswered;
  if (first === undefined) return record.dropped.any ? { kind: "cannot-say" } : { kind: "nothing-owed" };
  // No digest says that a note is gone: a save that had it and what a colleague made of it since read the same. Then the platform is asked.
  const standing = lacksNote ? undefined : record.unanswered.find((save) => save.digest === server.digest && server.revision > save.expectedRevision);
  if (standing !== undefined) return { kind: "landed", save: standing, revision: server.revision };
  if (landed?.state === "landed") {
    const save = record.unanswered.find((sent) => sent.saveId === landed.saveId);
    if (save !== undefined) return { kind: "landed", save, revision: landed.revision };
  }
  if (landed !== null) return landed.state === "none" && !record.dropped.any ? { kind: "none" } : { kind: "cannot-say" };
  return { kind: "open" };
}

/** The base, when a save of this device's is what the copy descends from. */
function baseFrom(record: BridgeRecordV1, server: PlanBase, save: UnansweredSave, revision: number): PlanBase {
  const known = [...save.texts, ...(record.base?.texts ?? [])];
  if (revision === server.revision || record.base === null) return withOwnNotes({ ...server, ownLastSave: true }, known);
  // `layout` stays as it was: it is compared at the server's own revision only, and the plan is past this one.
  return withOwnNotes({ ...record.base, revision, digest: save.digest, texts: save.texts, ownLastSave: true }, known);
}

/** The plan that they had opened, of nobody's, is the platform's now: what else of that work stands with nobody is offered to them. */
export function keptFromNobody({ fromNobody }: Pick<BridgeRecordV1, "fromNobody">): BridgeRecordV1["fromNobody"] {
  return fromNobody?.later === true ? { ...fromNobody, rest: null, later: false } : fromNobody;
}

/** The most of those texts that a record keeps, the newest of them. */
const MOST_ONCE_THERE = 1_000;

/**
 * What the plan had before a save of this device's own took its place, with what it may have had before that. An undo can
 * bring it back here; and if words have gone from the plan since, nothing in the base says that these were once there.
 * `more`: what else was there, and is not in this base.
 */
export function onceThere(record: Pick<BridgeRecordV1, "base" | "unanswered" | "dropped">, base: PlanBase | null, more: readonly PlanListedText[] = record.base?.texts ?? []): BridgeRecordV1["dropped"] {
  const { any, texts } = notAskedAfter({ ...record, base, dropped: { any: false, texts: [...record.dropped.texts, ...more] } });
  return { any, texts: texts.filter(({ field, text }) => field === "notes" || canNameSomebody(text)).slice(-MOST_ONCE_THERE) };
}

/**
 * The record once the plan was read as it is now, while the copy goes on from an older version. Somebody whom a colleague
 * has written there since may go from it before this work is saved, and then nothing else here says that the plan named
 * them. What was known before is the last to be let go.
 */
export function knowingWhoIsThere<R extends Pick<BridgeRecordV1, "base" | "dropped">>(record: R, plan: readonly PlanListedText[]): R {
  const { any, texts } = record.dropped;
  return { ...record, dropped: { any, texts: onceThere({ base: null, unanswered: [], dropped: { any, texts: plan } }, record.base, texts).texts } };
}

/** The record with its unanswered saves settled. */
export function settled(record: BridgeRecordV1, server: PlanBase, fate: Fate): BridgeRecordV1 {
  const answered = { ...record, unanswered: [], dropped: { any: false, texts: record.dropped.texts } };
  if (fate.kind === "landed") {
    const base = baseFrom(record, server, fate.save, fate.revision);
    return { ...answered, base, dropped: onceThere(answered, base), ...(fate.save.chosen ? { choice: null, personDecides: false, fromNobody: keptFromNobody(record) } : {}) };
  }
  return fate.kind === "cannot-say" ? { ...answered, dropped: notAskedAfter(record), personDecides: record.personDecides === "opened" ? "opened" : true } : answered;
}

/**
 * The rows of 3.8. `record` in the answer is the bridge's own as it now stands: what a judging settles by itself (a
 * save that landed, one that did not, a version that is there already) is settled in it, and the rest is the verdict.
 */
export function judge(copy: ComposeResult | null, kept: BridgeRecordV1 | null, read: Loaded, landed: PreviousSaveLanded | null): { readonly verdict: Verdict; readonly record: BridgeRecordV1 } {
  const { about } = read;
  if (copy === null) return { verdict: { kind: "place" }, record: newRecord(about, read.base) };
  const server = asCopyWasRead(read, kept?.base ?? null, copy.kind === "fault" ? "none" : copy.event);
  const digest = copyDigest(copy);
  // A record that cannot be read is not an empty device: the copy beside it is somebody's work.
  let record: BridgeRecordV1 = { ...(kept ?? newRecord(about, null)), about };

  // A note of theirs that is not there any more is in neither digest. Taken for the same version, the copy would put it back by itself.
  const lacksNote = copy.kind === "document" && notesGoneFrom(server, copy).length > 0;
  const fate = fateOf(record, server, landed, lacksNote);
  const [first] = record.unanswered;
  if (record.base !== null && record.base.removals !== server.removals) {
    // They have taken back what they were asked about, and there is nothing left to choose.
    if (record.personDecides === false && digest === record.base.digest) record = { ...record, choice: null };
    // While the plan is at the revision a save named, that save has not landed. With the count moved, it no longer can.
    if (fate.kind !== "open") return { verdict: { kind: "removed", fate }, record };
    return { verdict: first?.expectedRevision === server.revision ? { kind: "removed", fate: { kind: "none" } } : { kind: "ask-after" }, record };
  }
  if (fate.kind === "open") {
    // "Keep mine" that nobody answered has chosen nothing: they are asked again.
    const asked = first?.expectedRevision === server.revision && record.unanswered.some((save) => save.chosen) && digest !== server.digest;
    return { verdict: { kind: asked ? "choose" : "settle" }, record: asked ? { ...record, choice: { revision: server.revision, digest: server.digest } } : record };
  }
  if (fate.kind !== "nothing-owed") record = settled(record, server, fate);

  if (record.base !== null && digest !== record.base.digest) record = { ...record, base: asGivenNow(record.base, server) };
  const { base } = record;
  const itself = withOwnNotes({ ...server, ownLastSave: base !== null && base.ownLastSave && base.digest === server.digest }, base?.texts ?? []);
  const adopted: BridgeRecordV1 = {
    ...record, base: itself, dropped: onceThere({ ...record, unanswered: [] }, itself), choice: null, personDecides: false, inDoubt: [], fromNobody: keptFromNobody(record),
  };
  // The digest beside the revision: a piece written with no new revision is seen here (row 74).
  const stands = base !== null && base.revision === server.revision && base.digest === server.digest;
  const same: Verdict = server === read.base ? { kind: "same" } : { kind: "bring-in", ownLastSave: false, notesOnly: true };
  if (stands && digest === base.digest && !lacksNote) return { verdict: same, record: adopted };
  if (base !== null && digest === base.digest && record.personDecides === false) return { verdict: { kind: "bring-in", ownLastSave: base.ownLastSave, notesOnly: false }, record: { ...record, choice: null } };
  // The server holds the same document already: its revision is taken, with its own held pieces.
  if (digest === server.digest && !lacksNote) return { verdict: same, record: adopted };
  if (stands && record.personDecides !== "opened") return { verdict: { kind: "send" }, record: { ...record, base: adopted.base, choice: null } };
  return { verdict: { kind: "choose" }, record: { ...record, choice: { revision: server.revision, digest: server.digest } } };
}
