import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { registerAutoSave } from "../ws/auto-save.js";

// ---------------------------------------------------------------------------
// A guest plan's notes through the signed-in routes (T-759; the release
// lead's R8X2 on #388 and #389).
//
// The public read keeps a guest plan's notes from every browser but the one
// that made it (#389). A web build from before #388 opens a guest plan's link
// through that read while the sign-in has not resolved, and venue staff's
// next save then went through the signed-in batch, which stored each piece as
// sent: every note on the plan was erased. #388's web reads the plan again
// through the signed-in route, which shows staff every note, before it saves
// there, and #505's (T-759 part 2a) says so on the save (`notesIncluded`). A
// save that does not say so is settled note by note, as #389 settles a guest's.
//
// This drives the whole app on the migrated database. Opt-in, disposable
// PostgreSQL only; .env is never consulted.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Signed-in guest note tests require the explicit disposable platform database");
  }
}

interface Plan { readonly id: string; revision: number }
interface StoredPiece { readonly id: string; readonly positionX: string; readonly metadata: Record<string, unknown> | null }
interface Answer { readonly statusCode: number; readonly body: string }

const ALLERGY = "TEST ONLY nut allergy, seat by the door";
const REWRITTEN = "TEST ONLY moved to table 5";
/** #389's refusals, word for word: #388's web already shows them as they arrive. */
const NOTE_HELD = { code: "NOTE_HELD", error: "A note on this plan cannot be changed from here, and this save tried to change it. Clear the note you wrote on that piece." };
const HELD_PIECE_OMITTED = { code: "HELD_PIECE_OMITTED", error: "Nothing was saved: this save would remove a piece with a note that cannot be shown here. Reload the page to put it back." };

describe.skipIf(target === undefined)("a guest plan's notes through the signed-in routes, through the whole app", () => {
  let pool: Pool;
  let server: FastifyInstance;
  /** The planner socket alone (/ws/configurations), with what it logs at error level kept. */
  let socketServer: FastifyInstance;
  const socketLogs: string[] = [];
  const venueId = randomUUID();
  const spaceId = randomUUID();
  const chairId = randomUUID();
  const staffId = randomUUID();
  const staff = { authorization: `Bearer ${JSON.stringify({ id: staffId, email: `${staffId}@signed-in-notes.invalid`, role: "staff", platformRole: "none", venueId })}` };
  let address = 0;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `signed_in_guest_notes_${randomUUID()}`, max: 4 });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    const db = drizzle(pool, { schema });
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY signed-in notes venue", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Room", slug: "room", widthM: "20", lengthM: "20", heightM: "4",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    await db.insert(schema.assetDefinitions).values({ id: chairId, name: "TEST ONLY signed-in notes chair", category: "chair", widthM: "0.5", depthM: "0.5", heightM: "0.9" });
    await db.insert(schema.users).values({ id: staffId, name: "TEST ONLY signed-in notes staff", email: `${staffId}@signed-in-notes.invalid`, role: "staff", venueId });
    process.env["DATABASE_URL"] = target;
    process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";
    const { buildServer } = await import("../index.js");
    server = await buildServer();
    socketServer = Fastify({ logger: { level: "error", stream: { write: (line: string) => { socketLogs.push(line); } } } });
    await socketServer.register(websocket);
    await registerAutoSave(socketServer, db);
    await socketServer.ready();
  }, 180_000);

  afterAll(async () => {
    await socketServer?.close();
    await server?.close();
    await pool?.end();
  });

  /** One piece as the planner sends it (editor-store editorToBatch): its
   *  details rebuilt from what the planner knows, the note only when it has one. */
  function piece(x: number, notes?: string, id?: string): Record<string, unknown> {
    return {
      ...(id === undefined ? {} : { id }),
      assetDefinitionId: chairId, positionX: x, positionY: 0, positionZ: 5,
      rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: x,
      metadata: { clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null,
        ...(notes === undefined ? {} : { notes }) },
    };
  }

  interface Fixture { readonly plan: Plan; readonly withNote: StoredPiece; readonly bare: StoredPiece }

  function fixtureFrom(plan: Plan, objects: readonly StoredPiece[]): Fixture {
    const withNote = objects.find((stored) => stored.metadata?.["notes"] === ALLERGY);
    const bare = objects.find((stored) => stored.metadata?.["notes"] === undefined);
    if (withNote === undefined || bare === undefined) throw new Error("Fixture pieces not stored");
    return { plan, withNote, bare };
  }

  /** A guest plan made by a guest's browser: the guest's note on the chair at 2, a bare chair at 4. */
  async function guestPlan(): Promise<Fixture> {
    address += 1;
    const from = `198.51.100.${String(100 + address)}`;
    const made = await server.inject({ method: "POST", url: "/public/configurations", payload: { spaceId }, remoteAddress: from });
    expect(made.statusCode, made.body.slice(0, 300)).toBe(201);
    const created = made.json<{ data: { id: string; revision: number; claimSecret: string } }>().data;
    const saved = await server.inject({
      method: "POST", url: `/public/configurations/${created.id}/objects/batch`, remoteAddress: from,
      headers: { "x-plan-claim-secret": created.claimSecret },
      payload: { expectedRevision: created.revision, notesIncluded: true, objects: [piece(2, ALLERGY), piece(4)] },
    });
    expect(saved.statusCode, saved.body.slice(0, 300)).toBe(200);
    const data = saved.json<{ data: { revision: number; objects: StoredPiece[] } }>().data;
    return fixtureFrom({ id: created.id, revision: data.revision }, data.objects);
  }

  /** A layout a signed-in planner made (not a guest plan), holding the same two chairs. */
  async function ownLayout(): Promise<Fixture> {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO configurations (id, space_id, venue_id, user_id, name, layout_style, is_public_preview)
       VALUES ($1, $2, $3, $4, 'TEST ONLY staff layout', 'custom', false)`, [id, spaceId, venueId, staffId]);
    const plan: Plan = { id, revision: 1 };
    const saved = await staffSave(plan, [piece(2, ALLERGY), piece(4)]);
    expect(saved.statusCode, saved.body.slice(0, 300)).toBe(200);
    return fixtureFrom(plan, (JSON.parse(saved.body) as { data: { objects: StoredPiece[] } }).data.objects);
  }

  /** A save through the signed-in batch, as venue staff. `notesIncluded`: the
   *  document was read with the plan's notes (#388's web reads it again signed
   *  in; #505's, T-759 part 2a, says so on the save). */
  async function staffSave(plan: Plan, pieces: readonly Record<string, unknown>[], notesIncluded?: boolean): Promise<Answer> {
    const response = await server.inject({
      method: "POST", url: `/configurations/${plan.id}/objects/batch`, headers: staff,
      payload: { expectedRevision: plan.revision, objects: pieces, ...(notesIncluded === undefined ? {} : { notesIncluded }) },
    });
    if (response.statusCode === 200) plan.revision = response.json<{ data: { revision: number } }>().data.revision;
    return { statusCode: response.statusCode, body: response.body };
  }

  /** Each piece's note as stored, by where it stands. */
  async function notesNow(planId: string): Promise<Record<string, string | null>> {
    const rows = (await pool.query<{ x: string; notes: string | null }>(
      "SELECT position_x::text AS x, metadata->>'notes' AS notes FROM placed_objects WHERE configuration_id = $1 ORDER BY position_x", [planId])).rows;
    return Object.fromEntries(rows.map((row) => [String(Number(row.x)), row.notes]));
  }

  /** The plan's revision and how many versions its history holds. */
  async function history(planId: string): Promise<{ revision: number | undefined; versions: number }> {
    const plan = await pool.query<{ revision: number }>("SELECT revision FROM configurations WHERE id = $1", [planId]);
    const versions = await pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM configuration_layout_revisions WHERE configuration_id = $1", [planId]);
    return { revision: plan.rows[0]?.revision, versions: Number(versions.rows[0]?.n) };
  }

  /** The plan as the public read gives it to a browser without the secret (a staff browser on a fresh load). */
  async function publicRead(planId: string): Promise<StoredPiece[]> {
    const response = await server.inject({ method: "GET", url: `/public/configurations/${planId}` });
    expect(response.statusCode).toBe(200);
    return response.json<{ data: { objects: StoredPiece[] } }>().data.objects;
  }

  /** An answer's status and body; a body-less answer (a removal's 204) as null. */
  function refusal(answer: Answer): unknown {
    return { statusCode: answer.statusCode, body: answer.body === "" ? null : JSON.parse(answer.body) as unknown };
  }

  // -------------------------------------------------------------------------
  // R8X2: a web build without #388, opened on a fresh load.
  // -------------------------------------------------------------------------

  it("R8X2: a staff save from a copy read without the notes moves the chair and keeps every guest note", async () => {
    const { plan } = await guestPlan();
    // What the public read gave that page: each piece without its note.
    const read = await publicRead(plan.id);
    const noted = read.find((stored) => Number(stored.positionX) === 2);
    const bare = read.find((stored) => Number(stored.positionX) === 4);
    if (noted === undefined || bare === undefined) throw new Error("The read lost a piece");
    expect(noted.metadata?.["notes"]).toBeUndefined();

    const saved = await staffSave(plan, [piece(2, undefined, noted.id), piece(6, undefined, bare.id)]);
    expect({ statusCode: saved.statusCode, notes: await notesNow(plan.id) }).toEqual({ statusCode: 200, notes: { 2: ALLERGY, 6: null } });
    // Staff are shown every note signed in, so the answer carries the kept one,
    // and a page that adopts its answer holds the note from then on.
    const answered = (JSON.parse(saved.body) as { data: { objects: StoredPiece[] } }).data.objects;
    expect(answered.find((stored) => stored.id === noted.id)?.metadata?.["notes"]).toBe(ALLERGY);
  }, 60_000);

  it("refuses, whole, a staff save that does not say it read the notes and leaves out a piece holding one", async () => {
    const { plan, bare } = await guestPlan();
    const before = await history(plan.id);
    const answer = await staffSave(plan, [piece(4, undefined, bare.id)]);
    expect(refusal(answer)).toEqual({ statusCode: 409, body: HELD_PIECE_OMITTED });
    expect(await history(plan.id)).toEqual(before);
    expect(await notesNow(plan.id)).toEqual({ 2: ALLERGY, 4: null });
  }, 60_000);

  it("refuses, whole, a staff save that does not say it read the notes and writes over a note", async () => {
    const { plan, withNote, bare } = await guestPlan();
    const before = await history(plan.id);
    const answer = await staffSave(plan, [piece(2, REWRITTEN, withNote.id), piece(6, undefined, bare.id)]);
    expect(refusal(answer)).toEqual({ statusCode: 409, body: NOTE_HELD });
    expect(await history(plan.id)).toEqual(before);
    expect(await notesNow(plan.id)).toEqual({ 2: ALLERGY, 4: null });
  }, 60_000);

  it("still takes, from a staff save that does not say it read the notes, a note on a bare piece and a note sent as it stands", async () => {
    const { plan, withNote, bare } = await guestPlan();
    const saved = await staffSave(plan, [piece(2, ALLERGY, withNote.id), piece(4, "TEST ONLY high chair", bare.id), piece(8)]);
    expect(saved.statusCode, saved.body.slice(0, 300)).toBe(200);
    expect(await notesNow(plan.id)).toEqual({ 2: ALLERGY, 4: "TEST ONLY high chair", 8: null });
  }, 60_000);

  // -------------------------------------------------------------------------
  // The planner since #505 (T-759 part 2a): read again through the signed-in
  // route (#388), which shows staff every note, and saved saying so. Every
  // change staff make there lands.
  // -------------------------------------------------------------------------

  it("takes a staff save that says it read the notes as sent: a note cleared, a note rewritten, a noted piece removed, the floor cleared", async () => {
    const cleared = await guestPlan();
    expect((await staffSave(cleared.plan, [piece(2, undefined, cleared.withNote.id), piece(4, undefined, cleared.bare.id)], true)).statusCode).toBe(200);
    expect(await notesNow(cleared.plan.id)).toEqual({ 2: null, 4: null });

    const rewritten = await guestPlan();
    expect((await staffSave(rewritten.plan, [piece(2, REWRITTEN, rewritten.withNote.id), piece(4, undefined, rewritten.bare.id)], true)).statusCode).toBe(200);
    expect(await notesNow(rewritten.plan.id)).toEqual({ 2: REWRITTEN, 4: null });

    const removed = await guestPlan();
    expect((await staffSave(removed.plan, [piece(4, undefined, removed.bare.id)], true)).statusCode).toBe(200);
    expect(await notesNow(removed.plan.id)).toEqual({ 4: null });

    const emptied = await guestPlan();
    expect((await staffSave(emptied.plan, [], true)).statusCode).toBe(200);
    expect(await notesNow(emptied.plan.id)).toEqual({});
  }, 60_000);

  it("leaves a layout that is not a guest plan as it was: a staff save that says nothing is taken as sent", async () => {
    const cleared = await ownLayout();
    expect((await staffSave(cleared.plan, [piece(2, undefined, cleared.withNote.id), piece(4, undefined, cleared.bare.id)])).statusCode).toBe(200);
    expect(await notesNow(cleared.plan.id)).toEqual({ 2: null, 4: null });

    const rewritten = await ownLayout();
    expect((await staffSave(rewritten.plan, [piece(2, REWRITTEN, rewritten.withNote.id), piece(4, undefined, rewritten.bare.id)])).statusCode).toBe(200);
    expect(await notesNow(rewritten.plan.id)).toEqual({ 2: REWRITTEN, 4: null });

    const removed = await ownLayout();
    expect((await staffSave(removed.plan, [piece(4, undefined, removed.bare.id)])).statusCode).toBe(200);
    expect(await notesNow(removed.plan.id)).toEqual({ 4: null });
  }, 60_000);

  // -------------------------------------------------------------------------
  // The single-piece routes store a piece's details as sent too. No planner
  // calls them; they hold the same line. A change says it read the notes in
  // its body, as the batch does; a removal, which has no body, in its query.
  // -------------------------------------------------------------------------

  async function patch(planId: string, pieceId: string, body: Record<string, unknown>): Promise<Answer> {
    const response = await server.inject({ method: "PATCH", url: `/configurations/${planId}/objects/${pieceId}`, headers: staff, payload: body });
    return { statusCode: response.statusCode, body: response.body };
  }

  async function remove(planId: string, pieceId: string, notesIncluded?: boolean): Promise<Answer> {
    const query = notesIncluded === true ? "?notesIncluded=true" : "";
    const response = await server.inject({ method: "DELETE", url: `/configurations/${planId}/objects/${pieceId}${query}`, headers: staff });
    return { statusCode: response.statusCode, body: response.body };
  }

  const DRESSED = { clothed: true, clothStyle: "white", tableSetting: null, chairStyle: null, centerpiece: null, groupId: null };

  it("keeps a guest plan's note through a single-piece change that does not say it read it, and refuses one that writes over it", async () => {
    const { plan, withNote } = await guestPlan();
    const dressed = await patch(plan.id, withNote.id, { metadata: DRESSED });
    expect(dressed.statusCode, dressed.body.slice(0, 300)).toBe(200);
    expect(await notesNow(plan.id)).toEqual({ 2: ALLERGY, 4: null });
    expect((JSON.parse(dressed.body) as { data: StoredPiece }).data.metadata).toEqual({ ...DRESSED, notes: ALLERGY });

    const overwritten = await patch(plan.id, withNote.id, { metadata: { ...DRESSED, notes: REWRITTEN } });
    expect(refusal(overwritten)).toEqual({ statusCode: 409, body: NOTE_HELD });
    expect(await notesNow(plan.id)).toEqual({ 2: ALLERGY, 4: null });

    // A move that sends no details leaves them as they are, note and all.
    expect((await patch(plan.id, withNote.id, { positionX: 3 })).statusCode).toBe(200);
    expect(await notesNow(plan.id)).toEqual({ 3: ALLERGY, 4: null });
  }, 60_000);

  it("takes a single-piece change that says it read the notes as sent, and one on a layout that is not a guest plan", async () => {
    const guest = await guestPlan();
    expect((await patch(guest.plan.id, guest.withNote.id, { metadata: DRESSED, notesIncluded: true })).statusCode).toBe(200);
    expect(await notesNow(guest.plan.id)).toEqual({ 2: null, 4: null });

    const own = await ownLayout();
    expect((await patch(own.plan.id, own.withNote.id, { metadata: DRESSED })).statusCode).toBe(200);
    expect(await notesNow(own.plan.id)).toEqual({ 2: null, 4: null });
  }, 60_000);

  it("refuses a single-piece removal of a guest plan's noted piece that does not say it read the note", async () => {
    const { plan, withNote, bare } = await guestPlan();
    expect(refusal(await remove(plan.id, withNote.id))).toEqual({ statusCode: 409, body: HELD_PIECE_OMITTED });
    expect(await notesNow(plan.id)).toEqual({ 2: ALLERGY, 4: null });

    // A bare piece goes as before; the noted one goes once the removal says it read the note.
    expect((await remove(plan.id, bare.id)).statusCode).toBe(204);
    expect((await remove(plan.id, withNote.id, true)).statusCode).toBe(204);
    expect(await notesNow(plan.id)).toEqual({});

    const own = await ownLayout();
    expect((await remove(own.plan.id, own.withNote.id)).statusCode).toBe(204);
    expect(await notesNow(own.plan.id)).toEqual({ 4: null });
  }, 60_000);

  // -------------------------------------------------------------------------
  // A note written while the save waits for the plan.
  // -------------------------------------------------------------------------

  it("looks for a note once the save holds the plan, so a note written while it waits is kept", async () => {
    // A signed-in write holds the plan's row (as the single-piece routes do,
    // FOR SHARE) and puts a note on the bare piece, while a staff save from a
    // copy read without the notes, which leaves that piece out, waits behind it.
    const { plan, withNote, bare } = await guestPlan();
    const LATE = "TEST ONLY written while the save waited";
    const before = await history(plan.id);
    const holder = await pool.connect();
    let open = false;
    try {
      await holder.query("BEGIN");
      open = true;
      await holder.query("SELECT id FROM configurations WHERE id = $1 FOR SHARE", [plan.id]);
      await holder.query(
        "UPDATE placed_objects SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('notes', $2::text) WHERE id = $1",
        [bare.id, LATE]);
      const holderPid = (await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;

      const pending = staffSave({ ...plan }, [piece(2, undefined, withNote.id)]);
      let waiting = false;
      for (let attempt = 0; attempt < 500 && !waiting; attempt += 1) {
        const blocked = await pool.query<{ n: string }>(
          "SELECT count(*)::text AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [holderPid]);
        waiting = Number(blocked.rows[0]?.n) > 0;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(waiting, "the save never waited behind the plan's row").toBe(true);
      await holder.query("COMMIT");
      open = false;

      const answered = await pending;
      expect({ answer: refusal(answered), kept: await notesNow(plan.id), history: await history(plan.id) })
        .toEqual({ answer: { statusCode: 409, body: HELD_PIECE_OMITTED }, kept: { 2: ALLERGY, 4: LATE }, history: before });
    } finally {
      if (open) await holder.query("ROLLBACK");
      holder.release();
    }
  }, 60_000);

  // -------------------------------------------------------------------------
  // The planner socket (/ws/configurations). Its updates cannot touch a note
  // (they carry no details and keep the stored ones); its removals can. No
  // planner sends them, but they go as the single-piece removal does. On a
  // migrated database no socket save commits: the revision log's source check
  // has never admitted the socket's (the planner saves through the batch), so
  // a removal let through goes on to that insert and stops there.
  // -------------------------------------------------------------------------

  interface Frame { readonly type: string; readonly code?: string; readonly message?: string; readonly [key: string]: unknown }

  /** A socket signed in as the venue's staff member on the plan, keeping every frame. */
  async function staffSocket(planId: string): Promise<{ send: (frame: Record<string, unknown>) => void; next: (type: string) => Promise<Frame>; close: () => void }> {
    const ws = await socketServer.injectWS(`/ws/configurations/${planId}`);
    const frames: Frame[] = [];
    const waiters: { type: string; resolve: (frame: Frame) => void }[] = [];
    ws.on("message", (raw: Buffer) => {
      const frame = JSON.parse(raw.toString("utf-8")) as Frame;
      const at = waiters.findIndex((waiter) => waiter.type === frame.type);
      if (at === -1) { frames.push(frame); return; }
      waiters.splice(at, 1)[0]?.resolve(frame);
    });
    const socket = {
      send: (frame: Record<string, unknown>) => { ws.send(JSON.stringify(frame)); },
      next: (type: string): Promise<Frame> => {
        const at = frames.findIndex((frame) => frame.type === type);
        if (at !== -1) return Promise.resolve(frames.splice(at, 1)[0] as Frame);
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => { reject(new Error(`No ${type} frame; received ${JSON.stringify(frames)}`)); }, 10_000);
          waiters.push({ type, resolve: (frame) => { clearTimeout(timer); resolve(frame); } });
        });
      },
      close: () => { ws.terminate(); },
    };
    socket.send({ type: "auth", token: JSON.stringify({ id: staffId, role: "staff", platformRole: "none", venueId }) });
    await socket.next("authenticated");
    return socket;
  }

  it("refuses a socket removal of a guest plan's noted piece that does not say it read the note, and keeps the piece", async () => {
    const { plan, withNote } = await guestPlan();
    const before = await history(plan.id);
    const socket = await staffSocket(plan.id);
    try {
      socket.send({ type: "delete_object", expectedRevision: plan.revision, objectId: withNote.id });
      socket.send({ type: "flush" });
      expect(await socket.next("error")).toMatchObject({ code: HELD_PIECE_OMITTED.code, message: HELD_PIECE_OMITTED.error });
      expect(await notesNow(plan.id)).toEqual({ 2: ALLERGY, 4: null });
      expect(await history(plan.id)).toEqual(before);
    } finally {
      socket.close();
    }
  }, 60_000);

  it("lets through a socket removal that says it read the note, and one on a layout that is not a guest plan", async () => {
    const said = await guestPlan();
    const own = await ownLayout();
    for (const [fixture, word] of [[said, { notesIncluded: true }], [own, {}]] as const) {
      socketLogs.length = 0;
      const socket = await staffSocket(fixture.plan.id);
      try {
        socket.send({ type: "delete_object", expectedRevision: fixture.plan.revision, objectId: fixture.withNote.id, ...word });
        socket.send({ type: "flush" });
        // Not refused for the note: it goes on past the removal to the revision
        // log, where every socket save on a migrated database stops.
        expect(await socket.next("error")).toMatchObject({ code: "AUTOSAVE_FAILED" });
        expect(socketLogs.join("\n")).toContain("configuration_layout_revisions");
      } finally {
        socket.close();
      }
    }
  }, 60_000);

  // -------------------------------------------------------------------------
  // The retention pass (services/piece-note-retention.ts) takes the layout FOR
  // KEY SHARE, finds the pieces holding a note and takes the note off them.
  // These mirror its statements on a connection of their own, beside a staff
  // save from a copy read without the notes (R8X2), which sends the noted chair
  // without its note: the save keeps the stored note, so the note it reads is
  // the one it writes.
  // -------------------------------------------------------------------------

  const RETENTION_LAYOUT = "SELECT id FROM configurations WHERE id = $1 FOR KEY SHARE";
  const RETENTION_PIECES = "SELECT id FROM placed_objects WHERE configuration_id = $1 AND coalesce(metadata ->> 'notes', '') <> ''";
  const RETENTION_REMOVE = "UPDATE placed_objects SET metadata = metadata - 'notes' WHERE id = ANY($1::uuid[])";

  async function backendPid(client: PoolClient): Promise<number> {
    const pid = (await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
    if (pid === undefined) throw new Error("No backend pid");
    return pid;
  }

  /** Whether, within ten seconds, some other backend comes to wait on `pid`. */
  async function someoneWaitsOn(pid: number): Promise<boolean> {
    for (let attempt = 0; attempt < 500; attempt += 1) {
      const waiting = await pool.query<{ n: string }>("SELECT count(*)::text AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [pid]);
      if (Number(waiting.rows[0]?.n) > 0) return true;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return false;
  }

  /** Whether, within two seconds, backend `pid` comes to wait on another. */
  async function waitsOnSomeone(pid: number): Promise<boolean> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const blocked = await pool.query<{ blocked: boolean }>("SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked", [pid]);
      if (blocked.rows[0]?.blocked === true) return true;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return false;
  }

  it("lets a retention pass that started first finish before the save reads the notes, so the note it removed stays removed", async () => {
    const { plan, withNote, bare } = await guestPlan();
    const retention = await pool.connect();
    let open = false;
    try {
      await retention.query("BEGIN");
      open = true;
      await retention.query(RETENTION_LAYOUT, [plan.id]);
      const held = (await retention.query<{ id: string }>(RETENTION_PIECES, [plan.id])).rows.map((row) => row.id);
      expect(held).toEqual([withNote.id]);
      await retention.query(RETENTION_REMOVE, [held]);
      const retentionPid = await backendPid(retention);

      const pending = staffSave({ ...plan }, [piece(2, undefined, withNote.id), piece(6, undefined, bare.id)]);
      expect(await someoneWaitsOn(retentionPid), "the save never waited for the retention pass").toBe(true);
      await retention.query("COMMIT");
      open = false;

      expect((await pending).statusCode).toBe(200);
      expect(await notesNow(plan.id)).toEqual({ 2: null, 6: null });
    } finally {
      if (open) await retention.query("ROLLBACK");
      retention.release();
    }
  }, 60_000);

  it("makes a retention pass that starts during the save wait for it, then remove the note the save kept", async () => {
    const { plan, withNote, bare } = await guestPlan();
    // Holds the save once it has read and written the pieces: its revision log
    // insert waits for this lock.
    const pause = await pool.connect();
    const retention = await pool.connect();
    let pausing = false;
    let open = false;
    try {
      await pause.query("BEGIN");
      pausing = true;
      await pause.query("LOCK TABLE configuration_layout_revisions IN SHARE MODE");
      const pending = staffSave({ ...plan }, [piece(2, undefined, withNote.id), piece(6, undefined, bare.id)]);
      expect(await someoneWaitsOn(await backendPid(pause)), "the save never reached its revision log").toBe(true);

      await retention.query("BEGIN");
      open = true;
      const retentionPid = await backendPid(retention);
      const layoutHeld = retention.query(RETENTION_LAYOUT, [plan.id]);
      expect(await waitsOnSomeone(retentionPid), "the retention pass did not wait for the save").toBe(true);

      await pause.query("COMMIT");
      pausing = false;
      expect((await pending).statusCode).toBe(200);
      await layoutHeld;
      // The save kept the note; the pass, let in after it, finds it and takes it off.
      const held = (await retention.query<{ id: string }>(RETENTION_PIECES, [plan.id])).rows.map((row) => row.id);
      expect(held).toEqual([withNote.id]);
      await retention.query(RETENTION_REMOVE, [held]);
      await retention.query("COMMIT");
      open = false;
      expect(await notesNow(plan.id)).toEqual({ 2: null, 6: null });
    } finally {
      if (pausing) await pause.query("ROLLBACK");
      if (open) await retention.query("ROLLBACK");
      pause.release();
      retention.release();
    }
  }, 60_000);
});
