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
//     unless that is where the mail provider's address points;
//   - so do card payments (journeys-card-stand-in.ts). Their provider's client
//     takes no other address, so what it sends is carried there, and the API is
//     not started unless it is and the key is the stand-in's.
// ---------------------------------------------------------------------------

import { Client } from "pg";

/** The stack's only input for its database. */
export const JOURNEYS_DATABASE_VARIABLE = "VENVIEWER_JOURNEYS_DATABASE_URL";

/** The pinned addresses of the stack, all on this machine. The web app's journeys know the same three. */
export const JOURNEYS_HOST = "127.0.0.1";

/** The one database the stack accepts, on the disposable cluster's loopback port. */
export const JOURNEYS_DATABASE = "venviewer_journeys_test";
export const JOURNEYS_DATABASE_PORT = "55477";

/**
 * The fixture's own user and password: written in the address, so the
 * driver never looks for a password elsewhere (a password file in the home
 * folder, an environment variable). They open only the disposable cluster.
 */
const JOURNEYS_DATABASE_USER = "postgres";
const JOURNEYS_DATABASE_PASSWORD = "postgres";

/** The stack's one database target, character for character. */
export const JOURNEYS_DATABASE_TARGET =
  `postgresql://${JOURNEYS_DATABASE_USER}:${JOURNEYS_DATABASE_PASSWORD}@${JOURNEYS_HOST}:${JOURNEYS_DATABASE_PORT}/${JOURNEYS_DATABASE}`;
export const JOURNEYS_API_PORT = 3183;
export const JOURNEYS_CONTROL_PORT = 3184;
export const JOURNEYS_WEB_ORIGIN = "http://127.0.0.1:5183";
export const JOURNEYS_API_ORIGIN = `http://${JOURNEYS_HOST}:${String(JOURNEYS_API_PORT)}`;
export const JOURNEYS_CONTROL_ORIGIN = `http://${JOURNEYS_HOST}:${String(JOURNEYS_CONTROL_PORT)}`;

/** What the stand-in mail provider is given as its key: a fixed word, not a credential. */
export const MAIL_STAND_IN_KEY = "journeys-stand-in";
/** Whom the journeys' venue writes as: a sending address of its own, without which no reply goes from its desk. */
export const JOURNEYS_MAIL_FROM = "Journey House <events@venue.test>";

/** What the stand-in card provider answers to, and signs its reports with: fixed words in the shape the API asks of a test key, not credentials. */
export const CARD_STAND_IN_KEY = "sk_test_stand_in_for_the_journeys";
export const CARD_STAND_IN_SIGNING_SECRET = "whsec_journeys_stand_in";

/** The journeys' venue, as addresses name it: the one venue whose clients the stack's API asks for a deposit by card. */
export const JOURNEYS_VENUE_SLUG = "journey-house";

const REFUSAL = `The journeys' stack requires its disposable ${JOURNEYS_HOST}:${JOURNEYS_DATABASE_PORT}/${JOURNEYS_DATABASE} target, written exactly as its README gives it, with the fixture's user and password and without URL parameters`;

/**
 * The stack's database target, or an error. It must be exactly
 * JOURNEYS_DATABASE_TARGET, character for character: the PostgreSQL driver
 * reads an address by rules of its own (a space before it sends the address
 * to another host; a host or port in the query string wins over the address's
 * own; an address with no password makes it look for one in a password file),
 * so nothing but the one address is accepted. It is then read by the driver
 * itself, before any connection, and must name this machine, the cluster's
 * port, the journeys' database and the fixture's credentials. Unset is
 * refused, not skipped. The error never repeats the address, which may carry
 * a password.
 */
export function journeysDatabaseUrl(raw: string | undefined): string {
  if (raw === undefined) throw new Error(`${JOURNEYS_DATABASE_VARIABLE} is required. ${REFUSAL}`);
  if (raw !== JOURNEYS_DATABASE_TARGET) throw new Error(REFUSAL);
  // Constructing a client opens nothing; it only reads the address as a connection would.
  const driver = new Client({ connectionString: raw });
  if (driver.host !== JOURNEYS_HOST || driver.port !== Number(JOURNEYS_DATABASE_PORT) || driver.database !== JOURNEYS_DATABASE
    || driver.user !== JOURNEYS_DATABASE_USER || driver.password !== JOURNEYS_DATABASE_PASSWORD) {
    throw new Error(REFUSAL);
  }
  return raw;
}

/**
 * What the stack was asked to do: serve the journeys (no argument) or check
 * itself (`--check`). Every other argument is refused before anything runs:
 * the API's env loader reads `dotenv_config_path=` and its kin from the
 * command line, so a stray word there could load a file of the machine's own
 * keys into the API.
 */
export function stackMode(argv: readonly string[]): "serve" | "check" {
  if (argv.length === 0) return "serve";
  if (argv.length === 1 && argv[0] === "--check") return "check";
  throw new Error("The journeys' stack takes no argument but --check, so nothing on its command line can point its API at an env file; it was started with others and nothing was changed");
}

/** The names the stack keeps from the machine it runs on: where programs and temporary files are, and nothing else. */
const KEPT_FROM_THE_MACHINE = new Set([
  "PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR",
  "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "LANG", "LC_ALL", "CI",
]);

/** The few names above, as the machine has them. The API's fuzzer keeps the same ones (fuzz/target.ts). */
export function keptFromTheMachine(inherited: NodeJS.ProcessEnv): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(inherited)) {
    if (value !== undefined && KEPT_FROM_THE_MACHINE.has(name.toUpperCase())) environment[name] = value;
  }
  return environment;
}

/**
 * The whole environment of the stack's API: the few names kept from the
 * machine, and the stack's own settings. Nothing else passes, so a database
 * address, a provider key or a signing secret set where the stack is started
 * cannot reach the API. `noEnvFile` is a path that cannot be a file: the API
 * loads an env file by that name and finds none.
 */
export function stackEnvironment(target: string, inherited: NodeJS.ProcessEnv, noEnvFile: string): Record<string, string> {
  return {
    ...keptFromTheMachine(inherited),
    NODE_ENV: "test",
    DATABASE_URL: journeysDatabaseUrl(target),
    PORT: String(JOURNEYS_API_PORT),
    CORS_ORIGINS: JOURNEYS_WEB_ORIGIN,
    FRONTEND_URL: JOURNEYS_WEB_ORIGIN,
    // Mail leaves through the provider's client, which is pointed at the stand-in on this machine.
    RESEND_API_KEY: MAIL_STAND_IN_KEY,
    RESEND_BASE_URL: JOURNEYS_CONTROL_ORIGIN,
    STRIPE_SECRET_KEY: CARD_STAND_IN_KEY,
    STRIPE_WEBHOOK_SECRET: CARD_STAND_IN_SIGNING_SECRET,
    STRIPE_DEPOSIT_VENUE_SLUG: JOURNEYS_VENUE_SLUG,
    EMAIL_FROM: JOURNEYS_MAIL_FROM,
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

/** Refuses unless the API is about to read the stand-in card provider's own two words, for the journeys' venue, and no key of a real one. */
export function requireCardStandIn(environment: Readonly<Record<string, string | undefined>>): void {
  if (environment["STRIPE_SECRET_KEY"] !== CARD_STAND_IN_KEY || environment["STRIPE_WEBHOOK_SECRET"] !== CARD_STAND_IN_SIGNING_SECRET
    || environment["STRIPE_DEPOSIT_VENUE_SLUG"] !== JOURNEYS_VENUE_SLUG) {
    throw new Error("The journeys' stack starts its API only with the words of its own stand-in card provider, for the journeys' venue");
  }
}

/** Refuses a database target the API is about to read that is not the stack's own. */
export function requireStackDatabase(environment: Readonly<Record<string, string | undefined>>): void {
  journeysDatabaseUrl(environment["DATABASE_URL"]);
  if (environment["NODE_ENV"] !== "test") throw new Error("The journeys' stack runs its API in test mode only");
}
