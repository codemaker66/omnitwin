import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  CloseNightSchema,
  NightDaySchema,
  NightSchema,
  NightsQuerySchema,
  NightsSchema,
  RemoveNightItemSchema,
  ReopenNightSchema,
  ReviewNightSchema,
  SetLastGuestSchema,
  WriteNightItemSchema,
  type Night,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import type { Env } from "../env.js";
import { authenticate } from "../middleware/auth.js";
import {
  closeNight,
  isNightDeny,
  readNight,
  readNights,
  removeNightItem,
  reopenNight,
  reviewNight,
  setLastGuest,
  writeNightItem,
  type NightDeny,
  type NightPress,
  type ReadPhoto,
} from "../services/night-close.js";
import type { RequestActor } from "../services/requests.js";
import { readUrlForUpload } from "./uploads.js";

// ---------------------------------------------------------------------------
// /venues/:venueId/nights (T-1065) — the night's close.
//
//   GET    ?before=YYYY-MM-DD        the office's list, the newest night first
//   GET    /:day                     the night: what is known, what was written
//   PUT    /:day/items/:itemId       the floor writes a thing used, damaged or noted
//   POST   /:day/items/:itemId/remove  takes one away; it stays on record
//   PUT    /:day/last-guest          when the last guest left
//   POST   /:day/close, /:day/reopen the press that closes the night, and taking it back
//   POST   /:day/review              the office looks through it
//
// Every write answers with the night as it then stands, and can be sent again.
// ---------------------------------------------------------------------------

const VenueParam = z.object({ venueId: z.uuid() });
const NightParam = z.object({ venueId: z.uuid(), day: NightDaySchema });
const ItemParam = z.object({ venueId: z.uuid(), day: NightDaySchema, itemId: z.uuid() });

function validationError(reply: FastifyReply, details: unknown): FastifyReply {
  return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details });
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

export async function nightCloseRoutes(
  server: FastifyInstance,
  opts: { db: Database; env: Env; now?: () => Date; readPhoto?: ReadPhoto },
): Promise<void> {
  const { db } = opts;
  const readPhoto: ReadPhoto = opts.readPhoto ?? ((fileKey) => readUrlForUpload(opts.env, fileKey, "private"));

  function answer(reply: FastifyReply, night: Night | NightDeny): FastifyReply {
    if (isNightDeny(night)) return reply.status(night.status).send({ error: night.error, code: night.code });
    return reply.send({ data: NightSchema.parse(night) });
  }

  /** A press on one night: its address and body read, or refused with what is wrong with them. */
  function onNight<S extends z.ZodType>(
    path: string,
    method: "POST" | "PUT",
    schema: S,
    write: (press: NightPress, body: z.output<S>, itemId: string) => Promise<Night | NightDeny>,
  ): void {
    server.route({
      method,
      url: `/:venueId/nights/:day${path}`,
      preHandler: [authenticate],
      handler: async (request, reply) => {
        reply.header("Cache-Control", "private, no-store");
        const params = path.includes(":itemId") ? ItemParam.safeParse(request.params) : NightParam.safeParse(request.params);
        if (!params.success) return validationError(reply, params.error.issues);
        const body = schema.safeParse(request.body ?? {});
        if (!body.success) return validationError(reply, body.error.issues);
        const { venueId, day } = params.data;
        const itemId = "itemId" in params.data ? String(params.data.itemId) : "";
        return answer(reply, await write({ db, actor: actorOf(request), venueId, day, readPhoto, now: opts.now }, body.data, itemId));
      },
    });
  }

  server.get("/:venueId/nights", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const query = NightsQuerySchema.safeParse(request.query ?? {});
    if (!query.success) return validationError(reply, query.error.issues);
    const nights = await readNights(db, actorOf(request), params.data.venueId, query.data.before);
    if (isNightDeny(nights)) return reply.status(nights.status).send({ error: nights.error, code: nights.code });
    return { data: NightsSchema.parse(nights) };
  });

  server.get("/:venueId/nights/:day", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = NightParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    return answer(reply, await readNight(db, actorOf(request), params.data.venueId, params.data.day, readPhoto));
  });

  onNight("/items/:itemId", "PUT", WriteNightItemSchema, (press, body, itemId) => writeNightItem(press, itemId, body));
  onNight("/items/:itemId/remove", "POST", RemoveNightItemSchema, (press, body, itemId) => removeNightItem(press, itemId, body));
  onNight("/last-guest", "PUT", SetLastGuestSchema, (press, body) => setLastGuest(press, body));
  onNight("/close", "POST", CloseNightSchema, (press, body) => closeNight(press, body));
  onNight("/reopen", "POST", ReopenNightSchema, (press, body) => reopenNight(press, body));
  onNight("/review", "POST", ReviewNightSchema, (press, body) => reviewNight(press, body));
}
