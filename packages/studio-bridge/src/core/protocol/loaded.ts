import { planDocumentDigest, sha256Hex, studioFurnishes, type PlanDocumentV1, type PlanEnvelopeHead, type PlanEnvelopeV1 } from "@omnitwin/types";
import { tableNumbering } from "@omnitwin/types/plan-projection";
import type { PlanWithheldSection } from "@omnitwin/types/plan-envelope";
import { PLAN_BRIEF_TEXT_FIELDS, planListedTexts, type PlanListedText, type PlanPieceTextField } from "@omnitwin/types/plan-texts";
import type { BridgeRecordV1, ComposeResult, Decision, EventHere, PlanAbout, PlanBase } from "../records/types.js";
import { olderSigns } from "./signs.js";
import { isAnswered } from "./phase.js";
import type { Loaded, Places, VenuesAnswer } from "./state.js";

// ---------------------------------------------------------------------------
// What the bridge keeps of an answer to a load.
// ---------------------------------------------------------------------------

/** The pieces whose note this reader was not given, in the document's order. The mark goes no further than this list. */
export function heldIdsOf(document: PlanDocumentV1): readonly string[] {
  return document.room.pieces.flatMap((piece) => [piece, ...(piece.stacked ?? [])]).flatMap((piece) => (piece.noteHeld === true ? [piece.id] : []));
}

/** The same held set has the same token, whichever load gave it, so a page goes on committing after a save of its own. */
export function heldTokenOf(ids: readonly string[]): string {
  return sha256Hex(JSON.stringify([...ids].sort())).slice(0, 16);
}

/** Each decision with the base its piece is stacked on, or null for one that stands on the floor. */
function decisionsOf(envelope: PlanEnvelopeHead, document: PlanDocumentV1 | null): readonly Decision[] {
  const bases = new Map((document?.room.pieces ?? []).flatMap((piece) => (piece.stacked ?? []).map((member) => [member.id, piece.id] as const)));
  return envelope.decisions.map((decision) => ({ ...decision, memberOf: bases.get(decision.id) ?? null }));
}

/** What is known of a plan of nobody's once it is in an account, before anything more has been read of it. */
export const inAnAccount = (about: PlanAbout): PlanAbout => ({ ...about, class: "owned", canClaim: false, removedAfterHours: null });

export function aboutOf(envelope: PlanEnvelopeHead, document: PlanDocumentV1 | null): PlanAbout {
  const { plan, venue, space, access, review, limits, enquiry } = envelope;
  return {
    id: plan.id, code: plan.code, name: plan.name, class: plan.class, revision: plan.revision, format: plan.format, guestCount: plan.guestCount,
    venue: { id: venue.id, slug: venue.slug, name: venue.name },
    space: { slug: space.slug, name: space.name, widthM: space.widthM, lengthM: space.lengthM, heightM: space.heightM, outline: space.floorPlanOutline },
    reader: access.as, mode: access.mode, viewReason: access.viewReason, reviewStatus: review.status, canWithdraw: access.can.withdraw,
    canSend: access.can.send, changesUnderReview: access.can.changeUnderReview, canShare: access.can.share, answeredAt: review.answeredAt, sentAt: review.sentAt, savedSinceSent: review.savedSinceSent,
    sentVersion: review.sentVersion, approvedVersion: review.approvedVersion,
    enquiry: enquiry === null ? null : { at: enquiry.sentAt, revision: enquiry.savedSince ? null : plan.revision, by: enquiry.keyDigest, version: enquiry.version },
    canClaim: access.can.claim, removedAfterHours: plan.removedAfterHours,
    limits: { pieces: limits.pieces, bodyBytes: limits.bodyBytes },
    decisions: decisionsOf(envelope, document),
    olderTableNumbers: document === null ? [] : olderSigns(document),
    tableNumbering: document === null ? "none" : tableNumbering(document),
  };
}

/** What the venue has answered, as this reading gives it. */
export const answerOf = ({ review: { status, answeredAt, note } }: PlanEnvelopeHead): VenuesAnswer | null => (isAnswered(status) ? { status, at: answeredAt, note } : null);

/** Whether it is one of the event's texts, and no piece's. */
export const isOfTheEvent = ({ field }: Pick<PlanListedText, "field">): boolean => (PLAN_BRIEF_TEXT_FIELDS as readonly string[]).includes(field);

/** Where in the plan these texts stand. */
export function placesOf(texts: readonly Pick<PlanListedText, "id" | "field">[]): Places {
  return { pieces: new Set(texts.filter((text) => !isOfTheEvent(text)).map(({ id }) => id)).size, event: texts.some(isOfTheEvent) };
}

/** The document with every listed text left out, and its event with them, which not every reader of the plan is given (4.6). */
export function withoutWords(document: PlanDocumentV1): PlanDocumentV1 {
  const bare = <T extends { readonly [Field in PlanPieceTextField]?: string | null | undefined }>(piece: T): T => {
    const { notes: _notes, label: _label, chairStyle: _style, centerpiece: _centre, ...rest } = piece;
    return rest as T;
  };
  const pieces = document.room.pieces.map((piece) => {
    const base = bare(piece);
    return base.stacked === undefined ? base : { ...base, stacked: base.stacked.map(bare) };
  });
  return { ...document, room: { ...document.room, pieces }, brief: null };
}
/** The room of a document alone: a new word of the event, or on a piece, makes no other one. */
export const layoutOf = (document: PlanDocumentV1): string => planDocumentDigest(withoutWords(document));

export function loadedOf(envelope: PlanEnvelopeV1): Loaded {
  const { document } = envelope;
  const heldIds = heldIdsOf(document);
  const base: PlanBase = {
    revision: envelope.plan.revision, digest: envelope.digest, layout: layoutOf(document), removals: envelope.plan.removals, withheld: envelope.access.withheld,
    texts: planListedTexts(document), heldIds, heldToken: heldTokenOf(heldIds),
    savedAt: envelope.plan.savedAt, checkedAt: envelope.serverNow, ownLastSave: false,
  };
  return { about: aboutOf(envelope, document), base, document };
}

/** The base of a plan just made: an empty one, nothing withheld from the person who made it, and no word in it. */
export function baseOfNewPlan(made: { readonly digest: string; readonly removals: number; readonly savedAt: string }): PlanBase {
  return {
    revision: 1, digest: made.digest, layout: made.digest, removals: made.removals, withheld: [], texts: [], heldIds: [], heldToken: heldTokenOf([]),
    savedAt: made.savedAt, checkedAt: made.savedAt, ownLastSave: false,
  };
}

/**
 * A base with the notes this device sent that its reader is not shown again: the server's version names them only as
 * held, and they are on this device. When notes are taken out of the plan, these go with the others. So it is with an
 * event that they were given once: whoever goes from the plan by name goes from what is here of it.
 */
export function withOwnNotes(base: PlanBase, known: readonly PlanListedText[]): PlanBase {
  const own = known.filter((text) => (text.field === "notes" ? base.heldIds.includes(text.id) : isOfTheEvent(text) && base.withheld.includes("brief")) && !base.texts.some((other) => other.id === text.id && other.field === text.field));
  return own.length === 0 ? base : { ...base, texts: [...base.texts, ...own] };
}

/** What a reader who is not given the plan's notes and its event is given of it all the same. */
const isGivenToAll = (text: PlanListedText): boolean => text.field !== "notes" && !isOfTheEvent(text);

/**
 * The base of work that was made from a version read with the plan's notes, where its reader is given the plan without
 * them by now: that very version as they are given it, and the notes they know. Nobody has changed the plan.
 */
export function asGivenNow(base: PlanBase, server: PlanBase): PlanBase {
  if (base.withheld.includes("notes") || !server.withheld.includes("notes") || base.revision !== server.revision || base.layout !== server.layout) return base;
  const others = ({ texts }: PlanBase): string => JSON.stringify(texts.filter(isGivenToAll));
  const noted = base.texts.flatMap(({ id, field }) => (field === "notes" ? [id] : []));
  return others(base) === others(server) && heldTokenOf(noted) === server.heldToken ? withOwnNotes({ ...server, ownLastSave: base.ownLastSave }, base.texts) : base;
}

/** The base after a save of this device's: the version the server says it made, and the held set with every piece whose note went with it. */
export function baseAfterSave(before: PlanBase, answer: { readonly revision: number; readonly digest: string; readonly savedAt: string }, sent: PlanDocumentV1): PlanBase {
  const texts = [...planListedTexts(sent), ...(before.withheld.includes("brief") ? before.texts.filter(isOfTheEvent) : [])];
  const hidden = before.withheld.includes("notes");
  const noted = hidden ? texts.filter((text) => text.field === "notes").map((text) => text.id) : [];
  const heldIds = [...new Set([...before.heldIds, ...noted])];
  return {
    ...before, revision: answer.revision, digest: answer.digest, layout: layoutOf(sent), savedAt: answer.savedAt, checkedAt: answer.savedAt, ownLastSave: true,
    texts, heldIds, heldToken: heldTokenOf(heldIds),
  };
}

type Composed = Extract<ComposeResult, { readonly kind: "document" }>;

/** The notes this copy has for pieces on which that version has none. The platform had them from here: since then somebody has cleared the note, or taken its piece away. */
export const notesGoneFrom = ({ heldIds }: Pick<PlanBase, "heldIds">, copy: Pick<Composed, "keptTexts">): readonly PlanListedText[] => copy.keptTexts.filter(({ id, field }) => field === "notes" && !heldIds.includes(id));

/** The copy as it takes that version's place: the notes that would be on nobody's plan then go with their pieces again (4.6). */
export function withNotesOver(copy: Composed, version: Pick<PlanBase, "heldIds">): Composed {
  const gone = new Map(notesGoneFrom(version, copy).map(({ id, text }) => [id, text]));
  if (gone.size === 0) return copy;
  const noted = <T extends { readonly id: string; readonly notes?: string | undefined }>(piece: T): T => {
    const notes = gone.get(piece.id);
    return notes === undefined ? piece : { ...piece, notes };
  };
  const pieces = copy.document.room.pieces.map((piece) => {
    const own = noted(piece);
    return own.stacked === undefined ? own : { ...own, stacked: own.stacked.map(noted) };
  });
  const document = { ...copy.document, room: { ...copy.document.room, pieces } };
  return { ...copy, document, digest: planDocumentDigest(document), texts: planListedTexts(document), carriesNote: true, keptTexts: copy.keptTexts.filter(({ id }) => !gone.has(id)) };
}

/** The copy as it goes to a plan whose event its reader is not given: without one. What it had stays on the device, and the plan's own stays the plan's. */
export function withoutHeldEvent(copy: Composed, { withheld }: Pick<PlanBase, "withheld">): Composed {
  if (copy.document.brief === null || !withheld.includes("brief")) return copy;
  const document = { ...copy.document, brief: null };
  return { ...copy, document, digest: planDocumentDigest(document), texts: planListedTexts(document), keptTexts: [...copy.keptTexts, ...copy.texts.filter(isOfTheEvent)], event: "here" };
}

/** Somebody else's note, which this reader is not shown, is on a piece that this copy has not, or has a note of its own for: in that version's place it would go. */
export function wouldTakeANote({ document, texts }: Pick<Composed, "document" | "texts">, { heldIds }: Pick<PlanBase, "heldIds">): boolean {
  const standing = new Set(document.room.pieces.flatMap(({ id, stacked }) => [id, ...(stacked ?? []).map((member) => member.id)]));
  const noted = new Set(texts.filter(({ field }) => field === "notes").map(({ id }) => id));
  return heldIds.some((id) => !standing.has(id) || noted.has(id));
}

/** The document as this reader would be given it back: without what is withheld from them (4.6). */
export function digestAsGiven(sent: PlanDocumentV1, digest: string, withheld: readonly PlanWithheldSection[]): string {
  const brief = withheld.includes("brief") ? null : sent.brief;
  if (!withheld.includes("notes")) return brief === sent.brief ? digest : planDocumentDigest({ ...sent, brief });
  const bare = <T extends { readonly notes?: string | undefined }>(piece: T): T => {
    const { notes: _note, ...rest } = piece;
    return rest as T;
  };
  const pieces = sent.room.pieces.map((piece) => {
    const base = bare(piece);
    return base.stacked === undefined ? base : { ...base, stacked: base.stacked.map(bare) };
  });
  return planDocumentDigest({ ...sent, room: { ...sent.room, pieces }, brief });
}

/**
 * The server's version as the copy was read. A copy that was read without the plan's notes stays one, whoever reads the
 * plan now, as when somebody works by its link and then signs in: it is compared with what they would have been given
 * then, and saved as that, so that no note goes from the plan because the copy never had it (4.6). Its event is one more
 * such thing. Of a plan with neither both readers are given the same, unless the person has an event of their own here
 * (`event`), of which the page has said that it stays on this device: no save of this copy's takes it along.
 */
export function asCopyWasRead({ base, document }: Pick<Loaded, "base" | "document">, copy: Pick<PlanBase, "withheld"> | null, event: EventHere): PlanBase {
  if (copy === null || !copy.withheld.includes("notes") || base.withheld.includes("notes")) return base;
  const digest = digestAsGiven(document, base.digest, copy.withheld);
  if (digest === base.digest && event !== "here") return base;
  const heldIds = [...new Set([...base.heldIds, ...base.texts.filter((text) => text.field === "notes").map((text) => text.id)])];
  return { ...base, digest, withheld: copy.withheld, texts: base.texts.filter(isGivenToAll), heldIds, heldToken: heldTokenOf(heldIds), ...(copy.withheld.includes("brief") && (document.brief !== null || event === "here") ? { eventHeld: true as const } : {}) };
}

/** Whether this reader may be shown what is held back from the copy here: by the link alone nobody is. */
export const couldBeShown = ({ about, base }: Pick<BridgeRecordV1, "about" | "base">): boolean => about.reader !== "link" && base !== null && ((base.withheld.includes("notes") && base.heldIds.length > 0) || base.eventHeld === true);

/** The event that stands here is the person's own, and that version of the plan would take its place: nothing of the plan's has ever told what it says. */
export const wouldCoverTheirEvent = (copy: ComposeResult | null, { withheld }: Pick<PlanBase, "withheld">): boolean => copy !== null && copy.kind !== "fault" && copy.event === "here" && !withheld.includes("brief");

export const furnished = (about: Pick<PlanAbout, "venue" | "space">): boolean => studioFurnishes(about.venue.slug, about.space.slug);

export function newRecord(about: PlanAbout, base: PlanBase | null): BridgeRecordV1 {
  return { v: 1, about, base, unanswered: [], dropped: { any: false, texts: [] }, setAside: [], inDoubt: [], choice: null, personDecides: false, fromNobody: null, sending: null };
}

/** What a page is given of its plan as it opens, and holds until it is loaded again. */
export const fixedAsItOpened = ({ id, format, venue, space, reader, limits, decisions }: PlanAbout, { withheld, heldIds, eventHeld }: PlanBase): string =>
  JSON.stringify([id, format, venue, space, reader, limits, decisions, withheld, heldIds, eventHeld === true]);

