import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, rmdir, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { APIConnectionTimeoutError } from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SandboxApi } from "../sandbox/api.js";
import { readBoard } from "../shift/board.js";
import { readPause } from "../shift/controls.js";
import { TICK_LOCK } from "../shift/tick-lock.js";
import { keyFileApi, runShift, SETTINGS_ENV, SHIFT_CLIENT_LIMITS, shiftClient, type ShiftCliDeps } from "../shift/cli.js";
import { admitBrief, readJobs, saveJob } from "../shift/jobs.js";
import { appendLedger } from "../shift/ledger.js";
import { loadSettings, type Pot, type ShiftSettings } from "../shift/settings.js";
import { describeError } from "../task.js";
import { exposeToEveryone, makePrivate } from "./key-files.js";

const NOW = new Date(2030, 0, 21, 22, 0, 0);
const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const REPO_ROOT = path.resolve(PACKAGE_DIR, "../..");

let root = "";
let workRoot = "";
let settingsFile = "";
let printed: string[] = [];
let clientsBuilt: string[] = [];

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "shift-cli-"));
  workRoot = path.join(root, "work");
  settingsFile = path.join(root, "settings.json");
  await mkdir(workRoot, { recursive: true });
  await writeFile(
    settingsFile,
    JSON.stringify({
      workRoot,
      keyDir: path.join(root, "keys"),
      publisherRepo: path.join(workRoot, "publisher"),
      gitleaksPath: path.join(root, "gitleaks"),
      pots: [
        { id: "pot-1", label: "Pot one", keyFile: "pot-1.key", grantUsd: 100, cycleStart: "2030-01-01", cycleEnd: "2030-02-01", confirmedNoCard: true, hold: null },
        { id: "pot-2", label: "Pot two", keyFile: "pot-2.key", grantUsd: 100, cycleStart: "2030-01-01", cycleEnd: "2030-02-01", confirmedNoCard: false, hold: null },
      ],
    }),
  );
  printed = [];
  clientsBuilt = [];
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function deps(env: Record<string, string | undefined> = {}): ShiftCliDeps {
  return {
    env,
    out: (line) => {
      printed.push(line);
    },
    now: () => NOW,
    apiFor: (_settings: ShiftSettings, pot: Pot): Promise<SandboxApi> => {
      clientsBuilt.push(pot.id);
      return Promise.reject(new Error("no client may be built in these tests"));
    },
  };
}

async function brief(id: string, front: Record<string, string> = {}): Promise<string> {
  const merged: Record<string, string> = {
    id,
    title: `Tighten the bounds check (${id})`,
    acceptance: '"pnpm test"',
    source: "defect:bounds-check",
    precondition: '"git grep -q boundsCheck"',
    kind: "fix",
    ...front,
  };
  const file = path.join(root, `${id}.md`);
  await writeFile(file, ["---", ...Object.entries(merged).map(([key, value]) => `${key}: ${value}`), "---", "", "Tighten the bounds check.", ""].join("\n"));
  return file;
}

describe("shift status", () => {
  it("prints the board in words and never builds an API client", async () => {
    const queueDir = path.join(workRoot, "queue");
    const waiting = await admitBrief(queueDir, await brief("job-w"), NOW);
    const building = await admitBrief(queueDir, await brief("job-b"), NOW);
    if (!waiting.ok || !building.ok) throw new Error("test briefs refused");
    await saveJob(queueDir, {
      ...building.job,
      status: "building",
      pot: "pot-1",
      cycle: "2030-01-01",
      startedAt: NOW.toISOString(),
      doing: { at: NOW.toISOString(), text: "running pnpm test" },
      history: [...building.job.history, { at: NOW.toISOString(), status: "building", note: "session sesn_1 started in pot-1" }],
    });
    await appendLedger(path.join(workRoot, "ledger.jsonl"), { v: 2, kind: "reserve", ts: NOW.toISOString(), pot: "pot-1", cycle: "2030-01-01", job: "job-b", amountCents: 500 });

    expect(await runShift(["status", "--settings", settingsFile], deps())).toBe(0);
    expect(clientsBuilt).toEqual([]);
    const text = printed.join("\n");
    expect(text).toContain("No tick has written board.json yet");
    expect(text).toContain("Today 2030-01-21: $5.00 committed of $40.00; 0 landed, 0 thrown out");
    expect(text).toContain("Pot one (pot-1): spending, $95.00 of $100.00 left, cycle ends 2030-02-01");
    expect(text).toContain("Pot two (pot-2): unconfirmed, $100.00 of $100.00 left, cycle ends 2030-02-01 (not linked)");
    expect(text).toContain("Tighten the bounds check (job-b): building, running pnpm test");
    expect(text).toContain("Waiting: 1. Next: Tighten the bounds check (job-w)");
    // status writes nothing.
    expect((await readdir(workRoot)).sort()).toEqual(["ledger.jsonl", "queue"]);
  });

  it("takes the settings path from NIGHT_SHIFT_SETTINGS, and never guesses one", async () => {
    expect(SETTINGS_ENV).toBe("NIGHT_SHIFT_SETTINGS");
    expect(await runShift(["status"], deps({ [SETTINGS_ENV]: settingsFile }))).toBe(0);
    printed = [];
    expect(await runShift(["status"], deps())).toBe(1);
    expect(printed.join("\n")).toContain("--settings <file> or NIGHT_SHIFT_SETTINGS");
  });

  it("shows the last tick's time once a tick has run", async () => {
    expect(await runShift(["tick", "--settings", settingsFile], deps())).toBe(0);
    printed = [];
    expect(await runShift(["status", "--settings", settingsFile], deps())).toBe(0);
    expect(printed.join("\n")).toContain(`Last tick: ${NOW.toISOString()}`);
  });
});

describe("shift add", () => {
  it("admits a brief into the queue, and prints the reason it refuses one", async () => {
    expect(await runShift(["add", await brief("job-a"), "--settings", settingsFile], deps())).toBe(0);
    expect(printed.join("\n")).toContain("Admitted job-a: Tighten the bounds check (job-a)");
    expect((await readJobs(path.join(workRoot, "queue"))).jobs.map((job) => job.id)).toEqual(["job-a"]);

    printed = [];
    expect(await runShift(["add", await brief("job-b", { source: "a-hunch" }), "--settings", settingsFile], deps())).toBe(1);
    expect(printed.join("\n")).toContain("Refused: the brief's source must start with one of");
    expect(clientsBuilt).toEqual([]);
  });

  it("refuses a brief whose title or source names a path on this machine, which its pull request would make public, never echoing the path", async () => {
    const cases: readonly Record<string, string>[] = [
      { title: "Read E:\\work\\notes.md" },
      { title: "Read \\\\files.invalid\\share\\notes.md" },
      { source: "error:/home/u/app.log" },
      { source: "defect:~/notes.md" },
    ];
    for (const front of cases) {
      printed = [];
      expect(await runShift(["add", await brief("job-path", front), "--settings", settingsFile], deps()), JSON.stringify(front)).toBe(1);
      const said = printed.join("\n");
      expect(said).toMatch(/^Refused: the pull request would make a path on this machine public: its (title|source) holds an? [a-zA-Z -]+ path; /u);
      for (const text of ["notes", "app.log", "files.invalid"]) expect(said).not.toContain(text);
    }
    expect((await readJobs(path.join(workRoot, "queue"))).jobs).toEqual([]);
  });

  it("refuses a brief whose own text names a path on this machine, which its pull request would publish, never echoing the path", async () => {
    const file = await brief("job-body");
    const text = (await readFile(file, "utf8")).replace("Tighten the bounds check.", "The log at E:\\work\\notes.log shows it.");
    await writeFile(file, text);
    printed = [];
    expect(await runShift(["add", file, "--settings", settingsFile], deps())).toBe(1);
    const said = printed.join("\n");
    expect(said).toMatch(/^Refused: the pull request would make a path on this machine public: its brief holds a drive path; /u);
    expect(said).not.toContain("notes");
    expect((await readJobs(path.join(workRoot, "queue"))).jobs).toEqual([]);
  });
});

describe("relative paths", () => {
  it("are read from the folder pnpm was run in (INIT_CWD), not the package's", async () => {
    await brief("job-rel");
    const args = ["add", "job-rel.md", "--settings", "settings.json"];
    expect(await runShift(args, deps({ INIT_CWD: root }))).toBe(0);
    expect(printed.join("\n")).toContain("Admitted job-rel");
    printed = [];
    expect(await runShift(["status"], deps({ INIT_CWD: root, [SETTINGS_ENV]: "settings.json" }))).toBe(0);
    expect(printed.join("\n")).toContain("Waiting: 1");
  });
});

describe("the shift's API client", () => {
  it("gives a call up after a minute and tries it once more, no more: shiftClient's own limits", async () => {
    expect(SHIFT_CLIENT_LIMITS).toEqual({ timeout: 60_000, maxRetries: 1 });
    vi.useFakeTimers();
    try {
      let calls = 0;
      const hanging = (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        calls += 1;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("aborted", "AbortError"));
          });
        });
      };
      let settled = false;
      const outcome = shiftClient(WELL_SHAPED_KEY, hanging, {})
        .retrieveSession("sesn_x")
        .then(
          () => "answered",
          (caught: unknown) => caught,
        )
        .finally(() => {
          settled = true;
        });
      // Just short of a minute, the first call is still waited on.
      await vi.advanceTimersByTimeAsync(59_000);
      expect([calls, settled]).toEqual([1, false]);
      // Past it, the call is given up and tried once more (after the SDK's back-off of under a second), and that one is given up a minute later.
      await vi.advanceTimersByTimeAsync(2_000);
      await vi.advanceTimersByTimeAsync(61_000);
      expect([calls, settled]).toEqual([2, true]);
      expect(await outcome).toBeInstanceOf(APIConnectionTimeoutError);
      // No third call, however long it waits.
      await vi.advanceTimersByTimeAsync(20 * 60_000);
      expect(calls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the shift's client and the launcher's key guard", () => {
  // Synthetic keys, built here so no key-shaped literal sits in the source.
  const KEY = ["sk", "ant", "api03", "s".repeat(40)].join("-");
  const OTHER_KEY = ["sk", "ant", "api03", "o".repeat(40)].join("-");

  /** Runs `body` with ANTHROPIC_CUSTOM_HEADERS set to `value` (or unset) in this process, and puts it back afterwards. */
  async function withCustomHeaders<T>(value: string | undefined, body: () => Promise<T>): Promise<T> {
    const saved = process.env.ANTHROPIC_CUSTOM_HEADERS;
    const put = (next: string | undefined): void => {
      if (next === undefined) Reflect.deleteProperty(process.env, "ANTHROPIC_CUSTOM_HEADERS");
      else process.env.ANTHROPIC_CUSTOM_HEADERS = next;
    };
    put(value);
    try {
      return await body();
    } finally {
      put(saved);
    }
  }

  /** A fetch that records the headers of each request it is handed and answers like the API. */
  function seam(): { readonly seen: Headers[]; readonly fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response> } {
    const seen: Headers[] = [];
    const fetch = (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      seen.push(new Headers(init?.headers));
      return Promise.resolve(new Response(JSON.stringify({ id: "sesn_1", status: "idle", usage: {} }), { status: 200, headers: { "content-type": "application/json" } }));
    };
    return { seen, fetch };
  }

  it("never lets an identity header from the process's ANTHROPIC_CUSTOM_HEADERS reach the fetch seam", async () => {
    const identities = [
      ["Authorization", "Bearer synthetic-identity"],
      ["X-Api-Key", OTHER_KEY],
      ["Proxy-Authorization", "Basic synthetic-identity"],
      ["Cookie", "session=synthetic-identity"],
    ] as const;
    for (const [name, value] of identities) {
      const wire = seam();
      // The start check is handed an empty environment, so only the key guard stands between process.env and the wire.
      const error = await withCustomHeaders(`${name}: ${value}`, () =>
        shiftClient(KEY, wire.fetch, {})
          .retrieveSession("sesn_1")
          .then(
            () => null,
            (caught: unknown) => caught,
          ),
      );
      expect(error, name).toBeInstanceOf(Error);
      expect(wire.seen, name).toEqual([]);
      expect(describeError(error), name).not.toContain(value);
      expect(describeError(error), name).not.toContain(KEY);
    }
    // A header that names no identity is dropped, never sent; the key goes as the shift's own.
    const wire = seam();
    await withCustomHeaders("X-Unknown-Extra: synthetic-extra", () => shiftClient(KEY, wire.fetch, {}).retrieveSession("sesn_1"));
    expect(wire.seen).toHaveLength(1);
    expect(wire.seen[0]?.has("x-unknown-extra")).toBe(false);
    expect(wire.seen[0]?.get("x-api-key")).toBe(KEY);
  });

  it("builds no client from a key file while the process sets ANTHROPIC_CUSTOM_HEADERS, and fetches nothing", async () => {
    const settings = await loadSettings(settingsFile);
    const pot = settings.pots[0];
    if (pot === undefined) throw new Error("no pot");
    await mkdir(path.join(root, "keys"), { recursive: true });
    const file = path.join(root, "keys", "pot-1.key");
    await writeFile(file, `${KEY}\n`);
    await makePrivate(file);
    const fetched = vi.fn(() => Promise.reject(new Error("no request may be made")));
    vi.stubGlobal("fetch", fetched);
    try {
      const refused = await withCustomHeaders("Authorization: Bearer synthetic-identity", () =>
        keyFileApi(settings, pot).then(
          () => "built a client",
          (caught: unknown) => describeError(caught),
        ),
      );
      expect(refused).toContain("ANTHROPIC_CUSTOM_HEADERS is set");
      expect(refused).not.toContain("synthetic-identity");
      expect(refused).not.toContain(KEY);
      // Without the variable, the same key file builds the client.
      expect(await withCustomHeaders(undefined, () => keyFileApi(settings, pot).then(() => "built a client"))).toBe("built a client");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe("shift trial-frames", () => {
  it("refuses a pot that is unknown or not confirmed, without building a client", async () => {
    expect(await runShift(["trial-frames", "--pot", "pot-9", "--settings", settingsFile], deps())).toBe(1);
    expect(printed.join("\n")).toContain("no pot pot-9 in the settings");
    printed = [];
    expect(await runShift(["trial-frames", "--pot", "pot-2", "--settings", settingsFile], deps())).toBe(1);
    expect(printed.join("\n")).toContain("pot-2 is not confirmed as having no card");
    expect(clientsBuilt).toEqual([]);
  });

  it("refuses a private, well-shaped key in a folder inside another git work tree before any client is built, reserving nothing", async () => {
    const trees = await otherWorkTrees();
    const fetched = vi.fn(() => Promise.reject(new Error("no request may be made")));
    vi.stubGlobal("fetch", fetched);
    try {
      for (const keyDir of trees.keyDirs) {
        await privateKeyIn(keyDir, "pot-1.key");
        const settingsInTree = path.join(root, "settings-in-tree.json");
        await writeFile(settingsInTree, JSON.stringify({ ...JSON.parse(await readFile(settingsFile, "utf8")), keyDir }));
        printed = [];
        // The shift command's own key reader, as processDeps wires it.
        expect(await runShift(["trial-frames", "--pot", "pot-1", "--settings", settingsInTree], { ...deps(), apiFor: keyFileApi }), keyDir).toBe(1);
        expect(printed.join("\n"), keyDir).toContain("its key folder is inside a git work tree");
      }
    } finally {
      vi.unstubAllGlobals();
      await trees.unlink();
    }
    expect(fetched).not.toHaveBeenCalled();
    // Nothing was reserved: the client is asked for before the trial's reserve line.
    await expect(readFile(path.join(workRoot, "ledger.jsonl"), "utf8")).rejects.toThrow();
  });
});

describe("keyFileApi", () => {
  const messageOf = (settings: ShiftSettings, pot: Pot): Promise<string> =>
    keyFileApi(settings, pot).then(
      () => "built a client",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );

  it("names the key file, never its folder or what it holds, when it cannot be used", async () => {
    const settings = await loadSettings(settingsFile);
    const pot = settings.pots[0];
    if (pot === undefined) throw new Error("no pot");
    await expect(keyFileApi(settings, pot)).rejects.toThrow("the key file pot-1.key for pot pot-1 cannot be used (ENOENT)");
    await mkdir(path.join(root, "keys"), { recursive: true });
    await writeFile(path.join(root, "keys", "pot-1.key"), "not-a-key-but-private-text\n");
    await makePrivate(path.join(root, "keys", "pot-1.key"));
    const message = await messageOf(settings, pot);
    expect(message).toBe("the key file pot-1.key for pot pot-1 cannot be used (it does not hold an Anthropic API key)");
    expect(message).not.toContain(root);
  });

  it("refuses a key file other users can read, before reading it", async () => {
    const settings = await loadSettings(settingsFile);
    const pot = settings.pots[0];
    if (pot === undefined) throw new Error("no pot");
    await mkdir(path.join(root, "keys"), { recursive: true });
    const file = path.join(root, "keys", "pot-1.key");
    await writeFile(file, "not-a-key-but-private-text\n");
    await exposeToEveryone(file);
    const message = await messageOf(settings, pot);
    expect(message).toMatch(/^the key file pot-1\.key for pot pot-1 cannot be used \(it is not private: /u);
    expect(message).not.toContain(root);
    expect(message).not.toContain("private-text");
  });

  it("refuses a key folder inside the repository, before any key is read, and follows a junction to find out", async () => {
    const settings = await loadSettings(settingsFile);
    const pot = settings.pots[0];
    if (pot === undefined) throw new Error("no pot");
    const inside = await messageOf({ ...settings, keyDir: path.join(REPO_ROOT, "keys-never-made") }, pot);
    expect(inside).toBe("the key file pot-1.key for pot pot-1 cannot be used (its key folder is inside the repository; keep the folder outside it)");
    const link = path.join(root, "into-repo");
    await symlink(path.join(REPO_ROOT, "tools"), link, process.platform === "win32" ? "junction" : "dir");
    try {
      expect(await messageOf({ ...settings, keyDir: path.join(link, "keys-never-made") }, pot)).toContain("inside the repository");
    } finally {
      await removeLink(link);
    }
  });

  it("refuses a private, well-shaped key in a folder inside another git work tree, as the launcher does, before any client is built", async () => {
    const settings = await loadSettings(settingsFile);
    const pot = settings.pots[0];
    if (pot === undefined) throw new Error("no pot");
    const trees = await otherWorkTrees();
    const fetched = vi.fn(() => Promise.reject(new Error("no request may be made")));
    vi.stubGlobal("fetch", fetched);
    try {
      for (const keyDir of trees.keyDirs) {
        await privateKeyIn(keyDir, "pot-1.key");
        const message = await messageOf({ ...settings, keyDir }, pot);
        expect(message, path.relative(root, keyDir)).toBe(
          "the key file pot-1.key for pot pot-1 cannot be used (its key folder is inside a git work tree (a .git in it or a folder above it); keep the folder outside every repository)",
        );
        expect(message).not.toContain(root);
      }
      // The same key, in a folder no work tree holds, builds the client: the folder alone was the reason.
      await privateKeyIn(trees.outside, "pot-1.key");
      expect(await messageOf({ ...settings, keyDir: trees.outside }, pot)).toBe("built a client");
    } finally {
      vi.unstubAllGlobals();
      await trees.unlink();
    }
    expect(fetched).not.toHaveBeenCalled();
  });
});

/** A synthetic workspace key of the shape the runner takes, built here so no key-shaped literal sits in the source. */
const WELL_SHAPED_KEY = ["sk", "ant", "api03", "w".repeat(40)].join("-");

/** Writes the synthetic key into `keyDir` (made if missing) as a file only its owner can read. */
async function privateKeyIn(keyDir: string, name: string): Promise<void> {
  await mkdir(keyDir, { recursive: true });
  const file = path.join(keyDir, name);
  await writeFile(file, `${WELL_SHAPED_KEY}\n`);
  await makePrivate(file);
}

/**
 * Key folders inside git work trees other than this repository: under a
 * checkout's .git folder two levels up, in a linked worktree (whose .git is a
 * file), and through a link from outside into the checkout (only the real path
 * shows the .git); plus a folder no work tree holds.
 */
async function otherWorkTrees(): Promise<{ readonly keyDirs: readonly string[]; readonly outside: string; unlink(): Promise<void> }> {
  const checkout = path.join(root, "other-checkout");
  await mkdir(path.join(checkout, ".git"), { recursive: true });
  await mkdir(path.join(checkout, "sub"), { recursive: true });
  const worktree = path.join(root, "linked-worktree");
  await mkdir(worktree, { recursive: true });
  await writeFile(path.join(worktree, ".git"), "gitdir: ../other-checkout/.git/worktrees/w\n");
  const intoCheckout = path.join(root, "into-checkout");
  await symlink(path.join(checkout, "sub"), intoCheckout, process.platform === "win32" ? "junction" : "dir");
  return {
    keyDirs: [path.join(checkout, "deep", "keys"), worktree, path.join(intoCheckout, "keys")],
    outside: path.join(root, "outside", "keys"),
    unlink: () => removeLink(intoCheckout),
  };
}

/** Removes a junction or symlink itself, never what it points at. */
async function removeLink(link: string): Promise<void> {
  if (process.platform === "win32") await rmdir(link);
  else await unlink(link);
}

describe("the shift command", () => {
  it("runs as the package's shift script runs it, in one node process with tsx's loader, also when started through a junction or a symlinked folder", async () => {
    // One process, as the launcher's sandbox script: tsx's own CLI would run the tick as the child of a relay
    // parent, which Ctrl-Break or a closed window ends at once on Windows.
    const manifest = JSON.parse(await readFile(path.join(PACKAGE_DIR, "package.json"), "utf8")) as { readonly scripts: Readonly<Record<string, string>> };
    const script = manifest.scripts.shift ?? "";
    expect(script).toBe("node --import tsx src/shift/cli-entry.ts");
    const [command, ...args] = script.split(" ");
    expect(command).toBe("node");
    const link = path.join(root, "package");
    await symlink(PACKAGE_DIR, link, process.platform === "win32" ? "junction" : "dir");
    try {
      // From the package folder, as pnpm runs a script, here reached through the link: tsx and the entry are found through it.
      const child = spawnSync(process.execPath, [...args, "--help"], { cwd: link, encoding: "utf8", windowsHide: true });
      expect(child.status).toBe(0);
      expect(child.stdout).toContain("shift: the night shift's conveyor");
    } finally {
      await removeLink(link);
    }
    // A cold tsx start on a loaded machine has taken over a minute; the launcher's matching test has two.
  }, 120_000);
});

describe("shift tick", () => {
  it("writes board.json on an empty work root, admitting the day's control, building no client and calling no network", async () => {
    expect(await runShift(["tick", "--settings", settingsFile], deps())).toBe(0);
    expect(clientsBuilt).toEqual([]);
    const board = await readBoard(workRoot);
    expect(board).toMatchObject({ v: 1, writtenAt: NOW.toISOString(), waiting: { count: 0, next: [] } });
    expect(board?.pots.map((p) => [p.id, p.state, p.note])).toEqual([
      ["pot-1", "spending", null],
      ["pot-2", "unconfirmed", "not linked"],
    ]);
    // An empty queue still gets the day's control, reserved in the same tick; nothing starts until the next one.
    expect(board?.inHand.map((job) => [job.id, job.stage])).toEqual([["control-2030-01-21", "starting"]]);
    expect(printed.join("\n")).toContain("moved 1, started 0");
  });

  it("writes a failed tick's reason to the day's log, which an unattended run keeps", async () => {
    await mkdir(path.join(workRoot, "heartbeat.json"));
    expect(await runShift(["tick", "--settings", settingsFile], deps())).toBe(1);
    const log = await readFile(path.join(workRoot, "logs", "shift-2030-01-21.log"), "utf8");
    expect(log).toContain("shift tick: ");
    expect(log).toContain("heartbeat.json");
    expect((await readBoard(workRoot))?.needsYou[0]).toMatchObject({ kind: "alarm", title: "The tick could not finish" });
  });

  it("prints its usage for an unknown command", async () => {
    expect(await runShift(["dance"], deps())).toBe(1);
    expect(printed.join("\n")).toContain("shift tick");
  });
});

describe("shift pause and resume", () => {
  it("pauses with the rest of the command line as the reason, and shows it in status", async () => {
    expect(await runShift(["pause", "looking", "at", "the", "bill", "--settings", settingsFile], deps())).toBe(0);
    expect(printed.join("\n")).toContain("Paused: looking at the bill");
    expect(await readPause(workRoot)).toEqual({ at: NOW.toISOString(), reason: "looking at the bill" });
    printed = [];
    expect(await runShift(["status", "--settings", settingsFile], deps())).toBe(0);
    expect(printed.join("\n")).toContain(`Paused since ${NOW.toISOString()}: looking at the bill`);
    expect(clientsBuilt).toEqual([]);
  });

  it("refuses a pause with no reason, and writes nothing", async () => {
    expect(await runShift(["pause", "--settings", settingsFile], deps())).toBe(1);
    expect(printed.join("\n")).toContain("pause needs a reason");
    expect(await readPause(workRoot)).toBeNull();
  });

  it("resume lifts the pause, and says so when there was none", async () => {
    await runShift(["pause", "a reason", "--settings", settingsFile], deps());
    printed = [];
    expect(await runShift(["resume", "--settings", settingsFile], deps())).toBe(0);
    expect(printed.join("\n")).toContain("Resumed");
    expect(await readPause(workRoot)).toBeNull();
    printed = [];
    expect(await runShift(["resume", "--settings", settingsFile], deps())).toBe(0);
    expect(printed.join("\n")).toContain("The shift was not paused");
  });

  it("needs the settings file, like every command", async () => {
    expect(await runShift(["pause", "a reason"], deps())).toBe(1);
    expect(printed.join("\n")).toContain("The settings file is required");
  });
});

describe("shift pause writes at once, and resume takes the tick lock", () => {
  const freshLock = async (): Promise<void> => {
    await writeFile(path.join(workRoot, TICK_LOCK), `${JSON.stringify({ pid: 999999, at: NOW.toISOString(), token: "a-running-tick" })}\n`);
  };

  it("pauses at once while a tick holds the lock, and leaves that lock alone", async () => {
    await freshLock();
    const waits: number[] = [];
    const held = {
      ...deps(),
      sleep: (ms: number): Promise<void> => {
        waits.push(ms);
        return Promise.resolve();
      },
    };
    expect(await runShift(["pause", "a reason", "--settings", settingsFile], held)).toBe(0);
    expect(waits).toEqual([]);
    expect(await readPause(workRoot)).toMatchObject({ reason: "a reason" });
    expect(JSON.parse(await readFile(path.join(workRoot, TICK_LOCK), "utf8"))).toMatchObject({ token: "a-running-tick" });
  });

  it("makes resume refuse, changing nothing, while a tick holds the lock", async () => {
    await runShift(["pause", "a reason", "--settings", settingsFile], deps());
    await freshLock();
    const waits: number[] = [];
    const held = {
      ...deps(),
      sleep: (ms: number): Promise<void> => {
        waits.push(ms);
        return Promise.resolve();
      },
    };
    printed = [];
    expect(await runShift(["resume", "--settings", settingsFile], held)).toBe(1);
    expect(printed.join("\n")).toContain("a tick is running; try again");
    expect(waits.length).toBeGreaterThan(0);
    expect(await readPause(workRoot)).toMatchObject({ reason: "a reason" });
  });

  it("makes resume wait briefly and go on when the tick finishes", async () => {
    await runShift(["pause", "a reason", "--settings", settingsFile], deps());
    await freshLock();
    let waits = 0;
    const waiting = {
      ...deps(),
      sleep: async (): Promise<void> => {
        waits += 1;
        if (waits === 2) await rm(path.join(workRoot, TICK_LOCK));
      },
    };
    expect(await runShift(["resume", "--settings", settingsFile], waiting)).toBe(0);
    expect(waits).toBe(2);
    expect(await readPause(workRoot)).toBeNull();
    // The lock is not left behind.
    expect((await readdir(workRoot)).filter((name) => name.startsWith(TICK_LOCK))).toEqual([]);
  });
});

describe("shift usage", () => {
  it("lists the control's judgement among the tick's passes", async () => {
    expect(await runShift(["dance"], deps())).toBe(1);
    expect(printed.join("\n")).toContain("pull requests, collect, the control's judgement, publish, follow, start, the sweep, reserve");
  });
});
