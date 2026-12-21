import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { poolWorkAfterACommit, sourceUnder, type PoolWorkAfterACommit } from "./helpers/pool-work-after-commit.js";

// ---------------------------------------------------------------------------
// Nothing after the commit is awaited on the pool inside the request (T-888).
// A wait for a database connection has a limit now, so in a full pool what a
// request asks of the pool after its write has committed can be refused: the
// write stands, the person is told 503, and sending it again stores it twice
// or is refused as somebody else's change; or a notice is lost. An answer is
// read on the write's own transaction, and a notice runs beside the request.
//
// This follows the API's routes and live sockets through its own functions
// (helpers/pool-work-after-commit.ts says how) and compares each place it
// finds with the list below. The list may only shrink: a new place
// fails, and so does an entry that no longer matches. Before adding to it,
// read the answer on the write's transaction or hand the notice to
// besideTheRequest; an entry says what the person sees, and why it may stay.
// A function handed in as an argument and run on a connection is taken to
// write, as what it does is its caller's.
//
// What it cannot see: what a name stands for (it reads syntax, not types), so
// a pool held under another name than `db` and not handed on as an argument;
// a function reached through an object, a class or a table of functions
// (`deps.notify(db)`, `handlers[kind](db)`) or from a package; a handler
// given to a route by name; work begun with `void` on a named function; the
// pool handed on inside an object (`{ db }`) by the object's name; the first
// of two functions with one name in one file; a write in a
// trigger or in raw SQL that does not begin as one; what a `catch` finds
// standing when the try wrote first and failed later (it takes what is caught
// as the write's own failure); and work another process or a timer does. A
// file's tests and the pool's own code are not read.
// ---------------------------------------------------------------------------

/** One route or function, what it asks of the pool after a commit (in the order it stands), and what the person sees. */
interface Standing {
  readonly file: string;
  readonly where: string;
  readonly then: readonly string[];
  readonly why: string;
}

const STANDING: readonly Standing[] = [
  // --- A person may be told 503 for a write that stood ---
  { file: "routes/supplier-coordination.ts", where: "POST /packs", then: ["getSupplierCoordinationPackBundle"], why: "The pack stands; sending it again makes a second draft pack, in the list until removed. To be read on its transaction in a task of its own." },
  { file: "routes/reference-photos.ts", where: "PATCH /:id", then: ["photosAsRead"], why: "The caption or order stands; sending it again changes nothing more." },
  { file: "routes/public-configs.ts", where: "POST /configurations/:configId/thumbnail", then: ["presentsClaimSecret"], why: "The plan's picture stands; the page sends its next one as usual." },
  { file: "routes/onboarding.ts", where: "PATCH /projects/:projectId", then: ["insert(onboardingAuditEvents)"], why: "A platform administrator's change stands without its audit row; sending it again applies it again and writes the row." },
  { file: "routes/onboarding.ts", where: "PATCH /entitlements/:entitlementId/provider-verification", then: ["insert(onboardingAuditEvents)"], why: "As the project's change above." },
  { file: "services/evidence-runtime.ts", where: "applyReviewGateDecision", then: ["insert(generalAuditLog)"], why: "The gate's decision stands without its audit row; deciding it again applies it again and writes the row." },
  { file: "services/dietary-memory.ts", where: "rememberDietaryNote", then: ["listRememberedDietaryNotes"], why: "The note is remembered; remembering it again keeps the one note." },
  { file: "services/event-mission-control.ts", where: "startEventMission", then: ["getEventMissionBoard"], why: "The mission has started; starting it again is answered as the same start." },
  { file: "services/requests.ts", where: "handoverShiftCore", then: ["transitionRequestCore"], why: "Each request is handed over on its own; those handed over stand, and pressing again hands over the rest." },
  { file: "services/conversations.ts", where: "sendClientMessageCore", then: ["sendMessageCore"], why: "The conversation is opened and the message is not sent; sending it again finds the conversation and sends it once." },
  { file: "services/conversations.ts", where: "presentMessages", then: ["receiptsFor"], why: "A page of messages is marked delivered and not shown; asking again shows it." },
  { file: "routes/competitor-watch.ts", where: "POST /page-checks", then: ["loadCompetitorWatch"], why: "The checks fetch pages, so no transaction may hold them; they stand, and the desk shows them when it is opened again." },
  { file: "services/competitor-watch-data.ts", where: "runPageChecks", then: ["transaction"], why: "A page is claimed, fetched, then its result written; a result that cannot be written is read again once the claim lapses." },
  { file: "routes/venue-team.ts", where: "POST /invitations", then: ["deliverInvitation"], why: "The answer says whether the e-mail went, so it waits for it: 201, \"the email did not go out\", and the page sends it again." },
  { file: "services/email.ts", where: "sendEmail", then: ["update(emailSends)", "recordFailure", "update(emailSends)"], why: "An e-mail's row is written before it is handed over and marked after: only where an answer waits for the e-mail (an invitation), which then says it did not go." },

  // --- The change is still announced or answered ---
  { file: "services/conversation-commands.ts", where: "executeConversationCommand", then: ["record", "readRecorded", "replay", "record", "readRecorded", "replay"], why: "A socket command's ledger row. The applied change is announced and acknowledged even when its row cannot be written; the first three follow a refusal, when nothing was written." },
  { file: "routes/public-configs.ts", where: "POST /configurations", then: ["insert(layoutAliases)"], why: "Its failure is caught and said, and the plan is answered as made: its address is found without these rows." },

  // --- Nothing was written where it reads: the walk cannot tell ---
  { file: "services/jobs/store.ts", where: "abandonDeadJob", then: ["execute"], why: "Read only when the update changed no row." },
  { file: "routes/placed-objects.ts", where: "POST /batch", then: ["loadRevisionChange"], why: "Read only for a save refused as a conflict, which is rolled back." },
  { file: "routes/public-configs.ts", where: "POST /configurations/:configId/objects/batch", then: ["loadRevisionChange"], why: "As the save above." },
  { file: "services/venue-team-removal.ts", where: "removeVenueTeamMember", then: ["transaction"], why: "Tried again only after a try that removed nobody." },

  // --- An operator's or a service's own work, done in steps that each stand; run again, it goes on from where it stopped ---
  { file: "routes/admin.ts", where: "POST /cleanup", then: ["cleanupOrphanedFiles", "removeLapsedDietaryNotes", "removeUnusedRememberedNotes", "eraseLapsedPeople", "clearLapsedSupplierContacts"], why: "The clean-up run by hand." },
  { file: "routes/admin.ts", where: "POST /retention/dietary-notes", then: ["removeUnusedRememberedNotes"], why: "The notes' retention run by hand." },
  { file: "services/dietary-retention.ts", where: "eachLayout", then: ["attempt", "recordAllergyFailure"], why: "One layout at a time." },
  { file: "services/dietary-retention.ts", where: "removeLapsed", then: ["eachLayout", "attempt", "pieceNotesOf"], why: "One kind of note at a time." },
  { file: "services/piece-note-retention.ts", where: "removeLapsedPieceNotes", then: ["transaction", "recordFailure"], why: "One layout at a time." },
  { file: "services/people-retention.ts", where: "runSteps", then: ["step", "candidates", "step"], why: "One step of an erasure at a time." },
  { file: "services/sheet-snapshot.ts", where: "pruneArchivedConfigSnapshots", then: ["pruneSnapshotsForConfig"], why: "One archived layout at a time." },
  { file: "services/requests.ts", where: "runRequestEscalationPass", then: ["transaction", "sendEscalationEmails", "update(requests)"], why: "One escalation at a time; the next pass takes those left." },
  { file: "services/requests.ts", where: "sendEscalationEmails", then: ["send"], why: "One administrator's e-mail at a time, in that pass; an e-mail sent is never sent twice." },
  { file: "routes/admin-jobs.ts", where: "POST /selftest", then: ["readJobState", "readJobState"], why: "The operator's self-test waits for its own job to finish; run again, it starts a second." },
  { file: "ws/diary-live.ts", where: "GET /ws/diary", then: ["select(users)", "replayConversation"], why: "Signing a socket in may first link the person's account; refused after it, the socket closes and the page connects again." },
];

const line = (entry: { readonly file: string; readonly where: string }, then: readonly string[]): string => `${entry.file} | ${entry.where} | ${then.join(", ")}`;

/** The places found, one line for each route or function. */
function byWhere(places: readonly PoolWorkAfterACommit[]): string[] {
  const grouped = new Map<string, PoolWorkAfterACommit[]>();
  for (const place of places) {
    const key = `${place.file} | ${place.where}`;
    grouped.set(key, [...(grouped.get(key) ?? []), place]);
  }
  return [...grouped.values()].flatMap(([first, ...more]) => (first === undefined ? [] : [line(first, [first, ...more].map((place) => place.then))])).sort();
}

describe("nothing after the commit is awaited on the pool inside the request", () => {
  it("every place that waits for the pool after a write has committed is one of those listed, as listed", () => {
    const places = poolWorkAfterACommit(sourceUnder(join(import.meta.dirname, "..")));
    expect(byWhere(places)).toEqual(STANDING.map((entry) => line(entry, entry.then)).sort());
  }, 60_000);
});

describe("the reading itself, on small sources", () => {
  const NOTE = `export async function note(conn: Database, id: string): Promise<void> {
    await conn.insert(notes).values({ id });
  }`;
  /** What is found in one route whose handler is `body`, beside a service that writes a note. */
  const found = (body: string): string[] => poolWorkAfterACommit(new Map([
    ["services/notes.ts", NOTE],
    ["routes/things.ts", `import { note } from "../services/notes.js";
      export async function thingRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
        const { db } = opts;
        server.post("/:id/things", async (request, reply) => { ${body} });
      }`],
  ])).map((place) => place.then);

  it("names a notice written after the commit, whatever the function that writes it is called", () => {
    expect(found(`const saved = await db.transaction(async (tx) => { await tx.insert(things).values({}); return { kind: "saved" }; });
      for (const each of saved.list) { try { await note(db, each.id); } catch (error) { report(error); } }
      return { data: saved };`)).toEqual(["note"]);
  });

  it("names an answer read after a lone write, and after a write inside a function", () => {
    expect(found(`await db.update(things).set({}); const [row] = await db.select().from(things); return { data: row };`)).toEqual(["select(things)"]);
    expect(found(`await note(db, "1"); return { data: await db.select().from(things) };`)).toEqual(["select(things)"]);
  });

  it("names an answer read after a write made by a function handed in", () => {
    const places = poolWorkAfterACommit(new Map([["routes/things.ts", `export async function thingRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
      const { db } = opts;
      async function change(make: (conn: Connection) => Promise<string>): Promise<unknown> { const id = await db.transaction(async (tx) => make(tx)); return { id, now: await readThings(db) }; }
      async function readThings(conn: Connection): Promise<unknown> { return conn.select().from(things); }
      server.post("/", async () => change(async (conn) => { await conn.insert(things).values({}); return "1"; }));
    }`]]));
    expect(places.map((place) => `${place.where}: ${place.then}`)).toEqual(["change: readThings"]);
  });

  it("passes a notice handed beside the request, and an answer read on the write's own transaction", () => {
    expect(found(`await db.insert(things).values({}); await besideTheRequest(async () => { await note(db, "1"); }); return {};`)).toEqual([]);
    expect(found(`const row = await db.transaction(async (tx) => { await tx.insert(things).values({}); return (await tx.select().from(things))[0]; }); return { data: row };`)).toEqual([]);
  });

  it("passes a read made only where the write's own answer says nothing was written", () => {
    expect(found(`const [row] = await db.update(things).set({}).returning(); if (row === undefined) { return { now: await db.select().from(things) }; } return { data: row };`)).toEqual([]);
    expect(found(`const done = await db.transaction(async (tx) => { const [held] = await tx.select().from(things); if (held === undefined) return { kind: "gone" }; await tx.insert(things).values({}); return { kind: "saved" }; });
      if (done.kind === "gone") return { now: await db.select().from(things) }; return { data: done };`)).toEqual([]);
  });

  it("names the same read where the write may have been made", () => {
    expect(found(`const done = await db.transaction(async (tx) => { const [held] = await tx.select().from(things); if (held === undefined) return { kind: "gone" }; await tx.insert(things).values({}); return { kind: "saved" }; });
      if (done.kind === "saved") return { now: await db.select().from(things) }; return { data: done };`)).toEqual(["select(things)"]);
  });
});
