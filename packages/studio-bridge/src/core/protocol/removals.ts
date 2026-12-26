import { PLAN_ERASED_WORD, type PlanListedText } from "@omnitwin/types/plan-texts";
import type { BridgeRecordV1, ComposeResult, PlanBase, TextEdit, VersionAside, WordInDoubt } from "../records/types.js";
import { copyDigest, settled, type Fate } from "./judge.js";
import { withOwnNotes } from "./loaded.js";

// ---------------------------------------------------------------------------
// Words taken out of a plan for privacy stay out (contract 4.6).
//
// Two things take words out: the pass that removes a plan's notes on their
// day, all at once, and an erasure, which puts "Erased" where one person's
// name or address stood. Both leave the revision as it was. A device that
// still holds the old words goes through its copy, and through each version it
// has set aside, before anything else is judged or sent.
//
// What cannot be told from a colleague's change is in doubt: it stays, it is not
// sent, and the person is asked. One thing reads the same and is not: a name a
// colleague wrote over another, erased since. The older name goes too then.
// ---------------------------------------------------------------------------

export interface Removal {
  /** The server's texts and count, as a load gave them. */
  readonly server: PlanBase;
  /** The count at which the note pass last ran. Null where nobody says whether it was notes or a name that went since: then both are gone through. */
  readonly notesRemovedAt: number | null;
}

/** Whether the note pass has run since. A copy read before removals were counted may be older than any pass. */
const notesWent = (since: number, { notesRemovedAt }: Removal): boolean => notesRemovedAt === null || notesRemovedAt > since || since === 0;

export interface Cleaned { readonly edits: readonly TextEdit[]; readonly doubts: readonly WordInDoubt[] }

const WORD = /[\p{L}\p{N}]+/gu;
const words = (text: string): readonly string[] => (text.toLowerCase().match(WORD) ?? []);
const at = (text: Pick<PlanListedText, "id" | "field">): string => `${text.id} ${text.field}`;

/** An erasure takes a full name, of two words or more, an email address, or a phone number somebody is filed under in place of a name, and nothing else. */
export function canHoldAName(text: string): boolean {
  return text.includes("@") || words(text).length >= 2 || text.replace(/\D/gu, "").length >= 6;
}

/** The words the server's text has "Erased" in place of, or null when it is not the old text with some of them gone. */
export function erasedFrom(old: string, now: string): readonly string[] | null {
  if (old === now || !now.includes(PLAN_ERASED_WORD)) return null;
  const pattern = now.split(PLAN_ERASED_WORD).map((part) => part.replace(/[\\^$.*+?()[\]{}|]/gu, "\\$&")).join("(.+?)");
  const gone = new RegExp(`^${pattern}$`, "su").exec(old)?.slice(1).filter((phrase) => phrase !== PLAN_ERASED_WORD);
  return gone !== undefined && gone.length > 0 && gone.every(canHoldAName) ? gone : null;
}

/** What stands before a whole word, and before a whole address: "smith@…" is also the end of "anna.smith@…", which is somebody else's. */
const BEFORE_A_NAME = "(?<![\\p{L}\\p{N}])";
const BEFORE_AN_ADDRESS = "(?<![\\p{L}\\p{N}][._%+'-]{0,63})";

/** The text with each name taken out as an erasure takes it: a whole name as it is written, an address in any case. */
function without(text: string, phrases: ReadonlySet<string>): string {
  return [...phrases].reduce((rest, phrase) => {
    const name = phrase.replace(/[\\^$.*+?()[\]{}|]/gu, "\\$&");
    const [before, flags] = phrase.includes("@") ? [BEFORE_AN_ADDRESS, "giu"] : [BEFORE_A_NAME, "gu"];
    return rest.replace(new RegExp(`${before}${name}(?![\\p{L}\\p{N}])`, flags), PLAN_ERASED_WORD);
  }, text);
}

/** What goes from some texts on the device, and what is in doubt. `old` are the texts that were on the server, `unsure` those of a save the server cannot speak for. */
export function wordsToGo(
  device: readonly PlanListedText[], old: readonly PlanListedText[], unsure: readonly PlanListedText[], since: number, removal: Removal,
): Cleaned {
  const { server } = removal;
  const passed = notesWent(since, removal);
  // If the pass was the only thing that ran, no name was erased, and no text but the notes is looked at.
  const erasable = !(removal.notesRemovedAt !== null && passed && since >= 1 && server.removals === since + 1);
  const servers = new Map(server.texts.map((text) => [at(text), text.text]));
  const held = new Set(server.texts.map((text) => text.text));
  const before = new Map(old.map((text) => [at(text), text.text]));

  const gone = new Set<string>();
  const doubtful = new Set<string>();
  const phrases = new Set<string>();
  for (const text of old) {
    if (passed && text.field === "notes") {
      gone.add(text.text);
      continue;
    }
    if (!erasable) continue;
    const taken = erasedFrom(text.text, servers.get(at(text)) ?? "");
    if (taken !== null) for (const phrase of taken) phrases.add(phrase);
    else if (canHoldAName(text.text) && !held.has(text.text)) doubtful.add(text.text);
  }
  for (const text of unsure) if (!held.has(text.text) && ((passed && text.field === "notes") || (erasable && canHoldAName(text.text)))) doubtful.add(text.text);
  const lost = new Set([...gone, ...doubtful].flatMap(words));

  const edits: TextEdit[] = [];
  const doubts: WordInDoubt[] = [];
  for (const { id, field, text } of device) {
    if (field === "notes" && gone.has(text)) {
      const instead = servers.get(at({ id, field })) ?? null;
      // What the plan holds now stands there already.
      if (instead !== text) edits.push({ id, field, text: instead });
      continue;
    }
    const reworded = without(text, phrases);
    if (reworded !== text) edits.push({ id, field, text: reworded });
    // Changed by the person since, over a text that went or may have gone: it may still say what was taken out.
    const own = before.get(at({ id, field })) !== text && !held.has(text) && words(reworded).some((word) => lost.has(word) && word !== PLAN_ERASED_WORD.toLowerCase());
    // Its place there reads as this very text with a name gone. Either it stood there, in a save that a full device kept no note of, or a colleague's did.
    const now = servers.get(at({ id, field })) ?? "";
    const stood = erasable && before.get(at({ id, field })) !== now && !held.has(text) && reworded !== now && erasedFrom(text, now) !== null;
    if (doubtful.has(text) || own || stood) doubts.push({ id, field, text: reworded, instead: servers.get(at({ id, field })) ?? null });
  }
  return { edits, doubts };
}

/** Whether a removal is all that lies between a version's texts and the server's at the same revision: a note went, or a name in a text did, and nobody has written another one. */
function onlyWent(old: readonly PlanListedText[], since: number, removal: Removal): boolean {
  const { server } = removal;
  const before = new Map(old.map((text) => [at(text), text.text]));
  const now = new Set(server.texts.map(at));
  // A reader by link is given no notes: the ones here are their own.
  const notesGo = notesWent(since, removal) || server.withheld.includes("notes");
  return server.texts.every((text) => { const was = before.get(at(text)); return was !== undefined && (was === text.text || erasedFrom(was, text.text) !== null); })
    && old.every((text) => now.has(at(text)) || (notesGo && text.field === "notes"));
}

/** The working copy's record once its words are gone: it is as clean, or as unsent, as it was before. */
export function recordAfterRemoval(record: BridgeRecordV1, before: ComposeResult, after: ComposeResult, fate: Fate, removal: Removal, doubts: readonly WordInDoubt[]): BridgeRecordV1 {
  const { server } = removal;
  // From the landed save when there is one: the copy descends from that, not from the base before it.
  const { base, dropped, ...now } = settled({ ...record, base: record.base === null ? null : { ...record.base, removals: server.removals } }, server, fate);
  // What they are asked about now is their own once they have answered, and is not asked about again.
  const [places, copy] = [new Set(doubts.map(at)), before.kind === "fault" ? [] : [...before.texts, ...before.keptNotes]];
  const asked = new Set(copy.filter((text) => places.has(at(text))).map((text) => text.text));
  const rest = { ...now, dropped: { ...dropped, texts: dropped.texts.filter((text) => !asked.has(text.text)) } };
  if (base === null) return { ...rest, base, inDoubt: doubts };
  // The old texts were on the server and are gone from it: from here on only what the device still holds of them is looked for.
  const texts = withEdits(base.texts, wordsToGo(base.texts, base.texts, [], record.base?.removals ?? 0, removal).edits);
  const clean = copyDigest(before) === base.digest;
  const kept = clean ? copyDigest(after) : base.digest;
  // The copy was made from what stands there, less what went.
  if (base.revision === server.revision && base.layout === server.layout && onlyWent(base.texts, record.base?.removals ?? 0, removal)) {
    // Asked whether to keep work that was made from it (nobody's, that they have opened), they are asked the same still: nobody has changed the plan.
    const choice = rest.choice === null ? null : { revision: server.revision, digest: server.digest };
    return { ...rest, choice, base: withOwnNotes({ ...server, ownLastSave: base.ownLastSave }, texts), inDoubt: doubts };
  }
  // The plan has gone on or, at the same revision, the older planner has written over this version in place. The record goes on describing the version the copy was made from, however often words go: a clean copy gives way, and one with unsent work is asked about.
  return { ...rest, base: { ...base, digest: kept ?? base.digest, texts }, inDoubt: doubts };
}

/** Some texts with their edits made. */
export function withEdits(texts: readonly PlanListedText[], edits: readonly TextEdit[]): readonly PlanListedText[] {
  const changed = new Map(edits.map((edit) => [at(edit), edit.text]));
  return texts.flatMap((text) => {
    const now = changed.get(at(text));
    if (now === undefined) return [text];
    return now === null || now === "" ? [] : [{ ...text, text: now }];
  });
}

/**
 * What is in doubt, with every other place that has the very words. A piece copied before the person has answered takes its
 * words with it, and the piece they were copied from may be gone: their one answer is for all of them.
 */
function wherever(inDoubt: readonly WordInDoubt[], texts: readonly PlanListedText[]): readonly WordInDoubt[] {
  if (inDoubt.length === 0) return inDoubt;
  const [places, said] = [new Set(inDoubt.map(at)), new Set(inDoubt.map(({ text }) => text))];
  return [...inDoubt, ...texts.filter((text) => said.has(text.text) && !places.has(at(text))).map(({ id, field, text }) => ({ id, field, text, instead: null }))];
}

/** Words the person has not been able to answer for yet are in doubt still, whatever goes now: only their answer ends that. As they read now: what goes from the copy is not left in its record. */
function doubtsStand(cleaned: Cleaned, earlier: readonly WordInDoubt[], device: readonly PlanListedText[], server: PlanBase): Cleaned {
  const asked = new Set(cleaned.doubts.map(at));
  const there = new Map(withEdits(device, cleaned.edits).map((text) => [at(text), text.text]));
  const instead = new Map(server.texts.map((text) => [at(text), text.text]));
  const still = wherever(earlier, device).flatMap((word) => {
    const text = there.get(at(word));
    return text === undefined || asked.has(at(word)) ? [] : [{ ...word, text, instead: instead.get(at(word)) ?? null }];
  });
  return { ...cleaned, doubts: [...cleaned.doubts, ...still] };
}

/** The record of a copy as a look found it, with its words in doubt wherever they stand by now. */
export const withCopiesInDoubt = (record: BridgeRecordV1, copy: ComposeResult | null): BridgeRecordV1 =>
  copy === null || copy.kind === "fault" ? record : { ...record, inDoubt: wherever(record.inDoubt, [...copy.texts, ...copy.keptNotes]) };

/** What goes from the working copy, which descends from its base and from the save of its that landed. */
export function removalFromCopy(record: BridgeRecordV1, copy: ComposeResult, fate: Fate, removal: Removal): Cleaned {
  const device = copy.kind === "fault" ? [] : [...copy.texts, ...copy.keptNotes];
  const landed = fate.kind === "landed" ? fate.save.texts : [];
  const unsure = [...(fate.kind === "cannot-say" ? record.unanswered.flatMap((save) => save.texts) : []), ...record.dropped.texts];
  return doubtsStand(wordsToGo(device, [...(record.base?.texts ?? []), ...landed], unsure, record.base?.removals ?? 0, removal), record.inDoubt, device, removal.server);
}

/** The same for a version set aside, each by its own record. What became of a save it left unanswered nobody can say now. */
export function removalFromAside(version: VersionAside, removal: Removal): { readonly edits: readonly TextEdit[]; readonly record: BridgeRecordV1 } | null {
  const { record, texts } = version;
  const since = record.base?.removals ?? 0;
  if (record.base !== null && since === removal.server.removals) return null;
  const unsure = [...record.unanswered.flatMap((save) => save.texts), ...record.dropped.texts];
  const { edits, doubts } = doubtsStand(wordsToGo(texts, record.base?.texts ?? texts, unsure, since, removal), record.inDoubt, texts, removal.server);
  const base = record.base === null ? null : {
    ...record.base, removals: removal.server.removals,
    texts: withEdits(record.base.texts, wordsToGo(record.base.texts, record.base.texts, [], since, removal).edits),
  };
  return { edits, record: { ...record, base, inDoubt: doubts } };
}
