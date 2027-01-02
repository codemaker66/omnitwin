import { afterEach, describe, expect, it, vi } from "vitest";
import type { EventStream, SandboxApi, SessionEvent } from "../sandbox/api.js";
import { reviewRun } from "../sandbox/review.js";
import { RunStoppedError } from "../sandbox/session.js";
import { FakeApi } from "./fake-api.js";
import { configIn, idle, ledgerLines, modelEnd, runJob, running, tempFolders } from "./session-fakes.js";

// An answer that never comes: a run still stops at its limit, and is booked.

vi.mock("../sandbox/review.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../sandbox/review.js")>();
  return { ...actual, reviewRun: vi.fn(actual.reviewRun) };
});
const realReview = await vi.importActual<typeof import("../sandbox/review.js")>("../sandbox/review.js");

const folders = tempFolders("credit-runner-stalls-");
afterEach(folders.removeAll);

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

/** A history that gives one event and then nothing more, ever. */
function stalledHistory(): AsyncIterable<SessionEvent> {
  return (async function* () {
    yield running("e1");
    await never();
  })();
}

/** A run with a limit of a tenth of a second or so, and calls that are given up after 80 ms. */
const SHORT = { timeoutMinutes: 0.002, graceMs: 60, callTimeoutMs: 80 } as const;

/** What the run came to, or "still waiting" after `ms`: a run that waits for ever fails the test at once, not at its timeout. */
async function within<T>(ms: number, run: Promise<T>): Promise<T | Error | "still waiting"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<"still waiting">((resolve) => {
    timer = setTimeout(() => {
      resolve("still waiting");
    }, ms);
  });
  try {
    return await Promise.race([run.catch((error: unknown) => (error instanceof Error ? error : new Error(String(error)))), waited]);
  } finally {
    clearTimeout(timer);
  }
}

describe("a run whose calls to the platform stall", () => {
  const finishing = (): FakeApi => {
    const api = new FakeApi([{ history: [running("e1")], stream: [running("e1")], hang: true }]);
    api.failOutputs = true;
    return api;
  };
  const stalls: readonly (readonly [string, (api: FakeApi) => void, { readonly costUsd: number; readonly known: boolean }])[] = [
    ["opening the event stream", (api) => { api.openStream = () => never<EventStream>(); }, { costUsd: 2.87, known: true }],
    ["the history", (api) => { api.listEvents = stalledHistory; }, { costUsd: 2.87, known: true }],
    ["the status", (api) => { api.retrieveSession = () => never(); }, { costUsd: 4.5, known: false }],
    [
      "the interrupt",
      (api) => {
        api.statuses = ["running", "idle"];
        api.sendEvents = () => never();
      },
      { costUsd: 2.87, known: true },
    ],
    [
      "the interrupt, every status and the archive",
      (api) => {
        api.sendEvents = () => never();
        api.retrieveSession = () => never();
        api.archiveSession = () => never();
      },
      { costUsd: 4.5, known: false },
    ],
  ];
  for (const [what, stall, booked] of stalls) {
    it(`ends and is booked once when ${what} never answers`, async () => {
      const api = finishing();
      stall(api);
      const config = await configIn(await folders.make());
      const ended = await within(20_000, runJob(api, config, SHORT));
      expect(ended).toBeInstanceOf(Error);
      const lines = await ledgerLines(config.ledgerFile);
      expect(lines).toEqual([expect.objectContaining({ batchId: "sesn_1", costUsd: booked.costUsd })]);
      expect(lines[0]?.costKnown).toBe(booked.known ? undefined : false);
    }, 60_000);
  }

  it("does not take a stream that is only quiet for one that stalls: it is followed past the limit for one call", async () => {
    const api = new FakeApi([]);
    api.failOutputs = true;
    api.openStream = () =>
      Promise.resolve({
        events: (async function* () {
          yield running("e1");
          await new Promise((resolve) => setTimeout(resolve, 300));
          yield modelEnd("e2");
          yield idle("e3");
        })(),
        close: () => undefined,
      });
    const config = await configIn(await folders.make());
    expect(await within(20_000, runJob(api, config, { callTimeoutMs: 80 }))).toMatchObject({ message: "files API down" });
    expect(api.sendAttempts).toEqual([]);
    expect(await ledgerLines(config.ledgerFile)).toEqual([expect.objectContaining({ requests: 1, costUsd: 2.87 })]);
  });
});

describe("the time limit", () => {
  it("counts from the moment the create is sent, also when its answer is lost and the session is found later", async () => {
    const api = new FakeApi([{ history: [running("e1")], stream: [running("e1")], hang: true }]);
    api.failOutputs = true;
    const create = api.createSession;
    const times = { sent: 0, found: 0, interrupted: 0 };
    // The session starts; the answer is lost after two seconds, and the first three looks for it miss.
    api.createdAnyway = true;
    api.createError = new Error("connection reset");
    api.listFailures = 0;
    api.createSession = async (params) => {
      times.sent = performance.now();
      const answer = create(params);
      answer.catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return answer;
    };
    const list = api.listSessions;
    let looks = 0;
    api.listSessions = (since) => {
      looks += 1;
      // The first look is the check before the run; then the lookups.
      if (looks > 1 && looks < 5) return list("9999");
      if (looks === 5) times.found = performance.now();
      return list(since);
    };
    const send = api.sendEvents;
    api.sendEvents = (id, events) => {
      if (times.interrupted === 0) times.interrupted = performance.now();
      return send(id, events);
    };
    // A limit of 3 s: the waits between the looks (5, 15 and 30 s) take a fiftieth of their time here, a second in all.
    const config = await configIn(await folders.make());
    await within(30_000, runJob(api, config, { timeoutMinutes: 0.05, graceMs: 50, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms / 50)) }));
    expect(times.found - times.sent).toBeGreaterThan(2900);
    // Due already, or a moment from it: the whole three seconds again would be a limit of six.
    expect(times.interrupted - times.found).toBeLessThan(1500);
    expect(times.interrupted - times.sent).toBeGreaterThan(2900);
  }, 60_000);
});

describe("a stop pressed while the review runs", () => {
  it("ends the run as a stop does, with its record kept and its one line booked", async () => {
    vi.mocked(reviewRun).mockImplementationOnce(async (...args) => {
      process.emit("SIGINT");
      return realReview.reviewRun(...args);
    });
    // No format-patch text, so the review has nothing to fetch a base for.
    const api: SandboxApi = new FakeApi([{ history: [], stream: [running("e1"), idle("e2")] }], { "0001-x.patch": "not a patch\n", "diff.patch": "+x\n" });
    const config = await configIn(await folders.make());
    const ended = await within(20_000, runJob(api, config, { stopOnSignals: { exit: () => undefined, print: () => undefined } }));
    expect(ended).toBeInstanceOf(RunStoppedError);
    if (!(ended instanceof Error)) throw new Error("the run did not fail");
    expect(ended.message).toMatch(/^stopped by SIGINT during its review: session sesn_1 is booked, and its record is complete in .*review\.md$/u);
    const { readFile } = await import("node:fs/promises");
    expect(await readFile(ended.message.replace(/^.* complete in /u, ""), "utf8")).toContain("# REJECTED");
    expect(await ledgerLines(config.ledgerFile)).toHaveLength(1);
  });
});
