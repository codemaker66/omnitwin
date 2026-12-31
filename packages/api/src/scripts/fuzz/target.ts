import { Socket } from "node:net";
import { Client } from "pg";
import { keptFromTheMachine } from "../journeys-stack-target.js";

// ---------------------------------------------------------------------------
// Where the API's fuzzer may run: against one disposable database on this
// machine, with an environment of its own, and with no way out.
//
// It sends thousands of hostile requests as every role, and writes and deletes
// whatever they reach. So its database is one name that exists for nothing
// else, on 127.0.0.1, taken only from its own variable; the API it starts sees
// only the settings written here (no env file, no key from the machine, in the
// way of journeys-stack-target.ts); and a connection to anywhere but this
// machine is refused inside the process.
// ---------------------------------------------------------------------------

export const FUZZ_DATABASE_VARIABLE = "VENVIEWER_FUZZ_DATABASE_URL";
export const FUZZ_DATABASE = "venviewer_fuzz_test";

const REFUSAL = `The fuzzer needs ${FUZZ_DATABASE_VARIABLE}, written exactly as postgresql://postgres:postgres@127.0.0.1:<port>/${FUZZ_DATABASE}, and empties that database`;

/** The fuzzer's database, or an error that never repeats the address. The driver reads it too, before any connection. */
export function fuzzDatabaseUrl(raw: string | undefined): string {
  const port = /^postgresql:\/\/postgres:postgres@127\.0\.0\.1:([1-9]\d{3,4})\/venviewer_fuzz_test$/u.exec(raw ?? "")?.[1];
  if (raw === undefined || port === undefined) throw new Error(REFUSAL);
  const driver = new Client({ connectionString: raw });
  if (driver.host !== "127.0.0.1" || driver.port !== Number(port) || driver.database !== FUZZ_DATABASE || driver.user !== "postgres") throw new Error(REFUSAL);
  return raw;
}

const NOT_A_KEY = "fuzzer-stand-in";

/** The whole environment of the API under test. Storage is set up with words that are no keys, so that its routes run;
 *  what they would send leaves nowhere (refuseTheOutside). */
export function fuzzEnvironment(target: string, inherited: NodeJS.ProcessEnv, noEnvFile: string): Record<string, string> {
  return {
    ...keptFromTheMachine(inherited),
    NODE_ENV: "test",
    DATABASE_URL: fuzzDatabaseUrl(target),
    CORS_ORIGINS: "http://127.0.0.1:5183",
    FRONTEND_URL: "http://127.0.0.1:5183",
    JOBS_WORKER: "off",
    // Without one the sign-in webhook refuses everything with a 500, on purpose; with one, what is not signed gets a 400.
    CLERK_WEBHOOK_SECRET: "whsec_testSecretForUnitTests123456",
    R2_ACCOUNT_ID: NOT_A_KEY, R2_ACCESS_KEY_ID: `${NOT_A_KEY}-public`, R2_SECRET_ACCESS_KEY: NOT_A_KEY, R2_BUCKET_NAME: "fuzz-public", R2_PUBLIC_URL: "https://storage.invalid",
    PRIVATE_UPLOADS_R2_ACCOUNT_ID: NOT_A_KEY, PRIVATE_UPLOADS_R2_ACCESS_KEY_ID: `${NOT_A_KEY}-private`,
    PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY: NOT_A_KEY, PRIVATE_UPLOADS_R2_BUCKET: "fuzz-private",
    DOTENV_CONFIG_PATH: noEnvFile,
    DOTENV_KEY: "",
  };
}

const HERE = new Set(["127.0.0.1", "::1", "localhost"]);

/** Where a socket is asked to go: connect(options), connect(port, host) and connect(path), and Node's own [options, done]. */
function hostOf(parameters: readonly unknown[]): string {
  const first: unknown = Array.isArray(parameters[0]) ? parameters[0][0] : parameters[0];
  if (typeof first === "object" && first !== null) {
    if ("path" in first && typeof first.path === "string") return "localhost";
    return "host" in first && typeof first.host === "string" ? first.host : "localhost";
  }
  return typeof parameters[1] === "string" ? parameters[1] : "localhost";
}

/** From here on this process connects to this machine only. Returns the hosts it was asked for and refused. */
export function refuseTheOutside(): ReadonlySet<string> {
  const refused = new Set<string>();
  const connect: unknown = Reflect.get(Socket.prototype, "connect");
  if (typeof connect !== "function") throw new Error("This Node has no socket to guard");
  Reflect.set(Socket.prototype, "connect", function guarded(this: Socket, ...parameters: unknown[]): unknown {
    const host = hostOf(parameters);
    if (HERE.has(host)) {
      const connected: unknown = Reflect.apply(connect, this, parameters);
      return connected;
    }
    refused.add(host);
    process.nextTick(() => this.destroy(Object.assign(new Error("The fuzzer lets nothing leave this machine"), { code: "ECONNREFUSED" })));
    return this;
  });
  return refused;
}
