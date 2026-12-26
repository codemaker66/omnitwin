import type { FastifyInstance } from "fastify";
import { PlatformRoleSchema, canJoinLayoutLive, isLiveClientFrameType, type PlatformRole } from "@omnitwin/types";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { configurations, users } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { clerkTokenVerificationOptions, getUserByClerkId } from "../middleware/auth.js";
import { resolveVerifiedClerkEmailWithFallback } from "../middleware/clerk-email.js";
import { verifySessionToken } from "../middleware/clerk-keys.js";
import { LONGEST_TOKEN } from "../middleware/rate-limit-identity.js";
import { subscribe } from "../observability/event-bus.js";
import { LayoutLiveHub, type LayoutLiveConnection } from "./layout-live.js";
import {
  currentAuthority,
  readCurrentSocketUsers,
  startSignInDeadline,
  TOO_MANY_SIGN_INS,
  type SocketSignInOptions,
} from "./socket-identity.js";

// ---------------------------------------------------------------------------
// The layout socket, /ws/configurations/:configId.
//
// A connection signs in with its first frame, then joins the layout's live
// room if its person may (ws/layout-live.ts). It saves nothing: the layout is
// saved by the batch routes, and this socket only hears that it was. Until
// T-775 it also took update_objects and delete_object frames, which no planner
// sent and the revision log's source check refused.
// ---------------------------------------------------------------------------

/** Live co-editing heartbeat: the Diary's cadence (Canon §15). */
const LIVE_HEARTBEAT_INTERVAL_MS = 20_000;

export const AuthMessage = z.object({
  type: z.literal("auth"),
  token: z.string().min(1).max(LONGEST_TOKEN),
});

const PingMessage = z.object({ type: z.literal("ping") });

export interface WsUser {
  readonly userId: string;
  readonly userRole: string;
  readonly platformRole: PlatformRole;
  readonly userVenueId: string | null;
  /** The Clerk account the socket signed in with (absent or null for a
   *  test-mode token). The live room's re-check re-reads the user row and
   *  revokes one no longer linked to it (socket-identity.ts). */
  readonly clerkId?: string | null;
}

const MockWsTokenSchema = z.object({
  id: z.string().min(1),
  role: z.string().min(1),
  platformRole: PlatformRoleSchema.default("none"),
  venueId: z.string().nullable().optional().default(null),
  clerkId: z.string().min(1).nullable().optional().default(null),
});

export async function resolveWsUser(
  db: Database,
  token: string,
  isTestMode: boolean = process.env["NODE_ENV"] === "test",
): Promise<WsUser | null> {
  if (isTestMode && token.startsWith("{")) {
    try {
      const parsed = MockWsTokenSchema.safeParse(JSON.parse(token));
      if (!parsed.success) return null;
      return {
        userId: parsed.data.id,
        userRole: parsed.data.role,
        platformRole: parsed.data.platformRole,
        userVenueId: parsed.data.venueId,
        clerkId: parsed.data.clerkId,
      };
    } catch {
      return null;
    }
  }

  try {
    const secretKey = process.env["CLERK_SECRET_KEY"] ?? "";
    const payload = await verifySessionToken(token, clerkTokenVerificationOptions(secretKey));
    // Claims first; Backend-API fallback when the instance issues default
    // tokens with no email claim (middleware/clerk-email.ts). Fail-closed.
    const emailResolution = await resolveVerifiedClerkEmailWithFallback(
      payload as Record<string, unknown>,
      payload.sub,
      undefined,
      { staysOpen: true },
    );
    if (!emailResolution.ok) return null;

    const dbUser = await getUserByClerkId(db, payload.sub, emailResolution.email);
    if (dbUser === null) return null;
    return {
      userId: dbUser.id,
      userRole: dbUser.role,
      platformRole: dbUser.platformRole,
      userVenueId: dbUser.venueId,
      clerkId: payload.sub,
    };
  } catch {
    return null;
  }
}

/**
 * The live room this authenticated user may join for this layout, or null.
 * Owner and venue floor only (canJoinLayoutLive); customers get nothing new.
 * Reads the configuration and the user's display name — the hub itself never
 * touches the database.
 */
export async function resolveLayoutLiveUser(
  db: Database,
  configId: string,
  user: WsUser,
): Promise<{ readonly userId: string; readonly name: string; readonly role: string } | null> {
  const [config] = await db.select({ userId: configurations.userId, venueId: configurations.venueId })
    .from(configurations)
    .where(and(eq(configurations.id, configId), isNull(configurations.deletedAt)))
    .limit(1);
  if (config === undefined) return null;
  const admitted = canJoinLayoutLive(
    { userId: user.userId, role: user.userRole, venueId: user.userVenueId, platformRole: user.platformRole },
    { ownerUserId: config.userId, venueId: config.venueId },
  );
  if (!admitted) return null;
  const [profile] = await db.select({ name: users.name }).from(users).where(eq(users.id, user.userId)).limit(1);
  const name = profile?.name.trim() ?? "";
  return { userId: user.userId, name: name.length > 0 ? name.slice(0, 120) : "Colleague", role: user.userRole };
}

/**
 * The periodic access re-check: every connection in every live room is
 * checked against the user's CURRENT role and venue and the layout's current
 * owner, venue and deletion state, and revoked if no longer admitted. Two
 * queries per room. A database error rejects (the caller logs and retries
 * next beat) rather than revoking everyone on a blip.
 */
export async function revalidateLayoutLiveRooms(db: Database, hub: LayoutLiveHub): Promise<number> {
  let revoked = 0;
  for (const [configId, connections] of hub.rooms()) {
    const [config] = await db.select({ userId: configurations.userId, venueId: configurations.venueId })
      .from(configurations)
      .where(and(eq(configurations.id, configId), isNull(configurations.deletedAt)))
      .limit(1);
    const rows = await readCurrentSocketUsers(db, connections.map((connection) => connection.user.userId));
    for (const connection of connections) {
      // An unlinked Clerk account (offboarded) is revoked like a missing row.
      const user = currentAuthority(rows.get(connection.user.userId), { userId: connection.user.userId, clerkId: connection.clerkId });
      const admitted = config !== undefined && user !== null && canJoinLayoutLive(
        { userId: connection.user.userId, role: user.role, venueId: user.venueId, platformRole: user.platformRole },
        { ownerUserId: config.userId, venueId: config.venueId },
      );
      if (!admitted) {
        hub.revoke(connection);
        revoked += 1;
      }
    }
  }
  return revoked;
}

export async function registerLayoutSocket(
  server: FastifyInstance,
  db: Database,
  options: SocketSignInOptions = {},
): Promise<void> {
  // Live co-editing v1: presence and live ops ride this socket after auth.
  const hub = new LayoutLiveHub();
  const unsubscribeLayoutChanged = subscribe("layout.changed", {
    name: "layout-live-hub",
    handle: (payload) => {
      hub.announceCommit(payload.configId, payload.revision, payload.actorUserId);
    },
  });
  let revalidating = false;
  const heartbeat = setInterval(() => {
    hub.pingAll();
    hub.sweepStale();
    // Re-check every member against the database: a role change, a move to
    // another venue or a deleted layout ends live access within one beat.
    if (revalidating) return;
    revalidating = true;
    void revalidateLayoutLiveRooms(db, hub)
      .catch((err: unknown) => { server.log.warn({ err }, "layout-live access re-check failed; retried next beat"); })
      .finally(() => { revalidating = false; });
  }, LIVE_HEARTBEAT_INTERVAL_MS);
  heartbeat.unref();
  server.addHook("onClose", () => {
    clearInterval(heartbeat);
    unsubscribeLayoutChanged();
  });

  server.get("/ws/configurations/:configId", { websocket: true, exposeHeadRoute: false, ...options.limits?.opening }, async (socket, request) => {
    const address = request.ip;
    const parsedParams = z.object({ configId: z.uuid() }).safeParse(request.params);
    if (!parsedParams.success) {
      socket.send(JSON.stringify({ type: "error", code: "VALIDATION_ERROR", message: "Invalid configId" }));
      socket.close();
      return;
    }

    const configId = parsedParams.data.configId;
    let signedIn = false;
    let authenticationInFlight = false;
    let liveConnection: LayoutLiveConnection | null = null;
    let closed = false;

    function send(payload: Record<string, unknown>): void {
      if (socket.readyState === 1) socket.send(JSON.stringify(payload));
    }

    socket.on("message", (raw: Buffer | string) => {
      let data: unknown;
      try {
        data = JSON.parse(typeof raw === "string" ? raw : raw.toString("utf-8"));
      } catch {
        send({ type: "error", code: "INVALID_JSON", message: "Invalid JSON" });
        return;
      }

      if (!signedIn) {
        if (authenticationInFlight) {
          send({ type: "error", code: "AUTHENTICATION_IN_PROGRESS", message: "Authentication in progress" });
          return;
        }
        const parsedAuth = AuthMessage.safeParse(data);
        if (!parsedAuth.success) {
          send({ type: "error", code: "UNAUTHORIZED", message: "Authentication required" });
          socket.close();
          return;
        }

        const { token } = parsedAuth.data;
        authenticationInFlight = true;
        void (options.limits?.mayJudgeSignIn(address, token) ?? Promise.resolve(true)).then(async (mayJudge) => {
          const resolved = mayJudge ? await resolveWsUser(db, token) : null;
          authenticationInFlight = false;
          if (!mayJudge) {
            send(TOO_MANY_SIGN_INS);
            socket.close();
            return;
          }
          if (resolved === null) {
            send({ type: "error", code: "UNAUTHORIZED", message: "Invalid token" });
            socket.close();
            return;
          }
          signedIn = true;
          send({ type: "authenticated" });
          // Live co-editing: join the layout's room when this user may. A
          // refusal is silent: the socket stays open and hears nothing.
          void resolveLayoutLiveUser(db, configId, resolved).then((liveUser) => {
            if (liveUser === null || closed || socket.readyState !== 1) return;
            liveConnection = hub.join(configId, socket, liveUser, resolved.clerkId ?? null);
          }).catch((err: unknown) => {
            request.log.warn({ err, configId }, "layout-live join failed");
          });
        }).catch((err: unknown) => {
          authenticationInFlight = false;
          request.log.warn({ err }, "WebSocket authentication failed");
          send({ type: "error", code: "UNAUTHORIZED", message: "Invalid token" });
          socket.close();
        });
        return;
      }

      if (liveConnection !== null) hub.touch(liveConnection);
      const frameType = typeof data === "object" && data !== null ? (data as { readonly type?: unknown }).type : undefined;
      if (isLiveClientFrameType(frameType)) {
        // Without a live room (not admitted, or still joining) these are
        // dropped silently.
        if (liveConnection !== null) {
          const byteLength = typeof raw === "string" ? Buffer.byteLength(raw) : raw.length;
          try {
            hub.handleClientFrame(liveConnection, data, byteLength);
          } catch (err) {
            // Never let one frame take the socket (or the process) down.
            request.log.warn({ err, configId }, "layout-live frame dropped");
          }
        }
        return;
      }

      if (PingMessage.safeParse(data).success) {
        send({ type: "pong" });
        return;
      }
      send({ type: "error", code: "VALIDATION_ERROR", message: "Unknown message type" });
    });

    socket.on("close", () => {
      closed = true;
      cancelSignInDeadline();
      if (liveConnection !== null) {
        hub.leave(liveConnection);
        liveConnection = null;
      }
    });

    // A socket that has not begun to sign in by the deadline is closed: the
    // hub's ping and stale sweep reach only sockets that have joined a room.
    // Begun last, when the socket's handlers stand.
    const cancelSignInDeadline = startSignInDeadline(
      options,
      () => signedIn || authenticationInFlight || closed,
      () => {
        send({ type: "error", code: "UNAUTHORIZED", message: "Authentication required" });
        socket.close();
      },
    );
  });
}
