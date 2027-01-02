import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionListing } from "../sandbox/api.js";
import { main } from "../sandbox/cli.js";
import { appendCreditLine, appendCreditLineSync } from "../sandbox/credit-ledger.js";
import { bookSession, type LauncherConfig, unbookedSessions } from "../sandbox/launcher.js";
import { RunStoppedError } from "../sandbox/session.js";
import { FakeApi } from "./fake-api.js";
import { configIn, idle, ledgerLine, ledgerLines, modelEnd, runJob, running, specText, tempFolders } from "./session-fakes.js";

// What the launcher says and writes about money: every session is found,
// charged once, and at no less than the platform was seen to report.

// Every ledger write goes through this spy, so a test can look at the moment of the write.
vi.mock("../sandbox/credit-ledger.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../sandbox/credit-ledger.js")>();
  return { ...actual, appendCreditLine: vi.fn(actual.appendCreditLine), appendCreditLineSync: vi.fn(actual.appendCreditLineSync) };
});
const realLedger = await vi.importActual<typeof import("../sandbox/credit-ledger.js")>("../sandbox/credit-ledger.js");

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const folders = tempFolders("credit-runner-books-");
const children: ChildProcess[] = [];
afterEach(async () => {
  for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  await folders.removeAll();
});

/** A session in the platform's list, made by this lane unless `extra` says otherwise. */
function listed(id: string, extra: Partial<SessionListing> & { readonly createdAt?: string } = {}): SessionListing & { readonly createdAt?: string } {
  return { id, status: "idle", metadata: { lane: "sandbox", job: "trial-1", task: "x", run: `run-${id}` }, ...extra };
}

/** Runs the CLI and returns what it printed. */
async function cli(args: readonly string[], api: FakeApi): Promise<{ readonly code: number; readonly said: string }> {
  const written: string[] = [];
  const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  });
  try {
    const code = await main(args, { api });
    return { code, said: written.join("") };
  } finally {
    spy.mockRestore();
  }
}

/** The CLI's own config file for `config`, in a folder whose name holds a space. */
async function configFile(root: string, fields: LauncherConfig): Promise<string> {
  const folder = path.join(root, "my configs");
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, "second pot.json");
  await writeFile(file, JSON.stringify({ keyDir: path.join(root, "keys"), keyFile: "pot-1.key", ...fields }));
  return file;
}

describe("the sessions of a ledger that was lost or emptied", () => {
  const NOW = new Date("2026-12-12T10:00:00.000Z");
  const second = listed("sesn_b", { createdAt: "2026-12-02T10:00:00.000Z" });
  const third = listed("sesn_c", { createdAt: "2026-12-03T10:00:00.000Z" });

  it("are all still named, and still refuse a run, while they are booked one by one", async () => {
    const config = await configIn(await folders.make());
    const api = new FakeApi([]);
    api.earlierSessions = [second, third];
    expect((await unbookedSessions(api, config.ledgerFile, "sandbox", NOW)).sessions.map(({ id }) => id)).toEqual(["sesn_b", "sesn_c"]);

    await bookSession({ api, ledgerFile: config.ledgerFile, lane: "sandbox", sessionId: "sesn_b", now: () => NOW });
    // The line is dated today; the other session is nine days old.
    expect((await unbookedSessions(api, config.ledgerFile, "sandbox", NOW)).sessions.map(({ id }) => id)).toEqual(["sesn_c"]);
    expect(await runJob(api, config, { now: () => NOW })).toMatchObject({ kind: "skipped", reason: expect.stringContaining("session sesn_c (idle)") });
    expect(api.sessions).toHaveLength(0);

    await bookSession({ api, ledgerFile: config.ledgerFile, lane: "sandbox", sessionId: "sesn_c", now: () => NOW });
    expect((await unbookedSessions(api, config.ledgerFile, "sandbox", NOW)).sessions).toEqual([]);
    expect(await ledgerLines(config.ledgerFile)).toEqual([expect.objectContaining({ batchId: "sesn_b", recovered: true }), expect.objectContaining({ batchId: "sesn_c", recovered: true })]);
  });

  it("are found when the ledger's first line was written by the older collect --book, which did not mark it", async () => {
    // As that version wrote it: no request counted, the session's tokens, and the day it was booked.
    const old = ledgerLine({ ts: NOW.toISOString(), requests: 0, inputTokens: 3310, outputTokens: 55, costUsd: 2.87, batchId: "sesn_b", runId: "run-sesn_b" });
    const config = await configIn(await folders.make(), old);
    const api = new FakeApi([]);
    api.earlierSessions = [second, third];
    expect((await unbookedSessions(api, config.ledgerFile, "sandbox", NOW)).sessions.map(({ id }) => id)).toEqual(["sesn_c"]);
  });

  it("do not widen the look at a ledger that began with a run's own line: a day before that line, as before", async () => {
    const own = ledgerLine({ ts: "2026-12-10T09:00:00.000Z", batchId: "sesn_own" });
    const atOnce = ledgerLine({ ts: "2026-12-10T09:00:00.000Z", requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 4.5, costKnown: false, batchId: "sesn_own" });
    for (const first of [own, atOnce]) {
      const config = await configIn(await folders.make(), `${first}${ledgerLine({ ts: "2026-12-11T09:00:00.000Z", batchId: "sesn_b", requests: 0, recovered: true })}`);
      const api = new FakeApi([]);
      expect((await unbookedSessions(api, config.ledgerFile, "sandbox", NOW)).since, first).toBe("2026-12-09T09:00:00.000Z");
    }
  });
});

describe("a lane renamed in the config", () => {
  it("still has its old sessions checked: run refuses and status warns, each with the command that books them under the old name", async () => {
    const root = await folders.make();
    const books = await configIn(root);
    const config = { ...books, configFile: await configFile(root, books) };
    // One run under the old name; its outputs cannot be listed, so it ends there, booked.
    const first = new FakeApi([{ history: [], stream: [running("e1"), idle("e2")] }]);
    first.failOutputs = true;
    await expect(runJob(first, config)).rejects.toThrow("files API down");
    expect(await ledgerLines(config.ledgerFile)).toEqual([expect.objectContaining({ batchId: "sesn_1", lane: "sandbox" })]);

    const renamed = { ...config, lane: "cloud" };
    const api = new FakeApi([]);
    api.earlierSessions = [
      listed("sesn_lost"),
      listed("sesn_night", { metadata: { lane: "shift", job: "night", task: "y", run: "run-night" } }),
    ];
    const refused = await runJob(api, renamed);
    expect(refused).toMatchObject({ kind: "skipped", reason: expect.stringContaining("session sesn_lost (idle) was made by lane 'sandbox', this launcher's earlier name") });
    expect(refused).toMatchObject({ reason: expect.stringContaining("collect sesn_lost --book --lane sandbox") });
    // Another lane's sessions are its own to book.
    expect(refused).toMatchObject({ reason: expect.not.stringContaining("sesn_night") });
    expect(api.sessions).toHaveLength(0);

    // Another config in the same work folder, with a lane of its own, is not held up: that session is not its to book.
    await expect(runJob(api, { ...books, lane: "other", configFile: path.join(root, "other.json") }, { signal: AbortSignal.abort("SIGTERM") })).rejects.toThrow("before a session was created");

    const file = await configFile(root, { ...books, lane: "cloud" });
    expect((await cli(["status", "--config", file], api)).said).toContain("Warning: session sesn_lost (idle) was made by lane 'sandbox', this launcher's earlier name");
    await expect(cli(["collect", "sesn_lost", "--book", "--config", file], api)).rejects.toThrow("if the lane was renamed, add --lane with its old name");
    expect((await cli(["collect", "sesn_lost", "--book", "--lane", "sandbox", "--config", file], api)).said).toBe("booked session sesn_lost at $2.87 (the platform's figure: it has stopped)\n");
    expect((await ledgerLines(config.ledgerFile)).at(-1)).toMatchObject({ batchId: "sesn_lost", lane: "sandbox", costUsd: 2.87 });
    // Nothing is left to book, so the next start goes on to its spend check.
    await expect(runJob(api, renamed, { signal: AbortSignal.abort("SIGTERM") })).rejects.toThrow("before a session was created");
  });
});

describe("a cost the platform was seen to report", () => {
  /** A session whose stream says it finished; the platform then answers each status read as `answers` says, in turn (null: the read fails). */
  function answering(answers: readonly ({ readonly status: string; readonly cents: string | null } | null)[]): FakeApi {
    const api = new FakeApi([{ history: [], stream: [running("e1"), modelEnd("e2"), idle("e3")] }]);
    api.failOutputs = true;
    const read = api.retrieveSession;
    let reads = 0;
    api.retrieveSession = (id) => {
      const answer = answers[Math.min(reads, answers.length - 1)] ?? null;
      reads += 1;
      if (answer === null) return Promise.reject(new Error("status unavailable"));
      api.statuses = [answer.status];
      api.listCostCents = answer.cents;
      return read(id);
    };
    return api;
  }

  it("is never undercut by a later booking at the whole budget: the highest figure read while stopping the session counts", async () => {
    const seen = { status: "running", cents: "512" };
    for (const [label, answers] of [
      ["the final read and the one after it fail", [seen, { status: "idle", cents: "498" }, null, null]],
      ["the final read holds no price", [seen, { status: "idle", cents: null }]],
    ] as const) {
      const config = await configIn(await folders.make());
      await expect(runJob(answering(answers), config), label).rejects.toThrow();
      expect(await ledgerLines(config.ledgerFile), label).toEqual([expect.objectContaining({ batchId: "sesn_1", costUsd: 5.12, costKnown: false })]);
    }
  });

  it("gives way to the platform's final figure, once the session has stopped", async () => {
    const config = await configIn(await folders.make());
    await expect(runJob(answering([{ status: "running", cents: "512" }, { status: "idle", cents: "287" }]), config)).rejects.toThrow("files API down");
    const [line] = await ledgerLines(config.ledgerFile);
    expect(line).toMatchObject({ costUsd: 2.87 });
    expect(line).not.toHaveProperty("costKnown");
  });

  it("is booked at the budget the platform holds, and the review and the console say the same, when it reports no cost", async () => {
    const root = await folders.make();
    const config = await configIn(root);
    // No format-patch text, so the review has nothing to fetch a base for.
    const api = new FakeApi([{ history: [running("e1"), idle("e2")], stream: [] }], { "0001-x.patch": "not a patch\n", "diff.patch": "+x\n" });
    api.earlierSessions = [listed("sesn_big", { metadata: { lane: "sandbox", job: "trial-1", task: "robots-wildcards", run: "run-big" } })];
    api.sessionBudget = { type: "limit", max_list_cost: { amount: "1250", currency: "USD" } };
    api.listCostCents = null;
    const spec = path.join(root, "spec.md");
    await writeFile(spec, specText({ budget_usd: "5" }));
    const runDir = path.join(root, "rebuilt");
    const file = await configFile(root, config);
    const { code, said } = await cli(["collect", "sesn_big", spec, "--run-dir", runDir, "--base", "b".repeat(40), "--book", "--config", file], api);
    expect(code).toBe(2);
    expect(await ledgerLines(config.ledgerFile)).toEqual([expect.objectContaining({ batchId: "sesn_big", costUsd: 12.5, costKnown: false })]);
    expect(JSON.parse(await readFile(path.join(runDir, "result.json"), "utf8"))).toMatchObject({ costUsd: 12.5, costKnown: false });
    expect(await readFile(path.join(runDir, "review.md"), "utf8")).toContain("- Cost: $12.50 (unknown");
    expect(said).toContain("rejected: $12.50 (unknown");
  });
});

describe("a booking while another window books", () => {
  /**
   * Another launcher part way through booking `line`: it holds the ledger's
   * lock, says so, and writes its line and lets go 700 ms later.
   */
  async function otherWindow(ledgerFile: string, line: string): Promise<void> {
    const script = [
      'const fs = require("node:fs");',
      "const [ledger, line] = process.argv.slice(1);",
      'fs.writeFileSync(`${ledger}.lock`, "another window", { flag: "wx" });',
      'process.stdout.write("holding\\n");',
      "setTimeout(() => { fs.appendFileSync(ledger, line); fs.unlinkSync(`${ledger}.lock`); }, 700);",
    ].join("\n");
    const child = spawn(process.execPath, ["-e", script, ledgerFile, line], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
    children.push(child);
    await new Promise<void>((resolve, reject) => {
      child.stdout.once("data", () => {
        resolve();
      });
      child.once("error", reject);
    });
  }

  it("waits for it and adds no second line, for collect --book and for the run's own booking", async () => {
    const root = await folders.make();
    const config = await configIn(root);
    const api = new FakeApi([]);
    api.earlierSessions = [listed("sesn_1")];
    await otherWindow(config.ledgerFile, ledgerLine({ batchId: "sesn_1" }));
    expect(await bookSession({ api, ledgerFile: config.ledgerFile, lane: "sandbox", sessionId: "sesn_1" })).toMatchObject({ added: false });
    expect(await ledgerLines(config.ledgerFile)).toHaveLength(1);

    const own = await configIn(await folders.make());
    const followed = new FakeApi([{ history: [], stream: [running("e1"), idle("e2")] }]);
    followed.failOutputs = true;
    const read = followed.retrieveSession;
    let reads = 0;
    followed.retrieveSession = async (id) => {
      reads += 1;
      // The final read: the launcher books on what it says.
      if (reads === 2) await otherWindow(own.ledgerFile, ledgerLine({ batchId: "sesn_1" }));
      return read(id);
    };
    await expect(runJob(followed, own)).rejects.toThrow("files API down");
    expect(await ledgerLines(own.ledgerFile)).toHaveLength(1);
  });

  it("holds the ledger's lock itself from its look at the ledger to its line, in all three places that book, and lets go", async () => {
    const held: boolean[] = [];
    vi.mocked(appendCreditLine).mockImplementation(async (file, line) => {
      held.push(existsSync(`${file}.lock`));
      await realLedger.appendCreditLine(file, line);
    });
    vi.mocked(appendCreditLineSync).mockImplementation((file, line) => {
      held.push(existsSync(`${file}.lock`));
      realLedger.appendCreditLineSync(file, line);
    });
    try {
      const config = await configIn(await folders.make());
      const api = new FakeApi([]);
      api.earlierSessions = [listed("sesn_0")];
      await bookSession({ api, ledgerFile: config.ledgerFile, lane: "sandbox", sessionId: "sesn_0" });
      const ran = new FakeApi([{ history: [], stream: [running("e1"), idle("e2")] }]);
      ran.failOutputs = true;
      await expect(runJob(ran, config)).rejects.toThrow("files API down");
      // A closed window books at once, from the signal's handler.
      const closed = await configIn(await folders.make());
      const following = new FakeApi([{ history: [running("e1")], stream: [running("e1")], hang: true }]);
      let ended: () => void = () => undefined;
      const exit = new Promise<void>((resolve) => {
        ended = resolve;
      });
      const run = runJob(following, closed, { stopOnSignals: { exit: () => { ended(); }, print: () => undefined } }).catch((error: unknown) => error);
      while (following.opened === 0) await new Promise((resolve) => setTimeout(resolve, 5));
      process.emit("SIGHUP");
      await exit;
      expect(await run).toBeInstanceOf(RunStoppedError);
      expect(held).toEqual([true, true, true]);
      expect(await ledgerLines(config.ledgerFile)).toHaveLength(2);
      expect(await ledgerLines(closed.ledgerFile)).toHaveLength(1);
      for (const folder of [config.ledgerFile, closed.ledgerFile].map((file) => path.dirname(file))) expect((await readdir(folder)).filter((name) => name.includes(".lock"))).toEqual([]);
    } finally {
      vi.mocked(appendCreditLine).mockImplementation(realLedger.appendCreditLine);
      vi.mocked(appendCreditLineSync).mockImplementation(realLedger.appendCreditLineSync);
    }
  });

  it("takes over a lock a killed process left, and never waits without end for one it cannot take", async () => {
    const config = await configIn(await folders.make());
    const lock = `${config.ledgerFile}.lock`;
    const api = new FakeApi([]);
    api.earlierSessions = [listed("sesn_0"), listed("sesn_1")];
    await writeFile(lock, "a process that was killed");
    const minuteAgo = new Date(Date.now() - 60_000);
    await utimes(lock, minuteAgo, minuteAgo);
    expect(await bookSession({ api, ledgerFile: config.ledgerFile, lane: "sandbox", sessionId: "sesn_0" })).toMatchObject({ added: true });
    expect(existsSync(lock)).toBe(false);

    // One that never ages (a clock put back, say): collect books nothing and says what to do.
    await writeFile(lock, "held");
    const ahead = new Date(Date.now() + 3_600_000);
    await utimes(lock, ahead, ahead);
    await expect(bookSession({ api, ledgerFile: config.ledgerFile, lane: "sandbox", sessionId: "sesn_1" })).rejects.toThrow(
      `another window is booking in this ledger (${lock} exists); nothing was booked. Run the command again; if no other launcher is open, delete that file first`,
    );
    expect(await ledgerLines(config.ledgerFile)).toHaveLength(1);

    // A run that has already spent is booked all the same: a line too many can be taken out, a lost one is money nobody counts.
    const logged: string[] = [];
    const ran = new FakeApi([{ history: [], stream: [running("e1"), idle("e2")] }]);
    ran.failOutputs = true;
    await expect(runJob(ran, config, { log: (line) => logged.push(line) })).rejects.toThrow();
    const lines = await ledgerLines(config.ledgerFile);
    expect(lines.filter((line) => line.batchId === "sesn_1")).toHaveLength(1);
  }, 120_000);

  it("charges each session once when two processes book the same forty sessions at the same moments", async () => {
    const folder = await folders.make();
    const rounds = 40;
    const ended = ["a", "b"].map((name) => {
      const child = spawn(process.execPath, ["--import", "tsx", path.join("src", "__tests__", "book-child.ts"), folder, name, String(rounds)], { cwd: PACKAGE_DIR, stdio: ["ignore", "inherit", "inherit"], windowsHide: true });
      children.push(child);
      return new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
    });
    expect(await Promise.all(ended)).toEqual([0, 0]);
    const booked = (await ledgerLines(path.join(folder, "ledger.jsonl"))).map((line) => String(line.batchId));
    expect(booked.sort()).toEqual(Array.from({ length: rounds }, (_, round) => `sesn_${String(round)}`).sort());
  }, 300_000);
});

describe("a ledger that could not be written", () => {
  it("stops a run before the platform is asked anything, with the folder and what to do", async () => {
    const root = await folders.make();
    const file = path.join(root, "a-file");
    await writeFile(file, "");
    for (const [label, ledgerFile, said] of [
      ["a missing folder", path.join(root, "missing", "ledger.jsonl"), `the credit ledger's folder ${path.join(root, "missing")} does not exist`],
      ["a file in its place", path.join(file, "ledger.jsonl"), `the credit ledger's folder ${file} is not a folder`],
    ] as const) {
      const config = await configIn(root, null, { ledgerFile });
      const api = new FakeApi([{ history: [], stream: [running("e1"), idle("e2")] }]);
      api.failOutputs = true;
      const ended = await runJob(api, config).catch((error: unknown) => error);
      expect(ended, label).toMatchObject({ kind: "skipped", reason: expect.stringContaining(said) });
      expect(ended, label).toMatchObject({ reason: expect.stringContaining("create it, or correct ledgerFile in the config") });
      expect([api.listCalls, api.environmentCreates, api.sessions.length], label).toEqual([0, 0, 0]);
      expect(existsSync(config.workRoot), label).toBe(false);

      const cliFile = await configFile(root, config);
      expect((await cli(["status", "--config", cliFile], api)).said, label).toContain(`Warning: ${said}`);
      api.earlierSessions = [listed("sesn_1")];
      await expect(cli(["collect", "sesn_1", "--book", "--config", cliFile], api), label).rejects.toThrow(said);
    }
  });

  it("does not stop a first run whose ledger lies in the work folder, which the run makes", async () => {
    const root = await folders.make();
    const config = await configIn(root, null, { ledgerFile: path.join(root, "work", "books", "ledger.jsonl") });
    const api = new FakeApi([{ history: [], stream: [running("e1"), idle("e2")] }]);
    api.failOutputs = true;
    await expect(runJob(api, config)).rejects.toThrow(/^files API down$/u);
    expect(await ledgerLines(config.ledgerFile)).toEqual([expect.objectContaining({ batchId: "sesn_1", costUsd: 2.87 })]);
  });
});

describe("the command that books a session", () => {
  it("names the config the operator chose, by its whole path, wherever it is printed", async () => {
    const root = await folders.make();
    const config = await configIn(root);
    const file = await configFile(root, config);
    const api = new FakeApi([{ history: [running("e1"), idle("e2")], stream: [] }], { "0001-x.patch": "not a patch\n", "diff.patch": "+x\n" });
    api.earlierSessions = [listed("sesn_lost", { metadata: { lane: "sandbox", job: "trial-1", task: "robots-wildcards", run: "run-lost" } })];
    const command = `pnpm --filter @omnitwin/credit-runner sandbox collect sesn_lost --book --config "${file}"`;
    expect((await cli(["status", "--config", file], api)).said).toContain(command);
    const spec = path.join(root, "spec.md");
    await writeFile(spec, specText());
    expect((await cli(["collect", "sesn_lost", spec, "--run-dir", path.join(root, "rebuilt"), "--base", "b".repeat(40), "--config", file], api)).said).toContain(`the ledger has NO line for this session; book it with ${command}`);
    expect(await runJob(api, { ...config, configFile: file })).toMatchObject({ kind: "skipped", reason: expect.stringContaining(command) });
  });
});

describe("--budget on collect --book", () => {
  it("is refused below one cent, and nothing is booked", async () => {
    const root = await folders.make();
    const config = await configIn(root);
    const file = await configFile(root, config);
    const api = new FakeApi([]);
    api.statuses = ["running"];
    api.listCostCents = null;
    api.earlierSessions = [listed("sesn_1", { status: "running" })];
    await expect(cli(["collect", "sesn_1", "--book", "--budget", "0.001", "--config", file], api)).rejects.toThrow("--budget must be at least 0.01");
    expect(existsSync(config.ledgerFile)).toBe(false);
    expect((await cli(["collect", "sesn_1", "--book", "--budget", "0.01", "--config", file], api)).said).toContain("booked session sesn_1 at $0.01 (unknown");
  });
});
