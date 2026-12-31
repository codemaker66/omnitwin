import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { readMigrationFiles, type MigrationMeta } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { z } from "zod";
import { startedWithThisFile } from "../lib/operator-script.js";
import { parseShard, type Shard } from "./check-required-postgres-suites.js";

const apiRoot = resolve(import.meta.dirname, "../..");
const migrationsFolder = join(apiRoot, "drizzle");
export const PLATFORM_POSTGRES_TEST_FILES = [
  // A short one, then the two longest. CI runs the list in three parts, dealt out in turn, and the part that gets the first
  // of these three gets the most of the time below: so none carries much more than another (212, 223 and 252 seconds by the
  // times of 24 December 2026). A suite added further down moves the others across and never puts the two longest together.
  "src/__tests__/api-hot-paths-postgres.test.ts",
  // Erasing a person (below), and the events the spine's links tie to them, on a database of its own (the join runs there): their own, and near another live person's.
  "src/__tests__/people-erasure-spine-links-postgres.test.ts",
  // The spine's join of old records, run by the migrator over rows written before it, as migration 0120 leaves its text. It takes over a minute.
  "src/__tests__/event-spine-links-migration-postgres.test.ts",
  // A reply sent from the Enquiries desk: one press is one letter whatever becomes of its answer, who may, what is kept and for how long.
  "src/__tests__/enquiry-replies-postgres.test.ts",
  // A proposal sent to its client by email: one press is one letter with one link, and what is recorded of it, and when.
  "src/__tests__/proposal-emails-postgres.test.ts",
  // What the planner records is written: one Lay out is one action of every piece it placed.
  "src/__tests__/action-log-postgres.test.ts",
  "src/__tests__/client-search-postgres.test.ts",
  // ...and its indexes, on a database of its own: the migration's locks, and the rows each page about a person reads.
  "src/__tests__/client-search-indexes-postgres.test.ts",
  // One person, one file: a user, a guest lead and a People Book person read as one history, each role its own share.
  "src/__tests__/client-file-postgres.test.ts",
  // A guest lead is read only by the venue its name and phone were given to (audit enquiries-crm-4).
  "src/__tests__/guest-lead-tenancy-postgres.test.ts",
  // Per-row subqueries name the outer row by its table (utils/outer-column.ts).
  "src/__tests__/correlated-subqueries-postgres.test.ts",
  "src/__tests__/booking-mutations-postgres.test.ts",
  // A Diary move reaches its event: dates, phases, sheet times and retention (release audit batch A).
  "src/__tests__/diary-move-reaches-event-postgres.test.ts",
  // A When ribbon marker move is saved whole or not at all: a colleague's save or a Diary move in between refuses it.
  "src/__tests__/event-phase-moves-postgres.test.ts",
  "src/__tests__/hold-promotion-postgres.test.ts",
  // What a new hold is told of its date: its option, a closed enquiry, and the same request sent twice.
  "src/__tests__/hold-options-postgres.test.ts",
  // A hold that moves leaves one ladder and joins another, two at once without waiting for each other for ever.
  "src/__tests__/hold-ladder-moves-postgres.test.ts",
  // The bind (migration 0090): zero holds or inks without an event.
  "src/__tests__/booking-event-bind-postgres.test.ts",
  // The spine's links migration (`*_event_spine_links`), on a database of its own: venue-pinned keys, a link moved never emptied, one open deal per event.
  "src/__tests__/event-spine-links-schema-postgres.test.ts",
  // ...and the bind: a hold joins its enquiry's own event first and keeps the enquiry's link in step.
  "src/__tests__/event-spine-bind-postgres.test.ts",
  // ...and the live writers beside the join, on what an enquiry reaches: never a step the join would not take. This and
  // the proposal's below run a selection here, and every combination with SPINE_PARITY=full, by hand, when the rule changes.
  "src/__tests__/event-spine-reach-parity-postgres.test.ts",
  // ...and the enquiry's own writer: an enquiry gets its event when someone first works it, deciding as the join decides.
  "src/__tests__/event-spine-writers-postgres.test.ts",
  // ...and a proposal's writer, beside the join in the same way.
  "src/__tests__/event-spine-proposal-parity-postgres.test.ts",
  // ...and that writer through the routes: made, sent, edited, announced, and beside other acts at the same moment.
  "src/__tests__/event-spine-proposal-writers-postgres.test.ts",
  // ...and the count: records without their event, nine numbers that must read zero.
  "src/__tests__/event-spine-invariant-postgres.test.ts",
  // ...and what an event was made for (`*_event_made_for`), on a database of its own: its locks, its columns, its check.
  "src/__tests__/event-made-for-migration-postgres.test.ts",
  // ...and the operator's read the nightly run and a run by hand make: the join, both counts, one line of JSON.
  "src/__tests__/event-rules-check-postgres.test.ts",
  "src/__tests__/enquiry-bookings-postgres.test.ts",
  // A booking stored with an empty title keeps its venue's Diary range readable (API-9).
  "src/__tests__/calendar-untitled-booking-postgres.test.ts",
  // ...and its client's schedule and the room's day, which the When ribbon reads.
  "src/__tests__/client-schedule-untitled-booking-postgres.test.ts",
  // An event made for an untitled booking is named by its occasion and day, never "" or an email.
  "src/__tests__/event-name-at-creation-postgres.test.ts",
  // ...and one stored with no name is read everywhere its name is read, and staff can rename it.
  "src/__tests__/untitled-event-reads-postgres.test.ts",
  "src/__tests__/event-mutations-postgres.test.ts",
  // The event-day board: a change needing acknowledgement stays listed however many follow it.
  "src/__tests__/event-day-awaiting-acknowledgement-postgres.test.ts",
  // Who knows an event's guest numbers (T-1160): what a department was last told, two who press at once, a press beside a change of the number,
  // the floor's own line, who may read and press, and the first screen's count; and the two tables with no route in the way.
  "src/__tests__/numbers-seen-postgres.test.ts",
  "src/__tests__/numbers-seen-table-postgres.test.ts",
  // ...and a queued task status replayed later: written only while the task holds what it was pressed against (#418).
  "src/__tests__/event-day-task-replay-postgres.test.ts",
  // ...and staff's own words, served as written or held together for an older page, never reworded; a report sent again, logged once.
  "src/__tests__/event-day-staff-words-postgres.test.ts",
  "src/__tests__/db-client-local.test.ts",
  "src/__tests__/sheet-snapshot-retention-postgres.test.ts",
  "src/__tests__/dietary-retention-postgres.test.ts",
  // The note-keeping pass and the plan it takes notes from: what it holds of the plan's own row, and a save that meets it.
  "src/__tests__/piece-note-removals-postgres.test.ts",
  // An erasure and the plans that name the person: a plan kept as one document beside a plan kept as rows, and what a save that meets it is told.
  "src/__tests__/erasure-plan-document-postgres.test.ts",
  "src/__tests__/remembered-dietary-notes-postgres.test.ts",
  "src/__tests__/quote-permissions-postgres.test.ts",
  "src/__tests__/proposal-permissions-postgres.test.ts",
  "src/__tests__/proposal-links-postgres.test.ts",
  "src/__tests__/proposal-next-version-postgres.test.ts",
  // A long proposal thread reaches the desk with its newest messages (audit contract-n-4).
  "src/__tests__/proposal-conversation-postgres.test.ts",
  "src/__tests__/placed-object-batch-postgres.test.ts",
  // A layout's saves and its whole read each have an allowance of their own, through the whole app and the real limiter.
  "src/__tests__/layout-traffic-limits-postgres.test.ts",
  // A piece is judged against its room's floor when new or moved, on every write path; never when re-sent where it stands (T-773).
  "src/__tests__/placement-floor-postgres.test.ts",
  // The review loop: a layout sent back, declined or withdrawn goes to the venue again; a stale move writes nothing.
  "src/__tests__/configuration-review-loop-postgres.test.ts",
  // ...and a review email that cannot be rendered: the move stands as answered, the failure is logged, the process lives.
  "src/__tests__/configuration-review-email-failure-postgres.test.ts",
  // ...and a move's notices while every database connection is in use: answered by the request's deadline, noticed after.
  "src/__tests__/notices-after-a-move-postgres.test.ts",
  // Who may take a layout out, and when: with an event on it, in review, pressed twice, beside another writer (T-1062).
  "src/__tests__/layout-removal-postgres.test.ts",
  // A signed-in person's new plan: refused unclaimed, theirs once claimed (batch C).
  "src/__tests__/claim-new-draft-postgres.test.ts",
  // An anonymous save: what one piece, one save and one address may store.
  "src/__tests__/guest-save-limits-postgres.test.ts",
  // ...and how often: the planner's own pace through the whole app's rate limiter.
  "src/__tests__/guest-save-pace-postgres.test.ts",
  // Who can find and read a guest's plan: code lookups, and notes kept to the browser that made it.
  "src/__tests__/guest-plan-privacy-postgres.test.ts",
  // ...and opened with one read, GET /plans/:ref: every kind of reader at every kind of plan, against today's routes (T-925).
  "src/__tests__/plan-load-postgres.test.ts",
  // Saving a plan document while saving is closed: refused after every check, stored, charged and announced nowhere (T-926).
  "src/__tests__/plan-closed-postgres.test.ts",
  // Where a plan stands, held to what the load tells the same reader of the same plan (T-926).
  "src/__tests__/plan-state-postgres.test.ts",
  // A plan kept as one document has its rows written only by its declared writers, and a row plan's as before (T-926).
  "src/__tests__/plan-rows-guard-postgres.test.ts",
  // The older write routes refuse a plan kept as one document in the write itself, and save a row plan exactly as before (T-926).
  "src/__tests__/older-routes-refuse-postgres.test.ts",
  "src/__tests__/older-routes-held-postgres.test.ts",
  // Their answers of a plan's own row send the keys they sent before the row had more (T-926).
  "src/__tests__/older-routes-answers-postgres.test.ts",
  // The document of a plan as it went to the venue, frozen in its sheet: an erasure rewords it as it does the live one, and the nightly passes leave it (T-1052).
  "src/__tests__/erasure-frozen-plan-postgres.test.ts",
  // The nightly check of a document plan's rows against its stored document counts and names, and changes no plan (T-926).
  "src/__tests__/plan-verify-postgres.test.ts",
  // The writer, with its switch open: a save stores the plan's document, rows, record and history together, and each refusal nothing (T-926).
  "src/__tests__/plan-save-postgres.test.ts",
  // ...what the load says of a plan is what its save does, for each kind of plan and each asker, with the switch open and closed.
  "src/__tests__/plan-save-mode-postgres.test.ts",
  // ...beside another writer of the same plan, one stopped at each of its statements while the other runs, both ways round.
  "src/__tests__/plan-save-races-postgres.test.ts",
  // ...and cut off at each statement, or with its answer lost: the same save sent again leaves one version.
  "src/__tests__/plan-save-failures-postgres.test.ts",
  // ...and many devices at once, beside everything else that happens to a plan: one seeded history, read back from the database and judged (T-1105).
  "src/__tests__/plan-save-history-postgres.test.ts",
  // A new plan kept as one document, with the switch open: whole or not at all, the same request again the same plan, another's id taken,
  // and what meets the plan next, from its first save to the sweep and the hallkeeper's sheet of an empty room (T-926).
  "src/__tests__/plan-new-postgres.test.ts",
  // ...beside the same request, a claim, the sweep and the switch closing, at each statement both ways round; and cut off at each.
  "src/__tests__/plan-new-races-postgres.test.ts",
  // The switches in their one row: closed as they ship, closed when the row is missing, turned by the operator's command.
  "src/__tests__/plan-switches-postgres.test.ts",
  // The record of a plan sent to its venue, on a database of its own: what its keys hold, and its migration beside work in progress (T-1052).
  "src/__tests__/plan-sends-migration-postgres.test.ts",
  // Who on the client's side may see an event (migration `*_event_participants`), on a database of its own: a row for everybody the three older
  // rules let in and for nobody else, and what the table holds by itself.
  "src/__tests__/event-participants-migration-postgres.test.ts",
  // Sending such a plan, with its switch open: what its sender had on screen or nothing, once however often it is pressed, and who reads what was frozen (T-1052).
  "src/__tests__/plan-send-postgres.test.ts",
  // ...beside every other writer of the plan, one stopped at each of its statements, both ways round; and cut off at each (T-1052).
  "src/__tests__/plan-send-races-postgres.test.ts",
  // ...and what its planner is told of it: whether they may send it, which is what the send then does, and what the venue has of it since (T-1052).
  "src/__tests__/plan-sent-reads-postgres.test.ts",
  // The layout check at a freeze and the room's timeline: stored chairs are no seats and a slanted piece is measured as it stands;
  // what was frozen or set out before that is frozen again once, for one approval of the stock (T-926, T-1027).
  "src/__tests__/seat-check-stacks-postgres.test.ts",
  // ...and through the signed-in routes: a staff save that does not say it read them never loses them (T-759).
  "src/__tests__/signed-in-guest-notes-postgres.test.ts",
  "src/__tests__/role-vocabulary-postgres.test.ts",
  // An open socket acts with its person's current role (/ws/diary commands, the live room), and the layout socket saves nothing.
  "src/__tests__/socket-identity-postgres.test.ts",
  // A deleted Clerk account's person keeps no venue role, layout link, pending invitation or other person's membership (T-672).
  "src/__tests__/clerk-offboarding-postgres.test.ts",
  // ...and removing them from a venue's Team tab does the same at that venue, keeping their account; never its last administrator (T-802).
  "src/__tests__/venue-team-removal-postgres.test.ts",
  // What the sign-in check needs from Clerk is ready before a request comes: for whom, until when, and what a request then finds.
  "src/__tests__/sign-in-ready-postgres.test.ts",
  // A socket that never signs in is closed at a deadline, on both socket routes.
  "src/__tests__/socket-sign-in-deadline-postgres.test.ts",
  // What cannot be kept is refused in words, never a 500: each case is one the API fuzzer found (scripts/fuzz-api.ts).
  "src/__tests__/refused-input-postgres.test.ts",
  "src/__tests__/public-mcp-postgres.test.ts",
  "src/__tests__/sheet-paper-check-postgres.test.ts",
  // What changed, for the floor: a Diary move enters the event's change feed, the Day Board reads it, the floor acknowledges it.
  "src/__tests__/floor-changes-postgres.test.ts",
  // What moves at a changeover: two layouts of one room through the real sheet pipeline.
  "src/__tests__/changeover-postgres.test.ts",
  // Supplier arrivals (migration booking_supplier_arrivals): the office plans them, the floor marks the door, each venue its own.
  "src/__tests__/supplier-arrivals-postgres.test.ts",
  // A call or a note kept from anywhere (migration activity_notes_anywhere): each thing it can be on, each role, pressed twice, the last contact.
  "src/__tests__/notes-postgres.test.ts",
  // What a note is about, looked up from its own words: two of one name, another venue's, merged, erased, each role; and a note taken back.
  "src/__tests__/notes-about-postgres.test.ts",
  // Opening and lock-up (migration venue_building_checks): the venue's lists, each change from the list seen; one tick a day.
  "src/__tests__/building-checks-postgres.test.ts",
  // The night's close (migration night_close): what was used, damaged or seen, once each; one press closes; the office's look; photographs for a year.
  "src/__tests__/night-close-postgres.test.ts",
  "src/__tests__/ai-usage-postgres.test.ts",
  // A supplier's reply has a limit of its own: twenty an hour from one address, through the whole app.
  "src/__tests__/supplier-reply-limit-postgres.test.ts",
  // A pass sent by email: one press is one letter, whatever becomes of its answer; its address and names go on their day.
  "src/__tests__/supplier-pass-emails-postgres.test.ts",
  "src/__tests__/supplier-pass-contacts-postgres.test.ts",
  // The first screen's line for a supplier who has no page yet.
  "src/__tests__/supplier-passes-to-send-postgres.test.ts",
  // Prepared decisions (goal 09 M1, migration 0108): scope, stale approval, duplicate execution, partial failure, the review's cases.
  "src/__tests__/decisions-postgres.test.ts",
  // The People Book (migration 0098): the operator's read-only check of the backfill.
  "src/__tests__/check-people-book-postgres.test.ts",
  // Possible duplicates, and the marks that keep two people apart through merges.
  "src/__tests__/people-duplicates-postgres.test.ts",
  // The /people routes: people, their points and memberships, the mirrors, the kept-apart mark.
  "src/__tests__/people-routes-postgres.test.ts",
  // A public enquiry finds or makes its person; guest leads are written once.
  "src/__tests__/people-enquiry-link-postgres.test.ts",
  // ... and is kept, with no person, when finding its person fails.
  "src/__tests__/people-enquiry-link-failure-postgres.test.ts",
  // A call a colleague wrote down (migration 0120): kept once however often it is pressed, joined to its person, nobody emailed.
  "src/__tests__/log-a-call-postgres.test.ts",
  // Merging two people: the preview, the merge, its record and the tombstone.
  "src/__tests__/people-merge-postgres.test.ts",
  // Erasing a person: every copy at the venue, the merged records, the booking a venue keeps.
  "src/__tests__/people-erasure-postgres.test.ts",
  // ...and what was theirs once: a deal, a proposal or a date's event given on since loses their name and stays the other client's.
  "src/__tests__/people-erasure-given-on-postgres.test.ts",
  // Deal writes during a merge or undo: never to the closed record, no deadlock, RETRY on a lock conflict.
  "src/__tests__/opportunity-merge-race-postgres.test.ts",
  // Two stage moves of one deal at once: one stands, the other writes nothing (audit dash-commercial-6).
  "src/__tests__/deal-stage-race-postgres.test.ts",
  // POST /public/enquiries against real constraints, on its own database (below).
  "src/__tests__/public-enquiry-venue-slug-postgres.test.ts",
  // ...and on the platform database: a deleted venue takes no enquiry (audit public-surface-7).
  "src/__tests__/public-enquiry-intake-postgres.test.ts",
  // ...and the public forms' hidden trap: a hit is kept, answered as any other and told in the app, never emailed.
  "src/__tests__/public-enquiry-trap-postgres.test.ts",
  // ...and an enquiry email that cannot be rendered: the enquiry is kept and the decision recorded, answered as ever, the failure logged.
  "src/__tests__/enquiry-email-failure-postgres.test.ts",
  // Confirming a booking tells its client and settles their enquiry: one letter, never two.
  "src/__tests__/booked-client-postgres.test.ts",
  // Sixty guest plans, sixty enquiries and ten from one sender an hour from one address, through the whole app's limiter.
  "src/__tests__/public-intake-limits-postgres.test.ts",
  // The reference loadouts list: photo count and cover subqueries name their loadout (VENVIEWER-API-1).
  "src/__tests__/reference-loadouts-postgres.test.ts",
  // The chair sizes migration (0103): rewrites only from 0074's sizes, stops named, never blocks a layout save.
  "src/__tests__/chair-sizes-migration-postgres.test.ts",
  // Migration 0105: product writes share the foundry's global lock; the kill switch still excludes them (T-677).
  "src/__tests__/foundry-product-lock-postgres.test.ts",
  // The Grand Hall at its E57 interior and clear height (0106): one row, inert on replay, stops named, a chair against a long wall saves.
  "src/__tests__/grand-hall-e57-migration-postgres.test.ts",
  // Trades Hall's shaped rooms at their drawn floors (T-773): keyed by venue and room slug, inert on replay, stops named; and its reverse.
  "src/__tests__/trades-hall-floors-migration-postgres.test.ts",
  // The Truth Mode summary answers a layout's owner and venue floor only, and counts only their layouts.
  "src/__tests__/truth-mode-summary-tenancy-postgres.test.ts",
  // A review gate is decided once, by somebody still on the team; its pack is made once, whatever the case of the id.
  "src/__tests__/review-gate-decisions-postgres.test.ts",
  // A pricing rule's dates are real calendar dates a date column holds: an impossible one is a 400, not a 500.
  "src/__tests__/pricing-rule-dates-postgres.test.ts",
  // Migration 0107: a venue manager's Ops review is stored as venue_manager; other roles and venues stay refused.
  "src/__tests__/event-architect-ops-review-postgres.test.ts",
  // A second compile of the same plan returns the event's pack: the floor keeps its ticks, suppliers hear of no change.
  "src/__tests__/ops-handoff-recompile-postgres.test.ts",
  // ...and who may compile and read a pack: the venue's floor and a platform admin; the layout's owner, a pack bound to no event.
  "src/__tests__/ops-handoff-access-postgres.test.ts",
  // A layout reached through a frozen phase plan: its event's ticks and times agree; an unrelated event gets neither.
  "src/__tests__/hallkeeper-phase-plan-postgres.test.ts",
  // A sheet tick's number, and who last took a tick off (`*_sheet_tick_facts`), on a database of its own that holds ticks: beside the release before.
  "src/__tests__/sheet-tick-facts-migration-postgres.test.ts",
  // The day's PDF: the Diary's bookings for one venue day, each room's own layouts, each booking's own times.
  "src/__tests__/hallkeeper-day-postgres.test.ts",
  // How many a room is set for: read from the sheet's own event as it is opened, on the sheet, its PDF, the day's cover and the pack; the approved layout unchanged.
  "src/__tests__/sheet-set-for-postgres.test.ts",
  // One line of an approved sheet, changed by the venue (`*_sheet_line_changes`): what its table holds by itself...
  "src/__tests__/sheet-line-changes-table-postgres.test.ts",
  // ...and the press, its refusals and races, every copy that follows, and the approved version byte for byte as it was.
  "src/__tests__/sheet-line-changes-postgres.test.ts",
  // A layout's tight gangways (`*_gangway_decisions`): what the table of decisions holds by itself...
  "src/__tests__/gangway-decisions-table-postgres.test.ts",
  // ...and the venue's press, an approval that waits for it in every order, and every reader of what was decided.
  "src/__tests__/gangway-decisions-postgres.test.ts",
  // The next approved setup sheets on the first screen: which bookings on which of the venue's days, whose layouts, and who may ask.
  "src/__tests__/next-setup-sheets-postgres.test.ts",
  // A 200-character account name on the floor: taps, requests and their steps, the handover picker and the request's thread keep 160, never refuse.
  "src/__tests__/floor-long-names-postgres.test.ts",
  // A marked test venue beside an ordinary one: in no public list, its business in no platform admin's list or figure, its email to one address, its mark never changed.
  "src/__tests__/test-venue-postgres.test.ts",
  // The Reception Room checks see every column, rule and safety trigger of the published packages' table, and miss one that is switched off.
  "src/__tests__/reception-frontier-contract-postgres.test.ts",
] as const;

/** A suite no gate runs: why, and the database function it tests with the migration that wrote it. */
export interface SuiteRunByHand {
  readonly file: string;
  readonly why: string;
  readonly tests: { readonly sqlFunction: string; readonly definedIn: string };
}

/**
 * Suites no gate runs, each with why and when a person runs it, against the same disposable database as the list above:
 * `npx vitest run <file>` in packages/api. The guard of the lists (required-postgres-suites-check.test.ts) fails for a
 * database suite named in none of them, and for one here once a later migration changes what it tests: that change
 * runs the suite and puts it back on the list above.
 */
export const POSTGRES_TEST_FILES_RUN_BY_HAND: readonly SuiteRunByHand[] = [];

/**
 * The files one shard of the gate runs. They are dealt out in turn, down the list: loading the app costs a file
 * more than its tests do, so shards of equal count take about as long as each other, and files that stand together in
 * the list, each building a database of its own, are shared out. A file added to the list falls in a shard by itself.
 */
export function platformFilesInShard(shard: Shard | null, files: readonly string[] = PLATFORM_POSTGRES_TEST_FILES): readonly string[] {
  return shard === null ? files : files.filter((_, index) => index % shard.count === shard.index - 1);
}

/**
 * The gate's own arguments: none for every file, or `--shard 1/3` for one of the jobs CI deals them out to, each
 * with a PostgreSQL server of its own. Anything else is refused, so that a mistyped shard never runs as something else.
 */
export function platformShardFromArguments(argv: readonly string[]): Shard | null {
  if (argv.length === 0) return null;
  const shard = argv.length === 2 && argv[0] === "--shard" ? parseShard(argv[1] ?? "") : null;
  if (shard === null) throw new Error("Usage: run-platform-postgres-tests.ts [--shard <index>/<count>]");
  if (shard.count > PLATFORM_POSTGRES_TEST_FILES.length) throw new Error("There are more shards than platform test files");
  return shard;
}

/**
 * The venue-slug enquiry test's own database on the platform test cluster. It
 * builds and drops a schema of its own there, never the migrated platform
 * database, and skips without its variable, so this gate creates the database
 * and passes the variable; the zero-skip check then fails a run where it skips.
 */
const PUBLIC_ENQUIRY_TEST_DATABASE = "venviewer_public_enquiry_test";

export function requirePlatformTestDatabaseUrl(raw: string | undefined): string {
  if (raw === undefined || raw.trim() === "") {
    throw new Error("VENVIEWER_PLATFORM_TEST_DATABASE_URL is required; this gate cannot skip PostgreSQL tests");
  }
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("Invalid platform test database URL"); }
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55477"
    || url.pathname !== "/venviewer_platform_test" || url.search !== "" || url.hash !== "") {
    throw new Error("Platform tests require their disposable 127.0.0.1:55477/venviewer_platform_test target without URL parameters");
  }
  return raw;
}

/** The validated platform target with its database replaced by the venue-slug
 *  test's own: exactly the URL that file's guard accepts. */
export function publicEnquiryTestDatabaseUrl(target: string): string {
  const url = new URL(requirePlatformTestDatabaseUrl(target));
  url.pathname = `/${PUBLIC_ENQUIRY_TEST_DATABASE}`;
  return url.toString();
}

/** Creates the venue-slug test's database on the platform cluster when it is missing. */
async function ensurePublicEnquiryDatabase(target: string): Promise<{ database: string; created: boolean }> {
  const pool = new Pool({ connectionString: target, max: 1, application_name: "platform-db-public-enquiry-database",
    connectionTimeoutMillis: 10000, options: "-c statement_timeout=60000" });
  try {
    const existing = await pool.query<{ present: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1) AS present", [PUBLIC_ENQUIRY_TEST_DATABASE],
    );
    if (existing.rows[0]?.present === true) return { database: PUBLIC_ENQUIRY_TEST_DATABASE, created: false };
    try {
      // CREATE DATABASE takes no parameters; the name is this file's constant.
      await pool.query(`CREATE DATABASE ${PUBLIC_ENQUIRY_TEST_DATABASE}`);
    } catch (error) {
      // duplicate_database: another run made it between the look and the create.
      if (error instanceof Error && "code" in error && error.code === "42P04") {
        return { database: PUBLIC_ENQUIRY_TEST_DATABASE, created: false };
      }
      throw error;
    }
    return { database: PUBLIC_ENQUIRY_TEST_DATABASE, created: true };
  } finally {
    await pool.end();
  }
}

interface AppliedMigration { hash: string; created_at: string }

async function appliedMigrations(pool: Pool): Promise<AppliedMigration[]> {
  const exists = await pool.query<{ present: boolean }>(
    "SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS present",
  );
  if (exists.rows[0]?.present !== true) {
    const tables = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM pg_tables WHERE schemaname = 'public'",
    );
    if (tables.rows[0]?.count !== 0) throw new Error("Non-empty fixture has no migration journal");
    return [];
  }
  return (await pool.query<AppliedMigration>(
    "SELECT hash, created_at::text AS created_at FROM drizzle.__drizzle_migrations ORDER BY created_at, id",
  )).rows;
}

function assertMigrationJournal(applied: readonly AppliedMigration[], expected: readonly MigrationMeta[], complete: boolean): void {
  if (applied.length > expected.length || (complete && applied.length !== expected.length)) {
    throw new Error("Applied migration count does not match the checkout journal");
  }
  for (const [index, row] of applied.entries()) {
    const migration = expected[index];
    if (migration === undefined || row.hash !== migration.hash || row.created_at !== String(migration.folderMillis)) {
      throw new Error(`Applied migration ${String(index)} differs from the checkout; refusing to test a drifting schema`);
    }
  }
}

async function qualifyMigrations(target: string) {
  const expected = readMigrationFiles({ migrationsFolder });
  if (expected.length === 0 || expected.some((entry, index) => !Number.isSafeInteger(entry.folderMillis)
    || entry.folderMillis <= 0 || (index > 0 && entry.folderMillis <= (expected[index - 1]?.folderMillis ?? 0)))) {
    throw new Error("Migration journal must be non-empty with increasing timestamps");
  }
  const pool = new Pool({ connectionString: target, max: 1, application_name: "platform-db-migration-gate",
    connectionTimeoutMillis: 10000, options: "-c statement_timeout=120000 -c lock_timeout=10000" });
  try {
    const identity = (await pool.query<{ database: string; address: string; port: number; pid: number; version: string }>(
      "SELECT current_database() AS database, host(inet_server_addr()) AS address, inet_server_port() AS port, pg_backend_pid() AS pid, version() AS version",
    )).rows[0];
    // Port-forwarded CI services report their container address and port 5432.
    // The guarded URL identifies the requested endpoint; retain both identities.
    if (identity?.database !== "venviewer_platform_test" || !identity.address
      || !Number.isInteger(identity.port) || identity.port <= 0 || identity.port > 65535
      || !Number.isInteger(identity.pid) || identity.pid <= 0) throw new Error("Unexpected platform database identity");
    const before = await appliedMigrations(pool);
    assertMigrationJournal(before, expected, false);
    const started = performance.now();
    await migrate(drizzle(pool), { migrationsFolder });
    const after = await appliedMigrations(pool);
    assertMigrationJournal(after, expected, true);
    await migrate(drizzle(pool), { migrationsFolder });
    const replay = await appliedMigrations(pool);
    assertMigrationJournal(replay, expected, true);
    if (JSON.stringify(after) !== JSON.stringify(replay)) throw new Error("Migration replay changed the applied journal");
    return { requestedEndpoint: { host: "127.0.0.1", port: 55477, database: "venviewer_platform_test" },
      server: identity, priorMigrationCount: before.length, migrationCount: after.length,
      replayMigrationCount: replay.length, elapsedMs: performance.now() - started, migrations: after };
  } finally {
    await pool.end();
  }
}

const ReportSchema = z.object({
  success: z.literal(true),
  numFailedTests: z.literal(0), numFailedTestSuites: z.literal(0),
  numPendingTests: z.literal(0), numPendingTestSuites: z.literal(0), numTodoTests: z.literal(0),
  numPassedTests: z.number().int().positive(), numTotalTests: z.number().int().positive(),
  testResults: z.array(z.object({ name: z.string(), status: z.literal("passed"),
    assertionResults: z.array(z.object({ status: z.literal("passed") })).min(1) })),
});

function normalizedPath(path: string): string {
  const absolute = resolve(path);
  return process.platform === "win32" ? absolute.toLowerCase() : absolute;
}

export async function requireCompleteTestReport(reportPath: string, files: readonly string[]) {
  const parsed = ReportSchema.safeParse(JSON.parse(await readFile(reportPath, "utf8")));
  if (!parsed.success) throw new Error("Platform PostgreSQL report contains failed, skipped, missing or invalid test results");
  const report = parsed.data;
  const expectedFiles = new Set(files.map(file => normalizedPath(join(apiRoot, file))));
  const actualFiles = new Set(report.testResults.map(result => normalizedPath(result.name)));
  const assertions = report.testResults.reduce((sum, file) => sum + file.assertionResults.length, 0);
  if (report.testResults.length !== expectedFiles.size || actualFiles.size !== expectedFiles.size
    || [...expectedFiles].some(file => !actualFiles.has(file))
    || report.numPassedTests !== report.numTotalTests || assertions !== report.numTotalTests) {
    throw new Error("Platform PostgreSQL gate did not execute every required file and test");
  }
  return { files: report.testResults.map(result => ({ path: result.name, passed: result.assertionResults.length })),
    passed: report.numPassedTests, skipped: 0 };
}

function runVitest(target: string, outputFile: string, files: readonly string[]): Promise<{ code: number | null; signal: NodeJS.Signals | null; timedOut: boolean }> {
  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve("vitest/package.json")), "vitest.mjs");
  // No shell and no inherited generic database target. Tests get only their
  // separately validated target, regardless of the developer's ambient config.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "DATABASE_URL"));
  env["NODE_ENV"] = "test";
  env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"] = target;
  env["VENVIEWER_PUBLIC_ENQUIRY_TEST_DATABASE_URL"] = publicEnquiryTestDatabaseUrl(target);
  return new Promise((resolveExit, reject) => {
    const child = spawn(process.execPath, [cli, "run", ...files,
      "--reporter=default", "--reporter=json", `--outputFile=${outputFile}`], {
      cwd: apiRoot, env, shell: false, windowsHide: true, stdio: ["ignore", "inherit", "inherit"],
    });
    let timedOut = false;
    // Eight minutes. On hosted runners the whole list took 201 to 299 seconds in one run while the
    // limit here was 300, so a slow runner failed a change that had no failing test (T-989). CI then
    // ran it in two shards (T-807), and once those had grown to 294 to 356 seconds, in three
    // (T-1053). The CI step round this script allows ten minutes, so the script still stops first
    // and says why.
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, 8 * 60 * 1000);
    const interrupt = () => { child.kill("SIGINT"); };
    const terminate = () => { child.kill("SIGTERM"); };
    process.once("SIGINT", interrupt);
    process.once("SIGTERM", terminate);
    const cleanup = () => {
      clearTimeout(timer);
      process.removeListener("SIGINT", interrupt);
      process.removeListener("SIGTERM", terminate);
    };
    child.once("error", (error) => { cleanup(); reject(error); });
    child.once("close", (code, signal) => { cleanup(); resolveExit({ code, signal, timedOut }); });
  });
}

export async function runPlatformPostgresTests(shard: Shard | null = null): Promise<void> {
  const files = platformFilesInShard(shard);
  // Reject missing or unsafe configuration before pool construction or DDL.
  const target = requirePlatformTestDatabaseUrl(process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"]);
  const outputDirectory = join(apiRoot, ".test-results/platform-db", `${String(Date.now())}-${randomUUID()}`);
  await mkdir(outputDirectory, { recursive: true });
  const receipt: Record<string, unknown> = { startedAt: new Date().toISOString(), status: "running", stage: "migration",
    shard, requiredFiles: files };
  try {
    await Promise.all(files.map(file => access(join(apiRoot, file))));
    receipt["migration"] = await qualifyMigrations(target);
    await writeFile(join(outputDirectory, "migration.json"), `${JSON.stringify(receipt["migration"], null, 2)}\n`);
    receipt["publicEnquiryDatabase"] = await ensurePublicEnquiryDatabase(target);
    receipt["stage"] = "tests";
    const reportPath = join(outputDirectory, "vitest.json");
    const execution = await runVitest(target, reportPath, files);
    receipt["execution"] = execution;
    if (execution.code !== 0 || execution.signal !== null || execution.timedOut) {
      throw new Error(`Platform Vitest run failed (exit ${String(execution.code)}, signal ${String(execution.signal)}, timeout ${String(execution.timedOut)})`);
    }
    receipt["tests"] = await requireCompleteTestReport(reportPath, files);
    receipt["status"] = "passed";
  } catch (error) {
    receipt["status"] = "failed";
    receipt["error"] = error instanceof Error ? { message: error.message,
      cause: error.cause instanceof Error ? error.cause.message : undefined } : { message: "Unknown gate failure" };
    throw error;
  } finally {
    receipt["completedAt"] = new Date().toISOString();
    await writeFile(join(outputDirectory, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
    // eslint-disable-next-line no-console -- operator-facing location of reproducible test evidence
    console.info(`Platform PostgreSQL receipt: ${join(outputDirectory, "receipt.json")}`);
  }
}

if (startedWithThisFile(process.argv[1], import.meta.url)) {
  void (async () => { await runPlatformPostgresTests(platformShardFromArguments(process.argv.slice(2))); })().catch((error: unknown) => {
    // eslint-disable-next-line no-console -- deliberate failure output for the required CI command
    console.error(error instanceof Error ? error.message : "Platform PostgreSQL gate failed");
    process.exitCode = 1;
  });
}
