import { and, asc, desc, eq, gte, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  CLOSED_ENQUIRY_STATES,
  CLOSED_OPPORTUNITY_STAGES,
  ENQUIRY_SENTENCE_MAX_LENGTH,
  NOTE_ABOUT_LIMIT,
  OPEN_OPPORTUNITY_STAGES,
  eventTitleFor,
  occasionLabel,
  type NoteAbout,
  type NoteAboutAsked,
  type NoteLinkKind,
  type NoteSubject,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { accountMemberships, bookings, clientAccounts, contacts, enquiries, events, opportunities, spaces, venues } from "../db/schema.js";
import { outerColumn } from "../utils/outer-column.js";
import { isVenueCommercialMember } from "../utils/query.js";
import { matcher } from "./client-search.js";
import { findKnownCallers } from "./enquiry-intake.js";
import { readEnquirySentence, venueClock, venueToday } from "./enquiry-sentence.js";
import { chooseAmong, nameFound, readWritten, wordsOfNames, wordsToAskFor, type Fit, type NameKind, type Written } from "./names-in-words.js";
import { NOTE_ON } from "./note-links.js";
import { mergedAway, notAllowed, notFound, refuse, type NoteRefusal } from "./notes.js";
import { liveAccount, liveContact, readPersonState } from "./people-records.js";
import { searchPeople } from "./people-search.js";
import type { RequestActor } from "./requests.js";

// ---------------------------------------------------------------------------
// What a note is about (T-1103): looked up before anything is kept, from its
// own words, from words typed to look for something, or from the record that
// is open on the page. Reads only.
//
// Everything here is at one venue and of the kinds this reader may write on
// (NOTE_ON, note-links.ts): Sales are never offered an event or a booking,
// nor told of one, and a hallkeeper is offered nothing else. Another venue's
// person of the same name is not looked at, so no answer hints at one.
//
// Which name the words say, and when one is clear, is names-in-words.ts's.
// Somebody the words name is a person first, with the one enquiry or deal
// they have open, if they have one: the note goes on both. With several it
// goes on the person alone, unless the words name one deal of theirs or give
// the day of just one. The venue's events and bookings are looked through
// only when nobody and nothing on the commercial side is named, so that
// whoever may write on both is not asked to choose between Elaine Murray and
// Elaine Murray's wedding.
// ---------------------------------------------------------------------------

/** The most rows one kind of thing is looked through for a name in the words. */
const CANDIDATES = 200;
/** How long after its day an event is still what a note may be about by name. */
const PAST_EVENT_DAYS = 30;
const DAY_MS = 86_400_000;

interface Reader {
  readonly db: Database;
  readonly actor: RequestActor;
  readonly venueId: string;
  readonly now: Date;
  /** The venue's today and clock. */
  readonly today: string;
  readonly timeZone: string;
}

const may = (reader: Pick<Reader, "actor" | "venueId">, kind: NoteLinkKind): boolean => NOTE_ON[kind].allows(reader.actor, reader.venueId);

// ---------------------------------------------------------------------------
// A thing, as the box names it
// ---------------------------------------------------------------------------

const PRIMARY_ORGANISATION = and(
  eq(clientAccounts.id, contacts.clientAccountId), eq(clientAccounts.venueId, contacts.venueId), eq(clientAccounts.kind, "organisation"), liveAccount(),
);

/** Somebody, or an enquiry or a deal of theirs, with how they are reached. */
interface Reached {
  readonly subject: NoteSubject;
  readonly email: string | null;
  readonly phone: string | null;
}

/** How they are reached is said of whoever has nothing else to be told by,
 *  and of two listed under one name who would still read alike. */
function toldApart(listed: readonly Reached[]): NoteSubject[] {
  const told = listed.map(({ subject, email, phone }) => {
    const ways = [email, phone].filter((way): way is string => way !== null && way.trim() !== "");
    const occasion = occasionLabel(subject.occasion);
    const bare = subject.detail === null && occasion === null && subject.day === null;
    const shown = bare ? { ...subject, detail: ways[0] ?? null } : subject;
    return { subject, shown, ways, reads: JSON.stringify([subject.name.trim().toLowerCase(), shown.detail, occasion, subject.day]) };
  });
  return told.map(({ subject, shown, ways, reads }) =>
    ways.length === 0 || told.filter((other) => other.reads === reads).length === 1 ? shown
      : { ...subject, detail: [...(subject.detail === null ? [] : [subject.detail]), ...ways].join(", ") });
}

/** An enquiry or a deal somebody has with the venue that is still to come. */
interface Matter {
  readonly kind: "enquiry" | "deal";
  readonly id: string;
  readonly personId: string | null;
  readonly occasion: string | null;
  readonly day: string | null;
}

/** What each of these people has open: their deals, and the enquiries that are no deal yet. The nearest day first. */
async function mattersOf({ db, venueId, today }: Reader, personIds: readonly string[]): Promise<Matter[]> {
  const people = [...personIds];
  const [deals, asked] = await Promise.all([
    db.select({ id: opportunities.id, personId: opportunities.primaryContactId, occasion: opportunities.eventType, day: opportunities.preferredDate })
      .from(opportunities)
      .where(and(
        eq(opportunities.venueId, venueId), isNull(opportunities.deletedAt), inArray(opportunities.primaryContactId, people),
        inArray(opportunities.stage, [...OPEN_OPPORTUNITY_STAGES]), or(isNull(opportunities.preferredDate), gte(opportunities.preferredDate, today)),
      )),
    db.select({ id: enquiries.id, personId: enquiries.contactId, occasion: enquiries.eventType, day: enquiries.preferredDate })
      .from(enquiries)
      .where(and(
        eq(enquiries.venueId, venueId), inArray(enquiries.contactId, people),
        notInArray(enquiries.state, ["draft", ...CLOSED_ENQUIRY_STATES]), or(isNull(enquiries.preferredDate), gte(enquiries.preferredDate, today)),
        // One that became a deal is that deal, whoever leads it and however it ended.
        sql`NOT EXISTS (SELECT 1 FROM opportunities made WHERE made.source_enquiry_id = ${outerColumn(enquiries.id)} AND made.deleted_at IS NULL)`,
      )),
  ]);
  const matters: Matter[] = [
    ...deals.map((row): Matter => ({ kind: "deal", ...row })),
    ...asked.map((row): Matter => ({ kind: "enquiry", ...row })),
  ];
  return matters.sort((a, b) => (a.day ?? "9999").localeCompare(b.day ?? "9999") || a.id.localeCompare(b.id));
}

/** What the words add about somebody: the day they give, and a deal of theirs they name. */
interface Said {
  readonly day: string | null;
  readonly deals: ReadonlySet<string>;
}
const NOTHING_SAID: Said = { day: null, deals: new Set() };

/** The one matter of theirs that a note is on: the only one, the one the words name, or the only one on the day they give. */
function theOne(matters: readonly Matter[], said: Said): Matter | null {
  const named = matters.filter((matter) => said.deals.has(matter.id));
  if (named.length === 1) return named[0] ?? null;
  if (matters.length === 1) return matters[0] ?? null;
  const thatDay = said.day === null ? [] : matters.filter((matter) => matter.day === said.day);
  return thatDay.length === 1 ? thatDay[0] ?? null : null;
}

async function describePeople(reader: Reader, ids: readonly string[], said: Said = NOTHING_SAID): Promise<NoteSubject[]> {
  if (ids.length === 0) return [];
  const { db, venueId } = reader;
  const [rows, matters] = await Promise.all([
    db.select({ id: contacts.id, name: contacts.name, organisation: clientAccounts.name, email: contacts.email, phone: contacts.phone })
      .from(contacts)
      .leftJoin(clientAccounts, PRIMARY_ORGANISATION)
      .where(and(inArray(contacts.id, [...ids]), eq(contacts.venueId, venueId), liveContact())),
    mattersOf(reader, ids),
  ]);
  return toldApart(rows.map((row): Reached => {
    const theirs = matters.filter((matter) => matter.personId === row.id);
    const one = theOne(theirs, said);
    const shown = one ?? theirs[0] ?? null;
    const subject: NoteSubject = {
      kind: "contact",
      id: row.id,
      name: row.name,
      detail: row.organisation,
      occasion: shown?.occasion ?? null,
      day: shown?.day ?? null,
      others: one === null ? Math.max(0, theirs.length - 1) : 0,
      links: { contact: row.id, ...(one === null ? {} : one.kind === "deal" ? { deal: one.id } : { enquiry: one.id }) },
      inTouch: { id: row.id, name: row.name },
    };
    return { subject, email: row.email, phone: row.phone };
  }));
}

async function describeOrganisations({ db, venueId }: Reader, ids: readonly string[]): Promise<NoteSubject[]> {
  const rows = await db.select({ id: clientAccounts.id, name: clientAccounts.name }).from(clientAccounts)
    .where(and(inArray(clientAccounts.id, [...ids]), eq(clientAccounts.venueId, venueId), liveAccount()));
  return rows.map(({ id, name }): NoteSubject => ({
    kind: "organisation", id, name, detail: null, occasion: null, day: null, others: 0, links: { organisation: id }, inTouch: null,
  }));
}

const who = (id: string | null, name: string | null): NoteSubject["inTouch"] => id === null || name === null ? null : { id, name };

async function describeEnquiries({ db, venueId }: Reader, ids: readonly string[]): Promise<NoteSubject[]> {
  const rows = await db.select({
    id: enquiries.id, name: enquiries.name, occasion: enquiries.eventType, day: enquiries.preferredDate, email: enquiries.email, phone: enquiries.guestPhone,
    personId: contacts.id, person: contacts.name, organisation: clientAccounts.name,
  }).from(enquiries)
    .leftJoin(contacts, and(eq(contacts.id, enquiries.contactId), eq(contacts.venueId, enquiries.venueId), liveContact()))
    .leftJoin(clientAccounts, PRIMARY_ORGANISATION)
    .where(and(inArray(enquiries.id, [...ids]), eq(enquiries.venueId, venueId)));
  return toldApart(rows.map((row): Reached => ({
    subject: {
      kind: "enquiry", id: row.id, name: row.name, detail: row.organisation, occasion: row.occasion, day: row.day, others: 0,
      links: { enquiry: row.id }, inTouch: who(row.personId, row.person),
    },
    email: row.email,
    phone: row.phone,
  })));
}

async function describeDeals({ db, venueId }: Reader, ids: readonly string[]): Promise<NoteSubject[]> {
  const rows = await db.select({
    id: opportunities.id, name: opportunities.title, occasion: opportunities.eventType, day: opportunities.preferredDate,
    stage: opportunities.stage, personId: contacts.id, person: contacts.name, email: contacts.email, phone: contacts.phone, account: clientAccounts.name,
  }).from(opportunities)
    .leftJoin(contacts, and(eq(contacts.id, opportunities.primaryContactId), eq(contacts.venueId, opportunities.venueId), liveContact()))
    .leftJoin(clientAccounts, and(eq(clientAccounts.id, opportunities.clientAccountId), eq(clientAccounts.venueId, opportunities.venueId), liveAccount()))
    .where(and(inArray(opportunities.id, [...ids]), eq(opportunities.venueId, venueId), isNull(opportunities.deletedAt)));
  // A deal made from an enquiry is named by its occasion and client, so two clients of one name can have two that read alike.
  return toldApart(rows.map((row): Reached => ({
    subject: {
      kind: "deal", id: row.id, name: row.name, detail: row.person ?? row.account, occasion: row.occasion, day: row.day, others: 0,
      closed: CLOSED_OPPORTUNITY_STAGES.find((stage) => stage === row.stage), links: { deal: row.id }, inTouch: who(row.personId, row.person),
    },
    email: row.email,
    phone: row.phone,
  })));
}

/** The venue's day an instant falls on. */
const dayAt = (reader: Reader, instant: Date | null): string | null => instant === null ? null : venueToday(instant, reader.timeZone);

async function describeEvents(reader: Reader, ids: readonly string[]): Promise<NoteSubject[]> {
  const rows = await reader.db.select({
    id: events.id, name: events.name, eventType: events.eventType, startsAt: events.startsAt, client: events.clientName,
  }).from(events)
    .where(and(inArray(events.id, [...ids]), eq(events.venueId, reader.venueId), isNull(events.deletedAt)));
  return rows.map((row): NoteSubject => ({
    kind: "event", id: row.id, name: eventTitleFor(row, reader.timeZone), detail: row.client, occasion: row.eventType, day: dayAt(reader, row.startsAt), others: 0,
    links: { event: row.id }, inTouch: null,
  }));
}

/** A booking's note is its event's too: that is where the Day Board and the other rooms' bookings read it. */
async function describeBookings(reader: Reader, ids: readonly string[]): Promise<NoteSubject[]> {
  const rows = await reader.db.select({
    id: bookings.id, title: bookings.title, eventType: bookings.eventType, startsAt: bookings.startsAt, room: spaces.name, eventId: events.id,
  }).from(bookings)
    .leftJoin(spaces, and(eq(spaces.id, bookings.spaceId), eq(spaces.venueId, bookings.venueId)))
    .leftJoin(events, and(eq(events.id, bookings.eventId), eq(events.venueId, bookings.venueId), isNull(events.deletedAt)))
    .where(and(inArray(bookings.id, [...ids]), eq(bookings.venueId, reader.venueId), isNull(bookings.deletedAt)));
  return rows.map((row): NoteSubject => ({
    kind: "booking", id: row.id, name: eventTitleFor({ name: row.title, eventType: row.eventType, startsAt: row.startsAt }, reader.timeZone),
    detail: row.room, occasion: row.eventType, day: dayAt(reader, row.startsAt), others: 0,
    links: { booking: row.id, ...(row.eventId === null ? {} : { event: row.eventId }) }, inTouch: null,
  }));
}

const DESCRIBE: Readonly<Record<NoteLinkKind, (reader: Reader, ids: readonly string[], said?: Said) => Promise<NoteSubject[]>>> = {
  contact: describePeople,
  organisation: describeOrganisations,
  enquiry: describeEnquiries,
  deal: describeDeals,
  event: describeEvents,
  booking: describeBookings,
};

/** A thing by its kind and id, which no two of any kind share. */
interface Thing {
  readonly kind: NoteLinkKind;
  readonly id: string;
}

/** The things described, in the order they are named in; one that has gone since is left out. */
async function describe(reader: Reader, things: readonly Thing[], said: Said = NOTHING_SAID): Promise<NoteSubject[]> {
  const kinds = [...new Set(things.map((thing) => thing.kind))];
  const described = (await Promise.all(kinds.map((kind) =>
    DESCRIBE[kind](reader, things.filter((thing) => thing.kind === kind).map((thing) => thing.id), said)))).flat();
  return things.flatMap(({ kind, id }) => described.find((subject) => subject.kind === kind && subject.id === id) ?? []);
}

// ---------------------------------------------------------------------------
// Named in the words
// ---------------------------------------------------------------------------

/** The marks an accent is written with, and the apostrophes: names-in-words.ts folds a word the same way. */
const MARKS = "[\\u0300-\\u036f'’]";

/** The words of a stored name, as names-in-words.ts compares them. */
const wordsOf = (column: AnyPgColumn): SQL =>
  sql`regexp_split_to_array(lower(regexp_replace(normalize(coalesce(${column}, ''), NFD), ${MARKS}, '', 'g')), '[^[:alnum:]]+')`;

/** The words as one array of the statement's, however many they are. */
const asArray = (words: readonly string[]): SQL => sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(words)}::jsonb))`;

/** Rows with any of the words in one of these names, those with the most of them first. */
function sharing(words: readonly string[], ...columns: readonly AnyPgColumn[]): { readonly where: SQL; readonly most: SQL } {
  const asked = asArray(words);
  return {
    where: sql`(${sql.join(columns.map((column) => sql`${wordsOf(column)} && ${asked}`), sql` OR `)})`,
    most: desc(sql`GREATEST(${sql.join(columns.map((column) => sql`(SELECT count(*) FROM unnest(${wordsOf(column)}) held WHERE held = ANY(${asked}))`), sql`, `)})`),
  };
}

const keyOf = (thing: Thing): string => `${thing.kind} ${thing.id}`;

interface Found extends Fit {
  readonly thing: Thing;
}

function fitOf(written: Written, thing: Thing, names: readonly (readonly [string | null, NameKind])[], also: { readonly reached?: boolean; readonly evidence?: number; readonly beside?: ReadonlySet<string> } = {}): Found {
  const found = names.flatMap(([name, kind]) => name === null ? [] : [{ name, kind, ...nameFound(written, name, kind) }]);
  const said = found.find((one) => one.said !== null);
  return {
    key: keyOf(thing),
    thing,
    kind: said?.kind ?? found[0]?.kind ?? "title",
    words: wordsOfNames(found.map((one) => one.name)),
    said: said?.said ?? null,
    held: found.reduce<readonly string[]>((most, one) => one.held.length > most.length ? one.held : most, []),
    reached: also.reached ?? false,
    evidence: also.evidence ?? 0,
    ...(also.beside === undefined ? {} : { beside: also.beside }),
  };
}

interface WordsRead {
  readonly written: Written;
  readonly asked: readonly string[];
  readonly phone: string | null;
  readonly email: string | null;
  readonly day: string | null;
}

/** Who and what of the commercial team's own the words may be about. */
async function commercialFits(reader: Reader, { written, asked, phone, email, day }: WordsRead): Promise<{ readonly fits: Found[]; readonly said: Said }> {
  const { db, venueId, today } = reader;
  const people = sharing(asked, contacts.name);
  const accounts = sharing(asked, clientAccounts.name);
  const loose = sharing(asked, enquiries.name);
  const deals = sharing(asked, opportunities.title);
  const none = asked.length === 0;
  const [persons, organisations, unlinked, titled, reached] = await Promise.all([
    none ? [] : db.select({ id: contacts.id, name: contacts.name }).from(contacts)
      .where(and(eq(contacts.venueId, venueId), liveContact(), people.where)).orderBy(people.most, asc(contacts.name), asc(contacts.id)).limit(CANDIDATES),
    none ? [] : db.select({ id: clientAccounts.id, name: clientAccounts.name }).from(clientAccounts)
      .where(and(eq(clientAccounts.venueId, venueId), eq(clientAccounts.kind, "organisation"), liveAccount(), accounts.where))
      .orderBy(accounts.most, asc(clientAccounts.name), asc(clientAccounts.id)).limit(CANDIDATES),
    // Somebody whose enquiry is joined to no record of theirs yet.
    none ? [] : db.select({ id: enquiries.id, name: enquiries.name, day: enquiries.preferredDate }).from(enquiries)
      .where(and(
        eq(enquiries.venueId, venueId), isNull(enquiries.contactId), notInArray(enquiries.state, ["draft", ...CLOSED_ENQUIRY_STATES]),
        or(isNull(enquiries.preferredDate), gte(enquiries.preferredDate, today)), loose.where,
      )).orderBy(loose.most, desc(enquiries.createdAt), asc(enquiries.id)).limit(CANDIDATES),
    none ? [] : db.select({ id: opportunities.id, name: opportunities.title, personId: opportunities.primaryContactId, day: opportunities.preferredDate }).from(opportunities)
      .where(and(
        eq(opportunities.venueId, venueId), isNull(opportunities.deletedAt), inArray(opportunities.stage, [...OPEN_OPPORTUNITY_STAGES]),
        or(isNull(opportunities.preferredDate), gte(opportunities.preferredDate, today)), deals.where,
      )).orderBy(deals.most, asc(opportunities.id)).limit(CANDIDATES),
    phone === null && email === null ? { people: [], more: false } : findKnownCallers(db, venueId, { phone, email }),
  ]);

  const namedOrganisations = organisations.map((row) => ({ row, fit: fitOf(written, { kind: "organisation", id: row.id }, [[row.name, "organisation"]]) }));
  const saidOrganisations = namedOrganisations.filter(({ fit }) => fit.said !== null).map(({ row }) => row.id);
  const organisationNames = new Map(organisations.map((row) => [row.id, row.name]));
  const heldBy = new Set(reached.people.map((one) => one.contactId));
  const candidates = new Map([...persons.map((row) => [row.id, row.name] as const), ...reached.people.map((one) => [one.contactId, one.name] as const)]);
  const ids = [...candidates.keys()];
  const members = ids.length === 0 || saidOrganisations.length === 0 ? []
    : await db.select({ personId: accountMemberships.contactId, organisationId: accountMemberships.clientAccountId }).from(accountMemberships)
      .where(and(eq(accountMemberships.venueId, venueId), inArray(accountMemberships.contactId, ids), inArray(accountMemberships.clientAccountId, saidOrganisations)));
  const matters = ids.length === 0 || day === null ? [] : await mattersOf(reader, ids);
  const belongs = new Set(members.map((row) => row.personId));
  const thatDay = new Set(matters.filter((matter) => matter.day === day).map((matter) => matter.personId));
  const personFits = [...candidates].map(([id, name]) => fitOf(written, { kind: "contact", id }, [[name, "person"]], {
    reached: heldBy.has(id), evidence: (belongs.has(id) ? 1 : 0) + (thatDay.has(id) ? 1 : 0),
    beside: wordsOfNames(members.filter((row) => row.personId === id).map((row) => organisationNames.get(row.organisationId) ?? "")),
  }));

  // Somebody named with their organisation, or with their own deal, is one thing and not two.
  const namedPeople = new Set(personFits.filter((fit) => fit.said !== null || fit.reached).map((fit) => fit.thing.id));
  const theirs = new Set(members.filter((row) => namedPeople.has(row.personId)).map((row) => row.organisationId));
  const dealFits = titled.map((row) => ({ row, fit: fitOf(written, { kind: "deal", id: row.id }, [[row.name, "title"]], { evidence: day !== null && row.day === day ? 1 : 0 }) }));
  const ofNamed = (personId: string | null): boolean => personId !== null && namedPeople.has(personId);
  return {
    fits: [
      ...personFits,
      ...unlinked.map((row) => fitOf(written, { kind: "enquiry", id: row.id }, [[row.name, "person"]], { evidence: day !== null && row.day === day ? 1 : 0 })),
      ...dealFits.filter(({ row }) => !ofNamed(row.personId)).map(({ fit }) => fit),
      ...namedOrganisations.filter(({ row }) => !theirs.has(row.id)).map(({ fit }) => fit),
    ],
    said: {
      day,
      deals: new Set(dealFits.filter(({ row, fit }) => ofNamed(row.personId) && fit.said !== null).map(({ row }) => row.id)),
    },
  };
}

/** Which of the venue's events, and of its bookings that have none, the words may be about: what is to come, and what has just been. */
async function floorFits(reader: Reader, { written, asked, day }: WordsRead): Promise<Found[]> {
  if (asked.length === 0) return [];
  const { db, venueId, now, timeZone } = reader;
  const since = new Date(now.getTime() - PAST_EVENT_DAYS * DAY_MS);
  const named = sharing(asked, events.name, events.clientName);
  const titled = sharing(asked, bookings.title);
  const [happening, booked] = await Promise.all([
    db.select({ id: events.id, name: events.name, client: events.clientName, startsAt: events.startsAt }).from(events)
      .where(and(eq(events.venueId, venueId), isNull(events.deletedAt), or(isNull(events.startsAt), gte(events.startsAt, since)), named.where))
      .orderBy(named.most, asc(events.startsAt), asc(events.id)).limit(CANDIDATES),
    db.select({ id: bookings.id, name: bookings.title, startsAt: bookings.startsAt }).from(bookings)
      .where(and(
        eq(bookings.venueId, venueId), isNull(bookings.deletedAt), isNull(bookings.eventId), eq(bookings.status, "active"), gte(bookings.startsAt, since), titled.where,
      )).orderBy(titled.most, asc(bookings.startsAt), asc(bookings.id)).limit(CANDIDATES),
  ]);
  const onTheDay = (startsAt: Date | null): number => day !== null && startsAt !== null && venueToday(startsAt, timeZone) === day ? 1 : 0;
  return [
    ...happening.map((row) => fitOf(written, { kind: "event", id: row.id }, [[row.name, "title"], [row.client, "person"], [row.client, "organisation"]], { evidence: onTheDay(row.startsAt) })),
    ...booked.map((row) => fitOf(written, { kind: "booking", id: row.id }, [[row.name, "title"]], { evidence: onTheDay(row.startsAt) })),
  ];
}

async function aboutWords(reader: Reader, words: string): Promise<NoteAbout> {
  const { db, actor, venueId, today, timeZone } = reader;
  const [rooms, [venue]] = await Promise.all([
    db.select({ spaceId: spaces.id, name: spaces.name }).from(spaces).where(and(eq(spaces.venueId, venueId), isNull(spaces.deletedAt)))
      .orderBy(asc(spaces.sortOrder), asc(spaces.name)),
    db.select({ name: venues.name }).from(venues).where(eq(venues.id, venueId)).limit(1),
  ]);
  const { phone, email, date, guests } = readEnquirySentence(words.slice(0, ENQUIRY_SENTENCE_MAX_LENGTH), { today, timeZone, rooms });
  // The venue goes by its name and by the first two words of it ("Trades Hall"); neither names anybody's event.
  const house = venue === undefined ? [] : [venue.name, venue.name.split(/\s+/u).slice(0, 2).join(" ")];
  const written = readWritten(words, [...house, ...rooms.map((room) => room.name)]);
  const read: WordsRead = {
    written, asked: wordsToAskFor(written), phone: phone?.value ?? null, email: email?.value ?? null, day: date?.value ?? null,
  };

  const office = may(reader, "contact") ? await commercialFits(reader, read) : { fits: [], said: NOTHING_SAID };
  let fits = office.fits;
  const contactWritten = read.phone !== null || read.email !== null;
  let chosen = chooseAmong(fits, written, contactWritten);
  if (!chosen.known && may(reader, "event")) {
    fits = [...fits, ...await floorFits(reader, read)];
    chosen = chooseAmong(fits, written, contactWritten);
  }
  const things = new Map(fits.map((fit) => [fit.key, fit.thing]));
  const named = chosen.keys.flatMap((key) => things.get(key) ?? []);
  const found = await describe(reader, named.slice(0, NOTE_ABOUT_LIMIT), office.said);
  return {
    found,
    // Described a moment after it was chosen: one that has gone since is not the first any more.
    clear: chosen.clear && found[0]?.id === named[0]?.id,
    named: chosen.known,
    more: named.length > NOTE_ABOUT_LIMIT,
    newEnquiry: !chosen.settled && isVenueCommercialMember(actor, venueId) && [phone, email, date, guests].some((held) => held !== null),
  };
}

// ---------------------------------------------------------------------------
// Searched for
// ---------------------------------------------------------------------------

/** A few of each kind, in turn, until the list is full: a name twenty people have leaves room for their events. */
function inTurn(lists: readonly (readonly Thing[])[]): Thing[] {
  const taken = lists.map(() => 0);
  let left = NOTE_ABOUT_LIMIT;
  while (left > 0 && lists.some((list, index) => (taken[index] ?? 0) < list.length)) {
    for (const [index, list] of lists.entries()) {
      const has = taken[index] ?? 0;
      if (left > 0 && has < list.length) {
        taken[index] = has + 1;
        left -= 1;
      }
    }
  }
  return lists.flatMap((list, index) => list.slice(0, taken[index] ?? 0));
}

/** What a search finds, as Find finds it: by a name or a piece of one, a number, an address, a title. */
async function aboutSearch(reader: Reader, search: string): Promise<NoteAbout> {
  const { db, venueId, now } = reader;
  const match = matcher(search);
  const most = NOTE_ABOUT_LIMIT + 1;
  const soonest = sql`abs(extract(epoch FROM (${events.startsAt} - ${now.toISOString()}::timestamptz))) ASC NULLS LAST`;
  const [people, asked, deals, happening, booked] = await Promise.all([
    may(reader, "contact") ? searchPeople(db, search, venueId) : { people: [], organisations: [] },
    may(reader, "enquiry") ? db.select({ id: enquiries.id }).from(enquiries)
      .where(and(eq(enquiries.venueId, venueId), isNull(enquiries.contactId), notInArray(enquiries.state, ["draft"]), match.where(enquiries.name)))
      .orderBy(desc(match.rank(enquiries.name)), desc(enquiries.createdAt), asc(enquiries.id)).limit(most) : [],
    may(reader, "deal") ? db.select({ id: opportunities.id }).from(opportunities)
      .where(and(eq(opportunities.venueId, venueId), isNull(opportunities.deletedAt), match.where(opportunities.title)))
      .orderBy(desc(match.rank(opportunities.title)), desc(opportunities.createdAt), asc(opportunities.id)).limit(most) : [],
    may(reader, "event") ? db.select({ id: events.id }).from(events)
      .where(and(eq(events.venueId, venueId), isNull(events.deletedAt), match.where(events.name, events.clientName)))
      .orderBy(desc(match.rank(events.name, events.clientName)), soonest, asc(events.id)).limit(most) : [],
    may(reader, "booking") ? db.select({ id: bookings.id }).from(bookings)
      .where(and(eq(bookings.venueId, venueId), isNull(bookings.deletedAt), isNull(bookings.eventId), match.where(bookings.title)))
      .orderBy(desc(match.rank(bookings.title)), desc(bookings.startsAt), asc(bookings.id)).limit(most) : [],
  ]);
  const of = (kind: NoteLinkKind, rows: readonly { readonly id: string }[]): Thing[] => rows.map(({ id }) => ({ kind, id }));
  const lists = [
    of("contact", people.people), of("enquiry", asked), of("deal", deals),
    of("organisation", people.organisations.filter((one) => one.kind === "organisation")), of("event", happening), of("booking", booked),
  ];
  const listed = inTurn(lists);
  return { found: await describe(reader, listed), clear: false, named: false, more: lists.flat().length > listed.length, newEnquiry: false };
}

// ---------------------------------------------------------------------------
// The one door
// ---------------------------------------------------------------------------

/** What a note is about, or why it cannot be said. */
export async function lookUpNoteAbout(
  db: Database, actor: RequestActor, venueId: string, asked: NoteAboutAsked, now: Date = new Date(),
): Promise<NoteAbout | NoteRefusal> {
  const kind = "on" in asked ? asked.on.kind : null;
  if (kind !== null && !may({ actor, venueId }, kind)) return notAllowed(kind);
  // Nobody who may write on nothing here learns whether there is such a venue.
  if (!may({ actor, venueId }, "contact") && !may({ actor, venueId }, "event")) return refuse(403, "FORBIDDEN", "Insufficient permissions");
  const [venue] = await db.select({ timezone: venues.timezone }).from(venues).where(and(eq(venues.id, venueId), isNull(venues.deletedAt))).limit(1);
  if (venue === undefined) return refuse(403, "FORBIDDEN", "Insufficient permissions");
  const reader: Reader = { db, actor, venueId, now, ...venueClock(now, venue.timezone) };

  if ("words" in asked) return aboutWords(reader, asked.words);
  if ("search" in asked) return aboutSearch(reader, asked.search);
  const { on } = asked;
  if (on.kind === "contact") {
    const person = await readPersonState(db, venueId, on.id);
    if (person.state === "merged") return mergedAway(person.mergedIntoId);
  }
  const found = await describe(reader, [on]);
  return found.length === 0 ? notFound(on.kind) : { found, clear: true, named: true, more: false, newEnquiry: false };
}
