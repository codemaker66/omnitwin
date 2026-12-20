// ---------------------------------------------------------------------------
// Where the journeys' stack may run, as pure rules (scripts/journeys-stack.ts
// acts on them, and __tests__/journeys-stack-target.test.ts holds them).
//
// A journey does an office job in a real browser against this API and a real
// database, signed in by the test-only identity that NODE_ENV=test accepts. So
// the stack is fenced on every side:
//   - its database is one disposable target on this machine, taken from one
//     variable of its own and never from DATABASE_URL or an env file;
//   - the API it starts sees only the environment written here, so no key or
//     address from the machine it runs on reaches it;
//   - mail goes to a stand-in on this machine, and the API is not started
//     unless that is where the mail provider's address points.
// ---------------------------------------------------------------------------

/** The stack's only input for its database. */
export const JOURNEYS_DATABASE_VARIABLE = "VENVIEWER_JOURNEYS_DATABASE_URL";

/** The one database the stack accepts, on the disposable cluster's loopback port. */
export const JOURNEYS_DATABASE = "venviewer_journeys_test";
export const JOURNEYS_DATABASE_PORT = "55477";

/** The pinned addresses of the stack, all on this machine. The web app's journeys know the same three. */
export const JOURNEYS_HOST = "127.0.0.1";
export const JOURNEYS_API_PORT = 3183;
export const JOURNEYS_CONTROL_PORT = 3184;
export const JOURNEYS_WEB_ORIGIN = "http://127.0.0.1:5183";
export const JOURNEYS_API_ORIGIN = `http://${JOURNEYS_HOST}:${String(JOURNEYS_API_PORT)}`;
export const JOURNEYS_CONTROL_ORIGIN = `http://${JOURNEYS_HOST}:${String(JOURNEYS_CONTROL_PORT)}`;

/** What the stand-in mail provider is given as its key: a fixed word, not a credential. */
export const MAIL_STAND_IN_KEY = "journeys-stand-in";

const REFUSAL = `The journeys' stack requires its disposable ${JOURNEYS_HOST}:${JOURNEYS_DATABASE_PORT}/${JOURNEYS_DATABASE} target without URL parameters`;

/**
 * The stack's database target, or an error. It must be exactly a
 * `postgresql://` URL for 127.0.0.1:55477/venviewer_journeys_test with no
 * query string and no fragment: a PostgreSQL client takes its host and port
 * from the query string over the address's own, so an address that only looks
 * local is refused too. Unset is refused, not skipped. The error never repeats
 * the URL, which may carry a password.
 */
export function journeysDatabaseUrl(raw: string | undefined): string {
  if (raw === undefined) throw new Error(`${JOURNEYS_DATABASE_VARIABLE} is required. ${REFUSAL}`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${JOURNEYS_DATABASE_VARIABLE} is not a URL. ${REFUSAL}`);
  }
  if (url.protocol !== "postgresql:" || url.hostname !== JOURNEYS_HOST || url.port !== JOURNEYS_DATABASE_PORT
    || url.pathname !== `/${JOURNEYS_DATABASE}` || url.search !== "" || url.hash !== "") {
    throw new Error(REFUSAL);
  }
  return raw;
}

/** The names the stack keeps from the machine it runs on: where programs and temporary files are, and nothing else. */
const KEPT_FROM_THE_MACHINE = new Set([
  "PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR",
  "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "LANG", "LC_ALL", "CI",
]);

/**
 * The whole environment of the stack's API: the few names kept from the
 * machine, and the stack's own settings. Nothing else passes, so a database
 * address, a provider key or a signing secret set where the stack is started
 * cannot reach the API. `noEnvFile` is a path that cannot be a file: the API
 * loads an env file by that name and finds none.
 */
export function stackEnvironment(target: string, inherited: NodeJS.ProcessEnv, noEnvFile: string): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(inherited)) {
    if (value !== undefined && KEPT_FROM_THE_MACHINE.has(name.toUpperCase())) environment[name] = value;
  }
  return {
    ...environment,
    NODE_ENV: "test",
    DATABASE_URL: journeysDatabaseUrl(target),
    PORT: String(JOURNEYS_API_PORT),
    CORS_ORIGINS: JOURNEYS_WEB_ORIGIN,
    FRONTEND_URL: JOURNEYS_WEB_ORIGIN,
    // Mail leaves through the provider's client, which is pointed at the stand-in on this machine.
    RESEND_API_KEY: MAIL_STAND_IN_KEY,
    RESEND_BASE_URL: JOURNEYS_CONTROL_ORIGIN,
    JOBS_WORKER: "off",
    DOTENV_CONFIG_PATH: noEnvFile,
    DOTENV_KEY: "",
  };
}

/**
 * Refuses unless mail can only reach the stand-in: the provider's address is
 * the stack's own control port on this machine and the key is the stand-in's
 * fixed word. Checked on the environment the API is about to read.
 */
export function requireMailStandIn(environment: Readonly<Record<string, string | undefined>>): void {
  if (environment["RESEND_BASE_URL"] !== JOURNEYS_CONTROL_ORIGIN || environment["RESEND_API_KEY"] !== MAIL_STAND_IN_KEY) {
    throw new Error("The journeys' stack starts its API only with the mail provider pointed at its own stand-in on this machine");
  }
}

/** Refuses a database target the API is about to read that is not the stack's own. */
export function requireStackDatabase(environment: Readonly<Record<string, string | undefined>>): void {
  journeysDatabaseUrl(environment["DATABASE_URL"]);
  if (environment["NODE_ENV"] !== "test") throw new Error("The journeys' stack runs its API in test mode only");
}
