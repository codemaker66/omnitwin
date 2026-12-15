// What a night says, before and after the change: the scheduled script's lines on a night with no failure, the
// same script as the job's own process when one layout's piece notes fail, and what POST /admin/cleanup answers a
// platform administrator then. The script, the allergy pass, the piece pass and the admin routes as they were
// before the change stand beside this code's under zz-lab names.
import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminRoutes } from "../routes/admin.js";
import { adminRoutes as adminRoutesBefore } from "../routes/zz-lab-admin-before.js";
import { runScheduledCleanup } from "../scripts/run-cleanup.js";
import { runScheduledCleanup as runScheduledCleanupBefore } from "../scripts/zz-lab-run-cleanup-before.js";
import {
  allergyNoteIn, auditsOf, dbOf, heldBy, makeLapsed, makePool, makeWorld, nightlyScript, NO_ALLERGY_NOTE, note, NOTHING_HELD, refuse, target,
  type Db, type Sizes, type World,
} from "./zz-lab-kit.js";

const NOTES = "night";
const run = randomUUID().slice(0, 8);
const SMALL: Sizes = { pieces: 1, revisions: 1, sheets: 1, logged: 2, tasks: 1 };
const AN_ID = /[0-9a-f]{8}-[0-9a-f]{4}-/u;
const FAILED_LINE = "[cleanup] 1 layout(s) failed their piece-note removal (SQLSTATE 77004); the next night tries them again";
const text = (): string => `LABNOTE${randomUUID().slice(0, 8)}`;
const headers = { authorization: `Bearer ${JSON.stringify({ id: "lab-admin", email: "admin@example.test", role: "admin", platformRole: "admin", venueId: null })}` };

describe.skipIf(target === undefined)("what a night says, before and after the change", () => {
  let admin: Pool;
  let db: Db;
  let world: World;
  let now: FastifyInstance;
  let old: FastifyInstance;

  beforeAll(async () => {
    admin = makePool(`lab_admin_${run}`, undefined, 6);
    db = dbOf(admin);
    world = await makeWorld(db);
    now = Fastify();
    await now.register(adminRoutes, { db: db as never, prefix: "/admin" });
    old = Fastify();
    await old.register(adminRoutesBefore, { db: db as never, prefix: "/admin" });
    await Promise.all([now.ready(), old.ready()]);
  });
  afterAll(async () => { await now?.close(); await old?.close(); await admin?.end(); });

  async function night(script: typeof runScheduledCleanup): Promise<{ lines: string[]; result: unknown }> {
    const lines: string[] = [];
    const result = await script(db as never, (line) => { lines.push(line); });
    return { lines, result };
  }

  /** Two due layouts, the database refusing to rewrite the second one's logged piece changes; what to do with them. */
  async function withOneRefused<T>(use: (kept: Awaited<ReturnType<typeof makeLapsed>>, failing: Awaited<ReturnType<typeof makeLapsed>>) => Promise<T>): Promise<T> {
    const kept = await makeLapsed(db, admin, world, SMALL, text());
    const failing = await makeLapsed(db, admin, world, SMALL, text());
    const drop = await refuse(admin, "action_log", `old.configuration_id = '${failing.id}' and old.intent like 'object.%'`, "77004");
    try {
      return await use(kept, failing);
    } finally {
      await drop();
    }
  }

  it("logs a night with nothing due, and a night with one layout due, word for word as the script before the change", async () => {
    // Whatever is already due goes first, so each script then meets the same night.
    await night(runScheduledCleanup).catch(() => undefined);
    const quiet = { now: await night(runScheduledCleanup), before: await night(runScheduledCleanupBefore) };
    await makeLapsed(db, admin, world, SMALL, text());
    const oneNow = await night(runScheduledCleanup);
    await makeLapsed(db, admin, world, SMALL, text());
    const oneBefore = await night(runScheduledCleanupBefore);
    note(NOTES, { case: "a night with no failure", nothingDue: quiet.now.lines, oneLayoutDue: oneNow.lines, theScriptBefore: oneBefore.lines });
    expect(quiet.now).toEqual(quiet.before);
    expect(oneNow).toEqual(oneBefore);
    expect(oneNow.lines).toContain("[cleanup] Removed the notes on single pieces from 1 layout(s) past their retention");
  }, 120_000);

  it("ends the job's own process with exit 1 after every pass when one layout fails, and with exit 0 the next night", async () => {
    const seen = await withOneRefused(async (kept, failing) => {
      const ran = await nightlyScript(String(target));
      note(NOTES, { case: "the job's own process with one layout refused", ran, kept: await heldBy(admin, kept.id, kept.text),
        failing: await heldBy(admin, failing.id, failing.text), allergyNoteOnTheFailingLayout: await allergyNoteIn(admin, failing), audit: await auditsOf(admin, failing.id) });
      expect(ran.code).toBe(1);
      expect(ran.lines).toContain(FAILED_LINE);
      for (const later of ["remembered allergy note", "24-month", "supplier arrival", "engagement event", "web vital sample"]) {
        expect(ran.lines.some((line) => line.includes(later)), later).toBe(true);
      }
      const said = ran.lines.join("\n");
      expect(said).not.toMatch(AN_ID);
      expect(said).not.toMatch(/LABNOTE|REFUSED/u);
      expect(await heldBy(admin, kept.id, kept.text)).toEqual(NOTHING_HELD);
      expect(await allergyNoteIn(admin, failing)).toEqual(NO_ALLERGY_NOTE);
      return { failing };
    });
    const next = await nightlyScript(String(target));
    note(NOTES, { case: "the job's own process the next night", next });
    expect(next.code).toBe(0);
    expect(next.lines.join("\n")).not.toContain("failed");
    expect(await heldBy(admin, seen.failing.id, seen.failing.text)).toEqual(NOTHING_HELD);
  }, 120_000);

  it("the admin route before the change: a failing layout answers 500", async () => {
    await withOneRefused(async (_kept, failing) => {
      const answer = await old.inject({ method: "POST", url: "/admin/cleanup", headers });
      note(NOTES, { case: "POST /admin/cleanup before the change", status: answer.statusCode, body: answer.body.slice(0, 600),
        allergyNoteOnTheFailingLayout: await allergyNoteIn(admin, failing) });
      expect(answer.statusCode).toBe(500);
    });
  }, 120_000);

  it("the admin route now: a failing layout answers 200 with the failure counted, and the message says that a layout failed", async () => {
    await withOneRefused(async (_kept, failing) => {
      const answer = await now.inject({ method: "POST", url: "/admin/cleanup", headers });
      const body = JSON.parse(answer.body) as { data?: { message?: string; dietaryNotes?: { pieceNotes?: Record<string, unknown> } } };
      note(NOTES, { case: "POST /admin/cleanup now", status: answer.statusCode, pieceNotes: body.data?.dietaryNotes?.pieceNotes, message: body.data?.message });
      expect(answer.statusCode).toBe(200);
      expect(body.data?.dietaryNotes?.pieceNotes).toMatchObject({ failed: 1, failedStates: ["77004"] });
      expect(answer.body).not.toContain(failing.text);
      expect(answer.body).not.toMatch(AN_ID);
      expect(body.data?.message).toContain("1 layout(s) failed their piece-note removal (SQLSTATE 77004)");
    });
  }, 120_000);
});
