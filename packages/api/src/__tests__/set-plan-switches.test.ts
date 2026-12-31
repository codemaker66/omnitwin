import { describe, expect, it, vi } from "vitest";
import type { DatabaseConnection } from "../db/client.js";
import { runSwitchOperator, switchArguments } from "../scripts/set-plan-switches.js";

// ---------------------------------------------------------------------------
// The operator's command for the switches that open saving and sending (T-926,
// T-1052), without a database: what it accepts, what it refuses, and that
// nothing connects before the command line and the target are checked. What it
// reads and writes is plan-switches-postgres.test.ts.
// ---------------------------------------------------------------------------

const HOST = "db.example.test";
const URL_THERE = `postgresql://reader:hunter2@${HOST}:5432/plans`;

describe("the switches' command line", () => {
  it("reads the switches when no change is named", () => {
    expect(switchArguments(["--host", HOST])).toEqual({ host: HOST, change: {}, by: null, apply: false });
  });

  it("takes a change with who makes it, and makes it only with --apply", () => {
    expect(switchArguments(["--host", HOST, "--save", "open", "--by", " the release owner "]))
      .toEqual({ host: HOST, change: { saveRoute: "open" }, by: "the release owner", apply: false });
    expect(switchArguments(["--apply", "--by", "the release owner", "--save", "closed", "--adoption", "closed", "--host", HOST]))
      .toEqual({ host: HOST, change: { saveRoute: "closed", adoption: "closed" }, by: "the release owner", apply: true });
  });

  it("turns saving and sending by their own names, one without the other or both together", () => {
    const change = (...turned: readonly string[]) => switchArguments(["--host", HOST, "--by", "the release owner", ...turned]).change;
    // What is not named is not in the change at all, so that it stays as it stands.
    expect(change("--send", "open")).toEqual({ sendRoute: "open" });
    expect(Object.keys(change("--send", "closed"))).toEqual(["sendRoute"]);
    expect(Object.keys(change("--save", "closed"))).toEqual(["saveRoute"]);
    expect(change("--save", "closed", "--send", "open")).toEqual({ saveRoute: "closed", sendRoute: "open" });
  });

  it("refuses everything else, and adoption above all", () => {
    const refused: readonly (readonly [readonly string[], RegExp])[] = [
      [[], /--host must name/u],
      [["--save", "open", "--by", "the release owner"], /--host must name/u],
      [["--host"], /--host needs a value/u],
      [["--host", "--save", "open"], /--host needs a value/u],
      [["--host", HOST, "--save", "yes", "--by", "x"], /--save is open or closed/u],
      [["--host", HOST, "--send", "yes", "--by", "x"], /--send is open or closed/u],
      [["--host", HOST, "--send", "--by", "x"], /--send needs a value/u],
      [["--host", HOST, "--send", "open"], /--by must say who/u],
      [["--host", HOST, "--send", "open", "--send", "closed", "--by", "x"], /--send is given twice/u],
      [["--host", HOST, "--adoption", "open", "--by", "x"], /only be closed/u],
      [["--host", HOST, "--adoption", "named", "--by", "x"], /only be closed/u],
      [["--host", HOST, "--save", "open"], /--by must say who/u],
      [["--host", HOST, "--save", "open", "--by", "somebody@example.test"], /holds no address/u],
      [["--host", HOST, "--save", "open", "--by", "x".repeat(81)], /up to 80 characters/u],
      [["--host", HOST, "--apply"], /Name what to change: --save, --send or --adoption/u],
      [["--host", HOST, "--by", "the release owner"], /Name what to change/u],
      [["--host", HOST, "--save", "open", "--save", "closed", "--by", "x"], /--save is given twice/u],
      [["--host", HOST, "--force"], /Unknown option --force/u],
      [["--host", HOST, "open"], /Every word belongs to an option: --host, --save, --send, --adoption, --by, --apply/u],
    ];
    for (const [argv, words] of refused) expect(() => switchArguments(argv), argv.join(" ")).toThrow(words);
  });
});

describe("the switches' command", () => {
  const output = () => {
    const said: string[] = [];
    const failed: string[] = [];
    return { said, failed, to: { log: (line: string) => { said.push(line); }, error: (line: string) => { failed.push(line); } } };
  };

  it("connects to nothing until the command line and the target are right, and repeats neither the address nor its password", async () => {
    const connect = vi.fn((): DatabaseConnection => { throw new Error("connected"); });
    for (const [argv, url] of [
      [["--host", HOST, "--adoption", "open", "--by", "x"], URL_THERE],
      [["--host", "another.example.test"], URL_THERE],
      [["--host", HOST], undefined],
      [["--host", HOST], `${URL_THERE}?host=another.example.test`],
    ] as const) {
      const { said, failed, to } = output();
      expect(await runSwitchOperator(argv, { DATABASE_URL: url }, connect, to)).toBe(1);
      expect(said).toEqual([]);
      expect(failed).toHaveLength(1);
      expect(failed[0]).not.toContain("hunter2");
    }
    expect(connect).not.toHaveBeenCalled();
  });

  it("a database's own words never reach the operator's screen, and the connection is given back", async () => {
    const close = vi.fn(() => Promise.resolve());
    const db = { select: () => { throw new Error(`password authentication failed for ${URL_THERE}`); } };
    const { said, failed, to } = output();
    expect(await runSwitchOperator(["--host", HOST], { DATABASE_URL: URL_THERE }, () => ({ db, close }) as never, to)).toBe(1);
    expect(said).toEqual([]);
    expect(failed.map((line) => JSON.parse(line) as unknown))
      .toEqual([{ status: "failed", reason: "The switches could not be read or changed; read them again before anything else" }]);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
