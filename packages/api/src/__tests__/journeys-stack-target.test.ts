import { Client } from "pg";
import { describe, expect, it } from "vitest";
import {
  journeysDatabaseUrl, requireCardStandIn, requireMailStandIn, requireStackDatabase, stackEnvironment, stackMode,
  CARD_STAND_IN_KEY, CARD_STAND_IN_SIGNING_SECRET, JOURNEYS_CONTROL_ORIGIN, JOURNEYS_DATABASE_TARGET, JOURNEYS_DATABASE_VARIABLE,
  JOURNEYS_VENUE_SLUG, JOURNEYS_WEB_ORIGIN, MAIL_STAND_IN_KEY,
} from "../scripts/journeys-stack-target.js";

// ---------------------------------------------------------------------------
// The fence round the journeys' stack (scripts/journeys-stack.ts). The stack
// empties its database before every run and starts an API that accepts the
// test-only identity, so the one target it may use, and the environment its
// API may see, are held here.
// ---------------------------------------------------------------------------

const TARGET = "postgresql://postgres:postgres@127.0.0.1:55477/venviewer_journeys_test";
const NO_ENV_FILE = "/nowhere/no-env-file";

describe("the journeys' stack: its database target", () => {
  it("accepts its one disposable target on this machine, and only as its README writes it", () => {
    expect(journeysDatabaseUrl(TARGET)).toBe(TARGET);
    expect(JOURNEYS_DATABASE_TARGET).toBe(TARGET);
  });

  it("refuses to run without a target, and never falls back to another variable", () => {
    expect(() => journeysDatabaseUrl(undefined)).toThrow(`${JOURNEYS_DATABASE_VARIABLE} is required`);
    expect(() => journeysDatabaseUrl("")).toThrow("requires its disposable 127.0.0.1:55477/venviewer_journeys_test target");
  });

  const unlikeItself: readonly (readonly [string, string])[] = [
    ["a space before it, which the driver reads as an address on another host", ` ${TARGET}`],
    ["a space after it, which the driver reads as another database's name", `${TARGET} `],
    ["a tab inside it", TARGET.replace("venviewer_", "venviewer_\t")],
    ["a line break after it", `${TARGET}\n`],
    ["no password, so the driver would look for one in a password file", "postgresql://postgres@127.0.0.1:55477/venviewer_journeys_test"],
    ["an empty password, which the driver treats as none", "postgresql://postgres:@127.0.0.1:55477/venviewer_journeys_test"],
    ["another password", "postgresql://postgres:another@127.0.0.1:55477/venviewer_journeys_test"],
    ["another user", "postgresql://owner:postgres@127.0.0.1:55477/venviewer_journeys_test"],
    ["the name written with an escape", "postgresql://postgres:postgres@127.0.0.1:55477/venviewer%5Fjourneys_test"],
    ["a trailing slash", `${TARGET}/`],
    ["the scheme in capitals", TARGET.replace("postgresql:", "POSTGRESQL:")],
  ];
  for (const [what, url] of unlikeItself) {
    it(`refuses its own address with ${what}`, () => {
      expect(() => journeysDatabaseUrl(url)).toThrow("requires its disposable 127.0.0.1:55477/venviewer_journeys_test target");
    });
  }

  it("the reason for refusing a space: the driver sends the address to another host, though it looks the same", () => {
    expect(new URL(` ${TARGET}`).hostname).toBe("127.0.0.1");
    expect(new Client({ connectionString: ` ${TARGET}` }).host).toBe("base");
    expect(new Client({ connectionString: `${TARGET} ` }).database).toBe("venviewer_journeys_test ");
  });

  it("the one target is read by the driver itself as this machine, the cluster's port, the journeys' database and the fixture's user and password", () => {
    const driver = new Client({ connectionString: journeysDatabaseUrl(TARGET) });
    expect({ host: driver.host, port: driver.port, database: driver.database, user: driver.user, password: driver.password })
      .toEqual({ host: "127.0.0.1", port: 55477, database: "venviewer_journeys_test", user: "postgres", password: "postgres" });
  });

  const refused: readonly (readonly [string, string])[] = [
    ["another database name on this machine", "postgresql://postgres@127.0.0.1:55477/venviewer_integration_test"],
    ["the development database", "postgresql://postgres@127.0.0.1:55477/omnitwin_dev"],
    ["a name that only begins like its own", "postgresql://postgres@127.0.0.1:55477/venviewer_journeys_test_2"],
    ["a host that is not this machine", "postgresql://postgres@db.example.test:55477/venviewer_journeys_test"],
    ["a private network address", "postgresql://postgres@10.0.0.5:55477/venviewer_journeys_test"],
    ["this machine by name", "postgresql://postgres@localhost:55477/venviewer_journeys_test"],
    ["this machine by its IPv6 address", "postgresql://postgres@[::1]:55477/venviewer_journeys_test"],
    ["another port, where a development database may listen", "postgresql://postgres@127.0.0.1:54329/venviewer_journeys_test"],
    ["no port", "postgresql://postgres@127.0.0.1/venviewer_journeys_test"],
    ["a host named in the query string", "postgresql://postgres@127.0.0.1:55477/venviewer_journeys_test?host=db.example.test&port=5432"],
    ["any other query string", "postgresql://postgres@127.0.0.1:55477/venviewer_journeys_test?sslmode=disable"],
    ["a fragment", "postgresql://postgres@127.0.0.1:55477/venviewer_journeys_test#x"],
    ["another scheme", "postgres://postgres@127.0.0.1:55477/venviewer_journeys_test"],
    ["a web address", "https://127.0.0.1:55477/venviewer_journeys_test"],
  ];
  for (const [what, url] of refused) {
    it(`refuses ${what}`, () => {
      expect(() => journeysDatabaseUrl(url)).toThrow("requires its disposable 127.0.0.1:55477/venviewer_journeys_test target");
    });
  }

  it("the reason for refusing a query string: a client takes its host from there, over the address's own", () => {
    const looksLocal = `${TARGET}?host=db.example.test&port=5432`;
    expect(new URL(looksLocal).hostname).toBe("127.0.0.1");
    expect(new Client({ connectionString: looksLocal }).host).toBe("db.example.test");
  });

  it("a refusal never repeats the address, which may carry a password", () => {
    const withPassword = "postgresql://owner:a-real-password@db.example.test:5432/production";
    let said = "";
    try {
      journeysDatabaseUrl(withPassword);
    } catch (error) {
      said = error instanceof Error ? error.message : "";
    }
    expect(said).not.toBe("");
    expect(said).not.toContain("a-real-password");
    expect(said).not.toContain("db.example.test");
  });
});

describe("the journeys' stack: what it may be asked", () => {
  it("serves with no argument, and checks itself with --check", () => {
    expect(stackMode([])).toBe("serve");
    expect(stackMode(["--check"])).toBe("check");
  });

  const stray: readonly (readonly [string, readonly string[]])[] = [
    ["an env file for the API to load", ["dotenv_config_path=/home/someone/.env"]],
    ["an env file beside --check", ["--check", "dotenv_config_path=/home/someone/.env"]],
    ["an env file that would override the stack's own settings", ["dotenv_config_override=true"]],
    ["a key to decrypt an env file", ["dotenv_config_DOTENV_KEY=dotenv://:key@x"]],
    ["--check twice", ["--check", "--check"]],
    ["any other word", ["--serve"]],
  ];
  for (const [what, argv] of stray) {
    it(`refuses ${what}, before anything runs`, () => {
      expect(() => stackMode(argv)).toThrow("takes no argument but --check");
    });
  }
});

describe("the journeys' stack: what its API may see", () => {
  const machine = {
    PATH: "/usr/bin",
    HOME: "/home/runner",
    CI: "true",
    DATABASE_URL: "postgresql://owner:a-real-password@db.example.test:5432/production",
    CLERK_SECRET_KEY: "a-clerk-key",
    RESEND_API_KEY: "a-mail-key",
    RESEND_BASE_URL: "https://mail.example.test",
    EMAIL_FROM: "Another Venue <office@sender.example.test>",
    EMAIL_REPLY_TO: "office@sender.example.test",
    STRIPE_SECRET_KEY: "a-payments-key",
    STRIPE_WEBHOOK_SECRET: "a-payments-signing-secret",
    STRIPE_DEPOSIT_VENUE_SLUG: "a-real-venue",
    SENTRY_DSN: "https://reports.example.test/1",
    AI_ASSISTANT_API_KEY: "a-model-key",
    NODE_ENV: "production",
    NODE_OPTIONS: "--require /somewhere/else.js",
  };

  it("keeps only where programs and temporary files are, and writes the rest itself", () => {
    const environment = stackEnvironment(TARGET, machine, NO_ENV_FILE);
    expect(environment).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/runner",
      CI: "true",
      NODE_ENV: "test",
      DATABASE_URL: TARGET,
      PORT: "3183",
      CORS_ORIGINS: JOURNEYS_WEB_ORIGIN,
      FRONTEND_URL: JOURNEYS_WEB_ORIGIN,
      RESEND_API_KEY: MAIL_STAND_IN_KEY,
      RESEND_BASE_URL: JOURNEYS_CONTROL_ORIGIN,
      STRIPE_SECRET_KEY: CARD_STAND_IN_KEY,
      STRIPE_WEBHOOK_SECRET: CARD_STAND_IN_SIGNING_SECRET,
      STRIPE_DEPOSIT_VENUE_SLUG: JOURNEYS_VENUE_SLUG,
      EMAIL_FROM: "Journey House <events@venue.test>",
      JOBS_WORKER: "off",
      DOTENV_CONFIG_PATH: NO_ENV_FILE,
      DOTENV_KEY: "",
    });
  });

  it("lets no key, address or mode of the machine through, whatever it is called", () => {
    const said = JSON.stringify(stackEnvironment(TARGET, machine, NO_ENV_FILE));
    for (const value of ["a-real-password", "a-clerk-key", "a-mail-key", "mail.example.test", "sender.example.test", "a-payments-key", "a-payments-signing-secret", "a-real-venue", "reports.example.test", "a-model-key", "production", "else.js"]) {
      expect(said).not.toContain(value);
    }
  });

  it("is never written for a target that is not the stack's own", () => {
    expect(() => stackEnvironment(machine.DATABASE_URL, machine, NO_ENV_FILE)).toThrow("requires its disposable");
  });

  it("the API is started only in test mode on the stack's own database", () => {
    const environment = stackEnvironment(TARGET, machine, NO_ENV_FILE);
    expect(() => { requireStackDatabase(environment); }).not.toThrow();
    expect(() => { requireStackDatabase({ ...environment, DATABASE_URL: machine.DATABASE_URL }); }).toThrow("requires its disposable");
    expect(() => { requireStackDatabase({ ...environment, NODE_ENV: "production" }); }).toThrow("test mode only");
  });

  it("the API is started only with mail pointed at the stand-in on this machine", () => {
    const environment = stackEnvironment(TARGET, machine, NO_ENV_FILE);
    expect(() => { requireMailStandIn(environment); }).not.toThrow();
    expect(() => { requireMailStandIn({ ...environment, RESEND_BASE_URL: "https://mail.example.test" }); }).toThrow("its own stand-in on this machine");
    expect(() => { requireMailStandIn({ ...environment, RESEND_BASE_URL: undefined }); }).toThrow("its own stand-in on this machine");
    expect(() => { requireMailStandIn({ ...environment, RESEND_API_KEY: "a-mail-key" }); }).toThrow("its own stand-in on this machine");
  });

  it("the API is started only with the stand-in card provider's own words, for the journeys' venue", () => {
    const environment = stackEnvironment(TARGET, machine, NO_ENV_FILE);
    expect(() => { requireCardStandIn(environment); }).not.toThrow();
    for (const name of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_DEPOSIT_VENUE_SLUG"] as const) {
      expect(() => { requireCardStandIn({ ...environment, [name]: machine[name] }); }, name).toThrow("its own stand-in card provider");
      expect(() => { requireCardStandIn({ ...environment, [name]: undefined }); }, name).toThrow("its own stand-in card provider");
    }
  });
});
