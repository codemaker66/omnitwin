import type { FastifyBaseLogger } from "fastify";
import { and, isNotNull, ne, notInArray, or } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { users } from "../db/schema.js";
import { inOwnScope } from "../observability/sentry.js";
import { CLIENT_SIDE_ROLES } from "../utils/query.js";
import { lastStir, refreshTeamVerdicts } from "./clerk-email.js";
import { readSigningKeys } from "./clerk-keys.js";
import { providerFailure, withinLimit } from "./sign-in-provider.js";

// ---------------------------------------------------------------------------
// Keeps what the sign-in check needs from the provider ready, so that nobody
// on the team waits for it: its signing keys and the team's verified email
// addresses, asked for together at the start and then every half minute.
//
// The team is whoever holds a venue role or a platform role on a linked
// account. The database is asked who that is at the start, and after that only
// within a minute of somebody's request or of a notice from the provider: a
// query on a timer would keep the live database awake all day
// (docs/engineering/neon.md); like this it falls asleep up to a minute later
// than it would have. One such reading always comes after what the request or
// the notice did, so whoever was taken off the team by it is no longer asked
// for a minute later. A day after the last request nobody is: the next person
// waits for their own answer once, and the team is read again.
//
// Nothing is written anywhere. What is held lives in this process's memory: a
// verdict, and the id of whoever a notice or a refusal was about, for five
// minutes (clerk-email.ts; the next look deletes them), and here the ids of the
// team until a day after the last request.
// ---------------------------------------------------------------------------

export const LOOK_EVERY_MS = 30_000;
/** For how long after a request or a notice the team is read again at each look:
 *  twice the time between looks, so that one comes half a minute later or more,
 *  when what was asked for is done. */
const TEAM_READ_FOR_MS = 2 * LOOK_EVERY_MS;
const TEAM_KEPT_FOR_MS = 24 * 60 * 60 * 1000;
const DATABASE_LIMIT_MS = 5_000;
/** Past this many, whoever is not among them is asked for as they come. */
export const TEAM_LIMIT = 500;

/** Our own ids of the people on the team, by the provider's. */
type Team = ReadonlyMap<string, string>;

async function readTeam(db: Pick<Database, "select">): Promise<Team> {
  const rows = await db.select({ id: users.id, clerkId: users.clerkId }).from(users)
    .where(and(
      isNotNull(users.clerkId),
      or(notInArray(users.role, [...CLIENT_SIDE_ROLES]), ne(users.platformRole, "none")),
    ))
    .orderBy(users.id)
    .limit(TEAM_LIMIT);
  const named = new Map<string, string>();
  for (const row of rows) if (row.clerkId !== null) named.set(row.clerkId, row.id);
  return named;
}

export interface SignInReadyOptions {
  readonly db: Pick<Database, "select">;
  readonly secretKey: string;
  /** The key given in the settings (CLERK_JWT_KEY): with one, the provider's are not needed. */
  readonly jwtKey?: string | undefined;
  readonly log: Pick<FastifyBaseLogger, "info" | "warn">;
}

let stopRunning: (() => void) | null = null;
/** The team as it was last read; nobody before that, and a day after the last request. */
let team: Team = new Map();

/** Our own id of somebody on the team, or undefined for anybody else. Asks nobody. */
export function teamUserId(clerkId: string): string | undefined {
  return team.get(clerkId);
}

/** Starts it, in place of one that still runs, and returns what stops it. */
export function startSignInReady(options: SignInReadyOptions): () => void {
  stopRunning?.();
  const startedAt = Date.now();
  let failing = false;
  let stopped = false;

  const lookAtTeam = async (): Promise<void> => {
    const quietFor = Date.now() - Math.max(startedAt, lastStir());
    if (quietFor >= TEAM_KEPT_FOR_MS) team = new Map();
    try {
      if (quietFor < TEAM_READ_FOR_MS) team = await withinLimit(DATABASE_LIMIT_MS, () => readTeam(options.db));
    } finally {
      // Also when the database did not answer: the list is then as it was.
      await refreshTeamVerdicts([...team.keys()]);
    }
  };

  // Over when the next begins: the database is given up after five seconds, and
  // the provider, asked for everybody side by side, after 25 (PROVIDER_LIMIT_MS).
  const look = async (): Promise<void> => {
    const [keys, people] = await Promise.allSettled([
      options.jwtKey === undefined ? readSigningKeys(options.secretKey) : undefined,
      lookAtTeam(),
    ]);
    if (stopped) return;
    const failed = keys.status === "rejected" || people.status === "rejected";
    if (failed && !failing) {
      options.log.warn({
        event: "sign_in_ready.failing",
        keys: keys.status === "rejected" ? providerFailure(keys.reason) : "ok",
        team: people.status === "rejected" ? providerFailure(people.reason) : "ok",
      }, "What the sign-in check needs could not be read ahead; asked for again every half minute, and by whoever comes");
    } else if (!failed && failing) {
      options.log.info({ event: "sign_in_ready.well" }, "What the sign-in check needs is read ahead again");
    }
    failing = failed;
  };

  // Each in a scope of its own, the first one too: the trail of a request's
  // error report would otherwise be full of these questions.
  void inOwnScope(look);
  const timer = setInterval(() => { void inOwnScope(look); }, LOOK_EVERY_MS);
  timer.unref();
  const stop = (): void => {
    stopped = true;
    clearInterval(timer);
    if (stopRunning !== stop) return;
    stopRunning = null;
    team = new Map();
  };
  stopRunning = stop;
  return stop;
}
