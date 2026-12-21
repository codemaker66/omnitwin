import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eq, and, isNull, sql, type SQL } from "drizzle-orm";
import {
  ACTION_LOG_MAX_BATCH,
  ACTION_LOG_MAX_REQUEST_BYTES,
  ACTION_MAX_BYTES,
  ACTION_MAX_DEPTH,
  ActionLogBatchSchema,
  FORBIDDEN_JSON_KEYS,
  checkJsonShape,
  redactAllergyNote,
} from "@omnitwin/types";
import { actionLog, configurations } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate, type JwtUser } from "../middleware/auth.js";
import { canAccessResource } from "../utils/query.js";
import { sqlStateOf } from "../utils/sql-state.js";

// ---------------------------------------------------------------------------
// Action log — G4 Slice 3 (03 §2). The append-only audit trail's write and
// read surface.
//
// Write: the client flushes log batches on its save/config boundaries. A
// body's list of actions is counted first and its shape then looked over
// (checkJsonShape: how deep it nests, the keys its records hold, whether its
// numbers are finite), and a body refused there is answered at once and never
// handed to the schema. The
// bounded ingestion contract (ActionLogBatchSchema: batch cap, per-action
// byte cap, iterative depth cap, pollution-hardened records, and the text and
// column bounds PostgreSQL holds) parses BEFORE any database work; inserts
// land ON CONFLICT (id) DO NOTHING so a retried batch is idempotent, never
// duplicated. Every answer to a write states the route's limits, so a sender
// can tell this route from an older one that stated none; and an entry this
// route refuses is never answered 500: the schema answers 400 naming it, and
// an insert PostgreSQL still refuses for the data's own shape answers 400.
//
// Read: the audit trail pages by the server-assigned `ordinal` — client
// clocks never order the trail. A page ends at a byte budget as well as at its
// row limit, and its stored actions travel as the text PostgreSQL holds, never
// parsed here. Claim safety: `recordedTs` is the operator's clock as reported,
// `receivedAt` is this server's; the two are distinct fields and neither is
// ever presented as the other, and nothing here labels client-supplied
// actor/provenance as verified.
//
// Append-only by code contract: this file has no update or delete surface.
// An allergy note never enters the log: an Event details save carried the
// guests' note in its payload and inverse, and it is stored blanked
// (people-privacy-3), whatever a planner bundle already in a browser sends.
// The nightly retention pass, the log's one writer besides this route,
// blanks any copy stored before this route did.
// ---------------------------------------------------------------------------

const ConfigIdParam = z.object({ configId: z.uuid() });

/** What the route states about itself in every answer to a write. */
export const ACTION_LOG_LIMITS = {
  actionBytes: ACTION_MAX_BYTES,
  requestBytes: ACTION_LOG_MAX_REQUEST_BYTES,
  batchActions: ACTION_LOG_MAX_BATCH,
} as const;

/** What a write's body may be before the schema reads it. An action sits two
 *  levels down in a body (the body, its list of actions, the action), so a
 *  body may nest two levels deeper than an action may: the bodies refused here
 *  for depth are the ones the schema refuses for an action's depth. */
const ACTION_LOG_BODY_SHAPE = {
  maxDepth: ACTION_MAX_DEPTH + 2,
  forbiddenKeys: FORBIDDEN_JSON_KEYS,
} as const;

/** The most rows a read page may ask for: the web's own page size. */
export const ACTION_LOG_READ_MAX_LIMIT = 100;

/**
 * The most a read page carries: the stored text of each row's payload plus
 * its inverse, in bytes, as PostgreSQL writes jsonb out (with a space after
 * each ':' and ',', and each number in full decimal), counted by PostgreSQL
 * so the route never loads a row it will not send. A page always holds at
 * least one row. A row stored since the cap counted the stored form weighs at
 * most ACTION_MAX_BYTES, so a page weighs at most this budget, or one such
 * row. 6,553,600 is 100 times the 64 KiB cap that stood before 10 December
 * 2026: most default pages of history stored before then come back whole, so
 * a tab on an older planner, which takes fewer rows than it asked for as the
 * end, is rarely cut short on old data. Old rows were capped in UTF-16 units
 * of compact JSON, so 100 old rows near that cap can still weigh more than
 * this and be cut: text with many separators or characters over one byte, and
 * above all numbers, which jsonb writes out in full (1e308 is 309 digits), so
 * one old row of numbers can weigh up to about 3.4 MB.
 */
export const ACTION_LOG_READ_PAGE_BYTES = 6_553_600;

const ReadQuery = z.object({
  after: z.coerce.number().int().nonnegative().default(0),
  limit: z.coerce.number().int().min(1).max(ACTION_LOG_READ_MAX_LIMIT).default(ACTION_LOG_READ_MAX_LIMIT),
});

/** One read row: the stored JSON arrives as the text PostgreSQL holds, the
 *  rest as plain values (bigint and boolean as the driver gives them). */
const ReadRow = z.object({
  ordinal: z.union([z.string(), z.number()]).transform(Number),
  id: z.string(),
  batch_id: z.string(),
  revision: z.union([z.string(), z.number()]).transform(Number),
  submitted_by: z.string(),
  actor: z.string(),
  intent: z.string(),
  payload: z.string(),
  inverse: z.string().nullable(),
  provenance: z.string(),
  recorded_ts: z.union([z.string(), z.date()]),
  received_at: z.union([z.string(), z.date()]),
  has_more: z.union([z.boolean(), z.string()]).transform((value) => value === true || value === "t" || value === "true"),
});
type ReadRow = z.infer<typeof ReadRow>;

function isoOf(value: string | Date): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

/** One entry of a read page as JSON text, field for field what the parsed
 *  answer was: the stored actor, payload, inverse and provenance spliced in as
 *  PostgreSQL wrote them (always well-formed JSON), every other field
 *  serialized here. */
function entryJson(row: ReadRow): string {
  const text = (value: string): string => JSON.stringify(value);
  return `{"ordinal":${String(row.ordinal)},"id":${text(row.id)},"batchId":${text(row.batch_id)},`
    + `"revision":${String(row.revision)},"submittedBy":${text(row.submitted_by)},"actor":${row.actor},`
    + `"intent":${text(row.intent)},"payload":${row.payload},"inverse":${row.inverse ?? "null"},`
    + `"provenance":${row.provenance},"recordedTs":${text(isoOf(row.recorded_ts))},`
    + `"receivedAt":${text(isoOf(row.received_at))}}`;
}

// Flushed at every save boundary: read the ownership pivot only, never the
// row's thumbnail data URL.
async function verifyConfigAccess(
  db: Database,
  configId: string,
  user: JwtUser,
): Promise<{ config: Pick<typeof configurations.$inferSelect, "userId" | "venueId"> } | { error: string; code: string; status: number }> {
  const [config] = await db.select({ userId: configurations.userId, venueId: configurations.venueId })
    .from(configurations)
    .where(and(eq(configurations.id, configId), isNull(configurations.deletedAt)))
    .limit(1);

  if (config === undefined) {
    return { error: "Configuration not found", code: "NOT_FOUND", status: 404 };
  }

  if (!canAccessResource(user, config.userId, config.venueId)) {
    return { error: "Insufficient permissions", code: "FORBIDDEN", status: 403 };
  }

  return { config };
}

export async function actionLogRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  // A body over the route's limit is refused before the handler runs, by the
  // server's own error handler like every other error (a rate-limited request
  // keeps its 429). Its answer is given the limits too, so a sender can tell
  // this route from an older one.
  server.addHook("onSend", async (_request, reply, payload: unknown) => {
    if (reply.statusCode !== 413 || typeof payload !== "string") return payload;
    try {
      const body: unknown = JSON.parse(payload);
      if (body === null || typeof body !== "object" || Array.isArray(body)) return payload;
      return JSON.stringify({ ...body, limits: ACTION_LOG_LIMITS });
    } catch {
      return payload;
    }
  });

  // POST /configurations/:configId/actions — authenticated batch append. The
  // history is sent beside every save of the layout, and after a failure again
  // without one, so its requests draw on an allowance of their own (the limiter
  // counts a route with its own limit apart): however many there are, they
  // never use up the one the layout's saves draw on. It is as large as that
  // one and no larger.
  server.post("/", {
    preHandler: [authenticate],
    bodyLimit: ACTION_LOG_MAX_REQUEST_BYTES,
    config: { rateLimit: { max: 100, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid configuration id", code: "VALIDATION_ERROR" });
    }

    // First the list of actions is counted, in one step whatever it holds: a
    // list of more actions than a batch may hold is refused here, before the
    // body is looked over, and the schema is never handed it. The installed
    // zod also counts a list before it parses the members, but only while the
    // size cap is the list's first check; this holds whatever the schema's
    // checks become. The answer has the form of every refusal here and names
    // the list.
    const sent: unknown = request.body;
    const listed: unknown = typeof sent === "object" && sent !== null && Object.hasOwn(sent, "actions")
      ? (sent as { readonly actions: unknown }).actions
      : undefined;
    if (Array.isArray(listed) && listed.length > ACTION_LOG_MAX_BATCH) {
      return reply.status(400).send({
        error: "Invalid action batch",
        code: "VALIDATION_ERROR",
        details: [{ code: "too_big", path: ["actions"], message: `more than ${String(ACTION_LOG_MAX_BATCH)} actions` }],
        limits: ACTION_LOG_LIMITS,
      });
    }

    // Then the body's shape, before the schema reads it. The answer has the
    // form of every refusal below and names the entry and its field, the
    // first three steps to where the look stopped: the same few bytes
    // whatever the body held. The schema refuses every body refused here.
    const shape = checkJsonShape(request.body, ACTION_LOG_BODY_SHAPE);
    if (shape !== null) {
      return reply.status(400).send({
        error: "Invalid action batch",
        code: "VALIDATION_ERROR",
        details: [{ code: "custom", path: shape.path.slice(0, 3), message: shape.message }],
        limits: ACTION_LOG_LIMITS,
      });
    }

    // Bounds parse first — an adversarial body never reaches the database
    // (or the recursive envelope parse; see ActionLogBatchSchema).
    const body = ActionLogBatchSchema.safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({
        error: "Invalid action batch",
        code: "VALIDATION_ERROR",
        // What a sender reads, and no more: a union's issue also carries every
        // branch's own issues, nested as deep as the value it refused. Keys a
        // batch or an action does not take are named in fixed words, so the
        // answer does not grow with them.
        details: body.error.issues.slice(0, 5).map(({ code, path, message }) => ({
          code,
          path,
          message: code === "unrecognized_keys" ? "unrecognized keys" : message,
        })),
        limits: ACTION_LOG_LIMITS,
      });
    }

    const access = await verifyConfigAccess(db, params.data.configId, request.user);
    if ("error" in access) {
      return reply.status(access.status).send({ error: access.error, code: access.code });
    }

    const rows = body.data.actions.map((entry) => ({
      id: entry.id,
      configurationId: params.data.configId,
      batchId: body.data.batchId,
      revision: body.data.revision,
      // Claim safety, actor half: the actor blob below is client-reported;
      // this is the authenticated principal the server actually observed.
      submittedBy: request.user.id,
      actor: entry.actor,
      intent: entry.intent,
      payload: redactAllergyNote(entry.payload),
      inverse: redactAllergyNote(entry.inverse),
      provenance: entry.provenance,
      recordedTs: new Date(entry.ts),
    }));

    let inserted: { id: string }[];
    try {
      inserted = await db.insert(actionLog)
        .values(rows)
        .onConflictDoNothing({ target: actionLog.id })
        .returning({ id: actionLog.id });
    } catch (error) {
      // SQLSTATE class 22 (data exception): PostgreSQL refused the data's own
      // shape. It cannot say which entry; a sender finds it by sending them
      // one at a time. Any other failure is this server's, and stays 500.
      if (sqlStateOf(error)?.startsWith("22") === true) {
        return reply.status(400).send({ error: "Invalid action batch", code: "VALIDATION_ERROR", limits: ACTION_LOG_LIMITS });
      }
      throw error;
    }

    return {
      data: {
        accepted: inserted.length,
        duplicates: rows.length - inserted.length,
        limits: ACTION_LOG_LIMITS,
      },
    };
  });

  // GET /configurations/:configId/actions — the audit read model, paged by
  // the server-assigned ordinal and bounded by bytes.
  server.get("/", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid configuration id", code: "VALIDATION_ERROR" });
    }
    const query = ReadQuery.safeParse(request.query);
    if (!query.success) {
      return reply.status(400).send({ error: "Invalid audit query", code: "VALIDATION_ERROR" });
    }

    const access = await verifyConfigAccess(db, params.data.configId, request.user);
    if ("error" in access) {
      return reply.status(access.status).send({ error: access.error, code: access.code });
    }

    const { after, limit } = query.data;
    const result = await db.execute(readPageStatement(params.data.configId, after, limit));
    const rows = result.rows.map((row) => ReadRow.parse(row));

    const last = rows.at(-1);
    const nextAfter = last?.ordinal ?? after;
    const hasMore = last?.has_more ?? false;
    const page = `{"data":{"entries":[${rows.map(entryJson).join(",")}],"nextAfter":${String(nextAfter)},"hasMore":${String(hasMore)}}}`;
    return reply.type("application/json; charset=utf-8").send(page);
  });
}

/**
 * One read page of a layout's log, as one statement. It walks the layout's
 * rows in ordinal order, one at a time, weighing each as it comes, and stops
 * at the row limit or at the first row whose weight takes the running total
 * past the budget: no row after that one is ever written out to be weighed.
 * The page is the rows within the budget, and the first row always. Whether
 * more is stored is asked past the page's last row, and weighs nothing. The
 * running weight never falls, so the page is a prefix of the walk: its rows
 * are read back as one range, the layout's rows from the page's first ordinal
 * to its last, never by joining the walk back to the table (PostgreSQL cannot
 * know the walk holds at most `limit` rows, and would read every row of the
 * layout to make that join). The range starts at the page's own first row
 * rather than at `after`: those give the same rows, but on a large table
 * PostgreSQL may read the range through the ordinal index alone, and from
 * `after` that reads every earlier row of other layouts. Only the page's rows
 * leave the database.
 *
 * So the rows a page weighs and returns are bounded, whatever else is stored.
 * The rows PostgreSQL looks at to find them are not promised: which index
 * serves a step is its own choice, by its statistics. It may step through the
 * ordinal index past other layouts' rows, or answer whether more is stored by
 * a scan of the table. The page is then the same, and slower. Exported so its
 * plan can be held in tests to what is said here.
 */
export function readPageStatement(configId: string, after: number, limit: number): SQL {
  return sql`
      WITH RECURSIVE walk AS (
        (SELECT a.ordinal,
                (octet_length(a.payload::text) + coalesce(octet_length(a.inverse::text), 0))::bigint AS running,
                1 AS position
           FROM action_log a
          WHERE a.configuration_id = ${configId} AND a.ordinal > ${after}
          ORDER BY a.ordinal
          LIMIT 1)
        UNION ALL
        (SELECT n.ordinal, w.running + n.weight, w.position + 1
           FROM walk w
           CROSS JOIN LATERAL (
             SELECT a.ordinal,
                    (octet_length(a.payload::text) + coalesce(octet_length(a.inverse::text), 0))::bigint AS weight
               FROM action_log a
              WHERE a.configuration_id = ${configId} AND a.ordinal > w.ordinal
              ORDER BY a.ordinal
              LIMIT 1
           ) n
          WHERE w.position < ${limit} AND w.running <= ${ACTION_LOG_READ_PAGE_BYTES})
      ), page AS (
        SELECT ordinal FROM walk WHERE position = 1 OR running <= ${ACTION_LOG_READ_PAGE_BYTES}
      )
      SELECT a.ordinal, a.id, a.batch_id, a.revision, a.submitted_by,
             a.actor::text AS actor, a.intent, a.payload::text AS payload, a.inverse::text AS inverse,
             a.provenance::text AS provenance, a.recorded_ts, a.received_at,
             EXISTS (
               SELECT 1 FROM action_log b
                WHERE b.configuration_id = ${configId}
                  AND b.ordinal > (SELECT max(ordinal) FROM page)
             ) AS has_more
        FROM action_log a
       WHERE a.configuration_id = ${configId}
         AND a.ordinal >= (SELECT min(ordinal) FROM page)
         AND a.ordinal <= (SELECT max(ordinal) FROM page)
       ORDER BY a.ordinal
  `;
}
