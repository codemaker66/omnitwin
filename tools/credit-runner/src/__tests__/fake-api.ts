import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { AgentCreateParams, AgentUpdateParams } from "@anthropic-ai/sdk/resources/beta/agents/agents";
import type { EnvironmentCreateParams, EnvironmentUpdateParams } from "@anthropic-ai/sdk/resources/beta/environments/environments";
import type { BetaManagedAgentsEventParams } from "@anthropic-ai/sdk/resources/beta/sessions/events";
import type { SessionCreateParams } from "@anthropic-ai/sdk/resources/beta/sessions/sessions";
import {
  DOWNLOAD_TIMEOUT_MS,
  type AgentRef,
  type EnvironmentRef,
  type EventStream,
  type OutputFile,
  type SandboxApi,
  type SessionEvent,
  type SessionListing,
  type SessionRef,
  type SessionTotals,
} from "../sandbox/api.js";
import { OutputTimeoutError, writeCapped } from "../sandbox/outputs.js";
import { sandboxSystemPrompt } from "../sandbox/brief.js";
import { agentParams, environmentParams } from "../sandbox/setup.js";
import { z } from "zod";
import { AGENT_EFFORT, AGENT_MODEL } from "../task.js";

/** A session as FakeApi.persistFile holds it, one JSON line each. */
const persistedSessionSchema = z.strictObject({
  id: z.string(),
  status: z.enum(["rescheduling", "running", "idle", "terminated"]),
  metadata: z.record(z.string(), z.string()),
  createdAt: z.string(),
  /** The create's budget in whole cents, USD; null when it set none. */
  budgetCents: z.string().nullable(),
});

type PersistedSession = SessionListing & { readonly createdAt: string; readonly budget: SessionTotals["budget"] };

/** The sessions written to `file` (FakeApi.persistFile), none when it does not exist. */
function persistedSessions(file: string | null): PersistedSession[] {
  if (file === null || !existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const { budgetCents, ...session } = persistedSessionSchema.parse(JSON.parse(line));
      return { ...session, budget: budgetCents === null ? null : { type: "limit", max_list_cost: { amount: budgetCents, currency: "USD" } } };
    });
}

/** An environment as the API returns it, from the params it was created or updated with. */
function liveEnvironmentConfig(config: EnvironmentCreateParams["config"]): EnvironmentRef["config"] {
  if (config?.type !== "cloud") return { type: "self_hosted" };
  const net = config.networking;
  const packages = config.packages;
  return {
    type: "cloud",
    networking:
      net?.type === "limited"
        ? { type: "limited", allow_mcp_servers: net.allow_mcp_servers ?? false, allow_package_managers: net.allow_package_managers ?? false, allowed_hosts: [...(net.allowed_hosts ?? [])] }
        : { type: "unrestricted" },
    packages: {
      apt: [...(packages?.apt ?? [])],
      cargo: [...(packages?.cargo ?? [])],
      gem: [...(packages?.gem ?? [])],
      go: [...(packages?.go ?? [])],
      npm: [...(packages?.npm ?? [])],
      pip: [...(packages?.pip ?? [])],
    },
  };
}

/**
 * The model as the API returns it: the effort always as `{ type }` (on create, a
 * missing effort becomes the per-model default; on update it keeps the stored one).
 */
function liveModel(model: AgentUpdateParams["model"], previous?: AgentRef["model"]): AgentRef["model"] {
  if (model === undefined) return previous ?? { id: AGENT_MODEL, effort: { type: AGENT_EFFORT } };
  if (typeof model === "string") return { id: model, effort: previous?.effort ?? { type: AGENT_EFFORT } };
  const effort = model.effort ?? previous?.effort ?? AGENT_EFFORT;
  return { id: model.id, effort: typeof effort === "string" ? { type: effort } : effort, ...(model.speed === undefined || model.speed === null ? {} : { speed: model.speed }) };
}

/** An agent version as the API returns it, from the params it was created or updated with. */
function liveAgent(
  version: number,
  params: Pick<AgentUpdateParams, "model" | "system" | "tools" | "mcp_servers" | "multiagent" | "skills" | "metadata">,
  previous?: AgentRef,
): AgentRef {
  // As the API merges metadata: a key set to null is removed, an omitted one kept.
  const metadata: Record<string, string> = { ...(previous?.metadata ?? {}) };
  for (const [key, value] of Object.entries(params.metadata ?? {})) {
    if (value === null) Reflect.deleteProperty(metadata, key);
    else metadata[key] = value;
  }
  return {
    id: "agent_1",
    version,
    model: liveModel(params.model, previous?.model),
    system: params.system === undefined ? (previous?.system ?? null) : params.system,
    tools:
      params.tools === undefined
        ? (previous?.tools ?? [])
        : (params.tools ?? []).map((tool) =>
            tool.type === "agent_toolset_20260401"
              ? {
                  type: tool.type,
                  default_config: { enabled: tool.default_config?.enabled ?? true },
                  configs: (tool.configs ?? []).map((config) => ({ name: config.name, enabled: config.enabled ?? true })),
                }
              : tool.type === "mcp_toolset"
                ? { type: tool.type, mcp_server_name: tool.mcp_server_name }
                : { type: tool.type, name: tool.name },
          ),
    mcp_servers: params.mcp_servers === undefined ? (previous?.mcp_servers ?? []) : (params.mcp_servers ?? []).map((server) => ({ name: server.name })),
    multiagent: params.multiagent === undefined ? (previous?.multiagent ?? null) : params.multiagent,
    skills: params.skills === undefined ? (previous?.skills ?? []) : (params.skills ?? []).map((skill) => ({ skill_id: skill.skill_id })),
    metadata,
  };
}

export const HEAD = "a".repeat(40);

/** The project rules the tests' jobs pass, so an agent version made by an earlier run of this code has the system prompt they set up. */
export const PROJECT_RULES = "# Rules\n\nTypeScript stays strict.\n";

export interface Connection {
  readonly history: readonly SessionEvent[];
  readonly stream: readonly SessionEvent[];
  readonly dropAfter?: number;
  /** After its events, the stream stays open until the launcher closes it: a session that goes quiet. */
  readonly hang?: boolean;
}

/** null: listed but refused, as the API refuses the session's copies of its inputs. */
export const DEFAULT_FILES: Record<string, string | null> = {
  "verify.mjs": null,
  // As the Files API names it: the bare file name, without the patches/ folder.
  "0001-Match-robots.patch": `From ${HEAD} Mon Sep 17 00:00:00 2001\nSubject: fix\n`,
  "diff.patch": "diff --git a/x b/x\n+fixed\n",
  "report.md": "## Summary\nFixed.\n",
};

/** What a send attempt does: arrive, fail before arriving, or arrive and still report a failure. */
export type SendOutcome = "ok" | "fail" | "fail-after-delivery";

/**
 * A session the night shift made, still running: by default every listing holds it first, so the launcher's checks
 * must pass it by (its lane is not theirs), and a lookup must match the metadata, not take the first.
 */
export const SHIFT_SESSION: SessionListing = { id: "sesn_other", status: "running", metadata: { lane: "shift", job: "other" } };

/**
 * A session the launcher's lane made: the night shift's tests have every listing hold it first instead
 * (FakeOptions.otherLaneSession), so the shift's looks and its sweep must pass it by. A shift session listed in a
 * shift test is one the sweep stops.
 */
export const LAUNCHER_SESSION: SessionListing = { id: "sesn_other", status: "idle", metadata: { lane: "sandbox", job: "other" } };

/**
 * Starting values for the public fields below, for tests that build the fake in
 * one expression (the night shift's). The launcher's tests pass none and set
 * the fields directly.
 */
export interface FakeOptions {
  /** Sessions the platform already holds, as listSessions returns them (after any this fake creates). */
  readonly sessions?: readonly SessionListing[];
  /** createSession records the call, then rejects with this; no session is made. */
  readonly createFails?: Error;
  /** retrieveSession's list cost in cents; null leaves the figure out. Default 287. */
  readonly listCostCents?: number | null;
  /** Output files laid over the constructor's `files`: text, or bytes (a PNG frame). */
  readonly outputs?: Record<string, string | Buffer | null>;
  /** The platform's clock, which stamps each session createSession makes: a test on a fixed clock passes its own. Default: real time. */
  readonly clock?: () => Date;
  /** Another lane's session, which every listing holds first. Default SHIFT_SESSION; the night shift's tests pass LAUNCHER_SESSION. */
  readonly otherLaneSession?: SessionListing;
}

export class FakeApi implements SandboxApi {
  readonly sessions: SessionCreateParams[] = [];
  /** Events that reached the session. */
  readonly sent: BetaManagedAgentsEventParams[] = [];
  /** Every send, including the ones that failed. */
  readonly sendAttempts: BetaManagedAgentsEventParams[] = [];
  readonly uploads: { name: string; data: string }[] = [];
  readonly archived: string[] = [];
  /**
   * The sessions listSessions returns after another lane's (otherLaneSession, always listed first, so a lookup that
   * took the first listing would find the wrong session): every session this fake made, newest first, then the
   * given ones (then earlierSessions).
   */
  readonly platformSessions: SessionListing[];
  /** Another lane's session, listed first by every listing (FakeOptions.otherLaneSession). */
  readonly otherLaneSession: SessionListing;
  /** Sessions createSession actually made, numbered sesn_1, sesn_2, ... */
  created = 0;
  agentUpdates = 0;
  agentCreates = 0;
  environmentCreates = 0;
  /** The params each create and update was sent. */
  readonly environmentParams: EnvironmentCreateParams[] = [];
  readonly environmentUpdates: EnvironmentUpdateParams[] = [];
  readonly agentParams: AgentCreateParams[] = [];
  readonly agentUpdateParams: AgentUpdateParams[] = [];
  /** Someone changed the environment, or the agent the launcher runs, in the Console. */
  liveEnvironmentOverride: EnvironmentRef["config"] | null = null;
  liveAgentOverride: Partial<Omit<AgentRef, "id" | "version">> | null = null;
  /** Until a test creates or changes them, the environment and agent are as an earlier run of this code made them. */
  private environmentConfig: EnvironmentRef["config"] = liveEnvironmentConfig(environmentParams().config);
  private readonly agentVersions = new Map<number, AgentRef>();
  failOutputs = false;
  /** Thrown by createSession; with `createdAnyway` the session exists all the same, as after a reset connection. */
  createError: Error | null;
  createdAnyway = false;
  /** listSessions fails this many times before it answers. */
  listFailures = 0;
  listCalls = 0;
  /** The `createdSince` of each listSessions call, and the time of each createSession call, as ISO times. */
  readonly listedSince: string[] = [];
  readonly createTimes: string[] = [];
  /** Sessions already in the list before this run's create, such as an earlier run of the same task; one with a `createdAt` is listed only from then on. */
  earlierSessions: (SessionListing & { readonly createdAt?: string })[] = [];
  /**
   * A file each session this fake creates is written to (persistedSessionSchema),
   * and that it lists and retrieves sessions from: a FakeApi in another process,
   * given the same file, sees the sessions this one made after this process has
   * gone, as the platform keeps a session after the launcher that made it ends.
   * Its status is this fake's `statuses`, as for any session.
   */
  persistFile: string | null = null;
  /** Sizes the Files API lists, by output name, where they differ from the text's own. */
  listedSizes: Record<string, number> = {};
  /** The outputs downloadFile was asked for, by name. */
  readonly downloads: string[] = [];
  /** Outputs whose download passes its deadline, by name. */
  stalledDownloads: string[] = [];
  /** Awaited when a download starts, by output name: a test can hold a download open, or fail it. */
  downloadGate: ((filename: string) => Promise<void>) | null = null;
  /** Streams opened: one per connection. */
  opened = 0;
  failArchive = false;
  /** The status each retrieveSession call reports, in turn; the last repeats. */
  statuses: string[] = ["idle"];
  /** The platform's list cost in cents; null when the platform does not report one. */
  listCostCents: string | null;
  /** The currency the platform names with that cost. */
  listCostCurrency = "USD";
  /** retrieveSession fails this many times before it answers. */
  retrieveFailures = 0;
  /** The budget retrieveSession reports; by default the last create's, or none. */
  sessionBudget: SessionTotals["budget"] | undefined = undefined;
  /** Every retrieveSession call, failed or not: how often the platform's status was read. */
  statusReads = 0;
  sendOutcome: (event: BetaManagedAgentsEventParams, attempt: number) => SendOutcome = () => "ok";
  private readonly files: Record<string, string | Buffer | null>;
  private readonly clock: () => Date;
  /** When each session this fake created was made, as an ISO time: listSessions filters on it. */
  private readonly createdAt = new Map<string, string>();
  private connection = 0;
  private listed = 0;
  private retrieved = 0;

  constructor(
    private readonly connections: readonly Connection[],
    files: Record<string, string | Buffer | null> = DEFAULT_FILES,
    options: FakeOptions = {},
  ) {
    this.files = { ...files, ...options.outputs };
    this.platformSessions = [...(options.sessions ?? [])];
    this.otherLaneSession = options.otherLaneSession ?? SHIFT_SESSION;
    this.createError = options.createFails ?? null;
    this.listCostCents = options.listCostCents === undefined ? "287" : options.listCostCents === null ? null : String(options.listCostCents);
    this.clock = options.clock ?? (() => new Date());
  }

  /** How many `user.interrupt` events reached the session. */
  get interrupts(): number {
    return this.sent.filter((event) => event.type === "user.interrupt").length;
  }

  createEnvironment = (params: EnvironmentCreateParams): Promise<EnvironmentRef> => {
    this.environmentCreates += 1;
    this.environmentParams.push(params);
    this.environmentConfig = liveEnvironmentConfig(params.config);
    return Promise.resolve(this.liveEnvironment());
  };
  retrieveEnvironment = (): Promise<EnvironmentRef> => Promise.resolve(this.liveEnvironment());
  updateEnvironment = (_id: string, params: EnvironmentUpdateParams): Promise<EnvironmentRef> => {
    this.environmentUpdates.push(params);
    if (params.config !== undefined) this.environmentConfig = liveEnvironmentConfig(params.config);
    return Promise.resolve(this.liveEnvironment());
  };
  createAgent = (params: AgentCreateParams): Promise<AgentRef> => {
    this.agentCreates += 1;
    this.agentParams.push(params);
    this.agentVersions.set(1, liveAgent(1, params));
    return Promise.resolve(this.agentAt(1));
  };
  /** The given version, or the latest; as the Console shows it, where a test has someone change it there. */
  retrieveAgent = (_id: string, version?: number): Promise<AgentRef> => Promise.resolve(this.agentAt(version ?? this.agentVersions.size));
  updateAgent = (_id: string, params: AgentUpdateParams): Promise<AgentRef> => {
    this.agentUpdates += 1;
    this.agentUpdateParams.push(params);
    const version = this.agentVersions.size + 1;
    this.agentVersions.set(version, liveAgent(version, params, this.agentVersions.get(version - 1)));
    return Promise.resolve(this.agentAt(version));
  };
  private liveEnvironment(): EnvironmentRef {
    return { id: "env_1", archived_at: null, config: this.liveEnvironmentOverride ?? this.environmentConfig };
  }
  private agentAt(version: number): AgentRef {
    const agent = this.agentVersions.get(version) ?? liveAgent(version, agentParams(sandboxSystemPrompt(PROJECT_RULES)));
    return this.liveAgentOverride === null ? agent : { ...agent, ...this.liveAgentOverride };
  }
  uploadFile = (name: string, data: string) => {
    this.uploads.push({ name, data });
    return Promise.resolve(`file_${String(this.uploads.length)}`);
  };
  createSession = (params: SessionCreateParams): Promise<SessionRef> => {
    this.sessions.push(params);
    const createdAt = this.clock().toISOString();
    this.createTimes.push(createdAt);
    let id = "";
    if (this.createError === null || this.createdAnyway) {
      this.created += 1;
      id = `sesn_${String(this.created)}`;
      this.createdAt.set(id, createdAt);
      this.platformSessions.unshift({ id, status: "running", metadata: { ...params.metadata } });
      if (this.persistFile !== null) {
        const persisted = { id, status: "running", metadata: { ...params.metadata }, createdAt, budgetCents: params.budget?.max_list_cost.amount ?? null };
        appendFileSync(this.persistFile, `${JSON.stringify(persistedSessionSchema.parse(persisted))}\n`, "utf8");
      }
    }
    return this.createError === null ? Promise.resolve({ id, status: "running" }) : Promise.reject(this.createError);
  };
  /** The session asked for (sesn_1 by default), with the metadata it was created or listed with and its budget. */
  retrieveSession = (id = "sesn_1"): Promise<SessionTotals> => {
    this.statusReads += 1;
    if (this.retrieveFailures > 0) {
      this.retrieveFailures -= 1;
      return Promise.reject(new Error("status unavailable"));
    }
    const status = this.statuses[Math.min(this.retrieved, this.statuses.length - 1)] ?? "idle";
    this.retrieved += 1;
    const persisted = persistedSessions(this.persistFile).find((session) => session.id === id);
    const known = [...this.platformSessions, ...this.earlierSessions].find((session) => session.id === id) ?? persisted;
    return Promise.resolve({
      id,
      status: status as SessionTotals["status"],
      metadata: { ...(known?.metadata ?? {}) },
      budget: this.sessionBudget ?? persisted?.budget ?? this.sessions.at(-1)?.budget ?? null,
      usage: {
        ...(this.listCostCents === null ? {} : { list_cost: { amount: this.listCostCents, currency: this.listCostCurrency as "USD" } }),
        active_seconds: 600,
        input_tokens: 110,
        output_tokens: 55,
        cache_read_input_tokens: 3000,
        cache_creation: { ephemeral_5m_input_tokens: 200 },
      },
    });
  };
  /** As the API filters: a session this fake created is listed only from `createdSince` on (ISO times compare as text). */
  listSessions = (createdSince: string): AsyncIterable<SessionListing> => {
    this.listCalls += 1;
    this.listedSince.push(createdSince);
    const fail = this.listFailures > 0;
    if (fail) this.listFailures -= 1;
    const listed = (session: SessionListing): boolean => (this.createdAt.get(session.id) ?? createdSince) >= createdSince;
    // Sessions another process's fake made with the same persistFile, as the platform keeps them after their launcher ends.
    const made = new Set(this.platformSessions.map((session) => session.id));
    const persisted = persistedSessions(this.persistFile)
      .filter((session) => !made.has(session.id) && session.createdAt >= createdSince)
      .map(({ id, status, metadata }) => ({ id, status, metadata }));
    const earlier = this.earlierSessions.filter((session) => session.createdAt === undefined || session.createdAt >= createdSince).map(({ id, status, metadata }) => ({ id, status, metadata }));
    const sessions: SessionListing[] = [this.otherLaneSession, ...this.platformSessions.filter(listed), ...persisted, ...earlier];
    return (async function* () {
      await Promise.resolve();
      if (fail) throw new Error("connection reset");
      for (const session of sessions) yield session;
    })();
  };
  archiveSession = (id: string): Promise<void> => {
    if (this.failArchive) return Promise.reject(new Error("archive refused"));
    this.archived.push(id);
    return Promise.resolve();
  };
  openStream = (): Promise<EventStream> => {
    const connection = this.connections[Math.min(this.connection, this.connections.length - 1)];
    this.connection += 1;
    this.opened += 1;
    const events = connection?.stream ?? [];
    const dropAfter = connection?.dropAfter;
    const hang = connection?.hang === true;
    let release: () => void = () => undefined;
    const closed = new Promise<void>((resolve) => {
      release = resolve;
    });
    return Promise.resolve({
      events: (async function* () {
        for (const [index, event] of events.entries()) {
          if (dropAfter !== undefined && index === dropAfter) throw new Error("socket hang up");
          await Promise.resolve();
          yield event;
        }
        if (hang) await closed;
      })(),
      close: () => {
        release();
      },
    });
  };
  listEvents = (): AsyncIterable<SessionEvent> => {
    const history = this.connections[Math.min(this.listed, this.connections.length - 1)]?.history ?? [];
    this.listed += 1;
    return (async function* () {
      for (const event of history) {
        await Promise.resolve();
        yield event;
      }
    })();
  };
  sendEvents = (_id: string, events: BetaManagedAgentsEventParams[]) => {
    this.sendAttempts.push(...events);
    const first = events[0];
    const outcome = first === undefined ? "ok" : this.sendOutcome(first, this.sendAttempts.length);
    if (outcome !== "fail") this.sent.push(...events);
    return outcome === "ok" ? Promise.resolve() : Promise.reject(new Error("429 Too Many Requests"));
  };
  listOutputFiles = (): Promise<OutputFile[]> => {
    if (this.failOutputs) return Promise.reject(new Error("files API down"));
    return Promise.resolve(
      Object.entries(this.files).map(([filename, text], index) => ({
        id: `out_${String(index)}`,
        filename,
        sizeBytes: this.listedSizes[filename] ?? Buffer.byteLength(text ?? "", "utf8"),
      })),
    );
  };
  downloadFile = async (id: string, destination: string, maxBytes: number): Promise<"saved" | "not-downloadable"> => {
    const filename = Object.keys(this.files)[Number(id.slice("out_".length))] ?? "";
    this.downloads.push(filename);
    await this.downloadGate?.(filename);
    const text = this.files[filename];
    if (text === null || text === undefined) return "not-downloadable";
    if (this.stalledDownloads.includes(filename)) throw new OutputTimeoutError(DOWNLOAD_TIMEOUT_MS);
    await writeCapped([typeof text === "string" ? Buffer.from(text, "utf8") : text], destination, maxBytes);
    return "saved";
  };
}
