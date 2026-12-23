import { randomUUID } from "node:crypto";
import { JobStateSchema, type JobState } from "@omnitwin/types";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { adminJobsRoutes } from "../routes/admin-jobs.js";
import { recordingJobAlerts } from "../services/jobs/alerts.js";
import { buildJobRegistry } from "../services/jobs/kinds.js";
import { buildJobKinds } from "../services/jobs/runtime.js";

// T-702, Stuck work: what a refused Try again or Close says, held against each
// state it can arrive in. The page shows these words as they are, so each must
// be true there for both actions, and for a person's own earlier press whose
// answer they never saw. The database is a stand-in that gives each statement
// its answer in turn, which reaches moments no real one can be made to hold: a
// job that goes from queued to dead between a press and the read after it.
// `admin-jobs-postgres.test.ts` proves the same routes on a real database.
process.env["NODE_ENV"] = "test";

type Answer = readonly Record<string, unknown>[] | Error;

/** A database whose transactions answer their statements from `answers`, in order, after the one that sets their limits. */
function databaseThatAnswers(answers: readonly Answer[]) {
  const transaction = async (work: (tx: unknown) => Promise<unknown>): Promise<unknown> => {
    const left: Answer[] = [[], ...answers];
    return work({
      execute: (): Promise<{ readonly rows: Answer }> => {
        const next = left.shift();
        if (next === undefined) return Promise.reject(new Error("The route asked for more than this case answers"));
        return next instanceof Error ? Promise.reject(next) : Promise.resolve({ rows: next });
      },
    });
  };
  return { transaction };
}

/** A statement the server refused or ended, as the driver gives it: wrapped, with the server's code in its cause. */
function serverRefusal(code: string): Error {
  return new Error("Failed query", { cause: Object.assign(new Error("the server said no"), { code, severity: "ERROR" }) });
}

const platformAdmin = JSON.stringify({
  id: randomUUID(), email: "admin@example.org", role: "admin", platformRole: "admin", venueId: null,
});

const PRESSES = [
  { name: "Try again", path: "retry", body: undefined },
  { name: "Close", path: "close", body: { note: "Sent by hand" } },
] as const;

// Fastify loads its test client at the first request any server is given. On a busy disk that has taken 23 seconds,
// which is not the first case's to answer for.
beforeAll(async () => { await Fastify({ logger: false }).inject({ method: "GET", url: "/" }); }, 60_000);

describe("Stuck work: each refusal is true in every state it can arrive in", () => {
  let server: FastifyInstance | null = null;

  async function press(path: string, body: Record<string, unknown> | undefined, answers: readonly Answer[]) {
    server = Fastify({ logger: false });
    await server.register(adminJobsRoutes, {
      db: databaseThatAnswers(answers) as never,
      registry: buildJobRegistry([...buildJobKinds(recordingJobAlerts()).kinds]),
      prefix: "/admin/jobs",
    });
    return server.inject({
      method: "POST",
      url: `/admin/jobs/${randomUUID()}/${path}`,
      headers: { authorization: `Bearer ${platformAdmin}` },
      ...(body === undefined ? {} : { payload: body }),
    });
  }

  afterEach(async () => {
    await server?.close();
    server = null;
  });

  const BECAME: Record<JobState, string> = {
    queued: "This job is already back on the list.",
    running: "This job is already back on the list.",
    done: "This job has already run.",
    // The person may have closed it themselves, by a press whose answer never came: the words name nobody.
    abandoned: "This job has already been closed.",
    // It was back on the list at the press and dead again at the read after it.
    dead: "This job was tried again and gave up again.",
  };

  it.each(JobStateSchema.options.flatMap((state) => PRESSES.map((action) => ({ state, ...action }))))(
    "$name, refused because the press found the job not stuck, and the read after it finds it $state",
    async ({ state, path, body }) => {
      // The press changes no row; the read after it says what became of the job.
      const response = await press(path, body, [[], [{ state, readable: true }]]);
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({ error: BECAME[state], code: "JOB_NOT_STUCK" });
    },
  );

  it.each(PRESSES.flatMap((action) => [
    // The server refused a wait for a row something else holds.
    { ...action, code: "55P03" },
    // The server ended a statement that ran past the limit: nothing need hold the job.
    { ...action, code: "57014" },
  ]))("$name, refused as busy ($code), says it was not done in time, blames nobody and names no button", async ({ path, body, code }) => {
    const response = await press(path, body, [serverRefusal(code)]);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: "The server could not finish this in time, so nothing was changed. If the job is still listed in a moment, do it again.",
      code: "JOB_BUSY",
    });
    // "Try again" is a button of the same row, and it runs the job: never what a refused Close is told to do.
    expect(response.body).not.toMatch(/try again/iu);
  });
});
