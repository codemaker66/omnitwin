import { createConnection } from "node:net";
import { describe, expect, it } from "vitest";
import { FUZZ_DATABASE_VARIABLE, fuzzDatabaseUrl, fuzzEnvironment, refuseTheOutside } from "../scripts/fuzz/target.js";

// ---------------------------------------------------------------------------
// The fence round the API's fuzzer (scripts/fuzz-api.ts). It empties its
// database and sends thousands of writes as every role, so the one database it
// may use, what its API may see and where it may connect are held here.
// ---------------------------------------------------------------------------

const TARGET = "postgresql://postgres:postgres@127.0.0.1:55476/venviewer_fuzz_test";

describe("the API's fuzzer: its database", () => {
  it("accepts its own disposable database on this machine, on any port", () => {
    expect(fuzzDatabaseUrl(TARGET)).toBe(TARGET);
    expect(fuzzDatabaseUrl(TARGET.replace("55476", "5432"))).toContain(":5432/");
  });

  const refused: readonly (readonly [string, string | undefined])[] = [
    ["none at all", undefined],
    ["an empty one", ""],
    ["another database on this machine", TARGET.replace("venviewer_fuzz_test", "venviewer_journeys_test")],
    ["a name that only begins like its own", `${TARGET}_2`],
    ["another host", TARGET.replace("127.0.0.1", "db.example.test")],
    ["this machine by name, which could be made to mean another", TARGET.replace("127.0.0.1", "localhost")],
    ["a host put in as a setting", `${TARGET}?host=db.example.test`],
    ["another password", TARGET.replace("postgres:postgres", "postgres:another")],
    ["a space before it", ` ${TARGET}`],
    ["a line break after it", `${TARGET}\n`],
  ];
  it.each(refused)("refuses %s, and does not repeat the address", (_what, url) => {
    let said = "";
    try { fuzzDatabaseUrl(url); } catch (error) { said = error instanceof Error ? error.message : ""; }
    expect(said).toContain(FUZZ_DATABASE_VARIABLE);
    expect(said).not.toContain("example.test");
    expect(said).not.toContain("another");
  });
});

describe("the API's fuzzer: what its API sees", () => {
  it("keeps where programs are, and none of the machine's own keys or addresses", () => {
    const seen = fuzzEnvironment(TARGET, { PATH: "/bin", DATABASE_URL: "postgresql://live", R2_SECRET_ACCESS_KEY: "live", RESEND_API_KEY: "live", ANTHROPIC_API_KEY: "live", STRIPE_SECRET_KEY: "live" }, "/nowhere/none");
    expect(seen["PATH"]).toBe("/bin");
    expect(seen["DATABASE_URL"]).toBe(TARGET);
    expect(seen["DOTENV_CONFIG_PATH"]).toBe("/nowhere/none");
    expect(Object.values(seen)).not.toContain("live");
    expect(seen).not.toHaveProperty("RESEND_API_KEY");
  });
});

describe("the API's fuzzer: where it may connect", () => {
  it("lets nothing out: a connection to another host fails at once, and the host is kept for the report", async () => {
    const refusedHosts = refuseTheOutside();
    const code = await new Promise<unknown>((done) => {
      createConnection({ host: "outside.example.test", port: 443 }).on("error", (error) => { done(Reflect.get(error, "code")); });
    });
    expect(code).toBe("ECONNREFUSED");
    expect([...refusedHosts]).toEqual(["outside.example.test"]);
  });
});
