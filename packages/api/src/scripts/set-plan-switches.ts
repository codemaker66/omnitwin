import { createDbConnection, type DatabaseConnection } from "../db/client.js";
import { operatorArguments, startedWithThisFile } from "../lib/operator-script.js";
import { setPlanSwitches, storedPlanSwitches, whatStopsOpening, type PlanSwitchesChange, type StoredPlanSwitches } from "../services/plan-switches.js";
import { ReverseRefused, checkTarget, type OperatorOutput } from "./reverse-data-migration.js";

// ---------------------------------------------------------------------------
// OPERATOR-RUN: show or turn the switches that open saving a plan as one
// document (T-926; docs/engineering/studio-bridge.md, 8.5) and sending one to
// its venue (T-1052).
//
//   - With no change named it reads the one row and prints it.
//   - A change is printed and not made, unless --apply is given with it.
//   - --by says who turns it, in words ("the release owner"), and is stored
//     beside the change. It holds no address: the row is read by whoever runs
//     this.
//   - --save and --send are two acts: turning one leaves the other as it is.
//     With saving closed and sending open, a plan still goes to the venue as
//     it was last saved.
//   - Adoption can only be closed here. This version turns no row plan into a
//     document plan, so opening it would say of a plan that it can be changed
//     while every save of it is refused.
//   - Saving, and sending, is opened only on a database whose tables that it
//     writes have the triggers that this version's migrations put there, no
//     other, and each of them running. What is not so is named, with --apply
//     and without it, and then neither is turned. Closing asks nothing.
//   - Opening a switch on production is the owner's decision, given for that
//     run. Once one has been opened the API is never rolled back past the
//     release that brought this file (docs/operations/deploy-flow-current.md).
//   - It must name its target: --host must equal the host DATABASE_URL
//     connects to, as for reverse-data-migration.ts, whose check this uses.
//     The URL comes from the environment only (no .env file is read) and is
//     never printed.
//
// In the API's container (the service's own DATABASE_URL):
//   node --conditions=omnitwin-dist dist/scripts/set-plan-switches.js --host <host>
//   node --conditions=omnitwin-dist dist/scripts/set-plan-switches.js --host <host> --save open --by "<who>"
//   node --conditions=omnitwin-dist dist/scripts/set-plan-switches.js --host <host> --save open --by "<who>" --apply
//   node --conditions=omnitwin-dist dist/scripts/set-plan-switches.js --host <host> --send open --by "<who>" --apply
// ---------------------------------------------------------------------------

export interface SwitchArguments {
  readonly host: string;
  readonly change: PlanSwitchesChange;
  /** Who turns it; null when nothing is asked to change. */
  readonly by: string | null;
  readonly apply: boolean;
}

const WITH_A_VALUE: ReadonlySet<string> = new Set(["--host", "--save", "--send", "--adoption", "--by"]);
const WHO_MOST = 80;

/** The options as typed, each once, or a refusal that names the option and never repeats a value. */
function options(argv: readonly string[]): ReadonlyMap<string, string> {
  const read = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index] ?? "";
    if (name !== "--apply" && !WITH_A_VALUE.has(name)) {
      throw new ReverseRefused(name.startsWith("--") ? `Unknown option ${name}` : "Every word belongs to an option: --host, --save, --send, --adoption, --by, --apply");
    }
    if (read.has(name)) throw new ReverseRefused(`${name} is given twice`);
    if (name === "--apply") {
      read.set(name, "");
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--") || value.trim() === "") throw new ReverseRefused(`${name} needs a value`);
    read.set(name, value.trim());
    index += 1;
  }
  return read;
}

/** `--host <host> [--save open|closed] [--send open|closed] [--adoption closed] [--by "<who>"] [--apply]`; refuses anything else. */
export function switchArguments(argv: readonly string[]): SwitchArguments {
  const read = options(argv);
  const host = read.get("--host");
  if (host === undefined) throw new ReverseRefused("--host must name the database host this runs against");
  const save = read.get("--save");
  if (save !== undefined && save !== "open" && save !== "closed") throw new ReverseRefused("--save is open or closed");
  const send = read.get("--send");
  if (send !== undefined && send !== "open" && send !== "closed") throw new ReverseRefused("--send is open or closed");
  const adoption = read.get("--adoption");
  if (adoption !== undefined && adoption !== "closed") {
    throw new ReverseRefused("--adoption can only be closed: this version turns no row plan into a document plan");
  }
  const change: PlanSwitchesChange = {
    ...(save === undefined ? {} : { saveRoute: save }), ...(send === undefined ? {} : { sendRoute: send }), ...(adoption === undefined ? {} : { adoption }),
  };
  const by = read.get("--by") ?? null;
  const apply = read.has("--apply");
  if (Object.keys(change).length === 0) {
    if (apply || by !== null) throw new ReverseRefused("Name what to change: --save, --send or --adoption");
    return { host, change, by: null, apply: false };
  }
  if (by === null) throw new ReverseRefused("--by must say who turns the switch");
  if (by.length > WHO_MOST || by.includes("@")) throw new ReverseRefused(`--by is up to ${String(WHO_MOST)} characters and holds no address`);
  return { host, change, by, apply };
}

/** What a run may say of itself. */
type SwitchReport =
  | { readonly status: "as they stand"; readonly switches: StoredPlanSwitches | null }
  | { readonly status: "nothing changed: add --apply to make the change"; readonly switches: StoredPlanSwitches | null; readonly change: PlanSwitchesChange }
  | { readonly status: "changed"; readonly before: StoredPlanSwitches | null; readonly switches: StoredPlanSwitches };

/** Reads the row and, with --apply, makes the change. Refuses to open saving or sending on a database that would not keep what it writes as this version writes it. */
export async function runSwitches(db: DatabaseConnection["db"], args: SwitchArguments): Promise<SwitchReport> {
  const before = await storedPlanSwitches(db);
  if (args.by === null) return { status: "as they stand", switches: before };
  const refused: string[] = [];
  for (const [act, word, said] of [["saving", args.change.saveRoute, "Saving"], ["sending", args.change.sendRoute, "Sending"]] as const) {
    const stops = word === "open" ? await whatStopsOpening(db, act) : [];
    if (stops.length > 0) refused.push(`${said} is not opened. ${stops.join(". ")}.`);
  }
  if (refused.length > 0) throw new ReverseRefused(refused.join(" "));
  if (!args.apply) return { status: "nothing changed: add --apply to make the change", switches: before, change: args.change };
  return { status: "changed", before, switches: await setPlanSwitches(db, args.change, args.by) };
}

/**
 * The operator's command as the script runs it. Returns the exit code. Nothing
 * connects before the command line and the target are checked, and a failure
 * reports one bounded line: a refusal in its own words, and anything else
 * without them, since a driver's words may name the database.
 */
export async function runSwitchOperator(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  connect: (databaseUrl: string) => DatabaseConnection,
  output: OperatorOutput,
): Promise<number> {
  let connection: DatabaseConnection | undefined;
  try {
    const args = switchArguments(argv);
    connection = connect(checkTarget(env["DATABASE_URL"], args.host));
    output.log(JSON.stringify(await runSwitches(connection.db, args), null, 2));
    return 0;
  } catch (error: unknown) {
    const reason = error instanceof ReverseRefused ? error.message : "The switches could not be read or changed; read them again before anything else";
    output.error(JSON.stringify({ status: "failed", reason }));
    return 1;
  } finally {
    await connection?.close().catch(() => undefined);
  }
}

if (startedWithThisFile(process.argv[1], import.meta.url)) {
  void runSwitchOperator(operatorArguments(process.argv), process.env, (databaseUrl) => createDbConnection(databaseUrl), {
    // eslint-disable-next-line no-console -- what the operator asked to see
    log: (line) => { console.log(line); },
    // eslint-disable-next-line no-console -- deliberately bounded operator error
    error: (line) => { console.error(line); },
  }).then((code) => { process.exitCode = code; });
}
