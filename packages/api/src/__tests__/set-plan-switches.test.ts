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
const PLAN = "5e4f0a2c-7b1d-4c3e-9f20-6a8b1c2d3e4f";
const OTHER_PLAN = "0b7c4e21-6f3a-4d58-9e12-a4c7f0d3b601";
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

  it("turns saving, sending and keeping guests by their own names, one without the others or all together", () => {
    const change = (...turned: readonly string[]) => switchArguments(["--host", HOST, "--by", "the release owner", ...turned]).change;
    // What is not named is not in the change at all, so that it stays as it stands.
    expect(change("--send", "open")).toEqual({ sendRoute: "open" });
    expect(Object.keys(change("--send", "closed"))).toEqual(["sendRoute"]);
    expect(Object.keys(change("--save", "closed"))).toEqual(["saveRoute"]);
    expect(change("--save", "closed", "--send", "open")).toEqual({ saveRoute: "closed", sendRoute: "open" });
    expect(change("--guests", "open")).toEqual({ guestsRoute: "open" });
    expect(Object.keys(change("--guests", "closed"))).toEqual(["guestsRoute"]);
    expect(change("--guests", "closed", "--save", "open", "--send", "open")).toEqual({ saveRoute: "open", sendRoute: "open", guestsRoute: "closed" });
  });

  it("opens adoption to the plans named, by their ids, and to no others", () => {
    const change = (...turned: readonly string[]) => switchArguments(["--host", HOST, "--by", "the release owner", ...turned]).change;
    expect(change("--adoption", "named", "--plans", PLAN)).toEqual({ adoption: { named: [PLAN] } });
    // As an operator may paste them: with a space after the comma, in capitals.
    expect(change("--plans", `${PLAN}, ${OTHER_PLAN.toUpperCase()}`, "--adoption", "named", "--save", "open")).toEqual({ saveRoute: "open", adoption: { named: [PLAN, OTHER_PLAN] } });
  });

  it("refuses everything else, and adoption of every plan above all, in one sentence that says why", () => {
    const refused: readonly (readonly [readonly string[], RegExp])[] = [
      [[], /--host must name/u],
      [["--save", "open", "--by", "the release owner"], /--host must name/u],
      [["--host"], /--host needs a value/u],
      [["--host", "--save", "open"], /--host needs a value/u],
      [["--host", HOST, "--save", "yes", "--by", "x"], /--save is open or closed/u],
      [["--host", HOST, "--send", "yes", "--by", "x"], /--send is open or closed/u],
      [["--host", HOST, "--send", "--by", "x"], /--send needs a value/u],
      [["--host", HOST, "--guests", "yes", "--by", "x"], /--guests is open or closed/u],
      [["--host", HOST, "--guests", "--by", "x"], /--guests needs a value/u],
      [["--host", HOST, "--guests", "open"], /--by must say who/u],
      [["--host", HOST, "--guests", "open", "--guests", "closed", "--by", "x"], /--guests is given twice/u],
      [["--host", HOST, "--send", "open"], /--by must say who/u],
      [["--host", HOST, "--send", "open", "--send", "closed", "--by", "x"], /--send is given twice/u],
      [["--host", HOST, "--adoption", "open", "--by", "x"], /^--adoption is not opened to every plan in this version: the numbers people saw on an older plan's tables are not settled with Studio \(contract 10\), and the guard on opening \(8\.5\) asks for that first$/u],
      [["--host", HOST, "--adoption", "open", "--plans", PLAN, "--by", "x"], /not opened to every plan/u],
      [["--host", HOST, "--adoption", "some", "--by", "x"], /--adoption is closed or named/u],
      [["--host", HOST, "--adoption", "named", "--by", "x"], /--adoption named needs --plans/u],
      [["--host", HOST, "--adoption", "named", "--plans", "--by", "x"], /--plans needs a value/u],
      [["--host", HOST, "--adoption", "closed", "--plans", PLAN, "--by", "x"], /--plans goes with --adoption named/u],
      [["--host", HOST, "--save", "open", "--plans", PLAN, "--by", "x"], /--plans goes with --adoption named/u],
      [["--host", HOST, "--plans", PLAN], /--plans goes with --adoption named/u],
      // An id that is none is named by its place, never repeated.
      [["--host", HOST, "--adoption", "named", "--plans", `${PLAN},the-dinner`, "--by", "x"], /^(?!.*the-dinner).*number 2 is none$/u],
      [["--host", HOST, "--adoption", "named", "--plans", `${PLAN},`, "--by", "x"], /number 2 is none/u],
      [["--host", HOST, "--adoption", "named", "--plans", PLAN], /--by must say who/u],
      [["--host", HOST, "--save", "open"], /--by must say who/u],
      [["--host", HOST, "--save", "open", "--by", "somebody@example.test"], /holds no address/u],
      [["--host", HOST, "--save", "open", "--by", "x".repeat(81)], /up to 80 characters/u],
      [["--host", HOST, "--apply"], /Name what to change: --save, --send, --guests or --adoption/u],
      [["--host", HOST, "--by", "the release owner"], /Name what to change/u],
      [["--host", HOST, "--save", "open", "--save", "closed", "--by", "x"], /--save is given twice/u],
      [["--host", HOST, "--force"], /Unknown option --force/u],
      [["--host", HOST, "open"], /Every word belongs to an option: --host, --save, --send, --guests, --adoption, --plans, --by, --apply/u],
      [["--host", HOST, "--adoption", "named", "--plans", `${PLAN},`, OTHER_PLAN, "--by", "x"], /Every word belongs to an option/u],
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
      [["--host", HOST, "--adoption", "named", "--by", "x"], URL_THERE],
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
