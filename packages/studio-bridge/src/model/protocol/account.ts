import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { planListedTexts } from "@omnitwin/types/plan-texts";
import { NOBODY } from "../../core/records/scope.js";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import { heldHere, type ModelDevice } from "./records.js";
import { currentOf, isOpenTo, showsNotes, VENUE, type ServerState, type ServerVersion } from "./server.js";

// ---------------------------------------------------------------------------
// The judge. It reads the texts on the devices, the versions on the platform
// and what each page shows, and compares them with its own account of what
// each person did and was shown. It uses none of the machine's digests or
// verdicts. Of the bridge's own record it reads the revision the work was made
// from, whether that was read without the plan's notes, and what the record
// says is unsent: a page is held to those as well.
// ---------------------------------------------------------------------------

/** What one person made at one device, as they made it: written down when they do it, and by nothing the bridge says. `from` names the tab too when only that tab holds it. */
export interface Meant {
  readonly from: string;
  readonly device: number;
  readonly person: string;
  readonly planId: string;
  /** The plan's own secret, where this browser made it with nobody signed in: they are shown its notes. */
  readonly secret: string | null;
  readonly room: string;
  readonly mayBeAside: boolean;
  /** Made with nobody signed in, and theirs from when they signed in from its page: until the device has moved it, it stands under nobody's name. */
  readonly cameAlong: boolean;
  /** Of nobody's work: who has signed in from the page it was on. Nobody else is given it without asking. */
  readonly handedTo: readonly string[];
  /** Of nobody's work: who has asked to see it, and the plan's revision when they did. It is its maker's still, until they have saved it as their own. */
  readonly openedBy: readonly { readonly person: string; readonly at: number }[];
  /** It was made in a room that was read without the plan's notes: that they are not in it says nothing of what its person wants, whoever may read them since. */
  readonly unread: boolean;
}

export interface PageSeen {
  /** The browser has put it to sleep: it holds what it held, and nobody reads what is on it. */
  readonly asleep: boolean;
  readonly name: string;
  /** Whose work it shows, as `fromOf` has it. */
  readonly from: string;
  readonly device: number;
  readonly person: string;
  readonly planId: string;
  readonly memory: Map<string, string> | null;
  readonly state: "opening" | "saved" | "saving" | "not-saved" | "changed-elsewhere" | "view-only";
  readonly cause: string | null;
  readonly keptOn: "device" | "tab";
  /** The platform gives this reader the plan's notes. One who opened it by its link has it without them. */
  readonly notesShown: boolean;
  /** It says that this device's records are gone or cannot be read. */
  readonly saysFault: boolean;
  /** It says that the plan is with the venue. */
  readonly saysAtVenue: boolean;
  /** It says that this room cannot show the plan as it is stored. */
  readonly saysRefused: boolean;
  /** It says that work from when nobody was signed in stands on this device. */
  readonly saysNobodys: boolean;
  /** It says that what is on its screen was made here with nobody signed in, over the version that is saved, and asks whether it is theirs. */
  readonly asksWhose: boolean;
  /** That work stands as it did when this page last looked for it. */
  readonly knowsNobodys: boolean;
  /** It asks for a reload. */
  readonly saysReload: boolean;
  /** Something has happened that the browser has not told it of yet, or a change of the last seconds has not been looked at. */
  readonly behind: boolean;
  /** A request of its own is out: what was changed meanwhile is looked at when that is answered. */
  readonly asks: boolean;
}

export interface Seen {
  readonly server: ServerState;
  readonly devices: readonly ModelDevice[];
  readonly meant: readonly Meant[];
  readonly pages: readonly PageSeen[];
  /** Every save on its way that has not reached the platform. */
  readonly onTheirWay: readonly { readonly from: string; readonly planId: string; readonly expectedRevision: number; readonly removals: number }[];
  readonly faults: readonly string[];
}

/** Whose work: a person's at one device, or, once the device would not keep it, what one tab of it holds. */
export const fromOf = (device: number, person: string, onlyIn: string | null = null): string => `device ${String(device)}, ${person}${onlyIn === null ? "" : `, only in ${onlyIn}`}`;
/** The count of removals a plan begins at here. */
export const FIRST_REMOVALS = 1;

/** The reasons that mean it is with the venue, or past it. */
export const atVenue = (reason: string | null): boolean => reason !== null && ["sent", "in-review", "approved", "archived", "snapshot"].includes(reason);

type Piece = PlanSentDocumentV1["room"]["pieces"][number];
type Member = NonNullable<Piece["stacked"]>[number];

/** A document as the judge compares it: each piece and what a person did to it, in order, read off the text and by no digest. */
export function layoutOf(document: PlanSentDocumentV1, wordless = false, notes = true): string {
  const one = (piece: Piece | Member): readonly unknown[] => [
    piece.id, piece.assetDefinitionId, piece.positionX, piece.positionY, piece.positionZ, piece.rotationY, piece.scale,
    ...(wordless ? [] : [piece.notes === "" || !notes ? null : piece.notes ?? null, piece.label ?? null, piece.chairStyle ?? null, piece.centerpiece ?? null]),
  ];
  return JSON.stringify(document.room.pieces.map((piece) => [one(piece), (piece.stacked ?? []).map(one)]));
}

const rooms = new Map<string, string>();
function layoutOfRoom(room: string, wordless: boolean): string {
  const key = `${String(wordless)}${room}`;
  const layout = rooms.get(key) ?? layoutOf(JSON.parse(room) as PlanSentDocumentV1, wordless);
  rooms.set(key, layout);
  return layout;
}
const versions = new WeakMap<object, [string?, string?]>();
function layoutOfVersion(document: PlanSentDocumentV1, wordless: boolean): string {
  const known = versions.get(document) ?? [];
  versions.set(document, known);
  return known[wordless ? 1 : 0] ??= layoutOf(document, wordless);
}

/** Whether a version holds what a room shows. Somebody who is not given the plan's notes has a room without them: a note that only the version has is not missing from theirs, and one they wrote has to be in it. */
function holds(document: PlanSentDocumentV1, room: string, wordless: boolean, notesShown: boolean): boolean {
  if (layoutOfVersion(document, wordless) === layoutOfRoom(room, wordless)) return true;
  if (notesShown) return false;
  const shown = JSON.parse(room) as PlanSentDocumentV1;
  const notesOf = (of: PlanSentDocumentV1): readonly string[] => planListedTexts(of).filter(({ field }) => field === "notes").map(({ id, text }) => `${id} ${text}`);
  const there = new Set(notesOf(document));
  return layoutOf(document, wordless, false) === layoutOf(shown, wordless, false) && (wordless || notesOf(shown).every((note) => there.has(note)));
}

// --- The account ------------------------------------------------------------

const own = (from: string, planId: string) => (one: Meant): boolean => one.from === from && one.planId === planId;

/**
 * A change takes the place of what it was made from, and of nothing that was set aside. `choosing`: they have asked for
 * another version, and it is not there yet; what they change until it comes is set aside with the rest. `wordless`: words
 * have been taken out of the plan, and what was brought back and changed is what was set aside, without them.
 */
export function changed(meant: readonly Meant[], who: Pick<Meant, "from" | "device" | "person" | "planId" | "secret" | "unread">, before: string, room: string, { choosing = false, wordless = false } = {}): readonly Meant[] {
  const mine = own(who.from, who.planId);
  const same = (one: Meant): boolean => one.room === before || (wordless && layoutOfRoom(one.room, true) === layoutOfRoom(before, true));
  // What only one tab holds was made from what the device has of the same person's.
  const earlier = meant.find((one) => mine(one) && same(one)) ?? meant.find((one) => one.device === who.device && one.person === who.person && one.planId === who.planId && same(one));
  return [...meant.filter((one) => !mine(one) || (one.mayBeAside && !same(one))), { ...who, room, mayBeAside: choosing, cameAlong: false, handedTo: [], openedBy: [], unread: earlier?.unread ?? who.unread }];
}

/** Somebody has signed in from a page of nobody's: what was made at that device with nobody signed in may be given to them, and to nobody else. */
export function handed(meant: readonly Meant[], { device, person, planId }: Pick<Meant, "device" | "person" | "planId">): readonly Meant[] {
  const from = fromOf(device, NOBODY);
  return meant.map((one) => (one.from === from && one.planId === planId && !one.handedTo.includes(person) ? { ...one, handedTo: [...one.handedTo, person] } : one));
}

/** They have asked to see it. `copied`: it is on their screen, and that copy is theirs to keep or let go. It is its maker's still. */
export function openedCopy({ server, meant, met }: { readonly server: ServerState; readonly meant: readonly Meant[]; readonly met: readonly Met[] }, { device, person, planId }: Pick<Meant, "device" | "person" | "planId">, copied: boolean): { readonly meant: readonly Meant[]; readonly met: readonly Met[] } {
  const [before, from] = [fromOf(device, NOBODY), fromOf(device, person)];
  const work = copied ? meant.filter((one) => one.planId === planId && one.from === before && !one.mayBeAside) : [];
  const at = server.plans[planId]?.versions.at(-1)?.revision ?? 0;
  return {
    meant: [
      ...meant.filter((one) => !copied || one.planId !== planId || one.from !== from || one.mayBeAside).map((one) => (one.planId === planId && one.from === before ? { ...one, openedBy: [...one.openedBy, { person, at }] } : one)),
      ...work.map((one) => ({ ...one, from, person, handedTo: [], openedBy: [] })),
    ],
    met: withMet(met, { device, person, planId }, [
      ...met.filter((one) => one.device === device && one.person === NOBODY && one.planId === planId).map(({ version }) => version),
      ...(server.plans[planId]?.versions ?? []).filter(({ by }) => by === before).map(asItStands),
    ]),
  };
}

/** Whether somebody who had opened it has saved since, at the same device: nothing of theirs goes before they have said that it is theirs. */
const keptByAnother = (server: ServerState, { device, planId, openedBy }: Meant): boolean => openedBy.some(({ person, at }) =>
  (server.plans[planId]?.versions ?? []).some(({ revision, by }) => revision > at && by.split(", only in ")[0] === fromOf(device, person)));

/**
 * Somebody has signed in and has the plan before them. What was made at that device with nobody signed in is theirs from
 * now on where they signed in from its page, unless the device has work of their own that the platform does not hold. What
 * they were shown of the plan goes with it, and so do the versions that were saved from there.
 */
export function cameAlong({ server, devices, meant, met }: { readonly server: ServerState; readonly devices: readonly ModelDevice[]; readonly meant: readonly Meant[]; readonly met: readonly Met[] }, { device, person, planId }: Pick<Meant, "device" | "person" | "planId">): { readonly meant: readonly Meant[]; readonly met: readonly Met[] } {
  const [before, from] = [fromOf(device, NOBODY), fromOf(device, person)];
  if (person === NOBODY) return { meant, met };
  const at = devices[device];
  const here = at === undefined ? [] : [NOBODY, person].flatMap((of) => heldHere(at, null, of, VENUE.id, planId).copy ?? []);
  // What nobody had asked to be put aside, and still stands here, was not: the page went before it was.
  const stands = (one: Meant): boolean => !one.mayBeAside || here.some((room) => sameRoom(server, planId, room, one.room));
  const waits = (one: Meant): boolean => one.planId === planId && !onServer(server, one);
  const comes = meant.some((one) => one.from === before && waits(one) && stands(one)) && !meant.some((one) => one.from === from && waits(one) && !one.mayBeAside);
  const shown = met.filter((one) => one.device === device && one.person === NOBODY && one.planId === planId).map(({ version }) => version);
  const saved = (server.plans[planId]?.versions ?? []).filter(({ by }) => by === before).map(asItStands);
  return {
    meant: comes ? [...meant.filter((one) => one.planId !== planId || one.from !== from || one.mayBeAside).map((one) => (one.planId === planId && one.from === before ? { ...one, from, person, cameAlong: true, mayBeAside: !stands(one) } : one))] : meant,
    met: withMet(met, { device, person, planId }, [...shown, ...saved]),
  };
}

/** Words have been taken out of the plan since it was made: what is compared from then on is the rest. Of a plan that is gone nobody can say. */
export const wordsTaken = (server: ServerState, planId: string): boolean => (server.plans[planId]?.removals ?? Infinity) > FIRST_REMOVALS;

/** Whether two rooms are the same: of one whose words have been taken out here, all but its words. */
export const sameRoom = (server: ServerState, planId: string, one: string, other: string): boolean => {
  const wordless = wordsTaken(server, planId);
  return layoutOfRoom(one, wordless) === layoutOfRoom(other, wordless);
};

/** They have asked for another version in place of what they have: theirs is theirs still, and set aside. */
export function choseAnother(meant: readonly Meant[], from: string, planId: string): readonly Meant[] {
  const mine = own(from, planId);
  return meant.map((one) => (mine(one) ? { ...one, mayBeAside: true } : one));
}

/**
 * Whether the platform holds what was meant: the newest version this person's device made is it, or one that somebody
 * saved after that, as after an undo that leaves nothing to save. Where they have since put another version in its
 * place, any version from their first on will do: it stands in the plan's history.
 */
export function onServer(server: ServerState, meant: Meant): boolean {
  const plan = server.plans[meant.planId];
  if (plan === undefined) return false;
  const wordless = wordsTaken(server, meant.planId);
  const makers = plan.versions.map((version) => version.by);
  const from = meant.mayBeAside ? makers.indexOf(meant.from) : makers.lastIndexOf(meant.from);
  const notesShown = !meant.unread && showsNotes(server, meant.planId, { person: meant.person === NOBODY ? null : meant.person, secret: meant.secret });
  return plan.versions.slice(Math.max(0, from)).flatMap((version) => [version.document, ...(version.before ?? [])]).some((document) => holds(document, meant.room, wordless, notesShown));
}

// --- What they were shown ---------------------------------------------------

/**
 * A version that somebody at one device had before them: their work was made from it, or the page named it when they
 * pressed "Keep mine". Or the id of a save they sent: another device can make the very same of the same version, and that
 * save has the same id.
 */
export interface Met { readonly device: number; readonly person: string; readonly planId: string; readonly version: string }

/** A version as it once stood: the older planner can write over one and leave it its number. */
const nameOf = (revision: number, rewritten: number): string => (rewritten === 0 ? String(revision) : `${String(revision)} (rewritten ${String(rewritten)})`);
const asItStands = ({ revision, before = [] }: Pick<ServerVersion, "revision" | "before">): string => nameOf(revision, before.length);

/** The same, and those versions with them. */
export function withMet(met: readonly Met[], { device, person, planId }: Omit<Met, "version">, versions: readonly string[]): readonly Met[] {
  const fresh = versions.filter((version) => !met.some((one) => one.device === device && one.person === person && one.planId === planId && one.version === version));
  return fresh.length === 0 ? met : [...met, ...fresh.map((version) => ({ device, person, planId, version }))].sort((a, b) => a.device - b.device || a.person.localeCompare(b.person) || a.planId.localeCompare(b.planId) || a.version.localeCompare(b.version));
}

/** Whether a room was read without the plan's notes: they are not given them, or they are by now, and the room is like a version only where nothing is said of its notes. */
export function readWithoutNotes(server: ServerState, who: Pick<Meant, "person" | "planId" | "secret">, before: string): boolean {
  if (!showsNotes(server, who.planId, { person: who.person === NOBODY ? null : who.person, secret: who.secret })) return true;
  return madeFrom(server, { ...who, unread: false }, before).length === 0 && madeFrom(server, { ...who, unread: true }, before).length > 0;
}

/** The versions that a room is, as it stood when they changed it. */
export function madeFrom(server: ServerState, { person, planId, secret, unread }: Pick<Meant, "person" | "planId" | "secret" | "unread">, before: string): readonly string[] {
  const notesShown = !unread && showsNotes(server, planId, { person: person === NOBODY ? null : person, secret });
  const holding = (wordless: boolean): readonly string[] =>
    (server.plans[planId]?.versions ?? []).flatMap(({ revision, document, before: earlier = [] }) => [...earlier, document].flatMap((one, rewritten) => (holds(one, before, wordless, notesShown) ? [nameOf(revision, rewritten)] : [])));
  // Word for word where there is one: two versions can differ by their words alone. A room whose words have not gone yet is like none of them so.
  const exactly = holding(false);
  return exactly.length > 0 || !wordsTaken(server, planId) ? exactly : holding(true);
}

/** The version that a page's words name when they ask: so many saved since the one this work was made from, or that one itself, written over in place, where the plan has no later one. Where nobody knows which it was made from, they name the newest and give no number. */
export function named(server: ServerState, planId: string, detail: string | null, base: number | null): readonly string[] {
  const plan = server.plans[planId];
  if (plan === undefined || detail === null || !/(?:The plan was changed|changed the plan) (?:at|elsewhere)/u.test(detail)) return [];
  const count = Number(/([\d,]+) versions have been saved since the one you changed\./u.exec(detail)?.[1]?.replaceAll(",", "") ?? 1);
  const newest = currentOf(plan).revision;
  const which = base === null ? newest : Math.min(base + count, newest);
  return plan.versions.filter(({ revision }) => revision === which).map(asItStands);
}

/** What a version says of each piece, place by place. What says nothing is left out. */
function saysOf(document: PlanSentDocumentV1): ReadonlyMap<string, string> {
  const says = (value: unknown): boolean => value !== null && value !== undefined && value !== "" && value !== false && value !== 0;
  return new Map(document.room.pieces.flatMap(({ sortOrder: _sortOrder, stacked = [], ...piece }) => [piece, ...stacked].flatMap((one) =>
    Object.entries(one).filter(([, value]) => says(value)).map(([name, value]) => [`${one.id} ${name}`, JSON.stringify(value)] as const))));
}

/** Whether a text is the one before it with a name erased and nothing else: of whoever wrote that name in between, nothing stands any more. */
function onlyErased(before: string | undefined, left: string | undefined): boolean {
  if (before === undefined || left === undefined || !left.includes("Erased")) return false;
  const [first = "", ...others] = left.split("Erased");
  let at = first.length;
  return before.startsWith(first) && others.every((part, i) => {
    at = i === others.length - 1 ? before.length - part.length : before.indexOf(part, at + 1);
    return at > first.length && before.startsWith(part, at);
  });
}

/** Whether a version was written over in place, and everything that was changed in it then stands in the one now saved over it, or was itself erased. Only the older planner writes in place, and only there is it known what somebody changed: of any other version nothing is excused. */
function nothingGone(over: ServerVersion, now: ServerVersion): boolean {
  const before = over.before?.at(-1);
  if (before === undefined) return false;
  const [had, left, has] = [saysOf(before), saysOf(over.document), saysOf(now.document)];
  return [...new Set([...left.keys(), ...had.keys()])].every((at) => had.get(at) === left.get(at) || onlyErased(had.get(at), left.get(at)) || has.get(at) === left.get(at));
}

/** Whether a save has just been stored over a version that somebody else made, and that its person never had before them. */
export function unasked(server: ServerState, now: ServerState, { from, planId }: Pick<Meant, "from" | "planId">, met: readonly Met[]): string | null {
  const [was, is] = [server.plans[planId], now.plans[planId]];
  if (was === undefined || is === undefined || is.versions.length === was.versions.length) return null;
  const over = currentOf(was);
  // What only one tab held is the same person's at the same device.
  const whose = (by: string): string => by.split(", only in ")[0] ?? by;
  const known = met.some(({ device, person, planId: of, version }) => of === planId && fromOf(device, person) === whose(from) && (version === asItStands(over) || version === over.saveId));
  return known || over.by === "made" || whose(over.by) === whose(from) || nothingGone(over, currentOf(is)) ? null : `${from} saved over version ${asItStands(over)}, which their page never named`;
}

// --- The judgement -----------------------------------------------------------

/** 1. Kept: what a person made is what the platform holds of theirs, or is on their device, or was set aside there after they chose another. */
function lost({ server, devices, pages }: Seen, meant: Meant): readonly string[] {
  const device = devices[meant.device];
  if (device === undefined || onServer(server, meant)) return [];
  const wordless = wordsTaken(server, meant.planId);
  const memory = pages.find((page) => page.from === meant.from)?.memory ?? null;
  const same = (room: string): boolean => layoutOfRoom(room, wordless) === layoutOfRoom(meant.room, wordless);
  if (keptByAnother(server, meant)) return [];
  // The page of whoever signed in from it may have closed before they had it before them: it is theirs already, or nobody's still.
  for (const person of meant.person === NOBODY ? [NOBODY, ...meant.handedTo] : meant.cameAlong ? [meant.person, NOBODY] : [meant.person]) {
    const { copy, aside } = heldHere(device, memory, person, VENUE.id, meant.planId);
    if ((copy !== null && same(copy)) || (meant.mayBeAside && aside.some(same))) return [];
  }
  return [`kept: what ${meant.from} made is nowhere`];
}

/** Work on the plan from when nobody was signed in: a room that the platform has no version of, or one it has not said it holds, or a version set aside. */
function nobodysHere(server: ServerState, device: ModelDevice, planId: string): boolean {
  const { copy, record: text, aside } = heldHere(device, null, NOBODY, VENUE.id, planId);
  if (copy === null || text === null) return false;
  const { base, unanswered, personDecides, setAside } = JSON.parse(text) as BridgeRecordV1;
  const version = server.plans[planId]?.versions.find(({ revision }) => revision === base?.revision);
  const isIt = version !== undefined && (version.by === "older planner" || holds(version.document, copy, wordsTaken(server, planId), false));
  return !isIt || unanswered.length > 0 || personDecides !== false || (setAside.length > 0 && aside.length > 0);
}

/** 2. Not misreported: each word on a page against what is so. And 4: "Saved" is never reached with a save unanswered. */
function untrue({ server, devices, onTheirWay, meant }: Seen, page: PageSeen): readonly string[] {
  const device = devices[page.device];
  if (page.state === "opening" || device === undefined) return [];
  const wrong: string[] = [];
  const say = (what: string): void => { wrong.push(`true: ${page.name} says ${page.state}${page.cause === null ? "" : ` (${page.cause})`}, and ${what}`); };
  if (page.keptOn !== (page.memory === null ? "device" : "tab")) say(`the work is ${page.memory === null ? "on the device" : "in this tab only"}`);
  const { copy, record: text } = heldHere(device, page.memory, page.person, VENUE.id, page.planId);
  if (copy === null || text === null) {
    if (!page.saysFault && !page.behind) say("the device's records are gone");
    return wrong;
  }
  const record = JSON.parse(text) as BridgeRecordV1;
  const plan = server.plans[page.planId];
  const { from } = page;
  // What they have opened they are not told of again: they are asked about it, or have answered.
  const here = meant.filter((one) => one.device === page.device && one.planId === page.planId);
  // Changed with nobody signed in, and changed back: what is before them is that very work.
  const before = (room: string): boolean => here.some((one) => one.from === fromOf(page.device, page.person) && one.room === room);
  const opened = here.some((one) => one.person === NOBODY && (before(one.room) || one.openedBy.some(({ person }) => person === page.person)));
  if (page.person !== NOBODY && !opened && page.knowsNobodys && !page.saysNobodys && page.cause !== "gone" && page.cause !== "no-access" && page.cause !== "sign-in-or-not-found" && isOpenTo(server, page.planId, { person: page.person, secret: null }) && nobodysHere(server, device, page.planId)) say("nothing says that work from when nobody was signed in is on this device");
  const wordless = plan === undefined || plan.removals > FIRST_REMOVALS;
  const base = record.base?.revision ?? 0;
  const version = plan?.versions.find((one) => one.revision === base);
  // A piece the older planner wrote with no new revision is seen at the next load, and not before. A note that this reader is not given is not missing from their page, nor one that they were not given when the page was opened.
  const shows = (notes: boolean): boolean => version !== undefined && (version.by === "older planner" || holds(version.document, copy, wordless, notes));
  const same = shows(page.notesShown && record.base?.withheld.includes("notes") !== true);
  // With words taken out, two texts that differ in their words alone may be one version or two: only the same words are "nothing is owed".
  const sameWords = version !== undefined && layoutOfVersion(version.document, false) === layoutOfRoom(copy, false);
  const canLand = onTheirWay.some((save) => {
    const to = server.plans[save.planId];
    return save.from === from && save.planId === page.planId && to !== undefined && currentOf(to).revision === save.expectedRevision && to.removals === save.removals;
  });
  switch (page.state) {
    case "saved":
    case "view-only":
      if (page.saysRefused || page.behind) break;
      // While the plan is with the venue nobody's save is stored: one without an answer waits for nothing, and is settled when the plan is open again.
      if (!page.saysAtVenue) {
        if (record.unanswered.length > 0) say("a save is unanswered");
        if (canLand) say("a save of this device can still be stored");
      }
      if (plan !== undefined && !same) say("the platform holds another plan at that revision");
      // The platform has said who they are, and that they may read them.
      else if (page.state === "saved" && !page.saysReload && record.about.reader !== "link" && !shows(page.notesShown)) say("nothing says that the plan has notes which are not here");
      if (plan?.versions.some((one) => one.revision > base && one.by === from) === true) say("the platform holds a later save of this device's");
      break;
    case "saving":
      if (!page.behind && !page.asks && sameWords && record.unanswered.length === 0 && !record.dropped.any && record.personDecides === false) say("nothing is owed");
      break;
    case "changed-elsewhere":
      // One the older planner wrote over with no new revision has changed since, and only its digest says so.
      if (page.cause === "newer" && !page.asksWhose && plan !== undefined && !page.behind && record.base !== null && currentOf(plan).revision === base && currentOf(plan).by !== "older planner" && record.unanswered.length === 0) say("the plan is the version this work was made from");
      if (page.asksWhose && record.personDecides !== "opened") say("this work was made here by somebody who had signed in");
      break;
    case "not-saved":
      if (page.cause === "gone" && plan !== undefined) say("the plan is there");
      break;
  }
  return wrong;
}

/** Everything that is wrong at one moment. */
export function wrongIn(seen: Seen): readonly string[] {
  return [
    ...seen.meant.flatMap((meant) => lost(seen, meant)),
    ...seen.pages.filter(({ asleep }) => !asleep).flatMap((page) => untrue(seen, page)),
    ...seen.faults.map((fault) => `exposed: ${fault}`),
  ];
}
