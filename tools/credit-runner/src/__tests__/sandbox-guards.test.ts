import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentTool } from "../sandbox/api.js";
import { sandboxSystemPrompt } from "../sandbox/brief.js";
import { main } from "../sandbox/cli.js";
import { agentDifferences, agentParams, ensureSandbox, readState } from "../sandbox/setup.js";
import { AGENT_EFFORT, AGENT_MODEL } from "../task.js";
import { FakeApi, PROJECT_RULES } from "./fake-api.js";
import { configIn, idle, running, specText, tempFolders } from "./session-fakes.js";

// What stops a run or a setup before it spends, and what it then says.

// `run` reads master from the public repository; no test here may go that far.
vi.mock("../sandbox/master.js", () => ({ masterFacts: vi.fn(() => Promise.resolve({ baseSha: "b".repeat(40), projectRules: PROJECT_RULES })) }));

const folders = tempFolders("credit-runner-guards-");
afterEach(folders.removeAll);

const notFound = (what: string): Error => new Anthropic.NotFoundError(404, { type: "error", error: { type: "not_found_error", message: `${what} not found` } }, `${what} not found`, new Headers());

describe("run on a machine whose git is too old for the review", () => {
  it("is refused before the sandbox is set up or a session made; status and collect --book still work", async () => {
    const root = await folders.make();
    const config = await configIn(root);
    const file = path.join(root, "sandbox.config.json");
    await writeFile(file, JSON.stringify({ ...config, keyDir: path.join(root, "keys"), keyFile: "pot-1.key" }));
    const spec = path.join(root, "spec.md");
    await writeFile(spec, specText());
    const api = new FakeApi([{ history: [], stream: [running("e1"), idle("e2")] }]);
    api.failOutputs = true;
    api.earlierSessions = [{ id: "sesn_lost", status: "idle", metadata: { lane: "sandbox", job: "trial-1", task: "x", run: "run-lost" } }];
    const printed = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      const old = { api, gitVersion: () => Promise.resolve("git version 2.40.1") };
      await expect(main(["run", spec, "--job", "trial-1", "--config", file], old)).rejects.toThrow(/^git 2\.40 is older than 2\.41, which the review needs .* upgrade git; nothing was run$/u);
      expect([api.listCalls, api.environmentCreates, api.sessions.length]).toEqual([0, 0, 0]);
      expect(await main(["status", "--config", file], old)).toBe(0);
      expect(await main(["collect", "sesn_lost", "--book", "--config", file], old)).toBe(0);
    } finally {
      printed.mockRestore();
    }
  });
});

describe("setup", () => {
  const SYSTEM = sandboxSystemPrompt(PROJECT_RULES);

  it("uses the environment it made again when making the agent failed, instead of leaving it behind and making another", async () => {
    const stateFile = path.join(await folders.make(), "work", "state.json");
    const api = new FakeApi([]);
    const create = api.createAgent;
    api.createAgent = () => Promise.reject(new Error("529 overloaded"));
    await expect(ensureSandbox(api, stateFile, SYSTEM, () => undefined)).rejects.toThrow("529 overloaded");
    // Half a sandbox is not one that runs: status and every other reader see none.
    expect(await readState(stateFile)).toBeNull();
    api.createAgent = create;
    await expect(ensureSandbox(api, stateFile, SYSTEM, () => undefined)).resolves.toMatchObject({ environmentId: "env_1", agentId: "agent_1" });
    expect([api.environmentCreates, api.agentCreates]).toEqual([1, 1]);
    expect(await readState(stateFile)).toMatchObject({ environmentId: "env_1", agentId: "agent_1", agentVersion: 1 });
  });

  it("says to remove the state file when the key's workspace does not know the environment or the agent in it", async () => {
    const stateFile = path.join(await folders.make(), "work", "state.json");
    const api = new FakeApi([]);
    await ensureSandbox(api, stateFile, SYSTEM, () => undefined);
    const before = await readFile(stateFile, "utf8");
    const environment = api.retrieveEnvironment;
    api.retrieveEnvironment = () => Promise.reject(notFound("environment env_1"));
    const said = (what: string): string => `this key's workspace has no ${what}; if the key is for another workspace than before, remove ${stateFile} and run setup again`;
    await expect(ensureSandbox(api, stateFile, SYSTEM, () => undefined)).rejects.toThrow(said("environment env_1"));
    api.retrieveEnvironment = environment;
    api.retrieveAgent = () => Promise.reject(notFound("agent agent_1"));
    await expect(ensureSandbox(api, stateFile, SYSTEM, () => undefined)).rejects.toThrow(said("agent agent_1"));
    await expect(ensureSandbox(api, stateFile, `${SYSTEM} changed`, () => undefined)).rejects.toThrow(said("agent agent_1"));
    // Any other failure is passed on as it is.
    api.retrieveAgent = () => Promise.reject(new Error("529 overloaded"));
    await expect(ensureSandbox(api, stateFile, SYSTEM, () => undefined)).rejects.toThrow(/^529 overloaded$/u);
    expect(await readFile(stateFile, "utf8")).toBe(before);
  });

  it("refuses an agent whose bash is off, by its own switch or by the toolset's default: the verifier could never run", () => {
    const differences = (toolset: Omit<AgentTool, "type">): string[] =>
      agentDifferences(
        {
          id: "agent_1",
          version: 1,
          model: { id: AGENT_MODEL, effort: { type: AGENT_EFFORT } },
          system: SYSTEM,
          tools: [{ type: "agent_toolset_20260401", ...toolset }],
          mcp_servers: [],
          multiagent: null,
          skills: [],
          metadata: {},
        },
        SYSTEM,
      );
    const webOff = ["web_fetch", "web_search"].map((name) => ({ name, enabled: false }));
    expect(differences({ default_config: { enabled: true }, configs: [...webOff, { name: "bash", enabled: false }] })).toEqual(["bash is off"]);
    expect(differences({ default_config: { enabled: false }, configs: webOff })).toEqual(["bash is off"]);
    // On by the default, by its own switch, and as this code sets it up.
    expect(differences({ default_config: { enabled: true }, configs: webOff })).toEqual([]);
    expect(differences({ default_config: { enabled: false }, configs: [...webOff, { name: "bash", enabled: true }] })).toEqual([]);
    expect(agentParams(SYSTEM).tools?.[0]).toMatchObject({ default_config: { enabled: true } });
  });
});
