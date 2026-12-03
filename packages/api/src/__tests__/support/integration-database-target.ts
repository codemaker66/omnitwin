// ---------------------------------------------------------------------------
// The one database the API's integration suite (integration.test.ts) may use.
//
// The suite creates and deletes users, layouts, placed pieces and enquiries,
// and needs the seeded Trades Hall venue, so it has a database of its own on
// the disposable test cluster: never the migrated platform database the
// required gate runs over, and never DATABASE_URL or an env file. The rule
// follows the platform gate's (run-platform-postgres-tests.ts): one exact
// loopback target and no URL parameters, since a PostgreSQL client takes its
// host and port from the query string over the address's own
// (postgres-test-target-guards.test.ts).
// ---------------------------------------------------------------------------

/** The suite's only input: it never reads DATABASE_URL. */
export const INTEGRATION_TEST_DATABASE_VARIABLE = "VENVIEWER_INTEGRATION_TEST_DATABASE_URL";

/** The database the suite accepts, on the disposable cluster's loopback port. */
export const INTEGRATION_TEST_DATABASE = "venviewer_integration_test";

const REFUSAL = `The integration suite requires its disposable 127.0.0.1:55477/${INTEGRATION_TEST_DATABASE} target without URL parameters`;

/**
 * The integration suite's target. Unset, the suite skips: `undefined`. Set,
 * it must be exactly a `postgresql://` URL for 127.0.0.1:55477/
 * venviewer_integration_test with no query string or fragment, or this
 * throws, so a wrong target fails the run instead of skipping it. An empty
 * value is a wrong target, not an unset one. The error never repeats the URL,
 * which may carry a password.
 */
export function integrationTestDatabaseUrl(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${INTEGRATION_TEST_DATABASE_VARIABLE} is not a URL. ${REFUSAL}`);
  }
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55477"
    || url.pathname !== `/${INTEGRATION_TEST_DATABASE}` || url.search !== "" || url.hash !== "") {
    throw new Error(REFUSAL);
  }
  return raw;
}
