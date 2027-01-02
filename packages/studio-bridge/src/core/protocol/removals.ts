import { PLAN_ERASED_WORD, type PlanListedText } from "@omnitwin/types/plan-texts";
import type { BridgeRecordV1, ComposeResult, PlanBase, TextEdit, UnansweredSave, VersionAside, WordInDoubt } from "../records/types.js";
import { copyDigest, knowingWhoIsThere, settled, type Fate } from "./judge.js";
import { heldTokenOf, isOfTheEvent, withOwnNotes } from "./loaded.js";
import { canBeOfAName, canHoldAName, canNameSomebody, findIn, NUMBER, oneErased, readsAsAName, soughtIn, standsByItself } from "./people.js";

// ---------------------------------------------------------------------------
// Words taken out of a plan for privacy stay out (contract 4.6).
//
// Two things take words out: the pass that removes a plan's notes on their
// day, all at once, and an erasure, which puts "Erased" where one person's
// name or address stood. Both leave the revision as it was. A device that
// still holds the old words goes through its copy, and through each version it
// has set aside, before anything else is judged or sent.
//
// What cannot be told from a colleague's change is in doubt: it stays, and the
// person is asked. That is worked out once, here, from the plan as it stands at
// that moment; and until they have answered the plan takes no change and nothing
// is sent, so that what they are asked about is what is there. One thing reads
// the same and is not: a name a colleague wrote over another, erased since. The
// older name goes too then.
// ---------------------------------------------------------------------------

export interface Removal {
  /** The server's texts and count, as a load gave them. */
  readonly server: PlanBase;
  /** The count at which the note pass last ran. Null where nobody says whether it was notes or a name that went since: then both are gone through. */
  readonly notesRemovedAt: number | null;
}

/** Whether the note pass has run since. A copy read before removals were counted may be older than any pass. */
const notesWent = (since: number, { notesRemovedAt }: Removal): boolean => notesRemovedAt === null || notesRemovedAt > since || since === 0;

/** What became of one text. `left`: as it is without what went for certain, or null when nothing of it stays. `now`: what the plan has at that place. */
interface Judged { readonly left: string | null; readonly now: string | null; readonly doubt: WordInDoubt | null }
/** Goes through one text of the device's, wherever it is kept. */
type Went = (text: PlanListedText) => Judged;

const WORD = /[\p{L}\p{N}]+/gu;
const words = (text: string): readonly string[] => (text.toLowerCase().match(WORD) ?? []);
/** A text says something of another while they have a word in common. */
const sharesAWord = (text: string, of: ReadonlySet<string>): boolean => words(text).some((word) => of.has(word) && word !== PLAN_ERASED_WORD.toLowerCase());
const at = (text: Pick<PlanListedText, "id" | "field">): string => `${text.id} ${text.field}`;

/** `names`: what was taken out. `perhaps`: the ones of three words or more, or with the digits of two numbers. An erasure takes two words at the least, so a shorter name may have stood in these, or two side by side. */
export interface Erased { readonly names: readonly string[]; readonly perhaps: readonly string[] }

const escaped = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|]/gu, "\\$&");

/**
 * What the server's text has "Erased" in place of, or null when it is not the old text with some of its words gone. An
 * erasure makes one "Erased" of what stood side by side: a name and an address, two names, or one that went before.
 */
export function erasedFrom(old: string, now: string): Erased | null {
  if (old === now || !now.includes(PLAN_ERASED_WORD)) return null;
  const names = goneFrom(old, now.split(PLAN_ERASED_WORD)).flatMap((phrase) => {
    // Where what stands beside a number is no name by itself ("Mary 01414960000"), the two were one.
    const apart = namesOf(phrase, `|(${NUMBER})`);
    return apart.every(canHoldAName) ? apart : namesOf(phrase, "");
  });
  return names.length > 0 && names.every(canHoldAName) ? { names, perhaps: names.filter((name) => (/\p{L}/u.test(name) ? name.split(/[\s,&]+/u).length > 2 : name.replace(/\D/gu, "").length > 15)) } : null;
}

/** What the old text has between these pieces of the new one, a letter or more each time, or nothing where it is not made of them. The first place where a piece fits is as good as any later one, so a text with many names gone takes no longer than one. */
export function goneFrom(old: string, pieces: readonly string[]): readonly string[] {
  const [first = "", ...rest] = pieces;
  const last = rest.pop() ?? "";
  const gone: string[] = [];
  let at = first.length;
  for (const piece of rest) {
    const next = old.indexOf(piece, at + 1);
    if (next < 0) return [];
    gone.push(old.slice(at, next));
    at = next + piece.length;
  }
  const end = old.length - last.length;
  return old.startsWith(first) && old.endsWith(last) && end > at ? [...gone, old.slice(at, end)] : [];
}

/** A phrase taken apart at each address, at an "Erased" from before, at "&", which no name has for one of its words, and at whatever else is given. */
function namesOf(phrase: string, or: string): readonly string[] {
  return (phrase.split(new RegExp(`([^\\s,&]+@[^\\s,&]+)|(?<![\\p{L}\\p{N}])${PLAN_ERASED_WORD}(?![\\p{L}\\p{N}])|\\s&\\s${or}`, "u")) as readonly (string | undefined)[])
    .map((name) => name?.replace(/^[\s,;:&/–-]+|[\s,;:&/–-]+$/gu, "") ?? "").filter((name) => name !== "");
}

/** What stands before a whole word, and before a whole address: "smith@…" is also the end of "anna.smith@…", which is somebody else's. */
const BEFORE_A_NAME = "(?<![\\p{L}\\p{N}])";
const BEFORE_AN_ADDRESS = "(?<![\\p{L}\\p{N}][._%+'-]{0,63})";

/** Takes each name out as an erasure does: a whole name as it is written, however its words are spaced, the longest first; an address in any case. What stands side by side then is one. */
export function without(names: ReadonlySet<string>): (text: string) => string {
  const each = [...names].sort((one, other) => other.length - one.length).map((name) => {
    const [before, flags] = name.includes("@") ? [BEFORE_AN_ADDRESS, "giu"] : [BEFORE_A_NAME, "gu"];
    return new RegExp(`${before}${escaped(name).replace(/\s+/gu, "\\s+")}(?![\\p{L}\\p{N}])`, flags);
  });
  return (text) => {
    const rest = each.reduce((left, name) => left.replace(name, PLAN_ERASED_WORD), text);
    return rest === text ? text : oneErased(rest);
  };
}

/**
 * What a removal took from the texts here (`mine`), and what it may have taken. `old` are the texts that were on the
 * server, `unsure` those of a save the server cannot speak for; `beside`, what else is known here to have been there,
 * tells only whose name went. `alone`: nothing but the removal lies between the version that a copy was made from and
 * the plan.
 */
function whatWent(mine: readonly PlanListedText[], old: readonly PlanListedText[], unsure: readonly PlanListedText[], since: number, removal: Removal, alone: boolean, beside: readonly PlanListedText[] = []): Went {
  const { server } = removal;
  const passed = notesWent(since, removal);
  // If the pass was the only thing that ran, no name was erased, and no text but the notes is looked at.
  const erasable = !(removal.notesRemovedAt !== null && passed && since >= 1 && server.removals === since + 1);
  const servers = new Map(server.texts.map((text) => [at(text), text.text]));
  const held = new Set(server.texts.map((text) => text.text));
  const before = new Map(old.map((text) => [at(text), text.text]));
  // A note of their own that this reader is not given back: the plan has it still, and what became of it there nobody here can see. It is not sent either. So it is with what the plan's event said while they were given it.
  const isKept = ({ id, field }: Pick<PlanListedText, "id" | "field">): boolean => (isOfTheEvent({ field })
    ? server.withheld.includes("brief") && before.has(at({ id, field }))
    : !passed && field === "notes" && server.withheld.includes("notes") && server.heldIds.includes(id));
  const { harmless } = soughtIn([], [], [...held]);
  const named = (text: string): ReturnType<typeof findIn> => findIn(text, { ...soughtIn([text], [], []), whole: new Set(), harmless });

  // An erasure takes a name out of every text at once. An "Erased" that the plan has is somebody else's, and no word here: it would become one with the next.
  const masked = (text: string): string => text.replaceAll(PLAN_ERASED_WORD, "-");
  const plan = [...held].map(masked);
  const says = (what: string, by: (said: string, rest: string, text: string) => boolean): boolean => {
    const said = masked(what);
    const goes = without(new Set([said]));
    return held.has(what) || plan.some((text) => text.includes(said) && by(said, goes(text), text));
  };
  const isThere = (said: string): boolean => says(said, standsByItself);

  const names = new Set<string>();
  const joined: string[] = [];
  for (const text of erasable ? [...old, ...beside] : []) {
    const taken = passed && text.field === "notes" ? null : erasedFrom(text.text, servers.get(at(text)) ?? "");
    for (const name of taken?.names ?? []) names.add(name);
    joined.push(...taken?.perhaps ?? []);
  }
  // So what the plan says still was nobody's who went: a colleague had written a name over it, erased since. Or it was, and has been written there again.
  // One of a longer name may be this very person ("Cousin Mary Smith"): nobody is taken unasked whose words the plan has anywhere.
  const again = new Set([...names].filter((name) => says(name, (_said, rest, text) => rest !== text)));
  const certain = without(new Set([...names].filter((name) => !again.has(name))));
  const perhaps = without(again);
  // Of a text that somebody went from for certain no more is in doubt, unless somebody else is named in it.
  const mayHaveGone = (text: PlanListedText): boolean => {
    const left = certain(text.text);
    return !isThere(left) && (isKept(text) || left !== text.text ? named(left) !== null : canHoldAName(left));
  };
  const gone = new Set(passed ? old.flatMap(({ field, text }) => (field === "notes" ? [text] : [])) : []);
  const doubtful = new Set([
    ...old.filter((text) => erasable && !(passed && text.field === "notes") && erasedFrom(text.text, servers.get(at(text)) ?? "") === null && mayHaveGone(text)),
    ...unsure.filter((text) => (passed && text.field === "notes" ? !held.has(text.text) : erasable && mayHaveGone(text))),
  ].map(({ text }) => text));
  // What stood at each place that went or may have gone, and which of its words the plan has there no more. Of a note all of them went; an erasure takes names.
  const stoodAt = new Map<string, Set<string>>();
  const lostAt = new Map<string, Set<string>>();
  for (const text of [...old, ...unsure]) {
    const isNote = text.field === "notes" && gone.has(text.text);
    if (!doubtful.has(text.text) && !isNote) continue;
    const place = at(text);
    const still = new Set(words(servers.get(place) ?? ""));
    stoodAt.set(place, new Set([...stoodAt.get(place) ?? [], text.text]));
    lostAt.set(place, new Set([...lostAt.get(place) ?? [], ...words(certain(text.text)).filter((word) => !still.has(word) && (isNote || canBeOfAName(word)))]));
  }
  /** Who has gone from a text whose place in the plan reads as this very text without them. Either it stood there, in a save that a full device kept no note of, or a colleague's did. */
  const wentThere = (text: PlanListedText, left: string): readonly string[] => {
    const now = servers.get(at(text));
    const who = erasable && !alone && now !== undefined && before.get(at(text)) !== now && !held.has(text.text) ? erasedFrom(left, now)?.names ?? [] : [];
    // "Kids table by the door" can be nobody, and "Plus One" beside a guest is no reason to miss the guest.
    return who.every(readsAsAName) ? who.filter(canNameSomebody) : [];
  };
  const sought = soughtIn([...gone, ...doubtful], joined, [...held], mine.flatMap((text) => wentThere(text, certain(text.text))));

  return ({ id, field, text }) => {
    const place = at({ id, field });
    const now = servers.get(place) ?? null;
    if (field === "notes" && gone.has(text)) return { left: now, now, doubt: null };
    // Only notes went. Or the plan has these very words at this very place.
    if (text === now || (!erasable && field !== "notes")) return { left: text, now, doubt: null };
    // It was the plan's own, and the plan has it there without somebody.
    if (erasable && before.get(place) === text && now !== null && erasedFrom(text, now) !== null) return { left: now, now, doubt: null };
    const left = certain(text);
    // It reads as the plan does there by now: nothing is left to ask.
    if (left === now) return { left, now, doubt: null };
    // Whoever is named in such a note goes from this device, and nobody is asked: nothing is lost from the plan by it.
    if (erasable && isKept({ id, field })) { const found = named(left); return { left: found === null ? left : found.rest, now, doubt: null }; }
    const less = perhaps(left);
    // Somebody has gone from it for certain, and nobody else is named in it: the rest of it is the person's, and stays. A note goes on its day whoever is named in it.
    if (left !== text && less === left && named(left) === null && !(passed && field === "notes")) return { left, now, doubt: null };
    // Changed by the person since, over a text that went or may have gone: it may still say what was taken out.
    const own = before.get(place) !== text && !held.has(text) && sharesAWord(left, lostAt.get(place) ?? new Set());
    const stood = wentThere({ id, field, text }, left).length > 0;
    // Anywhere else it is known by who is in it, and only they go from it. So it is too where the person has written on: an erasure takes a name, and nothing else.
    const whole = stood || stoodAt.get(place)?.has(text) === true || (own && passed && field === "notes");
    const found = whole ? { rest: null } : findIn(less, sought) ?? (own || doubtful.has(text) ? { rest: null } : less === left ? null : { rest: less });
    return { left, now, doubt: found === null ? null : { id, field, text: left, instead: found.rest, own: own || stood } };
  };
}

/** In doubt as a whole: nothing of it stays when they take it out, and what the plan has there then takes its place. */
const isWhole = (doubt: WordInDoubt | null): doubt is WordInDoubt & { readonly instead: null } => doubt !== null && doubt.instead === null;

/** Words that the person has not answered for yet are in doubt still, whatever goes now, unless the very ones have gone for certain. What goes now does not come back with the answer. */
function stillAsked(judged: Judged, word: WordInDoubt | undefined, went: Went): Judged {
  const { left, now, doubt } = judged;
  if (word === undefined || left === null || left === now || isWhole(doubt)) return judged;
  const { id, field, own } = word;
  if (word.instead === null) return { left, now, doubt: { id, field, text: left, instead: null, own } };
  const rest = went({ id, field, text: word.instead });
  const instead = rest.doubt === null ? rest.left : rest.doubt.instead;
  return { left, now, doubt: instead === left ? null : { id, field, text: left, instead, own } };
}

function goneThrough(texts: readonly PlanListedText[], went: Went, asked: readonly WordInDoubt[]): { readonly edits: readonly TextEdit[]; readonly doubts: readonly WordInDoubt[] } {
  const earlier = new Map(asked.map((word) => [at(word), word]));
  const judged = texts.map((text) => ({ text, ...stillAsked(went(text), earlier.get(at(text)), went) }));
  // The very same words on another piece are asked about with them, whether or not anybody is named in them.
  const said = new Map(judged.flatMap(({ doubt }) => (isWhole(doubt) ? [[doubt.text, doubt.own] as const] : [])));
  return {
    edits: judged.flatMap(({ text: { id, field, text }, left }) => (left === text ? [] : [{ id, field, text: left }])),
    doubts: judged.flatMap(({ text: { id, field }, left, now, doubt }) => {
      if (doubt !== null) return [doubt];
      const own = left === null || left === now ? undefined : said.get(left);
      return left === null || own === undefined ? [] : [{ id, field, text: left, instead: null, own }];
    }),
  };
}

/** The texts that a record keeps for itself, as they are after that: so the device holds no name for them, and nobody is asked about the same words twice. `or`: what stands for a text that went, or may have gone, as a whole. */
const keptWithout = (texts: readonly PlanListedText[], went: Went, or: "nothing" | "what the plan has" = "nothing"): readonly PlanListedText[] => texts.flatMap((text) => {
  const { left, now, doubt } = went(text);
  const kept = isWhole(doubt) ? (or === "nothing" ? null : now) : doubt?.instead ?? left;
  return kept === null || kept === "" ? [] : [{ ...text, text: kept }];
});

/** Whether a removal is all that lies between a version's texts and the server's at the same revision: a note went, or a name in a text did, and nobody has written another one. */
function onlyWent(old: readonly PlanListedText[], since: number, removal: Removal): boolean {
  const { server } = removal;
  const before = new Map(old.map((text) => [at(text), text.text]));
  const now = new Set(server.texts.map(at));
  // A reader by link is given no notes: the ones here are their own.
  const notesGo = notesWent(since, removal) || server.withheld.includes("notes");
  const isHeld = (text: PlanListedText): boolean => server.withheld.includes("brief") && isOfTheEvent(text);
  return server.texts.every((text) => { const was = before.get(at(text)); return was !== undefined && (was === text.text || erasedFrom(was, text.text) !== null); })
    && old.every((text) => now.has(at(text)) || (notesGo && text.field === "notes") || isHeld(text));
}

/** Whether nothing but the removal lies between a version and what stands on the server: not a colleague's save, nor what the older planner wrote over it in place. */
const isAlone = (base: PlanBase | null, since: number, removal: Removal): boolean =>
  base !== null && base.revision === removal.server.revision && base.layout === removal.server.layout && onlyWent(base.texts, since, removal);

/** The working copy's record (`settled`: once its saves are) when its words are gone: it is as clean, or as unsent, as it was before. */
function recordAfter({ base, dropped, ...now }: BridgeRecordV1, since: number, before: ComposeResult, after: ComposeResult, removal: Removal, went: Went, inDoubt: readonly WordInDoubt[]): BridgeRecordV1 {
  const { server } = removal;
  const rest = { ...now, dropped: { ...dropped, texts: keptWithout(dropped.texts, went) }, inDoubt };
  if (base === null) return { ...rest, base };
  const next = baseAfter(base, since, removal, went);
  // Asked whether to keep work that was made from it (nobody's, that they have opened), they are asked the same still: nobody has changed the plan.
  if (next.stands) return { ...rest, choice: rest.choice === null ? null : { revision: server.revision, digest: server.digest }, base: next.base };
  // The record goes on describing the version the copy was made from, however often words go: a clean copy gives way, and one with unsent work is asked about.
  const kept = copyDigest(before) === base.digest ? copyDigest(after) : base.digest;
  return { ...rest, base: { ...next.base, digest: kept ?? base.digest } };
}

/**
 * The version a copy was made from, once words have gone from it: what `stands` there now when nothing else lies between
 * the two, and itself without the words when the plan has gone on or, at the same revision, the older planner has written
 * over it in place. That one never stands again: with no layout to compare, it is not taken for the plan's when more words go.
 */
function baseAfter(base: PlanBase, since: number, removal: Removal, went: Went): { readonly stands: boolean; readonly base: PlanBase } {
  const { server } = removal;
  // Where words may have gone, what the plan has there now is what a copy without them will have been made from.
  const texts = keptWithout(base.texts, went, "what the plan has");
  if (isAlone(base, since, removal)) return { stands: true, base: withOwnNotes({ ...server, ownLastSave: base.ownLastSave }, texts) };
  // Once the plan's notes were taken out, only a note that the plan has now is one that this reader was not given.
  const noted = new Set([...server.heldIds, ...server.texts.flatMap(({ id, field }) => (field === "notes" ? [id] : []))]);
  const heldIds = notesWent(since, removal) ? base.heldIds.filter((id) => noted.has(id)) : base.heldIds;
  return { stands: false, base: { ...base, layout: "", removals: server.removals, texts, heldIds, heldToken: heldTokenOf(heldIds) } };
}

const textsOf = (saves: readonly UnansweredSave[]): readonly PlanListedText[] => saves.flatMap(({ texts }) => texts);

/** What goes from the working copy, which descends from its base and from the save of its that landed; and its record, once the copy is as `after` has it. */
export function removalFromCopy(record: BridgeRecordV1, copy: ComposeResult, fate: Fate, removal: Removal): { readonly edits: readonly TextEdit[]; readonly record: (after: ComposeResult) => BridgeRecordV1 } {
  const old = [...(record.base?.texts ?? []), ...(fate.kind === "landed" ? fate.save.texts : [])];
  const since = record.base?.removals ?? 0;
  // From the landed save when there is one: the copy descends from that, not from the base before it.
  const now = settled({ ...record, base: record.base === null ? null : { ...record.base, removals: removal.server.removals } }, removal.server, fate);
  const mine = copy.kind === "fault" ? [] : [...copy.texts, ...copy.keptTexts];
  const went = whatWent(mine, old, [...(fate.kind === "cannot-say" ? textsOf(record.unanswered) : []), ...record.dropped.texts], since, removal, isAlone(now.base, since, removal));
  const { edits, doubts } = goneThrough(mine, went, record.inDoubt);
  return { edits, record: (after) => recordAfter(now, since, copy, after, removal, went, doubts) };
}

/** The same for a version set aside, each by its own record, and by whose name went, or may have gone, from what else this device knows of the plan (`beside`). What became of a save it left unanswered nobody can say now. */
export function removalFromAside(version: VersionAside, removal: Removal, beside: readonly Pick<BridgeRecordV1, "base" | "dropped">[] = []): { readonly edits: readonly TextEdit[]; readonly record: BridgeRecordV1 } | null {
  const { record, texts } = version;
  const since = record.base?.removals ?? 0;
  if (record.base !== null && since === removal.server.removals) return null;
  const went = whatWent(texts, record.base?.texts ?? texts, [...textsOf(record.unanswered), ...[record, ...beside].flatMap(({ dropped }) => dropped.texts)], since, removal, isAlone(record.base, since, removal), beside.flatMap(({ base }) => base?.texts ?? []));
  const { edits, doubts } = goneThrough(texts, went, record.inDoubt);
  return { edits, record: knowingWhoIsThere({
    ...record, base: record.base === null ? null : baseAfter(record.base, since, removal, went).base, inDoubt: doubts,
    unanswered: record.unanswered.map((save) => ({ ...save, texts: keptWithout(save.texts, went) })), dropped: { ...record.dropped, texts: keptWithout(record.dropped.texts, went) },
  }, removal.server.texts) };
}
