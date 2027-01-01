import { isEmptyPlanBrief } from "@omnitwin/types/plan-brief";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { planListedTexts } from "@omnitwin/types/plan-texts";
import { couldBeShown } from "../../core/protocol/loaded.js";
import { NOBODY } from "../../core/records/scope.js";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import { heldHere, type ModelDevice } from "./records.js";
import { currentOf, digestFor, isOpenTo, showsNotes, VENUE, type ServerState, type ServerVersion } from "./server.js";

// ---------------------------------------------------------------------------
// The judge. It reads the texts on the devices, the versions on the platform
// and what each page shows, and compares them with its own account of what
// each person did and was shown. It uses none of the machine's digests or
// verdicts, and the platform's own only to say whether two rooms are the same.
// Of the bridge's own record it reads the revision the work was made from,
// whether that was read without the plan's notes, and what the record says is
// unsent: a page is held to those as well.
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
  /** A copy of nobody's work that they asked to see, with nothing changed in it: theirs to keep or let go. The work itself is its maker's. */
  readonly copied: boolean;
  /** Of nobody's work: who has asked to see it, and as it was then. */
  readonly openedBy: readonly { readonly person: string; readonly room: string }[];
  /** It was made in a room that was read without the plan's notes: that they are not in it says nothing of what its person wants, whoever may read them since. */
  readonly unread: boolean;
  /** Of what only one tab holds: the work on the device that it was made from. The device can come to have the tab's in its place, and nothing is lost by that. */
  readonly over?: string | null;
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
  /** It says that the work is kept, on the device or in the tab. */
  readonly saysKept: boolean;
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
  /** It says that the saved plan differs from their version, and nothing of a change that somebody has made to it. */
  readonly saysDiffers: boolean;
  /** Who it says has changed the plan: "You", or a name. */
  readonly saysWho: string | null;
  /** It says that the event's details stay where they are, on the device or in the tab. */
  readonly saysEventStays: boolean;
  /** That work stands as it did when this page last looked for it. */
  readonly knowsNobodys: boolean;
  /** It asks for a reload. */
  readonly saysReload: boolean;
  /** Something has happened that the browser has not told it of yet, or a change of the last seconds has not been looked at. */
  readonly behind: boolean;
  /** A request of its own is out: what was changed meanwhile is looked at when that is answered. */
  readonly asks: boolean;
  /** Names of guests are to go to the platform, and the plan itself may be saved long since. */
  readonly owesGuests: boolean;
}

export interface Seen {
  readonly server: ServerState;
  readonly devices: readonly ModelDevice[];
  readonly meant: readonly Meant[];
  readonly pages: readonly PageSeen[];
  /** Every save on its way that has not reached the platform. */
  readonly onTheirWay: readonly { readonly from: string; readonly planId: string; readonly expectedRevision: number; readonly removals: number; readonly baseDigest: string }[];
  readonly faults: readonly string[];
  /** What is wrong about sending the plan (sends.ts). */
  readonly sends?: readonly string[];
  /** What is wrong about whose account it is in (in-account.ts). */
  readonly accounts?: readonly string[];
}

/** Whose work: a person's at one device, or, once the device would not keep it, what one tab of it holds. */
export const fromOf = (device: number, person: string, onlyIn: string | null = null): string => `device ${String(device)}, ${person}${onlyIn === null ? "" : `, only in ${onlyIn}`}`;
/** The count of removals a plan begins at here. */
export const FIRST_REMOVALS = 1;

/** The reasons that mean it is with the venue, or past it. */
export const atVenue = (reason: string | null): boolean => reason !== null && ["sent", "in-review", "approved", "archived", "snapshot"].includes(reason);

type Piece = PlanSentDocumentV1["room"]["pieces"][number];
type Member = NonNullable<Piece["stacked"]>[number];

type Brief = PlanSentDocumentV1["brief"];
/** An event as the judge compares it: null where nobody has given anything, or only words. */
function eventOf(brief: Brief, wordless: boolean): Brief {
  const left = brief === null || !wordless ? brief : { ...brief, title: "", schedule: brief.schedule.map((activity) => ({ ...activity, use: "" })) };
  return left === null || isEmptyPlanBrief(left) ? null : left;
}
const sameEvent = (one: Brief, other: Brief, wordless: boolean): boolean => JSON.stringify(inOrder(eventOf(one, wordless))) === JSON.stringify(inOrder(eventOf(other, wordless)));
const inOrder = (brief: Brief): unknown => (brief === null ? null : [brief.title, brief.date, brief.guests, brief.exclusive, brief.schedule.map((activity) => Object.entries(activity).sort(([a], [b]) => a.localeCompare(b))), brief.flow ?? null]);
const eventIn = (room: string): Brief => (JSON.parse(room) as PlanSentDocumentV1 | null)?.brief ?? null;

/** A document as the judge compares it: each piece and what a person did to it, in order, and what the event is, read off the text and by no digest. `notes`: whoever is not given the notes is not given the event either. */
export function layoutOf(document: PlanSentDocumentV1, wordless = false, notes = true): string {
  const one = (piece: Piece | Member): readonly unknown[] => [
    piece.id, piece.assetDefinitionId, piece.positionX, piece.positionY, piece.positionZ, piece.rotationY, piece.scale,
    ...(wordless ? [] : [piece.notes === "" || !notes ? null : piece.notes ?? null, piece.label ?? null, piece.chairStyle ?? null, piece.centerpiece ?? null]),
  ];
  const pieces = document.room.pieces.map((piece) => [one(piece), (piece.stacked ?? []).map(one)]);
  const event = notes ? inOrder(eventOf(document.brief, wordless)) : null;
  return JSON.stringify(event === null ? pieces : [...pieces, event]);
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
  // Tables of theirs that came back with what that version says of the event, where they had taken theirs away: they are these tables still.
  const cameWithAnEvent = (one: Meant): boolean => one.unread && eventOf(eventIn(one.room), wordless) === null && layoutOfRoom(one.room, wordless) === layoutOfRoom(withoutEvent(before), wordless);
  const same = (one: Meant): boolean => one.room === before || (wordless && layoutOfRoom(one.room, true) === layoutOfRoom(before, true)) || (mine(one) && cameWithAnEvent(one));
  // What only one tab holds was made from what the device has of the same person's.
  const [own1, onDevice] = [meant.find((one) => mine(one) && same(one)), meant.find((one) => one.device === who.device && one.person === who.person && one.planId === who.planId && same(one))];
  const over = who.from === fromOf(who.device, who.person) ? null : own1?.over ?? onDevice?.room ?? null;
  // Changed, and changed back to the very work of nobody's that they opened: they have made nothing of their own.
  const copied = meant.some((one) => one.device === who.device && one.person === NOBODY && one.planId === who.planId && one.room === room && one.openedBy.some((by) => by.person === who.person && by.room === room));
  // Beside a plan whose own event they are not given, theirs is never set aside: it stands where it is, and a change of it is one of all of it.
  const [was, is] = [eventIn(before), eventIn(room)];
  const eventNow = (one: Meant): Meant => (mine(one) && one.unread && (own1 ?? onDevice ?? who).unread && JSON.stringify(was) !== JSON.stringify(is) && sameEvent(eventIn(one.room), was, wordless) ? { ...one, room: JSON.stringify({ ...JSON.parse(one.room) as PlanSentDocumentV1, brief: is }) } : one);
  return [...meant.filter((one) => !mine(one) || (one.mayBeAside && !same(one))).map(eventNow), { ...who, room, mayBeAside: choosing, copied, openedBy: own1?.openedBy ?? [], unread: (own1 ?? onDevice)?.unread ?? who.unread, over }];
}

/** What was made there with nobody signed in has been shown to them, as it stands now. */
const givenTo = (meant: readonly Meant[], { device, person, planId }: Pick<Meant, "device" | "person" | "planId">): readonly Meant[] =>
  meant.map((one) => (one.planId === planId && one.from === fromOf(device, NOBODY) ? { ...one, openedBy: [...one.openedBy, { person, room: one.room }] } : one));

/**
 * They have asked to see it. `copied`: it is on their screen, and that copy is theirs to keep or let go, whether or not its
 * maker had asked for another version that never came. The work is its maker's still, and nothing takes it from there.
 * The same tables say it only where the event is the same too, or where one of the two has none or theirs stands beside
 * it: they may have gone on from those tables long since, and only what was left beside the plan have come now.
 * What the platform holds already is no work of anybody's any more.
 */
export function openedCopy({ server, devices, meant, met }: { readonly server: ServerState; readonly devices: readonly ModelDevice[]; readonly meant: readonly Meant[]; readonly met: readonly Met[] }, { device, person, planId }: Pick<Meant, "device" | "person" | "planId">, copied: boolean): { readonly meant: readonly Meant[]; readonly met: readonly Met[] } {
  const [before, from] = [fromOf(device, NOBODY), fromOf(device, person)];
  const there = devices[device];
  const copy = there === undefined ? null : heldHere(there, null, NOBODY, VENUE.id, planId).copy;
  // What they had said of the event themselves, beside one that they were not shown, stands there with it, also when it is shown to them since.
  const isUnshown = !isShown(server, { person, planId, secret: there?.secrets.get(planId) ?? null });
  // It is never set aside with the tables, so it stands there after they have chosen another version too. Shown the plan's since, they have set aside theirs with it.
  const wordless = wordsTaken(server, planId), aside = there === undefined || isUnshown ? [] : heldHere(there, null, person, VENUE.id, planId).aside.map(eventIn);
  const given = meant.filter((one) => one.from === from && one.planId === planId && (one.unread || isUnshown) && !(one.mayBeAside && aside.some((event) => event !== null && sameEvent(event, eventIn(one.room), wordless))));
  const own = [...given.filter((one) => !one.mayBeAside), ...given.filter((one) => one.mayBeAside).reverse()].map((one) => eventIn(one.room)).find((event) => event !== null) ?? null;
  const withOwn = (room: string): string => (own === null ? room : JSON.stringify({ ...JSON.parse(room) as PlanSentDocumentV1, brief: own }));
  const theirs = there === undefined || own !== null ? null : eventIn(heldHere(there, null, person, VENUE.id, planId).copy ?? "null");
  const came = copied && (copy === null || theirs === null || eventIn(copy) === null || sameEvent(eventIn(copy), theirs, wordless));
  const work = came ? meant.filter((one) => one.planId === planId && one.from === before && (!one.mayBeAside || (copy !== null && sameRoom(server, planId, one.room, copy))) && !onServer(server, one)) : [];
  return {
    meant: [
      ...givenTo(meant, { device, person, planId }).filter((one) => one.planId !== planId || one.from !== from || one.mayBeAside || (work.length === 0 && !(came && onServer(server, one)))),
      ...work.map((one) => ({ ...one, room: withOwn(one.room), from, person, mayBeAside: false, copied: own === null, openedBy: [] })),
    ],
    met: withMet(met, { device, person, planId }, [
      ...met.filter((one) => one.device === device && one.person === NOBODY && one.planId === planId).map(({ version }) => version),
      ...(server.plans[planId]?.versions ?? []).filter(({ by }) => by === before).map(asItStands),
    ]),
  };
}

/**
 * They have asked to see it, and what came is what it says of the event and nothing else: its tables are kept already, by
 * them. It stands over a version of the plan, which they have before them with it. What they made themselves before is
 * then not what they keep, if they keep this: it stands where it was saved, or was set aside. A version that nobody had set
 * aside comes with it, so none of that work is told of again as it stands now.
 */
export function openedEvent({ server, meant, met }: { readonly server: ServerState; readonly meant: readonly Meant[]; readonly met: readonly Met[] }, { device, person, planId }: Pick<Meant, "device" | "person" | "planId">, work: string, theirs: string): { readonly meant: readonly Meant[]; readonly met: readonly Met[] } | null {
  const from = fromOf(device, person);
  const under = (server.plans[planId]?.versions ?? []).filter(({ document }) => document.brief === null && layoutOfVersion(document, false) === layoutOfRoom(withoutEvent(theirs), false));
  if (under.length === 0 || eventIn(work) === null || !sameEvent(eventIn(work), eventIn(theirs), false) || sameRoom(server, planId, withoutEvent(work), withoutEvent(theirs))) return null;
  return {
    meant: [...givenTo(choseAnother(meant, from, planId), { device, person, planId }), { from, device, person, planId, secret: null, room: theirs, mayBeAside: false, copied: true, openedBy: [], unread: false, over: null }],
    met: withMet(met, { device, person, planId }, under.map(asItStands)),
  };
}

/** Words have been taken out of the plan since it was made: what is compared from then on is the rest. Of a plan that is gone nobody can say. */
export const wordsTaken = (server: ServerState, planId: string): boolean => (server.plans[planId]?.removals ?? Infinity) > FIRST_REMOVALS;

/** Whether the platform gives them the plan's notes, and its event. */
export const isShown = (server: ServerState, { person, planId, secret }: Pick<Meant, "person" | "planId" | "secret">): boolean => showsNotes(server, planId, { person: person === NOBODY ? null : person, secret });

/** A room without its event: beside one that they are not shown, that is judged by itself. */
export const withoutEvent = (room: string): string => (eventIn(room) === null ? room : JSON.stringify({ ...JSON.parse(room) as PlanSentDocumentV1, brief: null }));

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
 * place, any version will do, also the one it was made from: it stands in the plan's history. A version that was brought
 * back is none that they made, and what they make after it on a page that has not heard of it is made from the one before.
 */
export function onServer(server: ServerState, meant: Meant): boolean {
  const plan = server.plans[meant.planId];
  if (plan === undefined) return false;
  const wordless = wordsTaken(server, meant.planId);
  const from = meant.mayBeAside ? 0 : plan.versions.map((version) => (version.back === undefined ? version.by : null)).lastIndexOf(meant.from);
  const notesShown = !meant.unread && showsNotes(server, meant.planId, { person: meant.person === NOBODY ? null : meant.person, secret: meant.secret });
  return plan.versions.slice(Math.max(0, from)).flatMap((version) => [version.document, ...(version.before ?? [])]).some((document) => holds(document, meant.room, wordless, notesShown));
}

// --- What they were shown ---------------------------------------------------

/**
 * A version that somebody at one device had before them: their work was made from it, or the page named it when they
 * pressed "Keep mine". Or the id of a save they sent: another device can make the very same of the same version, and that
 * save has the same id. Or what such a save held: somebody else can come to the very same room by a way of their own.
 */
export interface Met { readonly device: number; readonly person: string; readonly planId: string; readonly version: string }

/** What a save held of a plan whose event it was not given: what the platform kept beside it was not written over. */
const withoutItsEvent = (document: PlanSentDocumentV1): PlanSentDocumentV1 => ({ ...document, brief: null });

/** What a save held, but for the notes: of those the platform lets nobody take away one that they were not given. */
export const holding = (document: PlanSentDocumentV1): string => `the room ${digestFor(document, ["notes"])}`;
/** The same but for all its words: once some have been taken out of the plan, what was sent no longer has the words that stand. */
export const holdingWordless = (document: PlanSentDocumentV1): string => `the layout ${layoutOfVersion(document, true)}`;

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

/** The version that a page's words name when they ask: so many saved since the one this work was made from, or that one itself, written over in place, where the plan has no later one. Where nobody knows which it was made from, they name the newest and give no number. Beside a version of theirs that they brought back a page says only that the two differ: that names the one this work was made from, as it stands now, and no later one. */
export function named(server: ServerState, planId: string, detail: string | null, base: number | null): readonly string[] {
  const plan = server.plans[planId];
  if (plan === undefined || detail === null) return [];
  if (base !== null && /The saved plan differs from your version\./u.test(detail)) return plan.versions.filter(({ revision }) => revision === base).map(asItStands);
  if (!/(?:This plan was changed|changed this plan) (?:today at|on .+ at|elsewhere)/u.test(detail)) return [];
  const count = Number(/([\d,]+) versions have been saved since the one you changed\./u.exec(detail)?.[1]?.replaceAll(",", "") ?? 1);
  const newest = currentOf(plan).revision;
  const which = base === null ? newest : Math.min(base + count, newest);
  return plan.versions.filter(({ revision }) => revision === which).map(asItStands);
}

/** Who a page says has changed the plan, where it says so: other lines can stand before that one. */
export const whoChangedIt = (detail: string | null): string | null => /(?:^|\. )([^.]+) changed the plan (?:at|elsewhere)/u.exec(detail ?? "")?.[1] ?? null;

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
  const keptItsEvent = sameEvent(currentOf(is).document.brief, over.document.brief, false);
  const isHeldBy = (version: string, document: PlanSentDocumentV1): boolean => version === holding(document) || (wordsTaken(server, planId) && version === holdingWordless(document));
  const known = met.some(({ device, person, planId: of, version }) => of === planId && fromOf(device, person) === whose(from) && (version === asItStands(over) || version === over.saveId || isHeldBy(version, over.document) || (keptItsEvent && isHeldBy(version, withoutItsEvent(over.document)))
    // Somebody changed it and changed it back: what stands is, to the last letter, a version that they had before them.
    || was.versions.some((one) => version === asItStands(one) && layoutOfVersion(one.document, false) === layoutOfVersion(over.document, false))));
  return known || over.by === "made" || whose(over.by) === whose(from) || nothingGone(over, currentOf(is)) ? null : `${from} saved over version ${asItStands(over)}, which their page never named`;
}

// --- The judgement -----------------------------------------------------------

/**
 * What somebody gave of the event beside a plan whose own they are not shown: no request carries it, so it is on their
 * device, in their copy or in a version set aside, unless the platform has the very same. It is one for all that they
 * made of the plan there: where they have written on in it since, as they can in a tab on a device that takes no more, what
 * they made of it is what has to stand.
 */
function lostEvent(server: ServerState, meant: Meant, here: readonly (string | null)[], since: readonly string[]): readonly string[] {
  const wordless = wordsTaken(server, meant.planId);
  const event = eventIn(meant.room);
  if (eventOf(event, wordless) === null) return [];
  const there = (server.plans[meant.planId]?.versions ?? []).flatMap(({ document, before = [] }) => [document, ...before]).map(({ brief }) => brief);
  const stands = here.flatMap((room) => (room === null ? [] : [eventIn(room)]));
  const isKept = [...there, ...stands].some((one) => sameEvent(one, event, wordless)) || since.some((room) => stands.some((one) => sameEvent(one, eventIn(room), wordless)));
  return isKept ? [] : [`kept: the event's details that ${meant.from} gave are nowhere`];
}

/** 1. Kept: what a person made is what the platform holds of theirs, or is on their device, or was set aside there after they chose another. */
function lost({ server, devices, pages, meant: all }: Seen, meant: Meant): readonly string[] {
  const device = devices[meant.device];
  // They let go of what they had only looked at. The work it was a copy of is judged by itself.
  if (device === undefined || (meant.copied && meant.mayBeAside)) return [];
  const wordless = wordsTaken(server, meant.planId);
  const memory = pages.find((page) => page.from === meant.from)?.memory ?? null;
  const { copy, aside } = heldHere(device, memory, meant.person, VENUE.id, meant.planId);
  const isUnshown = meant.unread || !isShown(server, meant);
  const since = all.slice(all.indexOf(meant) + 1).filter((one) => one.planId === meant.planId && one.unread && (one.from === meant.from || one.from.startsWith(`${meant.from}, only in `))).map((one) => one.room);
  const event = isUnshown ? lostEvent(server, meant, [copy, ...aside], since) : [];
  if (event.length > 0 || onServer(server, meant)) return event;
  const bare = isUnshown ? withoutEvent : (room: string): string => room;
  const same = (room: string): boolean => layoutOfRoom(bare(room), wordless) === layoutOfRoom(bare(meant.room), wordless);
  if ((copy !== null && same(copy)) || (meant.mayBeAside && aside.some(same))) return [];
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
function untrue({ server, devices, pages, onTheirWay, meant }: Seen, page: PageSeen): readonly string[] {
  const device = devices[page.device];
  if (page.state === "opening" || device === undefined) return [];
  const wrong: string[] = [];
  const say = (what: string): void => { wrong.push(`true: ${page.name} says ${page.state}${page.cause === null ? "" : ` (${page.cause})`}, and ${what}`); };
  if (page.keptOn !== (page.memory === null ? "device" : "tab")) say(`the work is ${page.memory === null ? "on the device" : "in this tab only"}`);
  const { copy, record: text } = heldHere(device, page.memory, page.person, VENUE.id, page.planId);
  if (copy === null || text === null) {
    // Of a plan that is not open to them any more there is nothing to read again: that is what the page says then.
    const outOfReach = page.cause === "no-access" || page.cause === "gone" || page.cause === "sign-in-or-not-found";
    if (!page.saysFault && !page.behind && (!outOfReach || page.saysKept)) say("the device's records are gone");
    return wrong;
  }
  const record = JSON.parse(text) as BridgeRecordV1;
  const plan = server.plans[page.planId];
  const { from } = page;
  // What they have opened they are not told of again: they are asked about it, or have answered.
  const here = meant.filter((one) => one.device === page.device && one.planId === page.planId);
  // Changed with nobody signed in, and changed back: what is before them is that very work.
  const before = (room: string): boolean => here.some((one) => one.from === fromOf(page.device, page.person) && one.room === room);
  // An event of nobody's, beside a plan whose own nobody was given, takes no other's place: it stands where it was, like a guest list.
  const opened = here.some((one) => {
    const bare = one.unread || !isShown(server, one) ? withoutEvent : (room: string): string => room;
    return one.person === NOBODY && (before(one.room) || one.openedBy.some(({ person, room }) => person === page.person && sameRoom(server, page.planId, bare(room), bare(one.room))));
  });
  if (page.person !== NOBODY && !opened && page.knowsNobodys && !page.saysNobodys && page.cause !== "gone" && page.cause !== "no-access" && page.cause !== "sign-in-or-not-found" && isOpenTo(server, page.planId, { person: page.person, secret: null }) && nobodysHere(server, device, page.planId)) say("nothing says that work from when nobody was signed in is on this device");
  const wordless = plan === undefined || plan.removals > FIRST_REMOVALS;
  const base = record.base?.revision ?? 0;
  const version = plan?.versions.find((one) => one.revision === base);
  // A piece the older planner wrote with no new revision is seen at the next load, and not before. A note that this reader is not given is not missing from their page, nor one that they were not given when the page was opened.
  const shows = (notes: boolean): boolean => version !== undefined && (version.by === "older planner" || holds(version.document, copy, wordless, notes));
  const same = shows(page.notesShown && record.base?.withheld.includes("notes") !== true);
  // With words taken out, two texts that differ in their words alone may be one version or two: only the same words are "nothing is owed".
  // And not of a version that words went from after the plan had gone on: nothing here says any more what it looks like, so where all that they had changed was a word that went, they are asked.
  const sameWords = version !== undefined && record.base?.layout !== "" && layoutOfVersion(version.document, false) === layoutOfRoom(copy, false);
  const canLand = onTheirWay.some((save) => {
    const to = server.plans[save.planId];
    // One written over in place keeps its number, and only its digest says that it is no longer what the save was made from.
    return save.from === from && save.planId === page.planId && to !== undefined && currentOf(to).revision === save.expectedRevision && to.removals === save.removals
      && [[], ["notes"] as const, ["brief"] as const, ["notes", "brief"] as const].some((withheld) => digestFor(currentOf(to).document, withheld) === save.baseDigest);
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
      if (page.state === "saved" && record.base?.withheld.includes("brief") === true && eventIn(copy) !== null && !page.saysEventStays) say("nothing says that the event's details stay here");
      if (plan !== undefined && !same) say("the platform holds another plan at that revision");
      // The platform has said who they are, and that they may read them. Where the version was only ever read by its link nothing on the device tells that it had any: the tab that asks the platform hears of it, and of a newer version it offers that. A tab beside it goes by the device.
      else if (page.state === "saved" && !page.saysReload && record.about.reader !== "link" && !shows(page.notesShown)
        && (couldBeShown(record) || !pages.some((one) => one !== page && !one.asleep && one.saysReload && one.device === page.device && one.person === page.person && one.planId === page.planId))) say("nothing says that the plan has notes which are not here");
      // Of a version they brought back the sheet of earlier versions speaks: that no answer came of it, or that the plan has moved on.
      if (plan?.versions.some((one) => one.revision > base && one.by === from && one.back === undefined) === true) say("the platform holds a later save of this device's");
      break;
    case "saving":
      // Of words that have gone since this page read the plan it knows nothing yet: what they took out here may be the very thing that went there.
      if (!page.behind && !page.asks && !page.owesGuests && sameWords && plan?.removals === record.base?.removals && record.unanswered.length === 0 && !record.dropped.any && record.personDecides === false) say("nothing is owed");
      break;
    case "changed-elsewhere":
      // One the older planner wrote over with no new revision has changed since, and only its digest says so.
      if (page.cause === "newer" && !page.asksWhose && !page.saysDiffers && plan !== undefined && !page.behind && record.base !== null && currentOf(plan).revision === base && currentOf(plan).by !== "older planner" && record.unanswered.length === 0) say("the plan is the version this work was made from");
      if (page.saysDiffers && record.personDecides !== true) say("no version of theirs was brought back");
      // Their own change, made on another device, is theirs in these words too, and nobody else's is.
      if (page.saysWho !== null && plan?.versions.some((one) => one.revision >= base && (one.person === page.person ? page.saysWho === "You" : page.saysWho === server.names[one.person ?? one.by])) === false) say(`somebody else than ${page.saysWho} has changed it`);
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
    ...seen.sends ?? [],
    ...seen.accounts ?? [],
  ];
}
