import { createDbConnection, type DatabaseConnection } from "../db/client.js";
import { operatorArguments, startedWithThisFile } from "../lib/operator-script.js";
import { PlanIdRefSchema } from "../services/plan-access.js";
import { plansThere, setPlanSwitches, storedPlanSwitches, whatStopsOpening, type PlanSwitchesChange, type StoredPlanSwitches } from "../services/plan-switches.js";
import { ReverseRefused, checkTarget, type OperatorOutput } from "./reverse-data-migration.js";

// ---------------------------------------------------------------------------
// OPERATOR-RUN: show or turn the switches that open saving a plan as one
// document (T-926; docs/engineering/studio-bridge.md, 8.5), sending one to
// its venue (T-1052) and keeping guests' names and needs with one (section 7).
//
//   - With no change named it reads the one row and prints it.
//   - A change is printed and not made, unless --apply is given with it.
//   - --by says who turns it, in words ("the release owner"), and is stored
//     beside the change. It holds no address: the row is read by whoever runs
//     this.
//   - --save, --send and --guests are three acts: turning one leaves the
//     others as they are. With saving closed and sending open, a plan still
//     goes to the venue as it was last saved.
//   - --guests is opened last (7.8): first the privacy page says what is kept
//     and is live, and the page that shows people the notice is out. This
//     cannot see either, so whoever opens it has looked. Closing it stops
//     names from being saved and from being shown, at once and for everybody;
//     what is kept stays until its day, and goes then all the same.
//   - Adoption (an older plan becomes a plan of the new planner at its first
//     save there, and the older planner can then only show it) is closed here,
//     or opened to the plans named with --plans: at least one, each by its id,
//     each there, and none a visitor's that belongs to nobody yet. They are the
//     whole list: a plan named before and not now is closed to it again. It is
//     never opened to every plan in this version, and the refusal says why.
//     A plan that was taken over goes to its venue by the new sending and by
//     nothing else, so adoption is refused while sending is closed.
//   - Each is opened only on a database whose tables that it writes have the
//     triggers that this version's migrations put there, no other, and each of
//     them running. What is not so is named, with --apply and without it, and
//     then nothing of what was asked is turned. Closing asks nothing.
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
//   node --conditions=omnitwin-dist dist/scripts/set-plan-switches.js --host <host> --guests open --by "<who>" --apply
//   node --conditions=omnitwin-dist dist/scripts/set-plan-switches.js --host <host> --adoption named --plans <id>,<id> --by "<who>" --apply
// ---------------------------------------------------------------------------

export interface SwitchArguments {
  readonly host: string;
  readonly change: PlanSwitchesChange;
  /** Who turns it; null when nothing is asked to change. */
  readonly by: string | null;
  readonly apply: boolean;
}

const WITH_A_VALUE: ReadonlySet<string> = new Set(["--host", "--save", "--send", "--guests", "--adoption", "--plans", "--by"]);
const WHO_MOST = 80;

/** The options as typed, each once, or a refusal that names the option and never repeats a value. */
function options(argv: readonly string[]): ReadonlyMap<string, string> {
  const read = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index] ?? "";
    if (name !== "--apply" && !WITH_A_VALUE.has(name)) {
      throw new ReverseRefused(name.startsWith("--") ? `Unknown option ${name}` : "Every word belongs to an option: --host, --save, --send, --guests, --adoption, --plans, --by, --apply");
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

/** `--adoption closed`, or `--adoption named --plans <id>,<id>`. An id that is not one is refused by its place in the list. */
function adoptionNamed(read: ReadonlyMap<string, string>): PlanSwitchesChange["adoption"] {
  const adoption = read.get("--adoption");
  const plans = read.get("--plans");
  if (adoption === "open") {
    throw new ReverseRefused("--adoption is not opened to every plan in this version: the numbers people saw on an older plan's tables are not settled with Studio (contract 10), and the guard on opening (8.5) asks for that first");
  }
  if (adoption !== undefined && adoption !== "closed" && adoption !== "named") throw new ReverseRefused("--adoption is closed or named");
  if (adoption !== "named") {
    if (plans !== undefined) throw new ReverseRefused("--plans goes with --adoption named");
    return adoption;
  }
  if (plans === undefined) throw new ReverseRefused("--adoption named needs --plans with the plans' ids");
  return { named: plans.split(",").map((id, index) => {
    const one = PlanIdRefSchema.safeParse(id.trim());
    if (!one.success) throw new ReverseRefused(`--plans takes plans' ids with a comma between them, and number ${String(index + 1)} is none`);
    return one.data;
  }) };
}

/** One of the switches that are open or closed, as it was asked for. */
function openOrClosed(read: ReadonlyMap<string, string>, name: "--save" | "--send" | "--guests"): "open" | "closed" | undefined {
  const word = read.get(name);
  if (word !== undefined && word !== "open" && word !== "closed") throw new ReverseRefused(`${name} is open or closed`);
  return word;
}

/** `--host <host> [--save open|closed] [--send open|closed] [--guests open|closed] [--adoption closed|named] [--plans <id>,<id>] [--by "<who>"] [--apply]`; refuses anything else. */
export function switchArguments(argv: readonly string[]): SwitchArguments {
  const read = options(argv);
  const host = read.get("--host");
  if (host === undefined) throw new ReverseRefused("--host must name the database host this runs against");
  const [save, send, guests] = [openOrClosed(read, "--save"), openOrClosed(read, "--send"), openOrClosed(read, "--guests")];
  const adoption = adoptionNamed(read);
  const change: PlanSwitchesChange = {
    ...(save === undefined ? {} : { saveRoute: save }), ...(send === undefined ? {} : { sendRoute: send }),
    ...(guests === undefined ? {} : { guestsRoute: guests }), ...(adoption === undefined ? {} : { adoption }),
  };
  const by = read.get("--by") ?? null;
  const apply = read.has("--apply");
  if (Object.keys(change).length === 0) {
    if (apply || by !== null) throw new ReverseRefused("Name what to change: --save, --send, --guests or --adoption");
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

/**
 * What keeps an older plan from being taken over although the operator names it: no plan stands there, or it is a visitor's
 * (planSaveFactsOf, services/plan-access.ts). Naming either would open nothing, and nobody would see it. And with sending closed
 * the venue would never get a plan that was taken over: the older way of sending refuses one.
 */
async function whatStopsAdopting(db: DatabaseConnection["db"], named: readonly string[], sending: string | undefined): Promise<readonly string[]> {
  const stops: string[] = [];
  if (sending !== "open") stops.push("Sending is closed, and a plan that was taken over goes to its venue by nothing else");
  const there = await plansThere(db, named);
  const places = (isOne: (id: string) => boolean): string => named.flatMap((id, index) => (isOne(id) ? [String(index + 1)] : [])).join(", ");
  const missing = places((id) => !there.has(id));
  if (missing !== "") stops.push(`No plan stands under these of the ids named: number ${missing}`);
  const visitors = places((id) => there.get(id)?.visitors === true);
  if (visitors !== "") stops.push(`A visitor's plan is not taken over while it belongs to nobody, and these of the plans named are visitors': number ${visitors}`);
  return stops;
}

/** Reads the row and, with --apply, makes the change. Refuses to open what a database would not keep as this version writes it, and all of a change when one part of it is refused. */
export async function runSwitches(db: DatabaseConnection["db"], args: SwitchArguments): Promise<SwitchReport> {
  const before = await storedPlanSwitches(db);
  if (args.by === null) return { status: "as they stand", switches: before };
  const { saveRoute, sendRoute, guestsRoute, adoption } = args.change;
  const named = adoption === undefined || adoption === "closed" ? [] : adoption.named;
  const refused: string[] = [];
  const refuse = (what: string, stops: readonly string[]): void => { if (stops.length > 0) refused.push(`${what} is not opened. ${stops.join(". ")}.`); };
  if (saveRoute === "open") refuse("Saving", await whatStopsOpening(db, "saving"));
  if (sendRoute === "open") refuse("Sending", await whatStopsOpening(db, "sending"));
  if (guestsRoute === "open") refuse("Keeping guests", await whatStopsOpening(db, "keeping guests"));
  // An older plan is taken over by its first save, so the tables are those that saving writes.
  if (named.length > 0) refuse("Adoption", [...await whatStopsOpening(db, "saving"), ...await whatStopsAdopting(db, named, sendRoute ?? before?.sendRoute)]);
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
