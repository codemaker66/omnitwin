import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { CreateNoteSchema, NoteAboutRequestSchema, NoteAboutSchema, NoteSchema, NotesPageSchema, NotesQuerySchema } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { lookUpNoteAbout } from "../services/note-about.js";
import { isNoteRefusal, keepNoteToShow, readNotes, takeBackNote } from "../services/notes.js";
import type { RequestActor } from "../services/requests.js";
import { lockConflictOf, RETRY_ANSWER } from "../utils/sql-state.js";

// ---------------------------------------------------------------------------
// /venues/:venueId/notes (T-1023): a call or a note, kept on whatever it is
// about.
//
//   POST /                    keeps one on everything it names; with the house
//                             Idempotency-Key header, a press sent again is
//                             answered with the first one's note (200)
//   GET  /?contact=<id>       a person's, theirs by any of the things that
//                             are theirs; or ?enquiry=, ?deal=, ?event=,
//                             ?booking= or ?organisation=: one thing at a
//                             time, newest first, fifty at once, &before= the
//                             last page's `older`
//   POST /about               what a note would be about (T-1103): from its
//                             own words, from a search or from the record that
//                             is open; writes nothing, and is a POST so that
//                             nobody's words or name are ever part of an
//                             address that a log or a browser's history keeps
//   DELETE /:noteId           its writer takes it back, for ten minutes
//
// Who may, what a call changes and what is never said: services/notes.ts and
// the one table beside it (services/note-links.ts).
// ---------------------------------------------------------------------------

const VenueParam = z.object({ venueId: z.uuid() });
const NoteParam = z.object({ venueId: z.uuid(), noteId: z.uuid() });
const IdempotencyKeyHeader = z.uuid();

function validationError(reply: FastifyReply, details: unknown): FastifyReply {
  return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details });
}

/** The press's key: absent, a uuid, or a mistake the client is told about. */
function idempotencyKeyOf(request: FastifyRequest): { readonly key: string | null } | null {
  const raw = request.headers["idempotency-key"];
  if (raw === undefined) return { key: null };
  const parsed = IdempotencyKeyHeader.safeParse(raw);
  return parsed.success ? { key: parsed.data } : null;
}

function actorOf(request: FastifyRequest): RequestActor {
  return {
    id: request.user.id,
    name: request.user.name,
    role: request.user.role,
    venueId: request.user.venueId,
    platformRole: request.user.platformRole,
  };
}

export async function noteRoutes(server: FastifyInstance, opts: {
  readonly db: Database;
  /** The clock the venue's today is read from; tests fix it. */
  readonly now?: () => Date;
}): Promise<void> {
  const { db } = opts;
  const now = opts.now ?? (() => new Date());

  server.get("/:venueId/notes", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const query = NotesQuerySchema.safeParse(request.query ?? {});
    if (!query.success) return validationError(reply, query.error.issues);
    const page = await readNotes(db, actorOf(request), params.data.venueId, query.data);
    if (isNoteRefusal(page)) return reply.status(page.status).send(page.body);
    return { data: NotesPageSchema.parse(page) };
  });

  server.post("/:venueId/notes", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const idempotency = idempotencyKeyOf(request);
    if (idempotency === null) {
      return validationError(reply, [{ path: ["idempotency-key"], message: "Idempotency-Key must be a uuid" }]);
    }
    const body = CreateNoteSchema.safeParse(request.body ?? {});
    if (!body.success) return validationError(reply, body.error.issues);
    const { venueId } = params.data;
    try {
      const kept = await keepNoteToShow(db, actorOf(request), venueId, body.data, idempotency.key);
      if (isNoteRefusal(kept)) return await reply.status(kept.status).send(kept.body);
      if (idempotency.key !== null) reply.header("idempotency-replay", String(kept.replay));
      return await reply.status(kept.replay ? 200 : 201).send({ data: NoteSchema.parse(kept.note) });
    } catch (error) {
      // A deadlock or a serialisation failure rolled the whole note back.
      const pgCode = lockConflictOf(error);
      if (pgCode === null) throw error;
      request.log.warn({ event: "notes.create.retry", venueId, pgCode }, "note write met a lock conflict");
      return reply.status(409).send(RETRY_ANSWER);
    }
  });

  server.post("/:venueId/notes/about", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const body = NoteAboutRequestSchema.safeParse(request.body ?? {});
    if (!body.success) return validationError(reply, body.error.issues);
    const about = await lookUpNoteAbout(db, actorOf(request), params.data.venueId, body.data, now());
    if (isNoteRefusal(about)) return reply.status(about.status).send(about.body);
    return { data: NoteAboutSchema.parse(about) };
  });

  server.delete("/:venueId/notes/:noteId", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = NoteParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const taken = await takeBackNote(db, actorOf(request), params.data.venueId, params.data.noteId);
    if (isNoteRefusal(taken)) return reply.status(taken.status).send(taken.body);
    return { data: { id: taken.id } };
  });
}
