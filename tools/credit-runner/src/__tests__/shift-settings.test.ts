import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { REPO_URL } from "../sandbox/brief.js";
import { loadSettings, parseSettings } from "../shift/settings.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

const pot = {
  id: "pot-1",
  label: "Pot one",
  keyFile: "pot-1.key",
  grantUsd: 200,
  cycleStart: "2030-01-01",
  cycleEnd: "2030-02-01",
  confirmedNoCard: true,
  hold: null,
};
const minimal = {
  workRoot: "C:/example/shift",
  keyDir: "C:/example/keys",
  publisherRepo: "C:/example/publisher",
  gitleaksPath: "C:/example/gitleaks.exe",
  pots: [pot],
};
const withPot = (over: Record<string, unknown>): unknown => ({ ...minimal, pots: [{ ...pot, ...over }] });

describe("parseSettings", () => {
  it("fills the spec's defaults", () => {
    const s = parseSettings(minimal);
    expect([s.dayCapUsd, s.maxRunningPerPot, s.maxOpenPrs, s.baseBranch]).toEqual([40, 2, 8, "master"]);
    expect(s.pots[0]?.reserveUsd).toBe(10);
    expect(s.repoUrl).toBe(REPO_URL);
    expect(s.quietHours).toBeNull();
    expect(s.githubTokenFile).toBeNull();
    expect(s.privateNames).toEqual([]);
    expect(s.workRoot).toBe(path.resolve("C:/example/shift"));
  });

  it("has no default work root: the private settings file must name it", () => {
    const { workRoot: _w, ...noWorkRoot } = minimal;
    expect(() => parseSettings(noWorkRoot)).toThrow(/workRoot/u);
    expect(() => parseSettings({ ...minimal, workRoot: "" })).toThrow();
  });

  it("rejects an unknown key, at the top and inside a pot", () => {
    expect(() => parseSettings({ ...(minimal as object), extra: 1 })).toThrow();
    expect(() => parseSettings(withPot({ extra: 1 }))).toThrow();
  });

  it("rejects a cycle that ends on or before its start", () => {
    expect(() => parseSettings(withPot({ cycleStart: "2030-01-01", cycleEnd: "2030-01-01" }))).toThrow();
    expect(() => parseSettings(withPot({ cycleStart: "2030-02-01", cycleEnd: "2030-01-01" }))).toThrow();
  });

  it("rejects two pots with one id", () => {
    expect(() => parseSettings({ ...minimal, pots: [pot, { ...pot, keyFile: "pot-2.key" }] })).toThrow(/duplicate pot id/u);
  });

  it("rejects a bad pot id, grant or reserve", () => {
    expect(() => parseSettings(withPot({ id: "Pot_1" }))).toThrow();
    expect(() => parseSettings(withPot({ id: "a".repeat(25) }))).toThrow();
    expect(() => parseSettings(withPot({ grantUsd: 0 }))).toThrow();
    expect(() => parseSettings(withPot({ reserveUsd: -1 }))).toThrow();
    expect(parseSettings(withPot({ reserveUsd: 0 })).pots[0]?.reserveUsd).toBe(0);
  });

  it("rejects key files that are not bare names", () => {
    for (const keyFile of ["a/b.key", "a\\b.key", "..", "..\\x.key", "x..key"]) {
      expect(() => parseSettings(withPot({ keyFile }))).toThrow();
    }
    expect(() => parseSettings({ ...minimal, githubTokenFile: "..\\token" })).toThrow();
    expect(parseSettings({ ...minimal, githubTokenFile: "github.token" }).githubTokenFile).toBe("github.token");
  });

  it("checks quiet hours and the numeric limits", () => {
    expect(parseSettings({ ...minimal, quietHours: { from: "22:00", to: "07:30" } }).quietHours).toEqual({ from: "22:00", to: "07:30" });
    expect(() => parseSettings({ ...minimal, quietHours: { from: "24:00", to: "07:30" } })).toThrow();
    expect(() => parseSettings({ ...minimal, quietHours: { from: "22:00", to: "7:30" } })).toThrow();
    expect(() => parseSettings({ ...minimal, maxRunningPerPot: 0 })).toThrow();
    expect(() => parseSettings({ ...minimal, maxOpenPrs: 1.5 })).toThrow();
    expect(() => parseSettings({ ...minimal, dayCapUsd: 0 })).toThrow();
  });

  it("requires at least one pot and the four required paths", () => {
    expect(() => parseSettings({ ...minimal, pots: [] })).toThrow();
    const { publisherRepo: _p, ...noPublisher } = minimal;
    expect(() => parseSettings(noPublisher)).toThrow();
    const { keyDir: _k, ...noKeyDir } = minimal;
    expect(() => parseSettings(noKeyDir)).toThrow();
    const { gitleaksPath: _g, ...noGitleaks } = minimal;
    expect(() => parseSettings(noGitleaks)).toThrow();
  });

  it("expands ~ and resolves path fields to absolute paths", () => {
    const s = parseSettings({ ...minimal, workRoot: "~/shift", keyDir: "keys" });
    expect(path.isAbsolute(s.workRoot)).toBe(true);
    expect(s.workRoot).not.toContain("~");
    expect(path.isAbsolute(s.keyDir)).toBe(true);
  });

  it("takes only an https repository URL on github.com: the token is a header only an https push sends", () => {
    for (const repoUrl of ["https://github.com/o/r", "https://github.com/o/r.git", "https://github.com/o/r/", "https://github.com/some-owner/some.repo_name.git"]) {
      expect(parseSettings({ ...minimal, repoUrl }).repoUrl, repoUrl).toBe(repoUrl);
    }
    const refused = [
      // SSH, in its scp-like and URL forms: the push would use this PC's own SSH identity.
      "github.com:o/r.git",
      "ssh://github.com/o/r.git",
      "git+ssh://github.com/o/r",
      "http://github.com/o/r",
      "git://github.com/o/r",
      "https://gitlab.invalid/o/r",
      "https://github.com.example.com/o/r",
      "https://github.com:443/o/r",
      "https://github.com/o",
      "https://github.com/o/r/pulls",
      " https://github.com/o/r",
      "file:///srv/r.git",
    ];
    for (const repoUrl of refused) expect(() => parseSettings({ ...minimal, repoUrl }), repoUrl).toThrow(/must be https:\/\/github\.com\/<owner>\/<repo>/u);
  });
});

describe("loadSettings", () => {
  let dir = "";
  afterEach(async () => {
    if (dir !== "") await rm(dir, { recursive: true, force: true });
    dir = "";
  });

  it("reads and validates a JSON file", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "shift-settings-"));
    const file = path.join(dir, "settings.json");
    // A work root that exists nowhere yet, outside every git work tree (a relative one would resolve inside the checkout).
    await writeFile(file, JSON.stringify({ ...minimal, workRoot: path.join(dir, "shift") }), "utf8");
    expect((await loadSettings(file)).pots).toHaveLength(1);
  });

  it("refuses a work root inside this repository or inside any other git work tree, where one git add would publish its ledger, runs and board", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "shift-settings-"));
    const file = path.join(dir, "settings.json");
    // A checkout's .git folder above the work root, and a linked worktree's .git file in it.
    const checkout = path.join(dir, "other-checkout");
    await mkdir(path.join(checkout, ".git"), { recursive: true });
    const worktree = path.join(dir, "linked-worktree");
    await mkdir(worktree);
    await writeFile(path.join(worktree, ".git"), "gitdir: ../other-checkout/.git/worktrees/w\n");
    const refused: readonly (readonly [string, RegExp])[] = [
      [path.join(REPO_ROOT, "night-shift-never-made"), /workRoot is inside the repository; keep it outside every git work tree/u],
      [path.join(checkout, "deep", "night-shift"), /workRoot is inside a git work tree \(a \.git in it or a folder above it\)/u],
      [worktree, /workRoot is inside a git work tree/u],
    ];
    for (const [workRoot, said] of refused) {
      await writeFile(file, JSON.stringify({ ...minimal, workRoot }), "utf8");
      await expect(loadSettings(file), workRoot).rejects.toThrow(said);
    }
    // The same settings, with a work root no work tree holds, load: the folder alone was the reason.
    await writeFile(file, JSON.stringify({ ...minimal, workRoot: path.join(dir, "outside", "night-shift") }), "utf8");
    expect((await loadSettings(file)).workRoot).toBe(path.join(dir, "outside", "night-shift"));
  });
});
