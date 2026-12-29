import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";

// ---------------------------------------------------------------------------
// Two writers of one plan, one of them stopped between two of its statements,
// and a writer whose connection is lost at one of them (tests only).
//
// A race run by chance shows what happened that once. Here the first writer
// is stopped before a named statement, the second runs until it has finished
// or waits for the first, and the first goes on: a suite repeats that for
// every statement there is, and so holds every way the two can fall together.
// ---------------------------------------------------------------------------

/** One statement of a writer: by its number, counted from its first, or the first whose text answers. */
export type StatementRef = number | ((text: string) => boolean);

/** What happens to one statement of a writer. */
export interface AtStatement {
  readonly at: StatementRef;
  /** Before it is sent. Given its text and the process of the server it goes to. */
  readonly before?: (text: string, serverProcess: number) => Promise<void>;
  /** It is sent and done, and its answer never comes back. */
  readonly answerLost?: true;
}

export interface WatchedDatabase {
  readonly db: Database;
  readonly name: string;
  /** Every statement since the last `follow`, as its text: never its values. */
  readonly statements: readonly string[];
  /** Counts from nothing again, and does this at the statement named; null does nothing at any. */
  readonly follow: (what: AtStatement | null) => void;
  /** Once nothing of what went before runs any more: a send goes on reading for its emails after its answer, and on a slow machine that would be counted with the next. */
  readonly quiet: () => Promise<void>;
  readonly close: () => Promise<void>;
}

/** The server's process a connection talks to. The library keeps it on the client and leaves it out of its types. */
function serverProcessOf(client: PoolClient): number {
  const held: unknown = Reflect.get(client, "processID");
  if (typeof held !== "number") throw new Error("The connection does not say which process serves it");
  return held;
}

/** The disposable database on connections of its own, whose statements a suite can count, hold back and lose. */
export function watchedDatabase(target: string, name: string): WatchedDatabase {
  const pool = new Pool({ connectionString: target, application_name: name, max: 4 });
  const statements: string[] = [];
  let what: AtStatement | null = null;
  // A connection a case has ended says so on the client that held it, and on the pool when nobody did.
  pool.on("error", () => undefined);
  pool.on("connect", (client: PoolClient) => {
    client.on("error", () => undefined);
    const send = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
    client.query = ((...args: unknown[]) => {
      const [first] = args;
      const text = typeof first === "string" ? first : (first as { readonly text: string }).text;
      statements.push(text);
      const now = what;
      if (now === null || !(typeof now.at === "number" ? statements.length === now.at : now.at(text))) return send(...args);
      what = null;
      // The pool asks for a single statement with a callback, and a transaction waits for a promise.
      const last = args.at(-1);
      const done = typeof last === "function" ? last as (error?: unknown, answer?: unknown) => void : null;
      const answered = (async () => {
        await now.before?.(text, serverProcessOf(client));
        const answer = await send(...(done === null ? args : args.slice(0, -1)));
        if (now.answerLost === true) throw new Error("the connection was lost before the answer came");
        return answer;
      })();
      if (done === null) return answered;
      answered.then((answer) => { done(undefined, answer); }, (error: unknown) => { done(error); });
      return undefined;
    }) as typeof client.query;
  });
  return {
    db: drizzle(pool, { schema }) as never, name, statements,
    follow: (next) => {
      statements.length = 0;
      what = next;
    },
    quiet: async () => {
      const until = performance.now() + PATIENCE_MS;
      // Between two of its statements a writer holds no connection either, so one look is not enough.
      for (let still = 0; still < 4; still = pool.idleCount === pool.totalCount && pool.waitingCount === 0 ? still + 1 : 0) {
        if (performance.now() > until) throw new Error("Something of what went before still runs");
        await pause(15);
      }
    },
    close: () => pool.end(),
  };
}

/** The longest a stopped writer waits for the other to finish or to wait: far beyond what either takes. */
const PATIENCE_MS = 15_000;
const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

export interface Raced<First, Second> {
  /** Whether the first writer came to that statement at all: once it does not, every place it can be stopped at has been tried. */
  readonly reached: boolean;
  readonly first: First;
  /** Null when the first was never stopped, and the second not started. */
  readonly second: Second | null;
  /** Whether the second had to wait for the first. */
  readonly waited: boolean;
}

/**
 * Runs `first`, whose statements go through `stopped`, and holds back its statement `at`; then runs `second`, through
 * `other`, until it has finished or waits on a lock; then lets the first go on, and waits for both.
 */
export async function race<First, Second>(
  watcher: Pool, stopped: WatchedDatabase, other: WatchedDatabase, at: StatementRef, first: () => Promise<First>, second: () => Promise<Second>,
): Promise<Raced<First, Second>> {
  let arrive: (reached: true) => void = () => undefined;
  let goOn: () => void = () => undefined;
  const arrived = new Promise<true>((resolve) => { arrive = resolve; });
  const released = new Promise<void>((resolve) => { goOn = resolve; });
  other.follow(null);
  stopped.follow({ at, before: () => {
    arrive(true);
    return released;
  } });
  try {
    const one = first();
    if (!await Promise.race([arrived, one.then(() => false, () => false)])) return { reached: false, first: await one, second: null, waited: false };
    let settled = false;
    const two = second().finally(() => { settled = true; });
    two.catch(() => undefined);
    let waited = false;
    const until = performance.now() + PATIENCE_MS;
    while (!settled && !waited) {
      if (performance.now() > until) throw new Error("The second writer neither finished nor waited for the first");
      const { rows } = await watcher.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1 AND cardinality(pg_blocking_pids(pid)) > 0", [other.name],
      );
      waited = (rows[0]?.n ?? 0) > 0;
      if (!waited) await pause(2);
    }
    goOn();
    const [a, b] = await Promise.all([one, two]);
    return { reached: true, first: a, second: b, waited };
  } finally {
    goOn();
    stopped.follow(null);
  }
}
