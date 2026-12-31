import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, rotaInstant, ruledDecision, ruledNextStep } from "@omnitwin/types";
import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import { cardStandIn, requireCardsAtTheStandIn, sendCardsToTheStandIn } from "./journeys-card-stand-in.js";
import type { JourneyBooking, JourneyPerson, JourneysManifest } from "./journeys-seed.js";
import {
  journeysDatabaseUrl, requireCardStandIn, requireMailStandIn, requireStackDatabase, stackEnvironment, stackMode,
  CARD_STAND_IN_KEY, CARD_STAND_IN_SIGNING_SECRET, JOURNEYS_API_ORIGIN, JOURNEYS_API_PORT, JOURNEYS_CONTROL_ORIGIN, JOURNEYS_CONTROL_PORT,
  JOURNEYS_DATABASE, JOURNEYS_DATABASE_VARIABLE, JOURNEYS_HOST, JOURNEYS_MAIL_FROM, JOURNEYS_WEB_ORIGIN,
} from "./journeys-stack-target.js";
import { answer, readBody } from "./stand-in-http.js";
import type { FUZZ_DATABASE } from "./fuzz/target.js";
import { startedWithThisFile } from "../lib/operator-script.js";

// ---------------------------------------------------------------------------
// The journeys' stack: everything a journey needs behind the web app, on this
// machine only.
//
//   VENVIEWER_JOURNEYS_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_journeys_test \
//     pnpm --filter @omnitwin/api journeys:stack            (stays up until stopped)
//     pnpm --filter @omnitwin/api journeys:stack --check    (checks itself, then stops)
//
// In order:
//   1. the guard: no argument but --check, and the one disposable database
//      target, or nothing runs (journeys-stack-target.ts);
//   2. the lock: the stack's control port on this machine is claimed before
//      anything is changed and held until the stack stops, so a second stack
//      is refused before it can empty the first one's database;
//   3. the environment: this process keeps only what the guard's rules write,
//      before any of the API's code is loaded, so no key or address from the
//      machine reaches it;
//   4. the database: emptied, then migrated to this checkout. A journey always
//      starts from the seed, whatever an earlier run wrote. The server itself
//      is asked which database it is before anything is dropped;
//   5. the seed: the journeys' venue (journeys-seed.ts);
//   6. on the control port: a stand-in mail provider, which keeps what it is
//      sent and sends nothing; a stand-in card provider, which takes no card
//      and moves no money (journeys-card-stand-in.ts); and the seed's manifest
//      for the journeys;
//   7. the API, in test mode, listening on this machine only. A serving stack
//      says it is ready only once the API's own readiness check answers that
//      its database is reached and migrated, and says why when it does not.
//
// --check instead reads each seeded record back through the routes the
// journeys end on, as the people they sign in as, and does the server's half
// of the journeys of jobs 2, 4 to 9, 11 to 13, 17, 18 and 21, which write. It needs no
// browser, and it never says it is ready, so no journey can start against the
// records it changes.
// ---------------------------------------------------------------------------

const apiRoot = resolve(import.meta.dirname, "../..");
const migrationsFolder = join(apiRoot, "drizzle");

const say = (line: string): void => { process.stdout.write(`${line}\n`); };

/** This process's environment becomes exactly the stack's: every other name is removed. */
export function adoptEnvironment(environment: Readonly<Record<string, string>>): void {
  for (const name of Object.keys(process.env)) Reflect.deleteProperty(process.env, name);
  Object.assign(process.env, environment);
}

/** Empties a disposable database, the journeys' own or the fuzzer's, and migrates it to this checkout. */
export async function rebuildDatabase(target: string, database: typeof JOURNEYS_DATABASE | typeof FUZZ_DATABASE = JOURNEYS_DATABASE): Promise<{ readonly migrateMs: number }> {
  const pool = new Pool({ connectionString: target, max: 1, application_name: "journeys-stack", connectionTimeoutMillis: 10_000 });
  try {
    // The address was checked; the server is asked as well, before anything is dropped.
    const identity = (await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0];
    if (identity?.database !== database) throw new Error("The server is not on the disposable database it was asked for; nothing was changed");
    await pool.query("SET TIME ZONE 'UTC'");
    await pool.query("DROP SCHEMA IF EXISTS drizzle CASCADE");
    await pool.query("DROP SCHEMA IF EXISTS public CASCADE");
    await pool.query("CREATE SCHEMA public");
    // The name is one of two constants. New sessions, the API's among them, then keep UTC as CI's database does.
    await pool.query(`ALTER DATABASE ${database} SET timezone TO 'UTC'`);
    const started = performance.now();
    await migrate(drizzle(pool), { migrationsFolder });
    return { migrateMs: Math.round(performance.now() - started) };
  } finally {
    await pool.end();
  }
}

/** One message the stand-in mail provider was asked to send. It is kept, and nothing is sent. */
interface KeptMessage {
  readonly id: string;
  readonly at: string;
  readonly from: unknown;
  readonly to: unknown;
  readonly subject: unknown;
  readonly html: unknown;
  /** The send's own key, when it was given one. */
  readonly key: string | null;
}

/** The stack's control port: held for the stack's whole life, it is also the stack's lock on this machine. */
export interface Control {
  readonly server: Server;
  readonly messages: KeptMessage[];
  /** The seed's manifest, once seeded; until then the journeys are told the stack is not ready. */
  manifest: JourneysManifest | null;
  /** True only for a serving stack whose API has answered that it is ready. A check never sets it. */
  ready: boolean;
  /** Releases the port, and with it the lock. */
  readonly close: () => Promise<void>;
}

const HELD_ELSEWHERE = `Another journeys' stack, or another program, holds ${JOURNEYS_CONTROL_ORIGIN} on this machine, so this one stopped before it changed anything. Stop the other first.`;

/**
 * Claims the stack's control port, on this machine only, before anything is
 * changed: a second stack is refused here, while the first still has its
 * database. The port answers for the stand-in mail provider (as the provider
 * does, keeping each message) and for the stand-in card provider, hands the
 * journeys the seed's manifest, and says whether the stack is ready: not until
 * a serving stack's API is.
 */
export function claimStack(): Promise<Control> {
  const cards = cardStandIn({ key: CARD_STAND_IN_KEY, signingSecret: CARD_STAND_IN_SIGNING_SECRET, reportsTo: `${JOURNEYS_API_ORIGIN}/webhooks/stripe` });
  /** What was taken under each key, for as long as the stack stands. */
  const takenUnder = new Map<string, { readonly text: string; readonly answered: unknown }>();
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", JOURNEYS_CONTROL_ORIGIN).pathname;
    if (request.method === "GET" && path === "/journeys/ready") {
      answer(response, control.ready ? 200 : 503, { ready: control.ready });
    } else if (request.method === "GET" && path === "/journeys/manifest") {
      if (control.ready && control.manifest !== null) answer(response, 200, control.manifest);
      else answer(response, 503, { ready: false });
    } else if (request.method === "GET" && path === "/journeys/messages") {
      answer(response, 200, { messages: control.messages });
    } else if (request.method === "POST" && (path === "/emails" || path === "/emails/batch")) {
      readBody(request).then((text) => {
        const given = request.headers["idempotency-key"];
        const key = typeof given === "string" && given !== "" ? given : null;
        // As the provider does for a day: a key it knows, with the same words, is answered with the email it took and
        // makes no other; with other words it is refused.
        const before = key === null ? undefined : takenUnder.get(key);
        if (before !== undefined) {
          if (before.text === text) answer(response, 200, before.answered);
          else answer(response, 409, { statusCode: 409, name: "invalid_idempotent_request", message: "This key was used for another message" });
          return;
        }
        const parsed: unknown = JSON.parse(text);
        const kept = (Array.isArray(parsed) ? parsed : [parsed]).map((message: unknown): KeptMessage => {
          const fields: Record<string, unknown> = typeof message === "object" && message !== null ? { ...message } : {};
          return { id: randomUUID(), at: new Date().toISOString(), from: fields["from"], to: fields["to"], subject: fields["subject"], html: fields["html"], key };
        });
        control.messages.push(...kept);
        const answered = Array.isArray(parsed) ? { data: kept.map((message) => ({ id: message.id })) } : { id: kept[0]?.id };
        if (key !== null) takenUnder.set(key, { text, answered });
        answer(response, 200, answered);
      }).catch(() => { answer(response, 400, { name: "validation_error", message: "The stand-in could not read that message" }); });
    } else if (cards.answersFor(path)) {
      cards.answer(request, response, path)
        .catch(() => { answer(response, 500, { error: { type: "api_error", message: "The stand-in could not answer that" } }); });
    } else {
      answer(response, 404, { name: "not_found", message: "The journeys' stand-in answers only what the stack uses" });
    }
  });
  const control: Control = {
    server,
    messages: [],
    manifest: null,
    ready: false,
    close: () => new Promise<void>((done) => { server.close(() => { done(); }); }),
  };
  return new Promise((resolveControl, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      reject(error.code === "EADDRINUSE" ? new Error(HELD_ELSEWHERE) : error);
    });
    server.listen(JOURNEYS_CONTROL_PORT, JOURNEYS_HOST, () => { resolveControl(control); });
  });
}

/** How long the API has, once it listens, to answer that it is ready. */
const READY_WITHIN_MS = 60_000;

/**
 * Asks the API's own readiness check until it answers 200: its database
 * reached and every migration of this checkout applied. Each answer that is
 * not yet ready is said in the API's own words. Returns null once ready, or
 * the last answer if it never was.
 */
async function untilReady(): Promise<string | null> {
  const deadline = Date.now() + READY_WITHIN_MS;
  for (;;) {
    let said: string;
    try {
      const response = await fetch(`${JOURNEYS_API_ORIGIN}/health/ready`);
      if (response.status === 200) return null;
      said = `${String(response.status)} ${(await response.text()).slice(0, 300)}`;
    } catch (error) {
      said = error instanceof Error ? error.message : "no answer";
    }
    say(`  The API is not ready yet: ${said}`);
    if (Date.now() >= deadline) return said;
    await new Promise<void>((waited) => { setTimeout(waited, 1_000); });
  }
}

// --- The stack's own check -------------------------------------------------

interface Answer { readonly status: number; readonly body: unknown }

/** The test-only identity the API accepts in test mode: the person as a JSON token. */
function tokenOf(person: JourneyPerson): string {
  return `Bearer ${JSON.stringify({ id: person.id, email: person.email, name: person.name, role: person.role, platformRole: "none", venueId: person.venueId })}`;
}

async function ask(person: JourneyPerson | null, method: string, path: string, body?: unknown, key?: string): Promise<Answer> {
  const headers: Record<string, string> = {};
  if (person !== null) headers["authorization"] = tokenOf(person);
  if (body !== undefined) headers["content-type"] = "application/json";
  if (key !== undefined) headers["idempotency-key"] = key;
  const response = await fetch(`${JOURNEYS_API_ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text === "" ? null : JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: response.status, body: parsed };
}

function dataOf(answered: Answer): unknown {
  return typeof answered.body === "object" && answered.body !== null && "data" in answered.body ? answered.body.data : null;
}

function rowsOf(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null) : [];
}

function fieldOf(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
}

/**
 * Reads the seed back through the API as the journeys will, and does the
 * server's half of the journeys of jobs 2, 4 to 9, 11 to 13, 17, 18 and 21. Returns what failed; none
 * means every record answers.
 */
async function checkStack(manifest: JourneysManifest, control: Control): Promise<readonly string[]> {
  const failures: string[] = [];
  const hold = (label: string, passed: boolean, seen?: unknown): void => {
    say(`  ${passed ? "ok  " : "FAIL"} ${label}`);
    if (!passed) failures.push(seen === undefined ? label : `${label} (saw ${JSON.stringify(seen)})`);
  };
  const { people, venue } = manifest;
  const calendar = (from: string, to: string): string =>
    `/calendar?${new URLSearchParams({ venueId: venue.id, from, to }).toString()}`;
  const around = (startsAt: string, endsAt: string): { readonly from: string; readonly to: string } =>
    ({ from: new Date(Date.parse(startsAt) - 12 * 3_600_000).toISOString(), to: new Date(Date.parse(endsAt) + 12 * 3_600_000).toISOString() });

  const health = await ask(null, "GET", "/health/ready");
  hold("the API answers that its database is reached and migrated", health.status === 200, health);
  hold("a request with no identity is refused", (await ask(null, "GET", calendar("2031-06-13T23:00:00.000Z", "2031-06-14T23:00:00.000Z"))).status === 401);

  // Job 2: the enquiry waiting for its answer, then the server's half of the reply, pressed twice as after a lost answer.
  const { replyToAnEnquiry } = manifest;
  const letters = `/enquiries/${replyToAnEnquiry.enquiryId}/replies`;
  const waiting = await ask(people.sales, "GET", letters);
  const sending = fieldOf(dataOf(waiting), "sending");
  hold("job 2: nobody has written to them yet, and sales may", waiting.status === 200 && rowsOf(fieldOf(dataOf(waiting), "replies")).length === 0
    && fieldOf(sending, "refusal") === null && fieldOf(sending, "to") === replyToAnEnquiry.email && fieldOf(sending, "testVenue") === false, waiting);
  for (const outsider of [people.hallkeeper, people.client]) {
    hold(`job 2: the ${outsider.role} may not read what the venue wrote`, (await ask(outsider, "GET", letters)).status === 403);
  }
  const letter = { clientKey: randomUUID(), subject: "Your enquiry", body: "Dear Isla,\n\nThank you.", seen: fieldOf(dataOf(waiting), "seen") };
  const wrote = await ask(people.sales, "POST", letters, letter);
  const reply = fieldOf(dataOf(wrote), "reply");
  hold("job 2: sales send the reply, and its email has gone", wrote.status === 201 && fieldOf(fieldOf(reply, "email"), "state") === "sent", wrote);
  const wroteAgain = await ask(people.sales, "POST", letters, letter);
  hold("job 2: the same press again finds the letter it made", wroteAgain.status === 200 && fieldOf(dataOf(wroteAgain), "replay") === true
    && fieldOf(fieldOf(dataOf(wroteAgain), "reply"), "id") === fieldOf(reply, "id"), wroteAgain);
  const [message] = control.messages;
  hold("job 2: one message, to them, in the venue's name, under the letter's own key", control.messages.length === 1
    && message?.to === replyToAnEnquiry.email && message.from === JOURNEYS_MAIL_FROM
    && message.key === `enquiry-reply:${replyToAnEnquiry.enquiryId}:${String(fieldOf(reply, "id"))}`, control.messages);

  // Job 3: one day across the rooms, as the venue's admin reads it back and as sales asks it.
  const { checkADate, moveAHold, today } = manifest;
  const day = await ask(people.admin, "GET", calendar("2031-06-13T23:00:00.000Z", "2031-06-14T23:00:00.000Z"));
  const dayEntries = rowsOf(fieldOf(dataOf(day), "entries")).filter((entry) => entry["entryType"] === "booking");
  hold("job 3: the day's calendar answers the admin", day.status === 200, day.status);
  hold("job 3: the venue's three rooms, in order", JSON.stringify(rowsOf(fieldOf(dataOf(day), "rooms")).map((room) => room["id"]))
    === JSON.stringify(manifest.rooms.map((room) => room.id)));
  hold("job 3: the confirmed booking is in its room", dayEntries.some((entry) => entry["id"] === checkADate.confirmed.bookingId
    && entry["kind"] === "ink" && entry["spaceId"] === checkADate.confirmed.roomId && entry["title"] === checkADate.confirmed.title));
  hold("job 3: the hold is in its room as 1st option", dayEntries.some((entry) => entry["id"] === checkADate.hold.bookingId
    && entry["kind"] === "hold" && entry["rank"] === 1 && entry["spaceId"] === checkADate.hold.roomId));
  hold("job 3: nothing is in the free room", !dayEntries.some((entry) => entry["spaceId"] === checkADate.freeRoom.id));
  hold("job 3: sales, who asks the date, may read the day", (await ask(people.sales, "GET", calendar("2031-06-13T23:00:00.000Z", "2031-06-14T23:00:00.000Z"))).status === 200);
  hold("job 3: the client may not read the venue's Diary", (await ask(people.client, "GET", calendar("2031-06-13T23:00:00.000Z", "2031-06-14T23:00:00.000Z"))).status === 403);

  // Job 4: the venue's rule, who may set it, and the hold as the Diary's form sends it, filled from that rule.
  const { placeAHold } = manifest;
  const holdRule = `/venues/${venue.id}/hold-rule`;
  const ruled = await ask(people.staff, "GET", holdRule);
  hold("job 4: staff read the venue's rule for a new hold", ruled.status === 200 && fieldOf(dataOf(ruled), "timeZone") === venue.timeZone
    && Object.entries(placeAHold.rule).every(([name, value]) => fieldOf(fieldOf(dataOf(ruled), "rule"), name) === value), ruled);
  const sellersRule = await ask(people.sales, "PUT", holdRule, { rule: null, seen: 1 });
  hold("job 4: sales may read it and not set it", sellersRule.status === 403 && (await ask(people.sales, "GET", holdRule)).status === 200, sellersRule.status);
  const startMs = rotaInstant(placeAHold.date, 17 * 60, venue.timeZone);
  const nowMs = Date.now();
  const { ms: decisionMs } = ruledDecision(placeAHold.rule, { nowMs, startMs, timeZone: venue.timeZone });
  const nextStepMs = decisionMs === null ? null : ruledNextStep(placeAHold.rule, { nowMs, decisionMs, timeZone: venue.timeZone });
  if (decisionMs === null || nextStepMs === null) throw new Error("The rule of the journeys' venue gives a new hold no date");
  const placed = await ask(people.staff, "POST", "/bookings/from-enquiry", {
    enquiryId: placeAHold.enquiryId, spaceId: placeAHold.room.id, startsAt: new Date(startMs).toISOString(), endsAt: new Date(startMs + 6 * 3_600_000).toISOString(),
    rank: 1, decisionAt: new Date(decisionMs).toISOString(), ownerUserId: people.staff.id, nextAction: placeAHold.rule.nextStep, nextActionDueAt: new Date(nextStepMs).toISOString(),
  }, randomUUID());
  hold("job 4: staff place the hold for the enquiry", placed.status === 201, placed);
  const standing = dataOf(await ask(people.admin, "GET", `/bookings/${String(fieldOf(dataOf(placed), "id"))}`));
  hold("job 4: read back by the admin, it is decided and followed up on the rule's days", fieldOf(standing, "kind") === "hold"
    && Date.parse(String(fieldOf(standing, "decisionAt"))) === decisionMs && fieldOf(standing, "nextAction") === placeAHold.rule.nextStep
    && Date.parse(String(fieldOf(standing, "nextActionDueAt"))) === nextStepMs, standing);

  // Job 5: the hold as seeded, then the server's half of the move, and the read-back.
  const before = dataOf(await ask(people.admin, "GET", `/bookings/${moveAHold.hold.bookingId}`));
  hold("job 5: the hold answers as seeded", fieldOf(before, "kind") === "hold" && fieldOf(before, "rank") === 1
    && fieldOf(before, "spaceId") === moveAHold.hold.roomId
    && Date.parse(String(fieldOf(before, "startsAt"))) === Date.parse(moveAHold.hold.startsAt), before);
  const moved = {
    spaceId: moveAHold.hold.roomId,
    startsAt: new Date(Date.parse(moveAHold.hold.startsAt) + moveAHold.moveMinutes * 60_000).toISOString(),
    endsAt: new Date(Date.parse(moveAHold.hold.endsAt) + moveAHold.moveMinutes * 60_000).toISOString(),
  };
  const seen = { spaceId: moveAHold.hold.roomId, startsAt: moveAHold.hold.startsAt, endsAt: moveAHold.hold.endsAt };
  const refused = await ask(people.sales, "PATCH", `/bookings/${moveAHold.hold.bookingId}`, { ...moved, seen }, randomUUID());
  hold("job 5: sales may not move a hold", refused.status === 403, refused.status);
  const move = await ask(people.staff, "PATCH", `/bookings/${moveAHold.hold.bookingId}`, { ...moved, seen }, randomUUID());
  hold("job 5: staff move the hold, as the Diary's drag sends it", move.status === 200, move);
  const after = dataOf(await ask(people.admin, "GET", `/bookings/${moveAHold.hold.bookingId}`));
  hold("job 5: read back by the admin, the hold stands at its new time, still 1st option in its room",
    Date.parse(String(fieldOf(after, "startsAt"))) === Date.parse(moved.startsAt) && Date.parse(String(fieldOf(after, "endsAt"))) === Date.parse(moved.endsAt)
    && fieldOf(after, "rank") === 1 && fieldOf(after, "spaceId") === moveAHold.hold.roomId && fieldOf(after, "kind") === "hold", after);

  // Job 8: the deposits still to come, the server's half of both ways one is paid, and who may not write one down.
  const { byCard, byHand, notOnRecord } = manifest.recordADeposit;
  const toCome = async (): Promise<{ readonly count: unknown; readonly ids: readonly unknown[] }> => {
    const listed = await ask(people.sales, "GET", "/proposals/desk?deposit=to_come&limit=100");
    return { count: fieldOf(listed.body, "depositsToCome"), ids: rowsOf(dataOf(listed)).map((row) => row["id"]) };
  };
  const owed = await toCome();
  hold("job 8: the deposits not on record are the seeded ones", owed.ids.includes(byCard.proposalId) && owed.ids.includes(byHand.proposalId)
    && owed.ids.length === notOnRecord && owed.count === notOnRecord, owed);
  const linked = dataOf(await ask(null, "GET", `/proposal-share/${byCard.linkToken}/deposit`));
  const wanted = fieldOf(linked, "request");
  hold("job 8: the client's link asks for the deposit by card, in test mode", fieldOf(linked, "mode") === "test" && fieldOf(linked, "payable") === true
    && fieldOf(wanted, "id") === byCard.requestId && fieldOf(wanted, "amountMinor") === byCard.amountMinor && fieldOf(wanted, "state") === "requested", linked);
  const opened = await ask(null, "POST", `/proposal-share/${byCard.linkToken}/deposit/checkout`, { requestId: byCard.requestId });
  const page = fieldOf(dataOf(opened), "url");
  hold("job 8: Pay opens the card provider's own page", typeof page === "string" && page.startsWith("https://checkout.stripe.com/"), opened);
  const paid = await fetch(`${JOURNEYS_CONTROL_ORIGIN}${typeof page === "string" ? new URL(page).pathname : "/"}`, { method: "POST" });
  hold("job 8: the payment made on that page is reported, and the API takes the report", paid.status === 200, paid.status);
  const byTheCard = rowsOf(fieldOf(dataOf(await ask(people.admin, "GET", `/proposals/${byCard.proposalId}/deposit`)), "requests"));
  hold("job 8: read back by the admin, the deposit is paid", byTheCard.length === 1 && byTheCard[0]?.["state"] === "paid", byTheCard);
  const venuesToday = fieldOf(dataOf(await ask(people.sales, "GET", `/proposals/${byHand.proposalId}/payments`)), "today");
  const received = {
    direction: "received", amountMinor: byHand.amountMinor, method: "bank_transfer", paidOn: venuesToday, depositRequestId: byHand.requestId, reference: null, note: null,
  };
  const keepersPayment = await ask(people.hallkeeper, "POST", `/proposals/${byHand.proposalId}/payments`, received, randomUUID());
  hold("job 8: the hallkeeper may not write a payment down", keepersPayment.status === 403, keepersPayment.status);
  const writtenDown = await ask(people.sales, "POST", `/proposals/${byHand.proposalId}/payments`, received, randomUUID());
  hold("job 8: sales write down the payment the venue took itself", writtenDown.status === 201, writtenDown);
  const onRecord = dataOf(await ask(people.admin, "GET", `/proposals/${byHand.proposalId}/payments`));
  hold("job 8: read back by the admin, one payment, held", rowsOf(fieldOf(onRecord, "payments")).length === 1 && fieldOf(onRecord, "heldMinor") === byHand.amountMinor, onRecord);
  const left = await toCome();
  hold("job 8: neither is among those not on record any more", !left.ids.includes(byCard.proposalId) && !left.ids.includes(byHand.proposalId)
    && left.count === notOnRecord - 2, left);

  // Job 7, after job 8, whose count of deposits its acceptance would add to: both ways an agreement is signed, and who may not write one down.
  const { onTheLink, onPaper, terms, notSigned } = manifest.recordAnAgreement;
  const unsigned = async (): Promise<{ readonly count: unknown; readonly ids: readonly unknown[] }> => {
    const listed = await ask(people.sales, "GET", "/proposals/desk?agreement=unsigned&limit=100");
    return { count: fieldOf(listed.body, "agreementsUnsigned"), ids: rowsOf(dataOf(listed)).map((row) => row["id"]) };
  };
  const toSign = await unsigned();
  hold("job 7: the agreements not signed are the seeded ones", toSign.ids.includes(onPaper.proposalId) && !toSign.ids.includes(onTheLink.proposalId)
    && toSign.ids.length === notSigned && toSign.count === notSigned, toSign);
  const accepted = await ask(null, "POST", `/proposal-share/${onTheLink.linkToken}/approve`, { version: 1, authorName: onTheLink.clientName });
  hold("job 7: the client accepts on their link", accepted.status === 200, accepted);
  const prepared = dataOf(await ask(null, "GET", `/proposal-share/${onTheLink.linkToken}/contract`));
  const agreement = fieldOf(prepared, "contract");
  hold("job 7: the agreement is there at once, from the venue's own terms, to be signed", fieldOf(agreement, "version") === 1 && fieldOf(agreement, "signable") === true
    && fieldOf(fieldOf(agreement, "document"), "terms") === terms, prepared);
  const signedThere = await ask(null, "POST", `/proposal-share/${onTheLink.linkToken}/contract/sign`, {
    contractVersion: 1, documentHash: fieldOf(agreement, "documentHash"), signerName: onTheLink.clientName, consent: true, consentStatement: fieldOf(prepared, "consentStatement"),
  });
  hold("job 7: the client signs it on their link", signedThere.status === 201, signedThere);
  const standsAs = async (proposalId: string): Promise<unknown> => fieldOf(fieldOf(dataOf(await ask(people.admin, "GET", `/proposals/${proposalId}/agreement`)), "agreement"), "state");
  const onTheirLink = await standsAs(onTheLink.proposalId);
  hold("job 7: read back by the admin, it is signed on the link", onTheirLink === "signed", onTheirLink);
  const beside = dataOf(await ask(people.sales, "GET", `/proposals/${onPaper.proposalId}/agreement`));
  const place = fieldOf(beside, "toRecord");
  const byHandOnPaper = {
    contractVersion: fieldOf(place, "contractVersion"), documentHash: fieldOf(place, "documentHash"), signerName: onPaper.clientName, how: "paper", signedOn: fieldOf(beside, "today"), note: null,
  };
  const keepersSignature = await ask(people.hallkeeper, "POST", `/proposals/${onPaper.proposalId}/contract/signature`, byHandOnPaper, randomUUID());
  hold("job 7: the hallkeeper may not write a signature down", keepersSignature.status === 403, keepersSignature.status);
  const signatureWritten = await ask(people.sales, "POST", `/proposals/${onPaper.proposalId}/contract/signature`, byHandOnPaper, randomUUID());
  hold("job 7: sales write down that it was signed on paper", signatureWritten.status === 201, signatureWritten);
  const onPaperNow = await standsAs(onPaper.proposalId);
  hold("job 7: read back by the admin, it is on record as signed", onPaperNow === "recorded", onPaperNow);
  const stillWaiting = await unsigned();
  hold("job 7: neither is among those not signed any more", !stillWaiting.ids.includes(onPaper.proposalId) && !stillWaiting.ids.includes(onTheLink.proposalId)
    && stillWaiting.count === notSigned - 1, stillWaiting);

  // Job 9: the one hold the venue's rule lets somebody confirm, who may, what the confirmation keeps, and who is told.
  const { ready, alsoHeld, proposalId, amountMinor } = manifest.confirmABooking;
  const readyPath = `/bookings/ready-to-confirm?${new URLSearchParams({ venueId: venue.id }).toString()}`;
  const offered = dataOf(await ask(people.staff, "GET", readyPath));
  const first = fieldOf(offered, "first");
  hold("job 9: staff are offered the hold that is accepted, signed and paid for, and no other", fieldOf(fieldOf(first, "booking"), "id") === ready.bookingId
    && fieldOf(offered, "others") === 0 && fieldOf(fieldOf(first, "readiness"), "proposalId") === proposalId, offered);
  const managerAsks = await ask(people.manager, "GET", readyPath);
  hold("job 9: the manager, who does not write the Diary, is offered none", managerAsks.status === 403, managerAsks.status);
  const confirming = (one: JourneyBooking): Record<string, unknown> =>
    ({ toState: "ink", seen: { state: "hold", spaceId: one.roomId, eventId: one.eventId, startsAt: one.startsAt, endsAt: one.endsAt } });
  const tooSoon = await ask(people.staff, "POST", `/bookings/${alsoHeld.bookingId}/transition`, confirming(alsoHeld), randomUUID());
  hold("job 9: a hold without what the rule asks for is not confirmed", tooSoon.status === 409 && fieldOf(tooSoon.body, "code") === "CONFIRM_RULE_NOT_MET", tooSoon);
  const press = randomUUID();
  const confirmed = await ask(people.staff, "POST", `/bookings/${ready.bookingId}/transition`, confirming(ready), press);
  hold("job 9: staff confirm the hold that is ready", confirmed.status === 200 && fieldOf(dataOf(confirmed), "kind") === "ink", confirmed);
  await ask(people.staff, "POST", `/bookings/${ready.bookingId}/transition`, confirming(ready), press);
  const rests = dataOf(await ask(people.admin, "GET", `/bookings/${ready.bookingId}/readiness`));
  const kept = rowsOf(fieldOf(rests, "confirmations"));
  hold("job 9: read back by the admin, one confirmation, by whom and on what, though the press was sent twice", kept.length === 1
    && kept[0]?.["confirmedBy"] === people.staff.name && kept[0]["told"] === 1
    && fieldOf(fieldOf(kept[0]["basis"], "deposit"), "onRecordMinor") === amountMinor, kept);
  const theirs = rowsOf(dataOf(await ask(people.sales, "GET", "/notifications?status=all&limit=100")))
    .filter((notice) => String(notice["actionPath"]).endsWith(`booking=${alsoHeld.bookingId}`));
  hold("job 9: whoever holds that time as well has been told once", theirs.length === 1, theirs);

  // Job 10: the client, found by name as staff find them, then their file, and who may not have either.
  const { findAClient } = manifest;
  const search = `/clients/search?${new URLSearchParams({ q: findAClient.name }).toString()}`;
  const found = await ask(people.staff, "GET", search);
  const theirRows = rowsOf(fieldOf(dataOf(found), "people")).filter((row) => row["name"] === findAClient.name);
  const { contactId, userId, leadId } = findAClient.standsAs;
  hold("job 10: staff find the client by name", found.status === 200 && fieldOf(dataOf(found), "peopleComplete") === true, found.status);
  hold("job 10: the client's three records are one row, opened as the People Book person", theirRows.length === 1
    && fieldOf(theirRows[0]?.["ref"], "kind") === "contact" && fieldOf(theirRows[0]?.["ref"], "id") === contactId
    && JSON.stringify(rowsOf(theirRows[0]?.["records"]).map((record) => record["id"])) === JSON.stringify([contactId, userId, leadId]), theirRows);
  const stored = Object.values(findAClient.history).map((record) => `${record.kind}:${record.id}`).sort();
  for (const from of [`contact/${contactId}`, `user/${userId}`, `lead/${leadId}`]) {
    const file = dataOf(await ask(people.admin, "GET", `/clients/file/${from}`));
    const filed = rowsOf(fieldOf(file, "entries")).map((entry) => `${String(entry["kind"])}:${String(entry["id"])}`).sort();
    hold(`job 10: opened from their ${from.split("/")[0] ?? ""} record, the file is whole and holds every record once and no other`,
      fieldOf(file, "complete") === true && JSON.stringify(filed) === JSON.stringify(stored), { filed, stored });
  }
  const keeper = await ask(people.hallkeeper, "GET", `/clients/file/contact/${contactId}`);
  hold("job 10: the hallkeeper may not open the People Book person", keeper.status === 403, keeper.status);
  const asked = await ask(people.client, "GET", search);
  hold("job 10: a client may not search the venue's clients", asked.status === 403, asked.status);

  // Job 11: whom the words are about, then the note kept, the same press again, and the read-back.
  const { writeANote } = manifest;
  const notes = `/venues/${venue.id}/notes`;
  const noteWords = `${writeANote.name} rang, wants 120 chairs not 100`;
  const about = await ask(people.sales, "POST", `${notes}/about`, { words: noteWords });
  const [whom, ...others] = rowsOf(fieldOf(dataOf(about), "found"));
  hold("job 11: the words name one person, with the deal they have open", about.status === 200 && fieldOf(dataOf(about), "clear") === true && others.length === 0
    && fieldOf(whom?.["links"], "contact") === writeANote.contactId && fieldOf(whom?.["links"], "deal") === writeANote.deal.id
    && whom?.["occasion"] === writeANote.deal.occasion && whom["day"] === writeANote.deal.date, about);
  const byKeeper = await ask(people.hallkeeper, "POST", `${notes}/about`, { words: noteWords });
  hold("job 11: the hallkeeper is told of nobody", byKeeper.status === 200 && rowsOf(fieldOf(dataOf(byKeeper), "found")).length === 0, byKeeper);
  const notePress = randomUUID();
  const call = { kind: "call", direction: "in", words: noteWords, links: { contact: writeANote.contactId, deal: writeANote.deal.id } };
  const noteKept = await ask(people.sales, "POST", notes, call, notePress);
  const again = await ask(people.sales, "POST", notes, call, notePress);
  hold("job 11: the call is kept, and the same press again is the same note", noteKept.status === 201 && again.status === 200
    && fieldOf(dataOf(noteKept), "id") === fieldOf(dataOf(again), "id"), { kept: noteKept, again });
  const onThem = rowsOf(fieldOf(dataOf(await ask(people.admin, "GET", `${notes}?${new URLSearchParams({ contact: writeANote.contactId }).toString()}`)), "notes"));
  hold("job 11: read back by the admin, one call on the person, by whoever wrote it", onThem.length === 1 && onThem[0]?.["words"] === noteWords
    && onThem[0]["direction"] === "in" && onThem[0]["author"] === people.sales.name, onThem);

  // Job 13: the way to the approved sheet from the first screen, the sheet as it was printed, the change as the page
  // sends it, and what the floor and the old copy are told.
  const { changeALine } = manifest;
  const changedEvent = String(changeALine.booking.eventId);
  const sheetPath = `/hallkeeper/${changeALine.configurationId}/v2?eventId=${changedEvent}`;
  const lineOf = (sheet: unknown): Record<string, unknown> | undefined => rowsOf(fieldOf(sheet, "phases")).flatMap((phase) => rowsOf(phase["zones"]))
    .flatMap((zone) => rowsOf(zone["rows"])).find((row) => row["name"] === changeALine.line.name);
  const nextSheets = `/hallkeeper/venues/${manifest.venue.id}/next-sheets`;
  const named = dataOf(await ask(people.staff, "GET", nextSheets));
  // Job 12's dinner dance has an approved layout too, later in the week.
  hold("job 13: the first screen names tomorrow's approved sheet first, then the dinner dance's, and no other", fieldOf(named, "more") === 0
    && rowsOf(fieldOf(named, "sheets")).map((one) => `${String(one["configurationId"])} ${String(one["eventId"])} ${String(one["title"])}`).join()
      === [
        `${changeALine.configurationId} ${changedEvent} ${changeALine.booking.title}`,
        `${manifest.finalNumbers.configurationId} ${manifest.finalNumbers.dinner.eventId} ${manifest.finalNumbers.dinner.title}`,
      ].join(), named);
  hold("job 13: sales, who open no sheet, are not told of it", (await ask(people.sales, "GET", nextSheets)).status === 403);
  const approvedSheet = dataOf(await ask(people.staff, "GET", sheetPath));
  const tables = lineOf(approvedSheet);
  hold("job 13: the sheet is approved, has the tables on one line, and staff may change it", tables?.["qty"] === changeALine.line.quantity
    && fieldOf(fieldOf(approvedSheet, "lineChanges"), "version") === 1 && fieldOf(fieldOf(approvedSheet, "lineChanges"), "mayChange") === true, approvedSheet);
  const copy = new URL(String(fieldOf(fieldOf(approvedSheet, "paperCheck"), "url"))).search;
  const linePress = { version: 1, forEvent: changedEvent, rowKey: tables?.["key"], read: 0, quantity: 13 };
  const lineChanges = `/hallkeeper/${changeALine.configurationId}/line-changes?eventId=${changedEvent}`;
  hold("job 13: a hallkeeper may not change a line", (await ask(people.hallkeeper, "POST", lineChanges, linePress, randomUUID())).status === 403);
  const lineKey = randomUUID();
  const changedLine = await ask(people.staff, "POST", lineChanges, linePress, lineKey);
  hold("job 13: staff change the line, and the same press again finds the change it made", changedLine.status === 201
    && (await ask(people.staff, "POST", lineChanges, linePress, lineKey)).status === 200, changedLine);
  hold("job 13: the floor is asked to look, once",
    rowsOf(dataOf(await ask(people.hallkeeper, "GET", `/events/${changedEvent}/changes-awaiting-acknowledgement`))).length === 1);
  const oldCopy = dataOf(await ask(null, "GET", `/public/sheet-check${copy}`));
  hold("job 13: the copy printed before is out of date for its line", fieldOf(oldCopy, "state") === "superseded" && fieldOf(oldCopy, "lines") === "changed", oldCopy);
  hold("job 13: read back by the admin, the sheet has the new number", lineOf(dataOf(await ask(people.admin, "GET", sheetPath)))?.["qty"] === 13);

  // Jobs 16 and 17: today, then the server's half of the observation, and the read-back.
  const now = around(today.confirmed.startsAt, today.confirmed.endsAt);
  const todayRead = await ask(people.manager, "GET", calendar(now.from, now.to));
  const todayEntries = rowsOf(fieldOf(dataOf(todayRead), "entries")).filter((entry) => entry["entryType"] === "booking");
  hold("job 16: today's calendar answers the manager", todayRead.status === 200, todayRead.status);
  hold("job 16: today's confirmed booking and today's hold are in their rooms",
    todayEntries.some((entry) => entry["id"] === today.confirmed.bookingId && entry["spaceId"] === today.confirmed.roomId && entry["kind"] === "ink")
    && todayEntries.some((entry) => entry["id"] === today.hold.bookingId && entry["spaceId"] === today.hold.roomId && entry["kind"] === "hold"));
  hold("job 16: today's empty room holds nothing", !todayEntries.some((entry) => entry["spaceId"] === today.emptyRoom.id));
  const observations = `/venues/${venue.id}/observations?${new URLSearchParams(now).toString()}`;
  const none = await ask(people.hallkeeper, "GET", observations);
  hold("job 17: nothing has been recorded for today's rooms yet", none.status === 200 && rowsOf(dataOf(none)).length === 0, none);
  const key = randomUUID();
  const fact = { bookingId: today.confirmed.bookingId, kind: "set", observedAt: new Date().toISOString(), idempotencyKey: key };
  const salesFact = await ask(people.sales, "POST", `/venues/${venue.id}/observations`, { ...fact, idempotencyKey: randomUUID() });
  hold("job 17: sales may not record what a room is doing", salesFact.status === 403, salesFact.status);
  const recorded = await ask(people.hallkeeper, "POST", `/venues/${venue.id}/observations`, fact, key);
  hold("job 17: the hallkeeper records that the room is set", recorded.status === 201, recorded);
  const facts = rowsOf(dataOf(await ask(people.admin, "GET", observations)));
  hold("job 17: read back by the admin, one fact, the hallkeeper's, on that booking",
    facts.length === 1 && facts[0]?.["kind"] === "set" && facts[0]["bookingId"] === today.confirmed.bookingId
    && facts[0]["actorUserId"] === people.hallkeeper.id && facts[0]["actorRole"] === "hallkeeper", facts);

  // Job 18: the client asks on their own event, the office answers in words, and the client reads who had it and what was said.
  const { eventId } = manifest.answerAClient;
  const theirRequests = `/events/${eventId}/requests`;
  const waitingFor = async (person: JourneysManifest["people"]["admin"]): Promise<Answer> => ask(person, "GET", "/requests/waiting");
  const unasked = await ask(people.client, "GET", theirRequests);
  hold("job 18: today's dinner is the client's own event, and they have asked for nothing", unasked.status === 200 && rowsOf(dataOf(unasked)).length === 0, unasked);
  hold("job 18: nobody waits for the office yet", fieldOf(dataOf(await waitingFor(people.manager)), "count") === 0);
  const wish = { bookingId: today.confirmed.bookingId, kind: "chairs", quantity: 10, urgency: "soon", detail: "Ten more for the top table, please.", idempotencyKey: randomUUID() };
  const keepersAsk = await ask(people.hallkeeper, "POST", theirRequests, { ...wish, idempotencyKey: randomUUID() });
  hold("job 18: nobody at the venue may ask at the client's door", keepersAsk.status === 403, keepersAsk.status);
  const wished = await ask(people.client, "POST", theirRequests, wish, wish.idempotencyKey);
  hold("job 18: the client asks, and nobody has it", wished.status === 201 && fieldOf(dataOf(wished), "state") === "sent" && fieldOf(dataOf(wished), "ownerName") === null, wished);
  hold("job 18: the office is told that one waits", fieldOf(dataOf(await waitingFor(people.manager)), "count") === 1);
  hold("job 18: sales, who may not answer, is told of none", (await waitingFor(people.sales)).status === 403);
  const words = "They are at your table now.";
  const answered = await ask(people.manager, "PATCH", `/requests/${String(fieldOf(dataOf(wished), "id"))}`, { to: "resolved", outcome: "done", note: words, expectedState: "sent" }, randomUUID());
  hold("job 18: the office answers it with words, in one step", answered.status === 200, answered);
  const told = rowsOf(dataOf(await ask(people.client, "GET", theirRequests)));
  hold("job 18: the client reads that it is done, the words, and who had it", told.length === 1 && told[0]?.["state"] === "resolved" && told[0]["outcome"] === "done"
    && told[0]["outcomeNote"] === words && told[0]["ownerName"] === people.manager.name, told);

  // Job 21: the office lets the client in, who gets one letter, takes it up, reads their event and asks for something.
  const { letAClientIn, whoDoes } = manifest;
  const theirEvent = `/events/${String(letAClientIn.dinner.eventId)}`;
  const { email: theirAddress, name: theirName } = whoDoes.job21Client;
  hold("job 21: the client may not open their event yet", (await ask(whoDoes.job21Client, "GET", `${theirEvent}/client-schedule`)).status === 404);
  const openTo = dataOf(await ask(people.staff, "GET", `${theirEvent}/participants`));
  hold("job 21: nobody is let in, and the client is known from the proposal they accepted", rowsOf(fieldOf(openTo, "participants")).length === 0
    && JSON.stringify(fieldOf(openTo, "candidates")) === JSON.stringify([{ email: theirAddress, name: theirName, from: "accepted_proposal" }])
    && fieldOf(fieldOf(openTo, "sending"), "refusal") === null, openTo);
  hold("job 21: sales may not let anybody in", (await ask(people.sales, "POST", `${theirEvent}/participants`, { email: theirAddress })).status === 404);
  const admit = async (): Promise<Answer> => ask(people.staff, "POST", `${theirEvent}/participants`, { email: theirAddress, name: theirName });
  const admitted = await admit();
  const admittedAgain = await admit();
  hold("job 21: staff let them in, the letter has gone, and the same press again is the same person", fieldOf(fieldOf(dataOf(admitted), "letter"), "state") === "sent"
    && fieldOf(dataOf(admitted), "takenUp") === false && fieldOf(dataOf(admittedAgain), "id") === fieldOf(dataOf(admitted), "id"), { admitted, admittedAgain });
  const invitation = control.messages[1];
  hold("job 21: one letter more, to them, in the venue's name, under its own key, with the page's address", control.messages.length === 2
    && invitation?.to === theirAddress && invitation.from === JOURNEYS_MAIL_FROM && invitation.key === `event-invitation:${String(fieldOf(dataOf(admitted), "id"))}`
    && String(invitation.html).includes(theirEvent), control.messages.slice(1));
  const takenUp = await ask(whoDoes.job21Client, "POST", "/me/event-invitations/take-up");
  hold("job 21: signed in with that address, they take it up", fieldOf(dataOf(takenUp), "takenUp") === 1, takenUp);
  const wishes = { bookingId: letAClientIn.dinner.bookingId, kind: "chairs", quantity: null, urgency: "soon", detail: null, idempotencyKey: randomUUID() };
  const theirWish = await ask(whoDoes.job21Client, "POST", `${theirEvent}/requests`, wishes, wishes.idempotencyKey);
  hold("job 21: their event opens, and they ask for something", (await ask(whoDoes.job21Client, "GET", `${theirEvent}/client-schedule`)).status === 200 && theirWish.status === 201, theirWish);

  // Job 12: one number given at the event is on every record that holds a copy, the floor acknowledges it, and the
  // kitchen is marked as told: by somebody who works the venue's floor, and by nobody else.
  const { finalNumbers } = manifest;
  const danceNumbers = `/events/${finalNumbers.dinner.eventId}/numbers-seen`;
  const [kitchen = ""] = finalNumbers.departments;
  const chased = async (reader: JourneyPerson): Promise<Answer> => ask(reader, "GET", "/events/numbers-to-pass-on");
  const firstChased = await chased(people.staff);
  hold("job 12: the first screen's line has the dinner dance alone", fieldOf(dataOf(firstChased), "events") === 1
    && fieldOf(dataOf(firstChased), "soonest") === finalNumbers.dinner.eventId, firstChased);
  const three = (expected: number): Readonly<Record<string, number | null>> => ({ headcountGuaranteed: null, headcountExpected: expected, headcountSetFor: null });
  const salesSay = await ask(people.sales, "POST", danceNumbers, { department: kitchen, numbers: three(finalNumbers.expected), over: null });
  hold("job 12: sales may not say that the kitchen knows", salesSay.status === 403 || salesSay.status === 404, salesSay.status);
  const given = finalNumbers.expected + 10;
  const saved = await ask(people.staff, "PATCH", `/events/${finalNumbers.dinner.eventId}`, { headcountExpected: given });
  hold("job 12: staff give the number once", saved.status === 200, saved);
  const dance = dataOf(await ask(people.admin, "GET", `/events/${finalNumbers.dinner.eventId}/numbers`));
  const follows = fieldOf(dance, "follows");
  hold("job 12: read back by the admin, the event, its deal and its enquiry say it, and the approved layout says its own",
    fieldOf(fieldOf(dance, "numbers"), "headcountExpected") === given && fieldOf(fieldOf(follows, "deal"), "guests") === given
    && rowsOf(fieldOf(follows, "enquiries")).map((asked) => asked["guests"]).join() === String(given)
    && rowsOf(fieldOf(fieldOf(dance, "keeps"), "layouts")).map((layout) => layout["guests"]).join() === String(finalNumbers.expected), dance);
  const wordOf = (said: Answer): unknown => fieldOf(rowsOf(fieldOf(fieldOf(dataOf(said), "seen"), "departments")).find((one) => one["name"] === kitchen), "last");
  const tooLate = await ask(people.staff, "POST", danceNumbers, { department: kitchen, numbers: three(finalNumbers.expected), over: null });
  // Both pages show that word as the last one.
  const over = fieldOf(wordOf(tooLate), "id") ?? null;
  const knows = await ask(people.staff, "POST", danceNumbers, { department: kitchen, numbers: three(given), over });
  const knowsAgain = await ask(people.hallkeeper, "POST", danceNumbers, { department: kitchen, numbers: three(given), over });
  hold("job 12: the kitchen is marked as told the number that stands, once, by whoever said so first", tooLate.status === 201 && knows.status === 201
    && knowsAgain.status === 200 && fieldOf(dataOf(knows), "first") === true && fieldOf(dataOf(knowsAgain), "first") === false
    && fieldOf(wordOf(knowsAgain), "saidBy") === people.staff.name,
  { tooLate, knows, knowsAgain });
  hold("job 12: the client reads none of it", (await ask(people.client, "GET", danceNumbers)).status !== 200);

  // Job 6, once every other letter is counted: the proposal its enquiry's press makes, what the desk starts it from, and its letter.
  const { writeAProposal } = manifest;
  const press6 = `/crm/from-enquiry/${writeAProposal.enquiryId}/proposal`;
  hold("job 6: the hallkeeper may not have a proposal made", (await ask(people.hallkeeper, "POST", press6)).status === 403);
  const drafted = await ask(people.sales, "POST", press6);
  const draftedAgain = await ask(people.sales, "POST", press6);
  const draft = fieldOf(dataOf(drafted), "proposal");
  const itsDeal = fieldOf(dataOf(drafted), "opportunity");
  hold("job 6: sales have one made, and the same press again finds it", drafted.status === 201 && fieldOf(draft, "status") === "draft" && fieldOf(draft, "currentVersion") === 0
    && draftedAgain.status === 200 && fieldOf(dataOf(draftedAgain), "created") === false && fieldOf(fieldOf(dataOf(draftedAgain), "proposal"), "id") === fieldOf(draft, "id"), { drafted, draftedAgain });
  const itsPath = `/proposals/${String(fieldOf(draft, "id"))}`;
  const itsEvent = dataOf(await ask(people.sales, "GET", `${itsPath}/event`));
  const itsFacts = fieldOf(itsEvent, "facts");
  hold("job 6: it is for the enquiry's room, day and guests", fieldOf(itsEvent, "spaceId") === writeAProposal.room.id && fieldOf(itsFacts, "eventDate") === writeAProposal.date
    && fieldOf(itsFacts, "guestCount") === writeAProposal.guests && fieldOf(itsFacts, "occasion") === "wedding", itsEvent);
  const templates = rowsOf(dataOf(await ask(people.sales, "GET", `/venues/${venue.id}/proposal-templates`)));
  const templateLines = rowsOf(templates[0]?.["lines"]);
  hold("job 6: the venue has one template, for that room and occasion, in the words the journey reads", templates.length === 1 && templates[0]?.["readable"] === true
    && templates[0]["name"] === writeAProposal.template.name && templates[0]["message"] === writeAProposal.template.message
    && templates[0]["spaceId"] === writeAProposal.room.id && templates[0]["occasion"] === "wedding", templates);
  const priceList = rowsOf(dataOf(await ask(people.sales, "GET", `/venues/${venue.id}/pricing`)));
  const listed = templateLines.map((line) => priceList.find((rule) => rule["id"] === line["pricingRuleId"]));
  hold("job 6: each of its lines is on the price list, at the price the journey counts with", templateLines.length === writeAProposal.lines.length
    && writeAProposal.lines.every((line, at) => listed[at]?.["name"] === line.description && Math.round(Number(listed[at]["amount"]) * 100) === line.unitAmountMinor), listed);
  const quoted = dataOf(await ask(people.sales, "POST", "/quotes", {
    venueId: venue.id, opportunityId: fieldOf(itsDeal, "id"), proposalId: fieldOf(draft, "id"), name: "Quote", currency: "GBP", lineItems: writeAProposal.lines,
  }));
  hold("job 6: the API's own total is the seed's, to the penny", fieldOf(quoted, "totalMinor") === writeAProposal.totalMinor, quoted);
  const version = await ask(people.sales, "POST", `${itsPath}/versions`, {
    schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, title: fieldOf(draft, "title"), clientMessage: writeAProposal.template.message,
    configurationId: null, layoutRevision: null, capacityNote: null,
    quote: {
      quoteId: fieldOf(quoted, "id"), currency: "GBP", subtotalMinor: fieldOf(quoted, "subtotalMinor"), totalMinor: fieldOf(quoted, "totalMinor"),
      lineItems: rowsOf(fieldOf(quoted, "lineItems")).map(({ description, quantity, unitAmountMinor, lineTotalMinor }) => ({ description, quantity, unitAmountMinor, lineTotalMinor })),
    },
  });
  hold("job 6: its first version is saved", version.status === 201 && fieldOf(dataOf(version), "version") === 1, version);
  const toSend = dataOf(await ask(people.sales, "GET", `${itsPath}/emails`));
  const itsSending = fieldOf(toSend, "sending");
  hold("job 6: it can go by email, to whoever asked", fieldOf(itsSending, "refusal") === null && fieldOf(itsSending, "to") === writeAProposal.email && fieldOf(itsSending, "version") === 1, toSend);
  const itsPress = { clientKey: randomUUID(), version: 1, to: writeAProposal.email, seen: fieldOf(toSend, "seen"), expectedStatus: "draft" };
  const went = await ask(people.sales, "POST", `${itsPath}/emails`, itsPress);
  const wentAgain = await ask(people.sales, "POST", `${itsPath}/emails`, itsPress);
  const itsLetter = control.messages[2];
  hold("job 6: sales send it, and the same press again is the same letter", went.status === 201 && fieldOf(dataOf(went), "status") === "sent"
    && fieldOf(dataOf(wentAgain), "replay") === true && control.messages.length === 3
    && itsLetter?.to === writeAProposal.email && itsLetter.from === JOURNEYS_MAIL_FROM && itsLetter.key?.startsWith(`proposal-emailed:${String(fieldOf(draft, "id"))}:`) === true, { went, wentAgain });
  const dealNow = fieldOf(dataOf(await ask(people.admin, "GET", `/opportunities/${String(fieldOf(itsDeal, "id"))}`)), "opportunity");
  const answeredNow = dataOf(await ask(people.admin, "GET", `/enquiries/${writeAProposal.enquiryId}`));
  hold("job 6: read back by the admin, the deal says that its proposal is sent, and the enquiry has its answer", fieldOf(dealNow, "stage") === "proposal_sent"
    && fieldOf(answeredNow, "firstResponseChannel") === "proposal" && fieldOf(answeredNow, "firstResponseBy") === people.sales.id, { dealNow, answeredNow });

  hold("no message but that reply and those two letters was handed to the mail provider by any of this", control.messages.length === 3, control.messages.length);
  return failures;
}

// --- Start -----------------------------------------------------------------

export async function runJourneysStack(argv: readonly string[]): Promise<number> {
  // A stray argument, or a missing or unsafe target, fails before any connection, any change and any of the API's code.
  const checking = stackMode(argv) === "check";
  const target = journeysDatabaseUrl(process.env[JOURNEYS_DATABASE_VARIABLE]);
  // The lock, held until the stack stops: a second stack is refused here, before it touches the first one's database.
  const control = await claimStack();
  let closeApi: (() => Promise<unknown>) | null = null;
  let leaveCards: (() => void) | null = null;
  const stop = async (): Promise<void> => {
    if (closeApi !== null) await closeApi();
    leaveCards?.();
    await control.close();
  };
  let manifest: JourneysManifest;
  try {
    adoptEnvironment(stackEnvironment(target, process.env, join(fileURLToPath(import.meta.url), "no-env-file")));
    requireStackDatabase(process.env);
    requireMailStandIn(process.env);
    leaveCards = sendCardsToTheStandIn();
    requireCardStandIn(process.env);

    const { migrateMs } = await rebuildDatabase(target);
    say(`The journeys' database is empty and migrated to this checkout (${String(migrateMs)} ms).`);

    // Loaded only now, so that everything the API reads as it loads is the stack's own.
    const [{ createDbConnection }, { seedJourneys }] = await Promise.all([import("../db/client.js"), import("./journeys-seed.js")]);
    const seeding = createDbConnection(target);
    try {
      manifest = await seedJourneys(seeding.db, Date.now());
    } finally {
      await seeding.close();
    }
    control.manifest = manifest;
    say(`Seeded ${manifest.venue.name}: ${String(manifest.rooms.length)} rooms, ${String(Object.keys(manifest.people).length + Object.keys(manifest.whoDoes).length)} people, today anchored at ${manifest.today.anchoredAt}.`);

    const [{ validateEnv }, { buildServer }] = await Promise.all([import("../env.js"), import("../index.js")]);
    requireStackDatabase(process.env);
    requireMailStandIn(process.env);
    requireCardStandIn(process.env);
    requireCardsAtTheStandIn();
    // buildServer's own result type is `any` to the linter; its entry file is excused from that rule, this file is not.
    const api = (await buildServer(validateEnv(process.env))) as FastifyInstance;
    closeApi = () => api.close();
    await api.listen({ host: JOURNEYS_HOST, port: JOURNEYS_API_PORT });
    const notReady = await untilReady();
    if (notReady !== null) {
      throw new Error(`The journeys' API did not answer that it is ready within ${String(READY_WITHIN_MS / 1000)} s: ${notReady}`);
    }
  } catch (error) {
    await stop();
    throw error;
  }

  if (checking) {
    // A check writes (it sends a reply, moves a hold and records a fact), so it never says it is ready: no journey starts against it.
    say(`The journeys' stack is up for its own check on this machine: API ${JOURNEYS_API_ORIGIN}.`);
    let failures: readonly string[];
    try {
      failures = await checkStack(manifest, control);
    } finally {
      await stop();
    }
    if (failures.length > 0) {
      say(`The stack's check failed:\n${failures.map((failure) => `  - ${failure}`).join("\n")}`);
      return 1;
    }
    say("The stack's check passed: every seeded record answers the routes the journeys end on.");
    return 0;
  }

  control.ready = true;
  say(`The journeys' stack is ready on this machine: API ${JOURNEYS_API_ORIGIN}, mail and card stand-ins and manifest ${JOURNEYS_CONTROL_ORIGIN}, for the web app at ${JOURNEYS_WEB_ORIGIN}.`);

  // Stays up until it is stopped.
  await new Promise<void>((stopped) => {
    const end = (): void => { void stop().finally(stopped); };
    process.once("SIGINT", end);
    process.once("SIGTERM", end);
  });
  return 0;
}

if (startedWithThisFile(process.argv[1], import.meta.url)) {
  runJourneysStack(process.argv.slice(2)).then((code) => {
    process.exit(code);
  }, (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : "The journeys' stack could not start"}\n`);
    process.exit(1);
  });
}
