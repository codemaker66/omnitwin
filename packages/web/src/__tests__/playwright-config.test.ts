import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

const configUrl = pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), "../../playwright.config.ts"));
const snapshotSchema = z.object({
  baseURL: z.string(),
  webServer: z.object({
    command: z.string(),
    url: z.string(),
    reuseExistingServer: z.boolean(),
    stdout: z.enum(["pipe", "ignore"]).optional(),
  }).nullable(),
});
const resultsSchema = z.record(z.string(), z.union([snapshotSchema, z.object({ error: z.string() })]));
/** Each scenario's global setup, or null where the configuration names none. */
const globalSetupsSchema = z.record(z.string(), z.string().nullable());
/** How often each scenario tries a failing case again, and on which try it keeps a trace. */
const triesSchema = z.record(z.string(), z.object({ again: z.number(), trace: z.string() }));
const invalidPorts = ["", "0", "65536", "-1", "5199.5", "abc", "5199 && echo injected"];
const environments: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  default: {},
  selected: { E2E_PORT: "5199" },
  minimum: { E2E_PORT: "1" },
  maximum: { E2E_PORT: "65535" },
  preview: { E2E_WEB_SERVER: "preview", E2E_PORT: "unused" },
  external: { E2E_BASE_URL: "https://example.test", E2E_START_SERVER: "false", E2E_PORT: "unused" },
  existing: { E2E_PORT: "5199", E2E_START_SERVER: "false" },
  explicit: { E2E_PORT: "5199", E2E_BASE_URL: "http://localhost:5199" },
  ci: { CI: "true", E2E_PORT: "5199" },
  warmed: { E2E_WARM_UP: "1" },
  "warmed-ci": { CI: "true", E2E_WARM_UP: "1" },
  "warmed-preview": { E2E_WEB_SERVER: "preview", E2E_WARM_UP: "1" },
  built: { E2E_WEB_SERVER: "built" },
  "built-elsewhere": { E2E_WEB_SERVER: "built", E2E_PORT: "5199" },
  "warmed-built": { CI: "true", E2E_WEB_SERVER: "built", E2E_WARM_UP: "1" },
  ...Object.fromEntries(["", "0", "false", "true", "yes"].map((value) => [`not-warmed-${value}`, { E2E_WARM_UP: value }])),
  ...Object.fromEntries(invalidPorts.map((port, index) => [`invalid-${index.toString()}`, { E2E_PORT: port }])),
};
let results: z.infer<typeof resultsSchema>;
let globalSetups: z.infer<typeof globalSetupsSchema>;
let tries: z.infer<typeof triesSchema>;

beforeAll(() => {
  // One isolated process loads the actual config with a unique module URL per
  // scenario. Environment reads stay isolated without starting browsers/servers
  // or paying Playwright's cold import cost for every assertion.
  const result = spawnSync(process.execPath, [
    "--experimental-strip-types",
    "--input-type=module",
    "--eval",
    // Playwright and TypeScript read "./file.js" as the file.ts it is made from; plain Node has to be told.
    `import { registerHooks } from "node:module";
     registerHooks({ resolve(specifier, context, next) {
       try { return next(specifier, context); } catch (error) {
         if (!/^\\.{1,2}\\/.*\\.js$/u.test(specifier)) throw error;
         return next(specifier.replace(/\\.js$/u, ".ts"), context);
       }
     } });
     const results = {};
     const globalSetups = {};
     const tries = {};
     for (const [name, overrides] of Object.entries(${JSON.stringify(environments)})) {
       for (const key of ["CI", "E2E_PORT", "E2E_BASE_URL", "E2E_START_SERVER", "E2E_WEB_SERVER", "E2E_BROWSER_CHANNEL", "E2E_WARM_UP"])
         delete process.env[key];
       Object.assign(process.env, overrides);
       const url = new URL(${JSON.stringify(configUrl.href)});
       url.searchParams.set("scenario", name);
       try {
         const { default: config } = await import(url.href);
         results[name] = { baseURL: config.use?.baseURL, webServer: config.webServer ?? null };
         globalSetups[name] = config.globalSetup ?? null;
         tries[name] = { again: config.retries, trace: config.use?.trace };
       } catch (error) {
         results[name] = { error: error instanceof Error ? error.message : String(error) };
       }
     }
     process.stdout.write(JSON.stringify({ results, globalSetups, tries }));`,
  ], { env: process.env, encoding: "utf8", timeout: 15_000 });
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  const read = z.object({ results: resultsSchema, globalSetups: globalSetupsSchema, tries: triesSchema }).parse(JSON.parse(result.stdout));
  results = read.results;
  globalSetups = read.globalSetups;
  tries = read.tries;
// The child has its own 15-second deadline. Allow it to return the bounded
// result before the outer hook times out on a cold Windows module cache.
}, 20_000);

function snapshot(name: string): z.infer<typeof snapshotSchema> {
  return snapshotSchema.parse(results[name]);
}

describe("Playwright server configuration", () => {
  it("preserves the default development server", () => {
    expect(snapshot("default")).toEqual({
      baseURL: "http://localhost:5173",
      webServer: {
        command: "pnpm dev",
        url: "http://localhost:5173",
        reuseExistingServer: true,
      },
    });
  });

  it("uses the selected development port for both readiness and browser requests", () => {
    expect(snapshot("selected")).toEqual({
      baseURL: "http://127.0.0.1:5199",
      webServer: {
        command: "pnpm dev --host 127.0.0.1 --port 5199 --strictPort",
        url: "http://127.0.0.1:5199",
        reuseExistingServer: true,
      },
    });
  });

  it.each([["minimum", "1"], ["maximum", "65535"]])("accepts valid port boundary %s", (name, port) => {
    const config = snapshot(name);
    expect(config.baseURL).toBe(`http://127.0.0.1:${port}`);
    expect(config.webServer?.url).toBe(config.baseURL);
  });

  it.each(invalidPorts.map((port, index) => ({ port, name: `invalid-${index.toString()}` })))(
    "rejects invalid development port $port before constructing a server command",
    ({ name }) => {
      expect(results[name]).toEqual({ error: "E2E_PORT must be an integer between 1 and 65535." });
    },
  );

  it("preserves preview mode and ignores the unused development port", () => {
    expect(snapshot("preview")).toEqual({
      baseURL: "http://127.0.0.1:4176",
      webServer: {
        command: "pnpm exec vite preview --host 127.0.0.1 --port 4176",
        url: "http://127.0.0.1:4176",
        reuseExistingServer: true,
      },
    });
  });

  it("preserves an explicit external URL without requiring a local port", () => {
    expect(snapshot("external")).toEqual({ baseURL: "https://example.test", webServer: null });
  });

  it("can target an already running server using the selected port", () => {
    expect(snapshot("existing")).toEqual({ baseURL: "http://127.0.0.1:5199", webServer: null });
  });

  it("honors an explicit base URL when starting a selected development port", () => {
    const config = snapshot("explicit");
    expect(config.baseURL).toBe("http://localhost:5199");
    expect(config.webServer?.url).toBe(config.baseURL);
    expect(config.webServer?.command).toContain("--port 5199 --strictPort");
  });

  it("keeps CI from reusing an existing server", () => {
    expect(snapshot("ci").webServer?.reuseExistingServer).toBe(false);
  });

  it("sends the dev server's own output to the CI job log, and leaves it out locally", () => {
    expect(snapshot("ci").webServer?.stdout).toBe("pipe");
    expect(snapshot("selected").webServer?.stdout).toBeUndefined();
  });
});

describe("Playwright's second try", () => {
  // The browser release gate takes no case that needed one, so more tries only cost minutes.
  it("tries a failing case once more in CI, which is the try that keeps a trace, and never on a computer of one's own", () => {
    for (const name of ["ci", "warmed-ci", "warmed-built"]) expect(tries[name], name).toEqual({ again: 1, trace: "on-first-retry" });
    for (const name of ["default", "selected", "preview", "external"]) expect(tries[name]?.again, name).toBe(0);
  });
});

describe("Playwright warm-up configuration", () => {
  it("names no global setup unless a run asks for the warm-up: not locally, not in CI, not for the GPU gate's worker", () => {
    // The GPU gate's worker runs this configuration with CI's variables and without E2E_WARM_UP.
    for (const name of ["default", "selected", "existing", "external", "ci"]) expect(globalSetups[name]).toBeNull();
  });

  it("loads the planner's page before the first case when E2E_WARM_UP is 1", () => {
    expect(globalSetups["warmed"]).toBe("./e2e/support/warm-the-server.ts");
    expect(globalSetups["warmed-ci"]).toBe("./e2e/support/warm-the-server.ts");
    // Asking for it changes nothing else about the run.
    expect(snapshot("warmed")).toEqual(snapshot("default"));
  });

  it.each(["", "0", "false", "true", "yes"])("takes only 1 as asking for the warm-up, not %j", (value) => {
    expect(globalSetups[`not-warmed-${value}`]).toBeNull();
  });

  it("leaves the warm-up out of a run against the built site, which has nothing to warm", () => {
    expect(globalSetups["warmed-preview"]).toBeNull();
  });

  it("draws the hall once before the first case when the cases open a built app, whose pages are files already", () => {
    expect(globalSetups["warmed-built"]).toBe("./e2e/support/warm-the-graphics.ts");
    expect(globalSetups["built"]).toBeNull();
  });
});

describe("Playwright against the app built for the cases", () => {
  it("serves it where the development server stands, by the config that built it", () => {
    expect(snapshot("built").baseURL).toBe(snapshot("default").baseURL);
    expect(snapshot("built").webServer?.command).toBe("pnpm exec vite preview --config e2e/vite.built.config.ts --mode development --port 5173 --strictPort");
    expect(snapshot("built-elsewhere").baseURL).toBe(snapshot("selected").baseURL);
    expect(snapshot("built-elsewhere").webServer?.command).toBe("pnpm exec vite preview --config e2e/vite.built.config.ts --mode development --host 127.0.0.1 --port 5199 --strictPort");
  });
});
