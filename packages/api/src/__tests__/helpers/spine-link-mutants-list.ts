// ---------------------------------------------------------------------------
// The named one-line changes the spine links' mutation check runs
// (spine-link-mutants.ts), and the cases each must turn red. Each change is
// the exact text it replaces, found once in its file, and the text put in its
// place. The rule a change breaks is said in plain words; the cases are named
// by their titles in the suites below.
// ---------------------------------------------------------------------------

export const ERASURE = "src/services/people-erasure.ts";
export const ROUTE = "src/routes/enquiries.ts";
export const LINKS = "src/__tests__/people-erasure-spine-links-postgres.test.ts";
export const GUARD = "src/__tests__/enquiry-name-writers-guard.test.ts";

export const RETENTION = "src/services/people-retention.ts";
export const BINDING = "src/services/event-binding.ts";
export const DEPOSITS = "src/routes/deposits.ts";
/** The spine's migration, found by the end of its tag as the suites find it, never by its number. */
export const MIGRATION = "drizzle/*_event_spine_links.sql";
export const BIND = "src/__tests__/event-spine-bind-postgres.test.ts";
export const MIGRATION_SUITE = "src/__tests__/event-spine-links-migration-postgres.test.ts";
export const DEPOSIT_SUITE = "src/__tests__/deposits-postgres.test.ts";
export const MIGRATE_SCRIPT = "src/scripts/migrate-before-deploy.ts";
export const MIGRATE_SUITE = "src/__tests__/migrate-before-deploy-postgres.test.ts";

export type Source = typeof ERASURE | typeof ROUTE | typeof RETENTION | typeof BINDING | typeof DEPOSITS | typeof MIGRATION | typeof MIGRATE_SCRIPT;
export type Suite = typeof LINKS | typeof GUARD | typeof BIND | typeof MIGRATION_SUITE | typeof DEPOSIT_SUITE | typeof MIGRATE_SUITE;

export const CASES = {
  passWhateverPoints: { suite: LINKS, title: "the 24-month pass, removing a kept person's enquiry that never became a booking, renames the event the join made for it while it holds the name the join copied, whatever still points at it" },
  passTypedName: { suite: LINKS, title: "the 24-month pass leaves a name staff typed since on such an event something points at, and clears only the client name the join copied" },
  passTypedClient: { suite: LINKS, title: "the 24-month pass leaves a client name staff typed since on such an event something points at, and renames it" },
  passNothingPoints: { suite: LINKS, title: "the 24-month pass names an event the join made for a removed enquiry, that nothing points at, Event, whatever it holds" },
  passOwned: { suite: LINKS, title: "an event the join made that is a deal's or a client account's own is in use: the pass leaves its typed name" },
  passPhase: { suite: LINKS, title: "an event the join made whose phase something points at is in use: the pass leaves its typed name" },
  passDealProposal: { suite: LINKS, title: "the 24-month pass clears the client name the join copied onto events it made for the removed enquiry's deal and proposal, never their names" },
  passStillExists: { suite: LINKS, title: "the 24-month pass leaves an event the join made for an enquiry of theirs that still exists" },
  passJoinedOnly: { suite: LINKS, title: "the 24-month pass leaves an event the join only joined a removed enquiry to" },
  passOutOfReach: { suite: LINKS, title: "the 24-month pass leaves a same-named event the join made for an enquiry gone elsewhere, which the removed enquiry does not reach" },
  passPadded: { suite: LINKS, title: "the 24-month pass compares a name written with spaces around it as the join trimmed it" },
  passWentEarlier: { suite: LINKS, title: "the 24-month pass renames an event the join made for an enquiry of theirs that went earlier, when the enquiry it removes now points at it" },
  passNearDealProposal: { suite: LINKS, title: "the 24-month pass clears the client name the join copied onto events it made for a deal and a proposal another live person leads, made from the removed enquiry, never their names" },
  passUndone: { suite: LINKS, title: "the 24-month pass leaves an event whose made record is undone" },
  passOtherVenue: { suite: LINKS, title: "the 24-month pass leaves an event whose made record is another venue's" },
  editFollows: { suite: LINKS, title: "an edit of an enquiry's name carries the join's copy: the event made for it follows in name and client" },
  editTypedSince: { suite: LINKS, title: "an edit of an enquiry's name leaves a column of its event typed since" },
  editDealProposal: { suite: LINKS, title: "an edit of an enquiry's name carries the client name of the events the join made for its deal and its proposal, never their names" },
  editNotCopied: { suite: LINKS, title: "an edit to a name the join would not copy gives the event the join's own name and no client" },
  editUnchanged: { suite: LINKS, title: "an edit that does not change an enquiry's name touches none of its events" },
  editVenue: { suite: LINKS, title: "an edit of an enquiry's name touches no event of another venue, and none through a made row of another venue" },
  editInForce: { suite: LINKS, title: "an edit of an enquiry's name follows only made rows in force: not an undone one, nor one the join only joined" },
  editJoinFirst: { suite: LINKS, title: "the join holding the enquiry while an edit arrives: the edit waits for the join's commit, then the event the join made follows the new name" },
  editTwoEdits: { suite: LINKS, title: "two edits of an enquiry's name at once: the second reads the name the first wrote, under the enquiry's lock, and the event follows both" },
  editWholeWay: { suite: LINKS, title: "the whole way: the join names the event, staff rename the enquiry, and the 24-month pass removing it leaves the event neither name" },
  guardPlaces: { suite: GUARD, title: "places every write to the enquiries table in the production code" },
  guardFinds: { suite: GUARD, title: "finds the edit, which carries the copies, and the writers that cannot write the name" },
  reEditHeld: { suite: LINKS, title: "an edit of an enquiry's name held open across the erasure's reads answers RETRY, and the retry leaves neither name on the event the join made" },
  reEditRoute: { suite: LINKS, title: "an edit of an enquiry's name committed through the route while the erasure waits on an earlier lock answers RETRY, and the retry leaves neither name" },
  reColumns: { suite: LINKS, title: "an enquiry's name, addresses, guest's details or person written while the erasure waits for it answers RETRY, column by column" },
  reLone: { suite: LINKS, title: "an edit of a lone enquiry's name while the 24-month pass waits for its booking answers RETRY, counted, and the run goes on; a later night removes it and the name the edit carried" },
  reGone: { suite: LINKS, title: "an enquiry of theirs deleted while the erasure waits for it answers RETRY, and the retry finishes without it" },
  spareProbe: { suite: LINKS, title: "the 24-month pass reads a kept person's enquiry kept only through its link as kept: she is not looked at, and the person due behind her is erased" },
  passLinks: { suite: LINKS, title: "the 24-month pass reads the links: contact through a linked event, a booking that keeps the person, and another person's event that does not" },
  spareThree: { suite: LINKS, title: "the 24-month pass reads a kept person's enquiry kept through its deal's link, its proposal's link or the join's record of it as kept, as its step does" },
  spareTied: { suite: LINKS, title: "the 24-month pass still reads as spare an enquiry whose linked event another live person's enquiry points at too, and its step removes it" },
  spareLaid: { suite: LINKS, title: "the 24-month pass still reads as spare an enquiry whose linked event is laid out from a proposal of another live person's deal made from it, and its step removes it" },
  copyPerson: { suite: LINKS, title: "an erasure takes the join's exact copy of a name it does not read as a full name off the events the join made: one word, a word of one letter, and its deal's event's client name" },
  copyLone: { suite: LINKS, title: "the 24-month pass, removing a lone enquiry, takes the join's exact copy of a name it does not read as a full name off the event the join made" },
  bindOthersDeal: { suite: BIND, title: "a hold on an enquiry whose proposal sits under another enquiry's deal in another event writes the link; the join lists the proposal" },
  joinTenancy: { suite: MIGRATION_SUITE, title: "counts a proposal's deal of another venue as none: it neither copies that deal's occasion, nor waits for it, nor locks it" },
  joinReach: { suite: MIGRATION_SUITE, title: "counts what a proposal with no event reaches before it makes an event, and lists what disagrees" },
  joinOrder: { suite: MIGRATION_SUITE, title: "leaves every reach group as it leaves the group written whole, when its records are written in two parts with a run between, or in the reverse order of time but for what a rule picks by age" },
  joinOwnProposals: { suite: MIGRATION_SUITE, title: "decides each deal of an enquiry by its own proposals, not by the enquiry's other deal, whichever deal is the older" },
  joinHeldEnquiry: { suite: MIGRATION_SUITE, title: "leaves a deal whose enquiry a writer holds, counted and not listed, and joins it once the writer is gone" },
  joinProposalEnquiry: { suite: MIGRATION_SUITE, title: "holds a proposal's enquiry while it joins a proposal under another enquiry's deal: a writer linking the enquiry first makes it leave the proposal, which the next run lists; a writer after it waits" },
  joinTie: { suite: MIGRATION_SUITE, title: "breaks a tie of age by id: of two open deals made at the same moment for one event, and of two enquiries made at the same moment waiting on each other's deal, the one with the smaller id goes first" },
  joinAtBound: { suite: MIGRATION_SUITE, title: "joins in the migration's own run when it has at most 250 records to consider" },
  joinCount: { suite: MIGRATION_SUITE, title: "counts exactly what its three loops read: the same predicates in its text, and as many records as a run then joins" },
  joinRings: { suite: MIGRATION_SUITE, title: "ends every ring of enquiries that wait on each other's deals, in every order of age, as written here: no disagreeing link, and every record with no event accounted for" },
  joinOneEvent: { suite: MIGRATION_SUITE, title: "never puts a proposal and its deal on two events: a deal that would join an event, or be given one, beside a proposal under it in another, and a proposal under a deal whose link names a deleted event, are listed instead" },
  joinOverBound: { suite: MIGRATION_SUITE, title: "joins nothing in the migration's own run when it has 251 records to consider, says so, and the next run joins them all" },
  joinQuotes: { suite: MIGRATION_SUITE, title: "joins nothing in the migration's own run when it would read more than 1,000 quotes, says so, and joins at 1,000" },
  joinWaiter: { suite: MIGRATION_SUITE, title: "ends an enquiry that waits on an enquiry a last round lists, in every order of age, alone and beside another venue's records, as written here: one event, or two and a listing, by which enquiry is read first and by whether anything joined anywhere in that round" },
  joinSample: { suite: MIGRATION_SUITE, title: "adds no disagreeing link, accounts for every record the rules still owe an event, and ends the three copies of a shape alike, over a seeded sample of shapes and what a later night brings" },
  depositLock: { suite: DEPOSIT_SUITE, title: "is the event the proposal holds once its lock is had, not the one read before it" },
  spareOtherVenue: { suite: LINKS, title: "the 24-month pass reads as spare an enquiry tied to an event that keeps something only by a row of another venue, as its step reads it, and its step removes it" },
  reAddresses: { suite: LINKS, title: "an address of their enquiry written between the erasure's read of their addresses and its read of their enquiries answers RETRY, and the retry takes the address off a comment signed from it" },
  bindJoinFirst: { suite: BIND, title: "a bind meeting the join's run as it joins the enquiry's deal waits on the share the run holds of the enquiry until it commits, then joins the event the run put the enquiry and its deal in; nothing is left apart or listed" },
  deployLogOnly: { suite: MIGRATE_SUITE, title: "another notice raised during the migrate run is not printed; the join's line still is" },
  deployLogNeon: { suite: MIGRATE_SUITE, title: "through Neon's driver, the one a production URL takes, the join's notice reaches the deployment log and no other does" },
} as const satisfies Record<string, { readonly suite: Suite; readonly title: string }>;

export type CaseKey = keyof typeof CASES;

/** One exact text swap: the text replaced, found once in the file, and the text put in its place. */
export interface Swap {
  readonly from: string;
  readonly to: string;
}

/** A named change: one swap (from, to) or several made together (swaps). */
export type Mutant = {
  /** A plain description of the change. */
  readonly name: string;
  readonly file: Source;
  /** The rule the change breaks, in plain words. */
  readonly rule: string;
  /** The cases that must each fail on an assertion under the change, all of one suite. */
  readonly cases: readonly CaseKey[];
} & (Swap | { readonly swaps: readonly Swap[] });

/** The swaps of a change, one or several. */
export function swapsOf(mutant: Mutant): readonly Swap[] {
  return "swaps" in mutant ? mutant.swaps : [{ from: mutant.from, to: mutant.to }];
}

export const MUTANTS: readonly Mutant[] = [
  // The 24-month pass's rename (unnameLeftEvents, pointedAtEvent, joinedNameOf).
  {
    name: "the rule for an event nothing points at, removed", file: ERASURE,
    from: 'const orphan = sql`(${forGoneEnquiry} and ${unused})`;', to: 'const orphan = sql`false`;',
    rule: "An event the join made for a removed enquiry that nothing points at, and no deal or account owns, is named Event and loses its client, whatever they hold.",
    cases: ["passNothingPoints"],
  },
  {
    name: "rows that point at the event itself, not counted", file: ERASURE,
    from: "return key.toEvent ? onEvent : onPhase;", to: "return key.toEvent ? sql`false` : onPhase;",
    rule: "A row with a key to the event makes it in use, so a name or client typed on it since stays.",
    cases: ["passTypedName", "passTypedClient"],
  },
  {
    name: "rows that point at one of the event's phases, not counted", file: ERASURE,
    from: "return key.toEvent ? onEvent : onPhase;", to: "return key.toEvent ? onEvent : sql`false`;",
    rule: "A row with a key to one of the event's phases makes it in use, so a name typed on it since stays.",
    cases: ["passPhase"],
  },
  {
    name: "the event's own deal, not counted", file: ERASURE,
    from: 'const ownsNothing = sql`"ev"."opportunity_id" is null and "ev"."client_account_id" is null`;',
    to: 'const ownsNothing = sql`"ev"."client_account_id" is null`;',
    rule: "An event a deal owns is in use, so a name typed on it since stays.",
    cases: ["passOwned"],
  },
  {
    name: "the event's own client account, not counted", file: ERASURE,
    from: 'const ownsNothing = sql`"ev"."opportunity_id" is null and "ev"."client_account_id" is null`;',
    to: 'const ownsNothing = sql`"ev"."opportunity_id" is null`;',
    rule: "An event a client account owns is in use, so a name typed on it since stays.",
    cases: ["passOwned"],
  },
  {
    name: "the name renamed only when nothing points at the event", file: ERASURE,
    from: 'const nameGoes = sql`(${orphan} or (${forGoneEnquiry} and ${holdsCopy(sql`"ev"."name"`)}))`;', to: "const nameGoes = orphan;",
    rule: "The pass renames an event made for a removed enquiry while its name is the join's copy, whatever points at it.",
    cases: ["passWhateverPoints", "passTypedClient", "passPadded"],
  },
  {
    name: "the client cleared only when nothing points at the event", file: ERASURE,
    from: 'const clientGoes = sql`(${orphan} or ((${forGoneEnquiry} or ${forItsDealOrProposal}) and ${holdsCopy(sql`"ev"."client_name"`)}))`;',
    to: "const clientGoes = orphan;",
    rule: "The pass clears a client name that is the join's copy of the removed enquiry's name, whatever points at the event.",
    cases: ["passWhateverPoints", "passTypedName", "passPadded", "passDealProposal"],
  },
  {
    name: "the client of the deal's and the proposal's events kept", file: ERASURE,
    from: '((${forGoneEnquiry} or ${forItsDealOrProposal}) and ${holdsCopy(sql`"ev"."client_name"`)})',
    to: '(${forGoneEnquiry} and ${holdsCopy(sql`"ev"."client_name"`)})',
    rule: "The pass clears the client name the join copied onto events it made for the removed enquiry's deal and proposal.",
    cases: ["passDealProposal"],
  },
  {
    name: "the name of the deal's and the proposal's events renamed too", file: ERASURE,
    from: '(${forGoneEnquiry} and ${holdsCopy(sql`"ev"."name"`)})',
    to: '((${forGoneEnquiry} or ${forItsDealOrProposal}) and ${holdsCopy(sql`"ev"."name"`)})',
    rule: "The pass never renames an event made for the removed enquiry's deal or proposal: its name is the deal's or the proposal's.",
    cases: ["passDealProposal"],
  },
  {
    name: "client name cleared whatever it holds", file: ERASURE,
    from: '"client_name" = case when ${clientGoes} then null else "ev"."client_name" end', to: '"client_name" = null',
    rule: "The pass clears a client name only when it is the join's copy, or nothing points at the event: a client name staff typed stays.",
    cases: ["passTypedClient"],
  },
  {
    name: "an event made for an enquiry that still exists, counted as gone", file: ERASURE,
    from: 'not exists (select 1 from "enquiries" as "gone" where "gone"."id" = "made"."subject_id")', to: "true",
    rule: "The pass leaves an event the join made for an enquiry that still exists.",
    cases: ["passStillExists"],
  },
  {
    name: "a record of a join that made no event, counted as made", file: ERASURE,
    from: 'and "made"."event_made" and "made"."undone_at" is null and ${subject})', to: 'and "made"."undone_at" is null and ${subject})',
    rule: "The pass renames only events the join made, never one it only joined an enquiry to.",
    cases: ["passJoinedOnly"],
  },
  {
    name: "an undone record, counted as in force", file: ERASURE,
    from: 'and "made"."event_made" and "made"."undone_at" is null and ${subject})', to: 'and "made"."event_made" and ${subject})',
    rule: "The pass reads only the join's records in force: an undone record is not the join's copy.",
    cases: ["passUndone"],
  },
  {
    name: "a record of another venue, counted", file: ERASURE,
    from: 'where "made"."event_id" = "ev"."id" and "made"."venue_id" = ${records.venueId}', to: 'where "made"."event_id" = "ev"."id"',
    rule: "The pass reads only the join's records of the removed enquiry's venue.",
    cases: ["passOtherVenue"],
  },
  {
    name: "events beyond the removed enquiry's reach, included", file: ERASURE,
    from: 'where "ev"."id" in (${sql.join(reached.map((id) => sql`${id}::uuid`), sql`, `)})', to: "where true",
    rule: "The pass changes only the events the removed person's records reach.",
    cases: ["passOutOfReach"],
  },
  {
    name: "the name compared untrimmed", file: ERASURE,
    from: "const trimmed = name.trim();", to: "const trimmed = name;",
    rule: "A name is compared as the join cut it: trimmed, at most 200 characters.",
    cases: ["passPadded"],
  },
  {
    name: "only the enquiries removed in this pass counted as gone", file: ERASURE,
    from: 'not exists (select 1 from "enquiries" as "gone" where "gone"."id" = "made"."subject_id")',
    to: '"made"."subject_id" in (${sql.join(removed.map((row) => sql`${row.id}::uuid`), sql`, `)})',
    rule: "An event the join made for an enquiry that went earlier counts as made for a gone enquiry.",
    cases: ["passWentEarlier"],
  },
  {
    name: "the nearby deals left out", file: ERASURE,
    from: 'among(sql`"made"."subject_id"`, [...records.dealIds, ...records.nearby.dealIds])', to: 'among(sql`"made"."subject_id"`, [...records.dealIds])',
    rule: "The pass clears the copied client name on the event of a deal made from the removed enquiry that another live person leads.",
    cases: ["passNearDealProposal"],
  },
  {
    name: "the nearby proposals left out", file: ERASURE,
    from: 'among(sql`"made"."subject_id"`, [...records.proposalIds, ...records.nearby.proposalIds])', to: 'among(sql`"made"."subject_id"`, [...records.proposalIds])',
    rule: "The pass clears the copied client name on the event of a proposal on a deal another live person leads, made from the removed enquiry.",
    cases: ["passNearDealProposal"],
  },
  // The edit (writeEnquiryEdit, followEnquiryName).
  {
    name: "the edit no longer carries the copies", file: ROUTE,
    from: "await followEnquiryName(tx, { enquiryId: row.id, venueId: row.venueId, from: held.name, to: row.name });", to: "",
    rule: "An edit of an enquiry's name carries the join's copies onto the events made from it.",
    cases: ["editFollows", "editTypedSince", "editDealProposal", "editNotCopied", "editJoinFirst", "editTwoEdits", "editWholeWay"],
  },
  {
    name: "the edit no longer carries the copies, read by the writers guard", file: ROUTE,
    from: "await followEnquiryName(tx, { enquiryId: row.id, venueId: row.venueId, from: held.name, to: row.name });", to: "",
    rule: "Every writer of an enquiry's name that the guard can read carries the join's copies.",
    cases: ["guardPlaces", "guardFinds"],
  },
  {
    name: "the old name read without the enquiry's lock", file: ROUTE,
    from: '.where(eq(enquiries.id, enquiryId)).for("no key update");', to: ".where(eq(enquiries.id, enquiryId));",
    rule: "The edit reads the name it replaces under the enquiry's lock, so a second edit reads the first one's name.",
    cases: ["editTwoEdits"],
  },
  {
    name: "an unchanged name followed too", file: ROUTE,
    from: "if (held !== undefined && row !== undefined && held.name !== row.name) {", to: "if (held !== undefined && row !== undefined) {",
    rule: "An edit that keeps the name writes no event.",
    cases: ["editUnchanged"],
  },
  {
    name: "events of another venue followed", file: ERASURE,
    from: 'where "ev"."venue_id" = ${input.venueId}', to: "where true",
    rule: "An edit changes only events of the enquiry's own venue.",
    cases: ["editVenue"],
  },
  {
    name: "records of another venue followed", file: ERASURE,
    from: 'const inForce = sql`"made"."event_id" = "ev"."id" and "made"."venue_id" = ${input.venueId}', to: 'const inForce = sql`"made"."event_id" = "ev"."id"',
    rule: "An edit follows only the join's records of the enquiry's own venue.",
    cases: ["editVenue"],
  },
  {
    name: "a record of a join that made no event, followed", file: ERASURE,
    from: '      and "made"."event_made" and "made"."undone_at" is null`;', to: '      and "made"."undone_at" is null`;',
    rule: "An edit follows only records where the join made the event.",
    cases: ["editInForce"],
  },
  {
    name: "an undone record, followed", file: ERASURE,
    from: '      and "made"."event_made" and "made"."undone_at" is null`;', to: '      and "made"."event_made"`;',
    rule: "An edit never follows a record that is undone.",
    cases: ["editInForce"],
  },
  {
    name: "another enquiry's events followed", file: ERASURE,
    from: "and \"made\".\"subject_kind\" = 'enquiry' and \"made\".\"subject_id\" = ${enquiryId})", to: "and \"made\".\"subject_kind\" = 'enquiry')",
    rule: "An edit follows only the events the join made for that enquiry, not those of another enquiry with the same name.",
    cases: ["editTypedSince"],
  },
  {
    name: "another enquiry's deals followed", file: ERASURE,
    from: '"made"."subject_id" in (select d."id" from "opportunities" as d where d."source_enquiry_id" = ${enquiryId})', to: "true",
    rule: "An edit carries the client name only onto events the join made for deals made from that enquiry.",
    cases: ["editDealProposal"],
  },
  {
    name: "another enquiry's proposals followed", file: ERASURE,
    from: '"made"."subject_id" in (select p."id" from "proposals" as p where p."enquiry_id" = ${enquiryId})', to: "true",
    rule: "An edit carries the client name only onto events the join made for that enquiry's proposals.",
    cases: ["editDealProposal"],
  },
  {
    name: "the name followed whatever it holds", file: ERASURE,
    from: 'const nameFollows = sql`(${forIt} and "ev"."name" = ${before})`;', to: "const nameFollows = forIt;",
    rule: "An edit renames an event only while its name is still the old name as the join wrote it.",
    cases: ["editTypedSince"],
  },
  {
    name: "the client followed whatever it holds", file: ERASURE,
    from: 'const clientFollows = sql`((${forIt} or ${forItsDealOrProposal}) and "ev"."client_name" = ${before})`;',
    to: "const clientFollows = sql`(${forIt} or ${forItsDealOrProposal})`;",
    rule: "An edit changes a client name only while it is still the old name as the join wrote it.",
    cases: ["editTypedSince"],
  },
  {
    name: "the client of the deal's and the proposal's events not followed", file: ERASURE,
    from: 'const clientFollows = sql`((${forIt} or ${forItsDealOrProposal}) and "ev"."client_name" = ${before})`;',
    to: 'const clientFollows = sql`(${forIt} and "ev"."client_name" = ${before})`;',
    rule: "An edit carries the client name of the events the join made for the enquiry's deal and proposal.",
    cases: ["editDealProposal"],
  },
  {
    name: "the name of the deal's and the proposal's events followed too", file: ERASURE,
    from: 'const nameFollows = sql`(${forIt} and "ev"."name" = ${before})`;',
    to: 'const nameFollows = sql`((${forIt} or ${forItsDealOrProposal}) and "ev"."name" = ${before})`;',
    rule: "An edit never renames an event made for the enquiry's deal or proposal.",
    cases: ["editDealProposal"],
  },
  {
    name: "the new name written as given", file: ERASURE,
    from: "const [after] = joinedNameOf(input.to);", to: "const after = sql`${input.to}`;",
    rule: "An edit writes the new name as the join would: trimmed and cut, or Event and no client when the join would copy none.",
    cases: ["editNotCopied"],
  },
  {
    name: "the enquiries' re-read under their lock removed", file: ERASURE,
    swaps: [{ from: "      if (base.enquiries.some((read) => enquiryMovedOn(read, now.get(read.id)))) throw new ErasureMovedOn();", to: "" }],
    rule: "An enquiry edited between the erasure's reads and its locks answers RETRY.",
    cases: ["reEditHeld", "reEditRoute", "reColumns", "reLone"],
  },
  {
    name: "the re-read without the name", file: ERASURE,
    swaps: [{ from: "  return now.name !== read.name\n    || now.email", to: "  return now.email" }],
    rule: "An enquiry's name changed between the reads and the locks answers RETRY.",
    cases: ["reEditHeld", "reEditRoute", "reColumns", "reLone"],
  },
  {
    name: "the re-read without the email", file: ERASURE,
    swaps: [{ from: "\n    || now.email !== read.email", to: "" }],
    rule: "An enquiry's email changed between the reads and the locks answers RETRY.",
    cases: ["reColumns"],
  },
  {
    name: "the re-read without the guest's name", file: ERASURE,
    swaps: [{ from: "\n    || now.guestName !== read.guestName", to: "" }],
    rule: "An enquiry's guest's name changed between the reads and the locks answers RETRY.",
    cases: ["reColumns"],
  },
  {
    name: "the re-read without the guest's email", file: ERASURE,
    swaps: [{ from: "\n    || now.guestEmail !== read.guestEmail", to: "" }],
    rule: "An enquiry's guest's email changed between the reads and the locks answers RETRY.",
    cases: ["reColumns"],
  },
  {
    name: "the re-read without the guest's phone", file: ERASURE,
    swaps: [{ from: "\n    || now.guestPhone !== read.guestPhone", to: "" }],
    rule: "An enquiry's guest's phone changed between the reads and the locks answers RETRY.",
    cases: ["reColumns"],
  },
  {
    name: "the re-read without the person", file: ERASURE,
    swaps: [{ from: "\n    || now.contactId !== read.contactId;", to: ";" }],
    rule: "An enquiry moved to another person between the reads and the locks answers RETRY.",
    cases: ["reColumns"],
  },
  {
    name: "a gone enquiry taken as unchanged", file: ERASURE,
    swaps: [{ from: "  if (now === undefined) return true;", to: "  if (now === undefined) return false;" }],
    rule: "An enquiry deleted between the reads and the locks answers RETRY.",
    cases: ["reGone"],
  },
  {
    name: "the spare reading without the enquiry's own link", file: RETENTION,
    swaps: [{ from: "                select sq.\"event_id\" as \"id\" from \"enquiries\" as sq where sq.\"id\" = se.\"id\"\n", to: "                select null::uuid as \"id\" where false\n" }],
    rule: "The pass reads an enquiry kept through its own link as kept, as its step does.",
    cases: ["spareProbe", "passLinks"],
  },
  {
    name: "the spare reading without its deals' links", file: RETENTION,
    swaps: [{ from: "                select so.\"event_id\" from \"opportunities\" as so where so.\"source_enquiry_id\" = se.\"id\" and so.\"venue_id\" = c.\"venue_id\"\n                union\n", to: "" }],
    rule: "The pass reads an enquiry kept through its deal's link as kept.",
    cases: ["spareThree"],
  },
  {
    name: "the spare reading without its proposals' links", file: RETENTION,
    swaps: [{ from: "                select spe.\"event_id\" from \"proposals\" as spe\n                where spe.\"venue_id\" = c.\"venue_id\"\n                  and (spe.\"enquiry_id\" = se.\"id\"\n                    or spe.\"opportunity_id\" in (select sd3.\"id\" from \"opportunities\" as sd3\n                      where sd3.\"source_enquiry_id\" = se.\"id\" and sd3.\"venue_id\" = c.\"venue_id\"))\n                union\n", to: "" }],
    rule: "The pass reads an enquiry kept through its proposal's link as kept.",
    cases: ["spareThree"],
  },
  {
    name: "the spare reading without the join's records", file: RETENTION,
    swaps: [{ from: "                where sj.\"event_made\" and sj.\"undone_at\" is null\n", to: "                where false and sj.\"event_made\" and sj.\"undone_at\" is null\n" }],
    rule: "The pass reads an enquiry kept through the event the join made for it as kept.",
    cases: ["spareThree"],
  },
  {
    name: "the spare reading counts an event another live person's record points at", file: RETENTION,
    swaps: [{ from: "\n                and not ${tiedToAnotherPerson(sql`lk.\"id\"`, sql`array[c.\"id\"]`)}", to: "" }],
    rule: "The pass never keeps an enquiry its step removes: an event another live person's record points at does not keep it.",
    cases: ["spareTied"],
  },
  {
    name: "the spare reading counts an event laid out from a near deal's proposal", file: RETENTION,
    swaps: [{ from: "\n                and not exists (select 1 from \"event_configuration_links\" as ndl\n                  where ndl.\"event_id\" = lk.\"id\" and ndl.\"configuration_id\" = any(props.\"near_layouts\"))", to: "" }],
    rule: "The pass never keeps an enquiry its step removes: an event laid out from another live person's deal's proposal does not keep it.",
    cases: ["spareLaid"],
  },
  {
    name: "the exact copy taken only for a kept person", file: ERASURE,
    swaps: [{ from: "  const unnamed = await unnameLeftEvents(tx, records, deleted, { nothingPointsAt: ofAKeptPerson(records) });", to: "  const unnamed = ofAKeptPerson(records) ? await unnameLeftEvents(tx, records, deleted, { nothingPointsAt: true }) : [];" }],
    rule: "Every removal of an enquiry takes the join's exact copy of its name off the events it made.",
    cases: ["copyPerson", "copyLone"],
  },
  {
    name: "the bind counts any deal of a proposal with no event", file: BINDING,
    swaps: [{ from: "\n              AND o.source_enquiry_id = ${enquiry.id}", to: "" }],
    rule: "The bind counts a proposal's deal only when it is the enquiry's own, as the join does.",
    cases: ["bindOthersDeal"],
  },
  {
    name: "the deal of a proposal read whatever its venue", file: MIGRATION,
    swaps: [{ from: "      WHERE o.\"id\" = this_proposal.\"opportunity_id\" AND o.\"venue_id\" = this_proposal.\"venue_id\";\n", to: "      WHERE o.\"id\" = this_proposal.\"opportunity_id\";\n" }],
    rule: "The join reads a proposal's deal of its own venue only.",
    cases: ["joinTenancy"],
  },
  {
    name: "the wait for a proposal's deal whatever its venue", file: MIGRATION,
    swaps: [{ from: "        WHERE o.\"id\" = this_proposal.\"opportunity_id\" AND o.\"venue_id\" = this_proposal.\"venue_id\" AND o.\"event_id\" IS NULL\n", to: "        WHERE o.\"id\" = this_proposal.\"opportunity_id\" AND o.\"event_id\" IS NULL\n" }],
    rule: "The join waits only for a proposal's deal of its own venue.",
    cases: ["joinTenancy"],
  },
  {
    name: "the lock taken on a proposal's deal whatever its venue", file: MIGRATION,
    swaps: [{ from: "      IF v_make AND v_deal_id IS NOT NULL THEN\n        PERFORM 1 FROM \"opportunities\" o WHERE o.\"id\" = v_deal_id FOR SHARE SKIP LOCKED;\n", to: "      IF v_make AND this_proposal.\"opportunity_id\" IS NOT NULL THEN\n        PERFORM 1 FROM \"opportunities\" o WHERE o.\"id\" = this_proposal.\"opportunity_id\" FOR SHARE SKIP LOCKED;\n" }],
    rule: "The join locks only a proposal's deal of its own venue.",
    cases: ["joinTenancy"],
  },
  {
    name: "step 1 makes an event without waiting for a make round", file: MIGRATION,
    swaps: [{ from: "          IF v_xu OR NOT v_may_make THEN\n", to: "          IF v_xu THEN\n" }],
    rule: "An enquiry's event is made only in a round that makes.",
    cases: ["joinReach", "joinOrder"],
  },
  {
    name: "step 2 makes an event without waiting for a make round", file: MIGRATION,
    swaps: [{ from: "        ELSIF NOT v_may_make THEN\n          -- An event is made only in a make round.\n          v_held := true;\n          CONTINUE deal_loop;\n", to: "" }],
    rule: "A deal's event is made only in a round that makes.",
    cases: ["joinReach", "joinOrder"],
  },
  {
    name: "an enquiry's own reach counts its proposals' deals of others", file: MIGRATION,
    swaps: [{ from: "          AND $5 AND ($2::uuid IS NULL OR o.\"source_enquiry_id\" IS NOT DISTINCT FROM $2)\n", to: "          AND $5\n" }],
    rule: "An enquiry's own reach counts only its own deals.",
    cases: ["joinOrder"],
  },
  {
    name: "step 1 does not wait while a deal of another's has no event", file: MIGRATION,
    swaps: [{ from: "        IF v_xu AND cardinality(v_x) > 0 THEN\n", to: "        IF false THEN\n" }, { from: "          IF v_xu OR NOT v_may_make THEN\n", to: "          IF NOT v_may_make THEN\n" }],
    rule: "An enquiry waits while a deal of another's, of its proposals, may still get an event.",
    cases: ["joinReach", "joinOrder"],
  },
  {
    name: "the last round lets every wait go", file: MIGRATION,
    swaps: [{ from: "AND (NOT $3 OR (\n", to: "AND (NOT $3 OR false AND (\n" }],
    rule: "The last round lets a wait go only for a deal that will not join its enquiry's event.",
    cases: ["joinReach", "joinOrder"],
  },
  {
    name: "step 3 does not list a proposal whose deal and enquiry are in different events", file: MIGRATION,
    swaps: [{ from: "      ELSIF v_cross AND v_path = 'deal' AND v_q_live IS NOT NULL AND v_base <> v_q_live THEN\n", to: "      ELSIF false AND v_cross AND v_path = 'deal' AND v_q_live IS NOT NULL AND v_base <> v_q_live THEN\n" }],
    rule: "A proposal under another's deal, its deal and enquiry in different events, is listed.",
    cases: ["joinReach"],
  },
  {
    name: "step 3 does not wait while the deal of a proposal under another's deal has no event", file: MIGRATION,
    swaps: [{ from: "      IF v_cross AND v_deal_waits AND NOT v_last THEN\n", to: "      IF false THEN\n" }],
    rule: "A proposal under another's deal waits while that deal may still get an event.",
    cases: ["joinReach", "joinOrder"],
  },
  {
    name: "step 2's wait counts the enquiry's deals' events through its proposals", file: MIGRATION,
    swaps: [{ from: "sent_proposal_statuses, false;", to: "sent_proposal_statuses, true;" }],
    rule: "A deal is decided by its own proposals, not by its enquiry's other deal.",
    cases: ["joinOwnProposals"],
  },
  {
    name: "step 2 holds a deal's enquiry only for an event made from it", file: MIGRATION,
    swaps: [{ from: "      ELSIF v_q_id IS NOT NULL THEN\n        PERFORM 1 FROM \"enquiries\" q WHERE q.\"id\" = v_q_id AND q.\"event_id\" IS NOT DISTINCT FROM v_q_event FOR SHARE SKIP LOCKED;\n        CONTINUE deal_loop WHEN NOT FOUND;\n", to: "      ELSIF v_make AND v_q_id IS NOT NULL THEN\n        PERFORM 1 FROM \"enquiries\" q WHERE q.\"id\" = v_q_id FOR SHARE SKIP LOCKED;\n        CONTINUE deal_loop WHEN NOT FOUND;\n" }, { from: "    CONTINUE WHEN v_q_id IS NOT NULL\n      AND v_q_id IS DISTINCT FROM v_enquiry_locked AND v_q_id IS DISTINCT FROM v_enquiry_shared;\n\n    IF v_reason IS NOT NULL THEN\n      INSERT INTO \"event_link_reviews\" (\"venue_id\", \"subject_kind\", \"subject_id\", \"reason\", \"candidate_event_ids\", \"detail\")\n      VALUES (this_deal.", to: "    CONTINUE WHEN v_make AND v_q_id IS NOT NULL\n      AND v_q_id IS DISTINCT FROM v_enquiry_locked AND v_q_id IS DISTINCT FROM v_enquiry_shared;\n\n    IF v_reason IS NOT NULL THEN\n      INSERT INTO \"event_link_reviews\" (\"venue_id\", \"subject_kind\", \"subject_id\", \"reason\", \"candidate_event_ids\", \"detail\")\n      VALUES (this_deal." }],
    rule: "Step 2 holds the deal's enquiry before it decides the deal from it.",
    cases: ["joinHeldEnquiry"],
  },
  {
    name: "step 3 holds a proposal's enquiry only for an event made from it", file: MIGRATION,
    swaps: [{ from: "      ELSIF v_q_id IS NOT NULL THEN\n        PERFORM 1 FROM \"enquiries\" q WHERE q.\"id\" = v_q_id AND q.\"event_id\" IS NOT DISTINCT FROM v_q_event FOR SHARE SKIP LOCKED;\n        CONTINUE proposal_loop WHEN NOT FOUND;\n", to: "      ELSIF v_make AND v_q_id IS NOT NULL THEN\n        PERFORM 1 FROM \"enquiries\" q WHERE q.\"id\" = v_q_id FOR SHARE SKIP LOCKED;\n        CONTINUE proposal_loop WHEN NOT FOUND;\n" }],
    rule: "Step 3 holds the proposal's enquiry before it decides the proposal from it.",
    cases: ["joinProposalEnquiry"],
  },
  {
    name: "the run does not count the deals it left", file: MIGRATION,
    swaps: [{ from: "      v_deals_tried := v_deals_tried || this_deal.\"id\";\n", to: "" }],
    rule: "The run counts the deals it went on to lock and left.",
    cases: ["joinHeldEnquiry"],
  },
  {
    name: "step 1 reads enquiries by age alone", file: MIGRATION,
    swaps: [{ from: "    ORDER BY q.\"created_at\", q.\"id\"\n", to: "    ORDER BY q.\"created_at\"\n" }],
    rule: "A tie of age is broken by id.",
    cases: ["joinTie"],
  },
  {
    name: "step 2 reads deals by age alone", file: MIGRATION,
    swaps: [{ from: "    ORDER BY o.\"created_at\", o.\"id\"\n", to: "    ORDER BY o.\"created_at\"\n" }],
    rule: "A tie of age is broken by id.",
    cases: ["joinTie"],
  },
  {
    name: "the release run joins nothing at exactly its bound", file: MIGRATION,
    swaps: [{ from: "    IF v_considered > \"at_most\" OR v_quotes > release_quotes_at_most THEN\n", to: "    IF v_considered >= \"at_most\" OR v_quotes > release_quotes_at_most THEN\n" }],
    rule: "The release run joins when it has at most its bound to consider.",
    cases: ["joinAtBound"],
  },
  {
    name: "the count takes drafts too", file: MIGRATION,
    swaps: [{ from: "    v_considered := (SELECT count(*) FROM \"enquiries\" q\n        WHERE q.\"event_id\" IS NULL AND q.\"state\" <> 'draft'\n", to: "    v_considered := (SELECT count(*) FROM \"enquiries\" q\n        WHERE q.\"event_id\" IS NULL\n" }],
    rule: "The count reads what step 1's loop reads.",
    cases: ["joinCount"],
  },
  {
    name: "the release run joins whatever the quotes it would read", file: MIGRATION,
    swaps: [{ from: "    IF v_considered > \"at_most\" OR v_quotes > release_quotes_at_most THEN\n", to: "    IF v_considered > \"at_most\" THEN\n" }],
    rule: "The release run joins nothing when it would read more than 1,000 quotes.",
    cases: ["joinQuotes"],
  },
  {
    name: "the release run closes answered questions before it counts", file: MIGRATION,
    swaps: [{ from: "  -- 0. An open question whose record has its event by now (a writer gave it\n  --    one) is closed: joined, to that event, by nobody. A question a person\n  --    is answering at this moment is left to them.\n  WITH \"answered\" AS (\n    SELECT v.\"id\", s.\"event_id\"\n    FROM \"event_link_reviews\" v\n    CROSS JOIN LATERAL (SELECT CASE v.\"subject_kind\"\n        WHEN 'enquiry' THEN (SELECT q.\"event_id\" FROM \"enquiries\" q WHERE q.\"id\" = v.\"subject_id\")\n        WHEN 'opportunity' THEN (SELECT o.\"event_id\" FROM \"opportunities\" o WHERE o.\"id\" = v.\"subject_id\")\n        WHEN 'proposal' THEN (SELECT p.\"event_id\" FROM \"proposals\" p WHERE p.\"id\" = v.\"subject_id\")\n      END AS \"event_id\") s\n    WHERE v.\"resolved_at\" IS NULL AND v.\"binding_review_id\" IS NULL AND s.\"event_id\" IS NOT NULL\n    FOR NO KEY UPDATE OF v SKIP LOCKED\n  )\n  UPDATE \"event_link_reviews\" v\n  SET \"resolution\" = 'joined', \"resolved_event_id\" = a.\"event_id\", \"resolved_at\" = now(), \"resolved_by\" = NULL\n  FROM \"answered\" a\n  WHERE v.\"id\" = a.\"id\";\n\n", to: "" }, { from: "  -- Given at_most (the release's own call passes it)", to: "  -- 0. An open question whose record has its event by now (a writer gave it\n  --    one) is closed: joined, to that event, by nobody. A question a person\n  --    is answering at this moment is left to them.\n  WITH \"answered\" AS (\n    SELECT v.\"id\", s.\"event_id\"\n    FROM \"event_link_reviews\" v\n    CROSS JOIN LATERAL (SELECT CASE v.\"subject_kind\"\n        WHEN 'enquiry' THEN (SELECT q.\"event_id\" FROM \"enquiries\" q WHERE q.\"id\" = v.\"subject_id\")\n        WHEN 'opportunity' THEN (SELECT o.\"event_id\" FROM \"opportunities\" o WHERE o.\"id\" = v.\"subject_id\")\n        WHEN 'proposal' THEN (SELECT p.\"event_id\" FROM \"proposals\" p WHERE p.\"id\" = v.\"subject_id\")\n      END AS \"event_id\") s\n    WHERE v.\"resolved_at\" IS NULL AND v.\"binding_review_id\" IS NULL AND s.\"event_id\" IS NOT NULL\n    FOR NO KEY UPDATE OF v SKIP LOCKED\n  )\n  UPDATE \"event_link_reviews\" v\n  SET \"resolution\" = 'joined', \"resolved_event_id\" = a.\"event_id\", \"resolved_at\" = now(), \"resolved_by\" = NULL\n  FROM \"answered\" a\n  WHERE v.\"id\" = a.\"id\";\n\n  -- Given at_most (the release's own call passes it)" }],
    rule: "Over its bound the release run changes nothing at all: an open question that has been answered is left for the nightly run to close.",
    cases: ["joinOverBound"],
  },
  {
    name: "the round that settles a ring reads enquiries youngest first", file: MIGRATION,
    swaps: [{ from: "    ORDER BY q.\"created_at\", q.\"id\"\n", to: "    ORDER BY CASE WHEN v_cycle THEN NULL ELSE q.\"created_at\" END, CASE WHEN v_cycle THEN NULL ELSE q.\"id\" END,\n      q.\"created_at\" DESC, q.\"id\" DESC\n" }],
    rule: "Every round reads enquiries oldest first, the round that settles a ring of enquiries waiting on each other's deals too: which of them is made an event is as written for every order of age.",
    cases: ["joinRings"],
  },
  {
    name: "no round settles a ring of enquiries waiting on each other's deals", file: MIGRATION,
    swaps: [{ from: "    ELSIF v_held AND NOT v_cycle THEN\n      v_cycle := true;\n", to: "" }],
    rule: "After a last round that changed nothing, one more round settles the enquiries that wait on each other's deals: no record of a ring is left with no event and unaccounted for.",
    cases: ["joinRings"],
  },
  {
    name: "the last round stops waiting for a deal whose enquiry can still get an event", file: MIGRATION,
    swaps: [{ from: "OR (NOT $4 AND q.\"event_id\" IS NULL", to: "OR (false AND q.\"event_id\" IS NULL" }],
    rule: "In the last round before the one that settles rings, an enquiry still waits for a deal of another's whose own enquiry can still get an event.",
    cases: ["joinRings"],
  },
  {
    name: "step 2 joins a deal whatever events its proposals are in", file: MIGRATION,
    swaps: [{ from: "        IF cardinality(v_elsewhere) > 0 THEN\n", to: "        IF false THEN\n" }],
    rule: "A proposal and its deal are never put on two events: a deal that would join an event, or be given one, while a proposal under it is in another is listed instead.",
    cases: ["joinRings", "joinOneEvent", "joinReach", "joinOrder"],
  },
  {
    name: "step 2's check of a deal's proposals counts a proposal of another venue", file: MIGRATION,
    swaps: [{ from: "          WHERE s.\"opportunity_id\" = this_deal.\"id\" AND s.\"venue_id\" = this_deal.\"venue_id\" AND s.\"deleted_at\" IS NULL\n            AND s.\"event_id\" IS NOT NULL AND s.\"event_id\" IS DISTINCT FROM v_target);\n", to: "          WHERE s.\"opportunity_id\" = this_deal.\"id\" AND true AND s.\"deleted_at\" IS NULL\n            AND s.\"event_id\" IS NOT NULL AND s.\"event_id\" IS DISTINCT FROM v_target);\n" }],
    rule: "Only a proposal of the deal's own venue, in another event, has the deal listed.",
    cases: ["joinOneEvent"],
  },
  {
    name: "step 2's check of a deal's proposals counts a deleted proposal", file: MIGRATION,
    swaps: [{ from: "          WHERE s.\"opportunity_id\" = this_deal.\"id\" AND s.\"venue_id\" = this_deal.\"venue_id\" AND s.\"deleted_at\" IS NULL\n            AND s.\"event_id\" IS NOT NULL AND s.\"event_id\" IS DISTINCT FROM v_target);\n", to: "          WHERE s.\"opportunity_id\" = this_deal.\"id\" AND s.\"venue_id\" = this_deal.\"venue_id\" AND true\n            AND s.\"event_id\" IS NOT NULL AND s.\"event_id\" IS DISTINCT FROM v_target);\n" }],
    rule: "A deleted proposal in another event does not have its deal listed: the deal joins.",
    cases: ["joinOneEvent"],
  },
  {
    name: "step 2's check of a deal's proposals counts a proposal with no event", file: MIGRATION,
    swaps: [{ from: "          WHERE s.\"opportunity_id\" = this_deal.\"id\" AND s.\"venue_id\" = this_deal.\"venue_id\" AND s.\"deleted_at\" IS NULL\n            AND s.\"event_id\" IS NOT NULL AND s.\"event_id\" IS DISTINCT FROM v_target);\n", to: "          WHERE s.\"opportunity_id\" = this_deal.\"id\" AND s.\"venue_id\" = this_deal.\"venue_id\" AND s.\"deleted_at\" IS NULL\n            AND true AND s.\"event_id\" IS DISTINCT FROM v_target);\n" }],
    rule: "A proposal with no event yet does not have its deal listed.",
    cases: ["joinReach"],
  },
  {
    name: "step 2's check of a deal's proposals counts a proposal already in the event the deal joins", file: MIGRATION,
    swaps: [{ from: "          WHERE s.\"opportunity_id\" = this_deal.\"id\" AND s.\"venue_id\" = this_deal.\"venue_id\" AND s.\"deleted_at\" IS NULL\n            AND s.\"event_id\" IS NOT NULL AND s.\"event_id\" IS DISTINCT FROM v_target);\n", to: "          WHERE s.\"opportunity_id\" = this_deal.\"id\" AND s.\"venue_id\" = this_deal.\"venue_id\" AND s.\"deleted_at\" IS NULL\n            AND s.\"event_id\" IS NOT NULL AND true);\n" }],
    rule: "A proposal already in the event its deal would join does not have the deal listed: the deal joins it.",
    cases: ["joinOneEvent"],
  },
  {
    name: "step 2's check of a deal's proposals replaces the reason a deal is already listed for", file: MIGRATION,
    swaps: [{ from: "      IF v_reason IS NULL AND NOT v_second THEN\n", to: "      IF true AND NOT v_second THEN\n" }],
    rule: "A deal already listed for another reason stays listed for that reason, with that reason's candidates.",
    cases: ["joinOneEvent"],
  },
  {
    name: "step 2's check of a deal's proposals is made for a second open deal too", file: MIGRATION,
    swaps: [{ from: "      IF v_reason IS NULL AND NOT v_second THEN\n", to: "      IF v_reason IS NULL AND true THEN\n" }],
    rule: "A deal that would be a second open deal of its event is listed for that, not for the events its proposals are in.",
    cases: ["joinOneEvent"],
  },
  {
    name: "step 2 offers a deleted event among the events of a deal and its proposals", file: MIGRATION,
    swaps: [{ from: "            WHERE e.\"id\" = ANY (v_elsewhere || v_target) AND e.\"deleted_at\" IS NULL ORDER BY e.\"id\");\n", to: "            WHERE e.\"id\" = ANY (v_elsewhere || v_target) AND true ORDER BY e.\"id\");\n" }],
    rule: "A deal listed because a proposal under it is in another event is listed with the live events of the two only.",
    cases: ["joinOneEvent"],
  },
  {
    name: "step 3 joins a proposal whatever event its deal's link names", file: MIGRATION,
    swaps: [{ from: "      IF v_reason IS NULL AND v_deal_event IS NOT NULL AND v_deal_event IS DISTINCT FROM v_target THEN\n", to: "      IF false THEN\n" }],
    rule: "A proposal and its deal are never put on two events: a proposal that would be joined, or given an event, while its deal's link names an event that has been deleted is listed instead.",
    cases: ["joinOneEvent"],
  },
  {
    name: "step 3's check of a proposal's deal replaces the reason a proposal is already listed for", file: MIGRATION,
    swaps: [{ from: "      IF v_reason IS NULL AND v_deal_event IS NOT NULL AND v_deal_event IS DISTINCT FROM v_target THEN\n", to: "      IF true AND v_deal_event IS NOT NULL AND v_deal_event IS DISTINCT FROM v_target THEN\n" }],
    rule: "A proposal already listed for another reason stays listed for that reason, with that reason's candidates.",
    cases: ["joinOneEvent", "joinReach"],
  },
  {
    name: "step 3's check of a proposal's deal counts a deal with no link", file: MIGRATION,
    swaps: [{ from: "      IF v_reason IS NULL AND v_deal_event IS NOT NULL AND v_deal_event IS DISTINCT FROM v_target THEN\n", to: "      IF v_reason IS NULL AND true AND v_deal_event IS DISTINCT FROM v_target THEN\n" }],
    rule: "A proposal whose deal has no link, or that has no deal of its venue, is not listed for a deal's link.",
    cases: ["joinReach", "joinOneEvent"],
  },
  {
    name: "step 3's check of a proposal's deal counts a deal in the very event the proposal joins", file: MIGRATION,
    swaps: [{ from: "      IF v_reason IS NULL AND v_deal_event IS NOT NULL AND v_deal_event IS DISTINCT FROM v_target THEN\n", to: "      IF v_reason IS NULL AND v_deal_event IS NOT NULL AND true THEN\n" }],
    rule: "A proposal that would join the event its deal is in is joined, not listed.",
    cases: ["joinReach"],
  },
  {
    name: "step 3 counts the link of a deleted deal", file: MIGRATION,
    swaps: [{ from: "        CASE WHEN o.\"deleted_at\" IS NULL THEN o.\"event_id\" END\n", to: "        o.\"event_id\"\n" }],
    rule: "A deleted deal's link does not have its proposal listed.",
    cases: ["joinOneEvent"],
  },
  {
    name: "the last round still waits for a deal whose enquiry is already listed", file: MIGRATION,
    swaps: [{ from: "              AND NOT EXISTS (SELECT 1 FROM \"event_link_reviews\" l WHERE l.\"subject_kind\" = 'enquiry'\n                AND l.\"subject_id\" = q.\"id\" AND l.\"resolved_at\" IS NULL AND l.\"binding_review_id\" IS NULL)\n", to: "" }],
    rule: "In the last round an enquiry waits for a deal of another's only while that deal's own enquiry can still get an event: an enquiry listed for a person gets none in this run.",
    cases: ["joinWaiter"],
  },
  {
    name: "step 2 joins a deal whatever events its proposals are in, read by the seeded sample", file: MIGRATION,
    swaps: [{ from: "        IF cardinality(v_elsewhere) > 0 THEN\n", to: "        IF false THEN\n" }],
    rule: "Over a seeded sample of shapes and what a later night brings, the join adds no link that puts a proposal and its deal on two events: the sample holds shapes that meet step 2's check.",
    cases: ["joinSample"],
  },
  {
    name: "step 3 joins a proposal whatever event its deal's link names, read by the seeded sample", file: MIGRATION,
    swaps: [{ from: "      IF v_reason IS NULL AND v_deal_event IS NOT NULL AND v_deal_event IS DISTINCT FROM v_target THEN\n", to: "      IF false THEN\n" }],
    rule: "Over a seeded sample of shapes and what a later night brings, the join adds no link that puts a proposal and its deal on two events: the sample holds shapes that meet step 3's check.",
    cases: ["joinSample"],
  },
  {
    name: "no round settles a ring of enquiries waiting on each other's deals, read by the seeded sample", file: MIGRATION,
    swaps: [{ from: "    ELSIF v_held AND NOT v_cycle THEN\n      v_cycle := true;\n", to: "" }],
    rule: "Over a seeded sample of shapes and what a later night brings, every record the rules still owe an event is accounted for: the sample holds enquiries that wait on each other's deals.",
    cases: ["joinSample"],
  },
  {
    name: "step 2's check of a deal's proposals is made on the plain read only, not again under the deal's lock", file: MIGRATION,
    swaps: [{ from: "      IF v_reason IS NULL AND NOT v_second THEN\n", to: "      IF NOT v_locked AND v_reason IS NULL AND NOT v_second THEN\n" }],
    rule: "The decision the join acts on is the one made again under the record's lock: step 2's check of a deal's proposals is read there too.",
    cases: ["joinRings", "joinOneEvent"],
  },
  {
    name: "step 3's check of a proposal's deal is made on the plain read only, not again under the proposal's lock", file: MIGRATION,
    swaps: [{ from: "      IF v_reason IS NULL AND v_deal_event IS NOT NULL AND v_deal_event IS DISTINCT FROM v_target THEN\n", to: "      IF NOT v_locked AND v_reason IS NULL AND v_deal_event IS NOT NULL AND v_deal_event IS DISTINCT FROM v_target THEN\n" }],
    rule: "The decision the join acts on is the one made again under the record's lock: step 3's check of a proposal's deal is read there too.",
    cases: ["joinOneEvent", "joinSample"],
  },
  {
    name: "the deposit request's event taken from the unlocked read", file: DEPOSITS,
    swaps: [{ from: "          eventId: held.eventId,", to: "          eventId: proposal.eventId," }],
    rule: "A deposit request names the event the proposal holds once its lock is had.",
    cases: ["depositLock"],
  },
  {
    name: "the spare reading counts the enquiry's proposals of another venue", file: RETENTION,
    swaps: [{ from: "sp.\"venue_id\" = c.\"venue_id\"", to: "true" }],
    rule: "The pass never keeps an enquiry its step removes: a row of another venue, which the step never reads, keeps nothing.",
    cases: ["spareOtherVenue"],
  },
  {
    name: "the spare reading counts proposals under the enquiry's deals of another venue", file: RETENTION,
    swaps: [{ from: "sd.\"venue_id\" = c.\"venue_id\"", to: "true" }],
    rule: "The pass never keeps an enquiry its step removes: a row of another venue, which the step never reads, keeps nothing.",
    cases: ["spareOtherVenue"],
  },
  {
    name: "the spare reading counts events of another venue laid out from the enquiry's plans", file: RETENTION,
    swaps: [{ from: "sle.\"venue_id\" = c.\"venue_id\"", to: "true" }],
    rule: "The pass never keeps an enquiry its step removes: a row of another venue, which the step never reads, keeps nothing.",
    cases: ["spareOtherVenue"],
  },
  {
    name: "the spare reading counts events of another venue carrying the enquiry's deals", file: RETENTION,
    swaps: [{ from: "sev.\"venue_id\" = c.\"venue_id\"", to: "true" }],
    rule: "The pass never keeps an enquiry its step removes: a row of another venue, which the step never reads, keeps nothing.",
    cases: ["spareOtherVenue"],
  },
  {
    name: "the spare reading counts the links of the enquiry's deals of another venue", file: RETENTION,
    swaps: [{ from: "so.\"venue_id\" = c.\"venue_id\"", to: "true" }],
    rule: "The pass never keeps an enquiry its step removes: a row of another venue, which the step never reads, keeps nothing.",
    cases: ["spareOtherVenue"],
  },
  {
    name: "the spare reading counts the links of the enquiry's proposals of another venue", file: RETENTION,
    swaps: [{ from: "spe.\"venue_id\" = c.\"venue_id\"", to: "true" }],
    rule: "The pass never keeps an enquiry its step removes: a row of another venue, which the step never reads, keeps nothing.",
    cases: ["spareOtherVenue"],
  },
  {
    name: "the spare reading counts the links of proposals under the enquiry's deals of another venue", file: RETENTION,
    swaps: [{ from: "sd3.\"venue_id\" = c.\"venue_id\"", to: "true" }],
    rule: "The pass never keeps an enquiry its step removes: a row of another venue, which the step never reads, keeps nothing.",
    cases: ["spareOtherVenue"],
  },
  {
    name: "the spare reading counts the join's records of the enquiry's deals of another venue", file: RETENTION,
    swaps: [{ from: "sd4.\"venue_id\" = c.\"venue_id\"", to: "true" }],
    rule: "The pass never keeps an enquiry its step removes: a row of another venue, which the step never reads, keeps nothing.",
    cases: ["spareOtherVenue"],
  },
  {
    name: "the spare reading counts the join's records of the enquiry's proposals of another venue", file: RETENTION,
    swaps: [{ from: "sp4.\"venue_id\" = c.\"venue_id\"", to: "true" }],
    rule: "The pass never keeps an enquiry its step removes: a row of another venue, which the step never reads, keeps nothing.",
    cases: ["spareOtherVenue"],
  },
  {
    name: "the spare reading counts the join's records of proposals under the enquiry's deals of another venue", file: RETENTION,
    swaps: [{ from: "sd5.\"venue_id\" = c.\"venue_id\"", to: "true" }],
    rule: "The pass never keeps an enquiry its step removes: a row of another venue, which the step never reads, keeps nothing.",
    cases: ["spareOtherVenue"],
  },
  {
    name: "the address read's email not compared with the enquiries' read", file: ERASURE,
    swaps: [{ from: "now === undefined || now.email !== row.email || now.guestEmail !== row.guestEmail", to: "now === undefined || now.guestEmail !== row.guestEmail" }],
    rule: "An address of their enquiry written between the read of their addresses and the read of their enquiries answers RETRY.",
    cases: ["reAddresses"],
  },
  {
    name: "the address read's guest email not compared with the enquiries' read", file: ERASURE,
    swaps: [{ from: "now === undefined || now.email !== row.email || now.guestEmail !== row.guestEmail", to: "now === undefined || now.email !== row.email" }],
    rule: "An address of their enquiry written between the read of their addresses and the read of their enquiries answers RETRY.",
    cases: ["reAddresses"],
  },
  {
    name: "step 2 holds a deal's enquiry only for an event made from it, against the real bind", file: MIGRATION,
    swaps: [{ from: "      ELSIF v_q_id IS NOT NULL THEN\n        PERFORM 1 FROM \"enquiries\" q WHERE q.\"id\" = v_q_id AND q.\"event_id\" IS NOT DISTINCT FROM v_q_event FOR SHARE SKIP LOCKED;\n        CONTINUE deal_loop WHEN NOT FOUND;\n", to: "      ELSIF v_make AND v_q_id IS NOT NULL THEN\n        PERFORM 1 FROM \"enquiries\" q WHERE q.\"id\" = v_q_id FOR SHARE SKIP LOCKED;\n        CONTINUE deal_loop WHEN NOT FOUND;\n" }, { from: "    CONTINUE WHEN v_q_id IS NOT NULL\n      AND v_q_id IS DISTINCT FROM v_enquiry_locked AND v_q_id IS DISTINCT FROM v_enquiry_shared;\n\n    IF v_reason IS NOT NULL THEN\n      INSERT INTO \"event_link_reviews\" (\"venue_id\", \"subject_kind\", \"subject_id\", \"reason\", \"candidate_event_ids\", \"detail\")\n      VALUES (this_deal.", to: "    CONTINUE WHEN v_make AND v_q_id IS NOT NULL\n      AND v_q_id IS DISTINCT FROM v_enquiry_locked AND v_q_id IS DISTINCT FROM v_enquiry_shared;\n\n    IF v_reason IS NOT NULL THEN\n      INSERT INTO \"event_link_reviews\" (\"venue_id\", \"subject_kind\", \"subject_id\", \"reason\", \"candidate_event_ids\", \"detail\")\n      VALUES (this_deal." }],
    rule: "A bind arriving while the join's run has decided an enquiry's deal waits on the run's share of that enquiry.",
    cases: ["bindJoinFirst"],
  },
  {
    name: "the deploy log relays every notice", file: MIGRATE_SCRIPT,
    swaps: [{ from: "  if (message.startsWith(JOIN_NOTICE_PREFIX)) write(", to: "  write(" }],
    rule: "Only the join's notices reach the deployment log.",
    cases: ["deployLogOnly"],
  },
  {
    name: "the deploy log relays nothing", file: MIGRATE_SCRIPT,
    swaps: [{ from: "  if (message.startsWith(JOIN_NOTICE_PREFIX)) write(", to: "  if (message.startsWith(JOIN_NOTICE_PREFIX)) return; void (" }],
    rule: "The join's line reaches the deployment log.",
    cases: ["deployLogOnly", "deployLogNeon"],
  },
  {
    name: "the Neon pool relays no notice", file: MIGRATE_SCRIPT,
    swaps: [{ from: "  const pool = new NeonPool({ connectionString: databaseUrl });\n  if (onNotice !== undefined) {", to: "  const pool = new NeonPool({ connectionString: databaseUrl });\n  if (onNotice === undefined) {" }],
    rule: "On the driver a production URL takes, the join's notice reaches the deployment log.",
    cases: ["deployLogNeon"],
  },
];

/** Said under the table: rules proven elsewhere, and changes that are not run, each with why. */
export const PROVEN_ELSEWHERE: readonly string[] = [
  "The edit runs in one transaction: writeEnquiryEdit takes only a transaction, so a call outside db.transaction fails the typecheck.",
  "The join's hold of a deal's enquiry without the re-check of its event in the same statement is equivalent, not run: the decision is made again under the lock by a later read in the same call, so no case can tell the two apart without a writer committing between two statements of one call.",
  "The inner test of the release run's bound read as at least, not more than, is not killed by any case, and is not run: it only picks which of the run's two lines is said, and changes the words said only at exactly the bound of records beside more than 1,000 quotes, which no case writes. That the release run joins at exactly its bound is the change of the outer test, above.",
  "Four changes inside the two checks that keep a proposal and its deal on one event are equivalent for a run alone, not run: in step 2's check and in step 3's, the lines that put back what the record would have been given (whether an event is made, and for which record; in step 3 the event too) taken out, and the check made under the record's lock only and not on the plain read before it. Alone the same record is listed in the same round; what differs is only the lock its enquiry, or its deal, is held with until the run commits, which a case could see only beside a second writer.",
];
