import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { OutputFile, SandboxApi } from "../sandbox/api.js";
import { collectSandboxJob } from "../sandbox/launcher.js";
import { FakeApi } from "./fake-api.js";
import { FIX, PAGE_CHECK, patchFixture, type PatchFixture } from "./patch-fixture.js";
import { configIn, finishedEvents, instant, outputsOf, runJob, running, taskOf, tempFolders } from "./session-fakes.js";

// Rebuilding a run's record: nothing that was there is lost, and what is
// written belongs to the session, the spec and the base it names.

const fixtures = tempFolders("credit-runner-collect-fixtures-");
const folders = tempFolders("credit-runner-collect-");
let one: PatchFixture;
let two: PatchFixture;
beforeAll(async () => {
  const root = await fixtures.make();
  one = await patchFixture(path.join(root, "one"), [FIX]);
  two = await patchFixture(path.join(root, "two"), [
    FIX,
    { subject: "Say why", write: { [PAGE_CHECK]: 'export function matches(rule: string, url: string): boolean {\n  // A lone star matches everything.\n  return rule === "*" || rule === url;\n}\n' } },
  ]);
}, 300_000);
afterEach(folders.removeAll);
afterAll(fixtures.removeAll);

/** The platform after `from`'s session has finished. */
function finished(from: PatchFixture, options: { readonly id?: string; readonly metadata?: Record<string, string>; readonly verify?: Record<string, unknown> } = {}): FakeApi {
  const api = new FakeApi([{ history: finishedEvents(from, options.verify), stream: [] }], outputsOf(from));
  api.earlierSessions = [{ id: options.id ?? "sesn_1", status: "idle", metadata: { lane: "sandbox", job: "trial-1", task: "robots-wildcards", run: "run-1", ...options.metadata } }];
  return api;
}

function collect(api: SandboxApi, from: PatchFixture, runDir: string, extra: Partial<Parameters<typeof collectSandboxJob>[0]> = {}) {
  return collectSandboxJob({ api, task: taskOf(), sessionId: "sesn_1", runDir, baseSha: from.base, repoUrl: from.url, sleep: instant, ...extra });
}

/** Every file under `folder` with its text, by its path from there. */
async function everything(folder: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    found[path.relative(folder, file).replaceAll("\\", "/")] = await readFile(file, "utf8");
  }
  return found;
}

/** A run folder as a finished run leaves it, its review included, with facts only its launcher saw. */
async function recorded(runDir: string, sessionId: string, facts: Record<string, unknown> = {}): Promise<void> {
  await mkdir(path.join(runDir, "outputs"), { recursive: true });
  await writeFile(path.join(runDir, "kickoff.md"), "Run id (the session's metadata `run`): run-1\n\nTask\n");
  await writeFile(path.join(runDir, "events.jsonl"), '{"id":"first-log"}\n');
  await writeFile(path.join(runDir, "session.json"), `${JSON.stringify({ id: sessionId })}\n`);
  await writeFile(path.join(runDir, "result.json"), `${JSON.stringify({ kind: "ran", taskId: "robots-wildcards", result: { sessionId, timedOut: false, archived: false, errors: [], ...facts } })}\n`);
  await writeFile(path.join(runDir, "review.md"), "# the first review\n");
  for (const name of ["patch-0001.patch", "patch-0002.patch", "diff.patch"]) await writeFile(path.join(runDir, "outputs", name), `old ${name}\n`);
}

describe("collect into a run folder", () => {
  it("leaves everything in it as it was when the session's history cannot be read, or has not ended", async () => {
    const runDir = path.join(await folders.make(), "run");
    await recorded(runDir, "sesn_1");
    const before = await everything(runDir);

    const unreadable = finished(one);
    unreadable.listEvents = () =>
      (async function* () {
        await Promise.resolve();
        yield running("e1");
        throw new Error("history unavailable");
      })();
    await expect(collect(unreadable, one, runDir)).rejects.toThrow("history unavailable");
    expect(await everything(runDir)).toEqual(before);

    const going = finished(one);
    going.listEvents = () =>
      (async function* () {
        await Promise.resolve();
        yield running("e1");
      })();
    await expect(collect(going, one, runDir)).rejects.toThrow("has not stopped; nothing to collect yet");
    expect(await everything(runDir)).toEqual(before);

    const noFiles = finished(one);
    noFiles.failOutputs = true;
    await expect(collect(noFiles, one, runDir)).rejects.toThrow("files API down");
    expect(await everything(runDir)).toEqual(before);
  });

  it("keeps the earlier record in a folder beside the new one, which holds this collection's files alone", async () => {
    const runDir = path.join(await folders.make(), "run");
    await recorded(runDir, "sesn_1");
    const before = await everything(runDir);
    const record = await collect(finished(one), one, runDir);
    expect(record.review.reasons).toEqual([]);

    const after = await everything(runDir);
    const kept = (await readdir(runDir)).filter((name) => name.startsWith("earlier-"));
    expect(kept).toHaveLength(1);
    for (const name of ["events.jsonl", "session.json", "result.json", "review.md", "outputs/patch-0001.patch", "outputs/patch-0002.patch", "outputs/diff.patch"]) {
      expect(after[`${kept[0] ?? ""}/${name}`], name).toBe(before[name]);
    }
    // review.md tells the reader to apply every patch in this folder: no patch of an earlier collection may lie there.
    expect((await readdir(path.join(runDir, "outputs"))).sort()).toEqual(["diff.patch", "patch-0001.patch"]);
    expect(after["outputs/patch-0001.patch"]).toBe(Object.values(one.patches)[0]);
    expect(after["review.md"]).toContain("# READY FOR REVIEW");
    // The record names the files where they lie now.
    expect(JSON.parse(after["result.json"] ?? "{}")).toMatchObject({ result: { outputs: [path.join(runDir, "outputs", "patch-0001.patch"), path.join(runDir, "outputs", "diff.patch")] }, review: { patches: [path.join(runDir, "outputs", "patch-0001.patch")], diffFile: path.join(runDir, "outputs", "diff.patch") } });
    expect((await readdir(runDir)).sort()).toEqual([kept[0], "events.jsonl", "kickoff.md", "outputs", "result.json", "review.md", "session.json"].sort());
  });

  it("goes on saying what only the first launcher saw: that the run timed out, was archived and had errors", async () => {
    const runDir = path.join(await folders.make(), "run");
    await recorded(runDir, "sesn_1", { timedOut: true, archived: true, runningAfterFinish: true, stopInterrupted: true, errors: ["interrupt failed: 429"] });
    const record = await collect(finished(one), one, runDir);
    expect(record.result).toMatchObject({ timedOut: true, archived: true, runningAfterFinish: true, stopInterrupted: true, errors: ["interrupt failed: 429"] });
    const review = await readFile(path.join(runDir, "review.md"), "utf8");
    expect(review).toContain("the run hit its time limit and was interrupted");
    expect(review).toContain("1 session error(s): interrupt failed: 429");
    // A record cut off part way holds no facts to carry, and is kept like any other.
    await writeFile(path.join(runDir, "result.json"), '{"kind":"ra');
    expect((await collect(finished(one), one, runDir)).result.timedOut).toBe(false);
    expect((await readdir(runDir)).filter((name) => name.startsWith("earlier-"))).toHaveLength(2);
  });

  it("refuses a folder that holds another session's run, whichever of its files is left to say so, and changes nothing in it", async () => {
    for (const left of ["result.json", "session.json", "kickoff.md"]) {
      const runDir = path.join(await folders.make(), "run");
      await recorded(runDir, "sesn_9");
      await writeFile(path.join(runDir, "kickoff.md"), "Run id (the session's metadata `run`): run-9\n\nTask\n");
      const { rm } = await import("node:fs/promises");
      for (const name of ["result.json", "session.json", "kickoff.md"]) if (name !== left) await rm(path.join(runDir, name));
      const before = await everything(runDir);
      await expect(collect(finished(one), one, runDir), left).rejects.toThrow(/holds the run of another session \((sesn_9|run run-9)\), not sesn_1's; give --run-dir a folder of its own/u);
      expect(await everything(runDir), left).toEqual(before);
    }
  });
});

describe("collect with the wrong spec or base", () => {
  it("is refused before anything is written, naming what the session ran", async () => {
    const root = await folders.make();
    const other = "c".repeat(40);
    for (const [label, api, extra, said] of [
      ["another spec", finished(one), { task: taskOf({ id: "another-task" }) }, "session sesn_1 ran the spec 'robots-wildcards', not 'another-task'"],
      ["another base", finished(one, { metadata: { base: one.base } }), { baseSha: other }, `session sesn_1 started from ${one.base}, not ${other}`],
      // A session made before its metadata held the base: what its verifier read says it.
      ["another base, an older session", finished(one), { baseSha: other }, `session sesn_1 started from ${one.base}, not ${other}`],
    ] as const) {
      const runDir = path.join(root, label.replace(/\W+/gu, "-"));
      await expect(collect(api, one, runDir, extra), label).rejects.toThrow(said);
      expect(existsSync(path.join(runDir, "review.md")), label).toBe(false);
      expect(existsSync(path.join(runDir, "events.jsonl")), label).toBe(false);
    }
  });

  it("is told apart by what the launcher writes on the session: its spec and its base", async () => {
    const api = new FakeApi([{ history: [], stream: finishedEvents(one) }], outputsOf(one));
    const config = await configIn(await folders.make());
    await expect(runJob(api, config, { baseSha: one.base, repoUrl: one.url })).resolves.toMatchObject({ kind: "ran" });
    expect(api.sessions[0]?.metadata).toMatchObject({ lane: "sandbox", task: "robots-wildcards", base: one.base });
  });
});

describe("a session's list of files that fills up slowly", () => {
  /** Lists the files whose names `shown` takes at each look, in turn; the last repeats. */
  function slowly(api: FakeApi, ...shown: readonly ((name: string) => boolean)[]): { looks: number } {
    const all = api.listOutputFiles;
    const seen = { looks: 0 };
    api.listOutputFiles = async (): Promise<OutputFile[]> => {
      const show = shown[Math.min(seen.looks, shown.length - 1)] ?? (() => true);
      seen.looks += 1;
      return (await all()).filter((file) => show(file.filename));
    };
    return seen;
  }
  const inputs = (name: string): boolean => name === "verify.mjs" || name === "task.json";

  it("is looked at again until every patch the verifier counted and diff.patch are there, so finished work is not rejected as missing", async () => {
    const api = new FakeApi([{ history: [], stream: finishedEvents(two) }], outputsOf(two));
    const first = Object.keys(two.patches)[0] ?? "";
    const seen = slowly(api, inputs, (name) => inputs(name) || name === first, (name) => name !== "diff.patch", () => true);
    const record = await runJob(api, await configIn(await folders.make()), { baseSha: two.base, repoUrl: two.url });
    if (record.kind !== "ran") throw new Error(record.reason);
    expect(record.review.reasons).toEqual([]);
    expect(record.review.verdict).toBe("ready-for-review");
    expect(seen.looks).toBe(4);
  });

  it("is waited for when only precondition.json is missing and the spec has a precondition", async () => {
    const api = new FakeApi([{ history: [], stream: finishedEvents(one) }], { ...outputsOf(one), "precondition.json": '{"ok":true}\n' });
    slowly(api, (name) => name !== "precondition.json", () => true);
    const record = await runJob(api, await configIn(await folders.make()), { task: taskOf({ precondition: '"true"' }), baseSha: one.base, repoUrl: one.url });
    if (record.kind !== "ran") throw new Error(record.reason);
    expect(record.review.reasons).toEqual([]);
  });

  it("is given up after six looks, and the review says what is missing", async () => {
    const api = new FakeApi([{ history: [], stream: finishedEvents(one) }], outputsOf(one));
    const seen = slowly(api, inputs);
    const record = await runJob(api, await configIn(await folders.make()), { baseSha: one.base, repoUrl: one.url });
    if (record.kind !== "ran") throw new Error(record.reason);
    expect(seen.looks).toBe(6);
    expect(record.review.reasons).toEqual(["no format-patch files came back", "diff.patch did not come back"]);
  });
});
