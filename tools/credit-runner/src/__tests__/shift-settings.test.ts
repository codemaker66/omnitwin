import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { REPO_URL } from "../sandbox/brief.js";
import { loadSettings, parseSettings } from "../shift/settings.js";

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
    await writeFile(file, JSON.stringify(minimal), "utf8");
    expect((await loadSettings(file)).pots).toHaveLength(1);
  });
});
