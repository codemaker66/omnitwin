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
/** What of a text can be somebody's: each address or number in it, and any two words side by side. */
const parts = (text: string): readonly string[] => (text.toLowerCase().match(/[^\s,;:()<>]*@[^\s,;:()<>]*|[\p{L}\p{N}]+/gu) ?? [])
  .flatMap((word, index, all) => (/@|\d{6}/u.test(word) ? [word] : index === 0 ? [] : [`${all[index - 1] ?? ""} ${word}`]));
const sharesAPart = (text: string, other: string): boolean => { const of = new Set(parts(other)); return text === other || parts(text).some((part) => of.has(part)); };
/** A text says something of another while they have a word in common. */
const sharesAWord = (text: string, of: ReadonlySet<string>): boolean => words(text).some((word) => of.has(word) && word !== PLAN_ERASED_WORD.toLowerCase());
const at = (text: Pick<PlanListedText, "id" | "field">): string => `${text.id} ${text.field}`;

/** An erasure takes a full name, of two words or more, an email address, or a phone number somebody is filed under in place of a name, and nothing else. */
export function canHoldAName(text: string): boolean {
  return text.includes("@") || words(text).length >= 2 || text.replace(/\D/gu, "").length >= 6;
}

/** `names`: what was taken out. `perhaps`: the ones of four words or more, which may be two names that stood side by side. */
export interface Erased { readonly names: readonly string[]; readonly perhaps: readonly string[] }

const escaped = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|]/gu, "\\$&");

/**
 * What the server's text has "Erased" in place of, or null when it is not the old text with some of its words gone. An
 * erasure makes one "Erased" of what stood side by side: a name and an address, two names, or one that went before.
 */
export function erasedFrom(old: string, now: string): Erased | null {
  if (old === now || !now.includes(PLAN_ERASED_WORD)) return null;
  const phrases = new RegExp(`^${now.split(PLAN_ERASED_WORD).map(escaped).join("(.+?)")}$`, "su").exec(old)?.slice(1) ?? [];
  // No name has "&" for one of its words.
  const names = phrases.flatMap((phrase) => phrase.split(new RegExp(`([^\\s,&]+@[^\\s,&]+)|(?<![\\p{L}\\p{N}])${PLAN_ERASED_WORD}(?![\\p{L}\\p{N}])|\\s&\\s`, "u")) as readonly (string | undefined)[])
    .map((name) => name?.replace(/^[\s,&]+|[\s,&]+$/gu, "") ?? "").filter((name) => name !== "");
  return names.length > 0 && names.every(canHoldAName) ? { names, perhaps: names.filter((name) => /\p{L}/u.test(name) && name.split(/[\s,&]+/u).length > 3) } : null;
}

/** What stands before a whole word, and before a whole address: "smith@…" is also the end of "anna.smith@…", which is somebody else's. */
const BEFORE_A_NAME = "(?<![\\p{L}\\p{N}])";
const BEFORE_AN_ADDRESS = "(?<![\\p{L}\\p{N}][._%+'-]{0,63})";

/** The text with each name taken out as an erasure takes it: a whole name as it is written, however its words are spaced, the longest first; an address in any case. What stands side by side then is one. */
function without(text: string, names: ReadonlySet<string>): string {
  const rest = [...names].sort((one, other) => other.length - one.length).reduce((left, name) => {
    const [before, flags] = name.includes("@") ? [BEFORE_AN_ADDRESS, "giu"] : [BEFORE_A_NAME, "gu"];
    return left.replace(new RegExp(`${before}${escaped(name).replace(/\s+/gu, "\\s+")}(?![\\p{L}\\p{N}])`, flags), PLAN_ERASED_WORD);
  }, text);
  return rest === text ? text : rest.replace(new RegExp(`${PLAN_ERASED_WORD}(?:[\\s,&]+${PLAN_ERASED_WORD})+`, "gu"), PLAN_ERASED_WORD);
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
  const names = new Set<string>();
  const joined: string[] = [];
  for (const text of old) {
    if (passed && text.field === "notes") {
      gone.add(text.text);
      continue;
    }
    if (!erasable) continue;
    const taken = erasedFrom(text.text, servers.get(at(text)) ?? "");
    for (const name of taken?.names ?? []) names.add(name);
    joined.push(...taken?.perhaps ?? []);
    if (taken === null && canHoldAName(text.text) && !held.has(text.text)) doubtful.add(text.text);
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
    const reworded = without(text, names);
    if (reworded !== text) edits.push({ id, field, text: reworded });
    // Changed by the person since, over a text that went or may have gone: it may still say what was taken out.
    const own = before.get(at({ id, field })) !== text && !held.has(text) && sharesAWord(reworded, lost);
    // Its place there reads as this very text with a name gone. Either it stood there, in a save that a full device kept no note of, or a colleague's did.
    const now = servers.get(at({ id, field })) ?? "";
    const stood = erasable && before.get(at({ id, field })) !== now && !held.has(text) && reworded !== now && erasedFrom(text, now) !== null;
    // Two names that stood side by side went as one, and one of them stands here alone.
    const half = !held.has(text) && joined.some((both) => sharesAPart(reworded, both));
    if (doubtful.has(text) || own || stood || half) doubts.push({ id, field, text: reworded, instead: servers.get(at({ id, field })) ?? null, here: true });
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

/** Of what may have been on the server once, what a removal has left open. The rest is asked about where the copy has it, and is the person's own once they have answered. */
function notYetAsked(texts: readonly PlanListedText[], since: number, removal: Removal): readonly PlanListedText[] {
  const asked = new Set(wordsToGo(texts, [], texts, since, removal).doubts.map(({ text }) => text));
  return texts.filter(({ text }) => !asked.has(text));
}

/** The working copy's record once its words are gone: it is as clean, or as unsent, as it was before. */
export function recordAfterRemoval(record: BridgeRecordV1, before: ComposeResult, after: ComposeResult, fate: Fate, removal: Removal, doubts: readonly WordInDoubt[]): BridgeRecordV1 {
  const { server } = removal;
  // From the landed save when there is one: the copy descends from that, not from the base before it.
  const { base, dropped, ...now } = settled({ ...record, base: record.base === null ? null : { ...record.base, removals: server.removals } }, server, fate);
  const rest = { ...now, dropped: { ...dropped, texts: notYetAsked(dropped.texts, record.base?.removals ?? 0, removal) } };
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
export function withEdits<Text extends PlanListedText>(texts: readonly Text[], edits: readonly TextEdit[]): readonly Text[] {
  const changed = new Map(edits.map((edit) => [at(edit), edit.text]));
  return texts.flatMap((text) => {
    const now = changed.get(at(text));
    if (now === undefined) return [text];
    return now === null || now === "" ? [] : [{ ...text, text: now }];
  });
}

/**
 * What is in doubt, wherever it stands by now. A piece copied before the person has answered takes its words with it, and
 * the piece they were copied from may be gone: their one answer is for all of them, written on or not. Where they have
 * since written something that has none of the words, nothing is in doubt, until an undo brings the words back.
 */
function wherever(inDoubt: readonly WordInDoubt[], texts: readonly PlanListedText[], base: PlanBase | null): readonly WordInDoubt[] {
  if (inDoubt.length === 0) return inDoubt;
  const there = new Map(texts.map((text) => [at(text), text.text]));
  const [places, said] = [new Set(inDoubt.map(at)), new Set(inDoubt.map(({ text }) => text))];
  // What the plan says elsewhere is no name that went.
  const harmless = new Set((base?.texts ?? []).filter((text) => !places.has(at(text)) && !said.has(text.text)).flatMap(({ text }) => parts(text)));
  const copied = (text: string) => inDoubt.find((word) => text === word.text || parts(word.text).some((part) => !harmless.has(part) && parts(text).includes(part)));
  return [
    ...inDoubt.map((word) => { const text = there.get(at(word)) ?? ""; return { ...word, here: text === word.text || sharesAWord(text, new Set(words(word.text))) }; }),
    ...texts.flatMap(({ id, field, text }) => { const of = places.has(at({ id, field })) ? undefined : copied(text); return of === undefined ? [] : [{ id, field, text: of.text, instead: null, here: true }]; }),
  ];
}

/** The record of a copy as a look found it, with its words in doubt wherever they stand by now. */
export const withCopiesInDoubt = (record: BridgeRecordV1, copy: ComposeResult | null): BridgeRecordV1 =>
  copy === null || copy.kind === "fault" ? record : { ...record, inDoubt: wherever(record.inDoubt, [...copy.texts, ...copy.keptNotes], record.base) };

/** A removal over some texts. Words the person has not been able to answer for yet are in doubt still, whatever goes now: only their answer ends that. What goes now is not left in what they are asked about. */
function removalFrom(device: readonly PlanListedText[], old: readonly PlanListedText[], unsure: readonly PlanListedText[], { base, inDoubt }: BridgeRecordV1, removal: Removal): Cleaned {
  const since = base?.removals ?? 0;
  const cleaned = wordsToGo(device, old, unsure, since, removal);
  const asked = new Set(cleaned.doubts.map(at));
  const instead = new Map(removal.server.texts.map((text) => [at(text), text.text]));
  const earlier = wherever(inDoubt, device, base).filter((word) => !asked.has(at(word)));
  const still = withEdits(earlier, wordsToGo(earlier, old, unsure, since, removal).edits).map((word) => ({ ...word, instead: instead.get(at(word)) ?? null }));
  return { ...cleaned, doubts: [...cleaned.doubts, ...still] };
}

/** The record once the words in doubt are taken out of the copy: it does not hold them either. */
export function withoutDoubted(record: BridgeRecordV1): BridgeRecordV1 {
  const said = new Set(record.inDoubt.map(({ text }) => text));
  const edits = record.inDoubt.map(({ id, field, instead }) => ({ id, field, text: instead }));
  const rest = (texts: readonly PlanListedText[]): readonly PlanListedText[] => withEdits(texts, edits).filter(({ text }) => !said.has(text));
  return { ...record, inDoubt: [], base: record.base === null ? null : { ...record.base, texts: rest(record.base.texts) }, dropped: { ...record.dropped, texts: rest(record.dropped.texts) } };
}

/** What goes from the working copy, which descends from its base and from the save of its that landed. */
export function removalFromCopy(record: BridgeRecordV1, copy: ComposeResult, fate: Fate, removal: Removal): Cleaned {
  const device = copy.kind === "fault" ? [] : [...copy.texts, ...copy.keptNotes];
  const landed = fate.kind === "landed" ? fate.save.texts : [];
  const unsure = [...(fate.kind === "cannot-say" ? record.unanswered.flatMap((save) => save.texts) : []), ...record.dropped.texts];
  return removalFrom(device, [...(record.base?.texts ?? []), ...landed], unsure, record, removal);
}

/** The same for a version set aside, each by its own record. What became of a save it left unanswered nobody can say now. */
export function removalFromAside(version: VersionAside, removal: Removal): { readonly edits: readonly TextEdit[]; readonly record: BridgeRecordV1 } | null {
  const { record, texts } = version;
  const since = record.base?.removals ?? 0;
  if (record.base !== null && since === removal.server.removals) return null;
  const unsure = [...record.unanswered.flatMap((save) => save.texts), ...record.dropped.texts];
  const { edits, doubts } = removalFrom(texts, record.base?.texts ?? texts, unsure, record, removal);
  const base = record.base === null ? null : {
    ...record.base, removals: removal.server.removals,
    texts: withEdits(record.base.texts, wordsToGo(record.base.texts, record.base.texts, [], since, removal).edits),
  };
  const left = (of: readonly PlanListedText[]): readonly PlanListedText[] => notYetAsked(of, since, removal);
  return { edits, record: { ...record, base, unanswered: record.unanswered.map((save) => ({ ...save, texts: left(save.texts) })), dropped: { ...record.dropped, texts: left(record.dropped.texts) }, inDoubt: doubts } };
}
