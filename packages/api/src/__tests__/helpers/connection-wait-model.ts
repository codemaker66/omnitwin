import { AsyncLocalStorage } from "node:async_hooks";
import { Duplex } from "node:stream";
import type { Pool, PoolClient } from "pg";
import {
  connectionWaitRefusalIn,
  limitConnectionWait,
  withinConnectionBudget,
  type ConnectionBudget,
  type ConnectionWaitEvent,
  type StartTimer,
} from "../../db/connection-wait.js";
import { processIdOf, ready, type ModelWebSocketClass } from "./refused-begin-model.js";

// ---------------------------------------------------------------------------
// A model of waiting for a connection, run on the pools and drivers as
// installed (pg's pool, the copy of it inside @neondatabase/serverless, both
// clients, drizzle's one-shot query and transaction), with the limit on
// `connect` as the API's factory puts it (db/connection-wait.ts). Only the far
// end and the clock are stand-ins: each connection reaches a small server of
// the model's own, and each caller's limit is a step the model takes when it
// chooses.
//
// A run starts callers at once on a pool of one or two: some take a client by
// hand and hold it (a slow request), others run a one-shot query or a
// transaction, and some run a one-shot query for a request whose time for
// waiting has already run out. The steps are: a login answered, a login that
// fails (the connection ends), a holder giving its client back, a caller's
// limit passing, an episode's quiet time passing, and the pool closing. The
// model tries every order of the steps that can be taken together, one run per
// order. Then, unless the pool was closed, the database answers at once and as
// many transactions as the pool holds, and a query, must all be answered with
// no limit passing.
//
// What must hold in every run: every caller is answered exactly once; a
// caller whose request's time had run out and who would queue behind a full
// pool is refused at once, never queued, and no caller is refused at once
// while a connection was to be had (an idle one, or room to make one); a
// refused caller's statement never reaches the server, then or later; a
// caller given a client has its statement run once; no client is lent while it
// is lent, none carries a statement while the pool holds it idle; once the
// database answers the pool lends every client it may hold and its queue is
// empty; a closed pool finishes closing; and the refusals make whole episodes,
// one start and one end each.
// ---------------------------------------------------------------------------

/** What becomes of a connection's login when the model's server is asked for it. */
export type LoginFate = "answers" | "fails";

/** "spent": a one-shot query for a request whose time for waiting has already run out. */
export type CallerKind = "hold" | "query" | "transaction" | "spent";

export interface WaitScenario {
  readonly size: number;
  /** The callers, started together in this order. */
  readonly callers: readonly CallerKind[];
  /** What each new connection's login meets, in the order they are made; any later one answers. */
  readonly logins: readonly LoginFate[];
  /** A step that closes the pool is among the steps. */
  readonly closes: boolean;
}

// --- The protocol, as a server writes it ----------------------------------

function int32(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32BE(value);
  return bytes;
}

function int16(value: number): Buffer {
  const bytes = Buffer.alloc(2);
  bytes.writeInt16BE(value);
  return bytes;
}

function cstring(text: string): Buffer {
  return Buffer.from(`${text}\0`, "utf8");
}

function frame(type: string, ...parts: readonly Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from(type, "ascii"), int32(body.length + 4), body]);
}

function loggedIn(pid: number): Buffer {
  return Buffer.concat([frame("R", int32(0)), frame("S", cstring("server_version"), cstring("16.0")), frame("K", int32(pid), int32(pid)), ready("I")]);
}

const ONE_ROW = Buffer.concat([
  frame("T", int16(1), cstring("?column?"), int32(0), int16(0), int32(23), int16(4), int32(-1), int16(0)),
  frame("D", int16(1), int32(1), Buffer.from("1")),
  frame("C", cstring("SELECT 1")),
]);

// --- The model's server ---------------------------------------------------

interface Step {
  readonly label: string;
  readonly take: () => void;
}

class Backend {
  readonly pid: number;
  ended = false;
  inTransaction = false;
  private pending: Buffer = Buffer.alloc(0);
  private started = false;
  private readonly world: WaitWorld;
  private readonly toClient: (bytes: Buffer) => void;
  private readonly hangUp: () => void;

  constructor(world: WaitWorld, pid: number, toClient: (bytes: Buffer) => void, hangUp: () => void) {
    this.world = world;
    this.pid = pid;
    this.toClient = toClient;
    this.hangUp = hangUp;
  }

  send(bytes: Buffer): void {
    if (this.ended) return;
    this.world.inFlight += 1;
    setImmediate(() => {
      this.world.inFlight -= 1;
      this.world.touch();
      this.toClient(bytes);
    });
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.world.touch();
    this.world.inFlight += 1;
    setImmediate(() => {
      this.world.inFlight -= 1;
      this.world.touch();
      this.hangUp();
    });
  }

  fromClient(chunk: Buffer): void {
    if (this.ended) return;
    this.pending = Buffer.concat([this.pending, chunk]);
    for (;;) {
      if (!this.started) {
        if (this.pending.length < 4 || this.pending.length < this.pending.readInt32BE(0)) return;
        this.pending = this.pending.subarray(this.pending.readInt32BE(0));
        this.started = true;
        this.world.login(this);
        continue;
      }
      if (this.pending.length < 5 || this.pending.length < 1 + this.pending.readInt32BE(1)) return;
      const length = 1 + this.pending.readInt32BE(1);
      const type = String.fromCharCode(this.pending.readUInt8(0));
      const body = this.pending.subarray(5, length);
      this.pending = this.pending.subarray(length);
      this.world.touch();
      if (type === "X") {
        this.end();
        return;
      }
      if (type !== "Q") {
        this.world.violate(`connection ${String(this.pid)} was sent a "${type}" message; the model reads simple queries only`);
        continue;
      }
      this.world.statement(this, body.subarray(0, body.length - 1).toString("utf8").trim().toLowerCase());
    }
  }
}

class WaitWorld {
  readonly violations: string[] = [];
  readonly backends: Backend[] = [];
  /** Every statement text the server was sent, in order. */
  readonly statements: string[] = [];
  readonly lent = new Set<number>();
  progress = 0;
  inFlight = 0;
  /** The database is back: every login is answered at once, and no step waits. */
  atOnce = false;
  private readonly steps: Step[] = [];
  private readonly logins: readonly LoginFate[];
  private loginsAsked = 0;

  constructor(logins: readonly LoginFate[]) {
    this.logins = logins;
  }

  touch(): void {
    this.progress += 1;
  }

  violate(what: string): void {
    this.violations.push(what);
  }

  step(label: string, take: () => void): () => void {
    const step: Step = { label, take };
    this.steps.push(step);
    this.touch();
    return () => {
      const at = this.steps.indexOf(step);
      if (at >= 0) this.steps.splice(at, 1);
    };
  }

  enabled(): readonly Step[] {
    return [...this.steps].sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  }

  take(step: Step): void {
    const at = this.steps.indexOf(step);
    if (at >= 0) this.steps.splice(at, 1);
    this.touch();
    step.take();
  }

  accept(toClient: (bytes: Buffer) => void, hangUp: () => void): Backend {
    const backend = new Backend(this, this.backends.length + 1, toClient, hangUp);
    this.backends.push(backend);
    this.touch();
    return backend;
  }

  login(backend: Backend): void {
    if (this.atOnce) {
      backend.send(loggedIn(backend.pid));
      return;
    }
    const fate = this.logins[this.loginsAsked] ?? "answers";
    this.loginsAsked += 1;
    this.step(`login of connection ${String(backend.pid)} ${fate === "answers" ? "answered" : "fails"}`, () => {
      if (fate === "answers") backend.send(loggedIn(backend.pid));
      else backend.end();
    });
  }

  statement(backend: Backend, text: string): void {
    const pid = String(backend.pid);
    if (!this.lent.has(backend.pid)) this.violate(`connection ${pid} was sent "${text}" while the pool held its client`);
    this.statements.push(text);
    if (text.startsWith("begin")) {
      if (backend.inTransaction) this.violate(`connection ${pid} was sent BEGIN inside a transaction`);
      backend.inTransaction = true;
      backend.send(Buffer.concat([frame("C", cstring("BEGIN")), ready("T")]));
      return;
    }
    if (text === "commit" || text === "rollback") {
      backend.inTransaction = false;
      backend.send(Buffer.concat([frame("C", cstring(text.toUpperCase())), ready("I")]));
      return;
    }
    backend.send(Buffer.concat([ONE_ROW, ready(backend.inTransaction ? "T" : "I")]));
  }

  acquired(pid: number): void {
    this.touch();
    const backend = this.backends[pid - 1];
    if (backend === undefined) this.violate(`the pool lent a client the model never connected (process ${String(pid)})`);
    else if (backend.ended) this.violate(`the pool lent connection ${String(pid)} after it had ended`);
    if (this.lent.has(pid)) this.violate(`the pool lent connection ${String(pid)} while it was already lent`);
    this.lent.add(pid);
  }

  released(pid: number): void {
    this.touch();
    this.lent.delete(pid);
  }
}

// --- What the drivers are handed ------------------------------------------

class ModelSocket extends Duplex {
  private readonly world: WaitWorld;
  private backend: Backend | null = null;

  constructor(world: WaitWorld) {
    super({ allowHalfOpen: false });
    this.world = world;
  }

  connect(): this {
    this.world.inFlight += 1;
    setImmediate(() => {
      this.world.inFlight -= 1;
      this.backend = this.world.accept((bytes) => { this.push(bytes); }, () => { this.push(null); });
      this.emit("connect");
    });
    return this;
  }

  setNoDelay(): this {
    return this;
  }

  setKeepAlive(): this {
    return this;
  }

  ref(): this {
    return this;
  }

  unref(): this {
    return this;
  }

  _read(): void {
    // The server pushes when it has something to say.
  }

  _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    this.backend?.fromClient(chunk);
    callback();
  }

  _final(callback: (error?: Error | null) => void): void {
    this.backend?.end();
    callback();
  }

  _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    this.backend?.end();
    callback(error);
  }
}

type SocketEventListener = (event: { readonly data?: Buffer }) => void;

function webSocketClass(world: WaitWorld): ModelWebSocketClass {
  return class ModelWebSocket {
    binaryType = "arraybuffer";
    private readonly listeners = new Map<string, SocketEventListener[]>();
    private readonly backend: Backend;
    private closed = false;

    constructor(_url: string) {
      this.backend = world.accept(
        (bytes) => { this.dispatch("message", { data: bytes }); },
        () => {
          if (this.closed) return;
          this.closed = true;
          this.dispatch("close", {});
        },
      );
      world.inFlight += 1;
      setImmediate(() => {
        world.inFlight -= 1;
        this.dispatch("open", {});
      });
    }

    addEventListener(type: string, listener: SocketEventListener): void {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
    }

    send(data: Uint8Array): void {
      this.backend.fromClient(Buffer.from(data));
    }

    close(): void {
      this.backend.end();
    }

    private dispatch(type: string, event: { readonly data?: Buffer }): void {
      for (const listener of this.listeners.get(type) ?? []) listener(event);
    }
  };
}

type ModelConnectCallback = (error: Error | undefined, client: PoolClient | undefined, done: (release?: Error | boolean) => void) => void;

/** Marks the asking of a caller whose request's time for waiting has run out. */
const spentMark = new AsyncLocalStorage<boolean>();

export interface WaitTransport {
  readonly socket: () => Duplex;
  readonly WebSocket: ModelWebSocketClass;
}

/** A pool of the driver under test, before the limit is put on it, and drizzle's two ways of using it. */
export interface WaitPool {
  readonly pool: Pool;
  /** A one-shot statement through drizzle. */
  readonly query: (text: string) => Promise<unknown>;
  /** A transaction through drizzle running one statement. */
  readonly transaction: (text: string) => Promise<unknown>;
}

export interface WaitDriver {
  readonly name: string;
  readonly open: (size: number, transport: WaitTransport) => WaitPool;
}

// --- Runs -----------------------------------------------------------------

interface Caller {
  readonly label: string;
  readonly kind: CallerKind;
  settled: number;
  refusedWith: string | null;
  failedWith: string | null;
  gotClient: boolean;
}

function nextTurn(): Promise<void> {
  return new Promise((resolve) => { setImmediate(resolve); });
}

async function settle(world: WaitWorld): Promise<boolean> {
  let quiet = 0;
  for (let turn = 0; turn < 20_000; turn += 1) {
    const before = world.progress;
    await nextTurn();
    quiet = world.progress === before && world.inFlight === 0 ? quiet + 1 : 0;
    if (quiet >= 3) return true;
  }
  return false;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface RunResult {
  readonly decisions: readonly { readonly chosen: number; readonly of: number }[];
  readonly violations: readonly string[];
}

async function runOnce(driver: WaitDriver, scenario: WaitScenario, choices: readonly number[]): Promise<RunResult> {
  const world = new WaitWorld(scenario.logins);
  const { pool, query, transaction } = driver.open(scenario.size, { socket: () => new ModelSocket(world), WebSocket: webSocketClass(world) });
  const events: ConnectionWaitEvent[] = [];
  let timers = 0;
  const startTimer: StartTimer = (run, _ms, purpose) => {
    timers += 1;
    return world.step(`${purpose} ${String(timers).padStart(2, "0")} passes`, run);
  };
  const spent: ConnectionBudget = { deadline: 0, waitMs: 1_000, answered: () => false };
  // The factory's own listeners, then the limit as the factory puts it.
  pool.on("error", () => undefined);
  pool.on("connect", (client) => { client.on("error", () => undefined); });
  pool.on("acquire", (client) => { world.acquired(processIdOf(client)); });
  pool.on("release", (_error, client) => { world.released(processIdOf(client)); });
  limitConnectionWait(pool, { size: scenario.size, limitMs: 1_000, onEvent: (event) => { events.push(event); }, startTimer });
  // Over the limit's own connect: what the pool held when each one-shot caller asked, and whether it was refused
  // there and then. A caller whose time has run out is told by the model's own mark.
  const limitedConnect: unknown = Reflect.get(pool, "connect");
  if (typeof limitedConnect !== "function") throw new Error("The limit put no connect of its own on the pool");
  Object.defineProperty(pool, "connect", {
    configurable: true,
    enumerable: false,
    writable: true,
    value: (callback?: ModelConnectCallback): unknown => {
      if (callback === undefined) return Reflect.apply(limitedConnect, pool, []);
      const wouldQueue = pool.waitingCount >= pool.idleCount + (scenario.size - pool.totalCount);
      const outOfTime = spentMark.getStore() === true;
      let asking = true;
      let refusedAtOnce = false;
      const result: unknown = Reflect.apply(limitedConnect, pool, [(error: Error | undefined, client: PoolClient | undefined, done: (release?: Error | boolean) => void) => {
        if (asking && connectionWaitRefusalIn(error)?.waitedMs === 0) refusedAtOnce = true;
        callback(error, client, done);
      }]);
      asking = false;
      if (refusedAtOnce && !wouldQueue) world.violate("a caller was refused at once while a connection was to be had");
      if (outOfTime && wouldQueue && !refusedAtOnce) world.violate("a caller whose time had run out joined the queue of a full pool");
      return result;
    },
  });

  const callers: Caller[] = scenario.callers.map((kind, at) => ({ label: `c${String(at + 1)}`, kind, settled: 0, refusedWith: null, failedWith: null, gotClient: false }));
  const answer = (caller: Caller, error: unknown): void => {
    caller.settled += 1;
    world.touch();
    if (error === null) return;
    const refusal = connectionWaitRefusalIn(error);
    if (refusal !== null) caller.refusedWith = refusal.code;
    else caller.failedWith = messageOf(error);
  };
  for (const caller of callers) {
    const text = `select ${caller.label}`;
    if (caller.kind === "hold") {
      pool.connect().then(async (client: PoolClient) => {
        caller.gotClient = true;
        answer(caller, null);
        try {
          await client.query(text);
        } catch (error) {
          caller.failedWith = messageOf(error);
        }
        world.step(`holder ${caller.label} gives its client back`, () => { client.release(); });
      }, (error: unknown) => { answer(caller, error); });
    } else {
      const run = (): void => {
        (caller.kind === "transaction" ? transaction(text) : query(text)).then(
          () => { caller.gotClient = true; answer(caller, null); },
          (error: unknown) => { answer(caller, error); },
        );
      };
      // drizzle's queries start when awaited: the budget must be in force then.
      if (caller.kind === "spent") withinConnectionBudget(spent, () => { spentMark.run(true, run); });
      else run();
    }
  }
  let closing: { done: boolean } | null = null;
  if (scenario.closes) {
    world.step("the pool closes", () => {
      const close = { done: false };
      closing = close;
      pool.end().then(() => { close.done = true; world.touch(); }, () => { close.done = true; world.touch(); });
    });
  }

  const decisions: { chosen: number; of: number }[] = [];
  let rested = await settle(world);
  for (let turn = 0; rested && turn < 1_000; turn += 1) {
    const enabled = world.enabled();
    if (enabled.length === 0) break;
    const chosen = Math.min(choices[decisions.length] ?? 0, enabled.length - 1);
    if (enabled.length > 1) decisions.push({ chosen, of: enabled.length });
    const step = enabled[chosen];
    if (step === undefined) break;
    await new Promise<void>((resolve) => { setImmediate(() => { world.take(step); resolve(); }); });
    rested = await settle(world);
  }
  if (!rested) world.violate("the model never came to rest");

  for (const caller of callers) {
    const text = `select ${caller.label}`;
    const sent = world.statements.filter((statement) => statement === text).length;
    if (caller.settled !== 1) world.violate(`caller ${caller.label} was answered ${String(caller.settled)} times`);
    if (caller.refusedWith !== null && sent > 0) world.violate(`caller ${caller.label} was refused, and its statement reached the server`);
    if (caller.gotClient && caller.failedWith === null && sent !== 1) world.violate(`caller ${caller.label} was given a client, and its statement reached the server ${String(sent)} times`);
    if (caller.failedWith !== null && caller.kind !== "hold" && !scenario.logins.includes("fails") && closing === null) {
      world.violate(`caller ${caller.label} failed with "${caller.failedWith}" where nothing failed`);
    }
  }

  const closed = closing as { done: boolean } | null;
  if (closed !== null) {
    if (!closed.done) world.violate("the pool never finished closing");
  } else {
    // The database answers at once: the pool lends every client it may hold, and a query, with no limit passing.
    world.atOnce = true;
    const back = [
      ...Array.from({ length: scenario.size }, (_unused, at) => transaction(`select back${String(at)}`)),
      query("select back"),
    ].map((promise) => {
      const outcome: { settled: boolean; error: unknown } = { settled: false, error: null };
      promise.then(() => { outcome.settled = true; world.touch(); }, (error: unknown) => { outcome.settled = true; outcome.error = error; world.touch(); });
      return outcome;
    });
    if (!(await settle(world))) world.violate("the model never came to rest once the database answered");
    const unanswered = back.filter((outcome) => !outcome.settled).length;
    if (unanswered > 0) world.violate(`once the database answered, ${String(unanswered)} of ${String(back.length)} callers were never answered`);
    for (const outcome of back) if (outcome.error !== null) world.violate(`once the database answered, a caller failed: ${messageOf(outcome.error)}`);
    if (pool.totalCount > scenario.size) world.violate(`the pool holds ${String(pool.totalCount)} clients, more than ${String(scenario.size)}`);
    if (pool.waitingCount !== 0) world.violate(`${String(pool.waitingCount)} callers are still in the pool's queue`);
    if (unanswered === 0 && pool.idleCount !== pool.totalCount) world.violate(`${String(pool.totalCount - pool.idleCount)} clients were never given back`);
    const starts = events.filter((event) => event.kind === "refusing").length;
    const ends = events.filter((event) => event.kind === "answering").length;
    if (starts !== ends) world.violate(`${String(starts)} episodes of refusals began and ${String(ends)} ended`);
  }
  const refusedCallers = callers.filter((caller) => caller.refusedWith !== null).length;
  const counted = events.reduce((sum, event) => sum + (event.kind === "answering" ? event.refused : 0), 0);
  if (closed === null && refusedCallers !== counted) world.violate(`${String(refusedCallers)} callers were refused and the episodes counted ${String(counted)}`);

  const ended = closed !== null ? Promise.resolve() : pool.end().catch(() => undefined);
  for (const backend of world.backends) backend.end();
  await Promise.race([ended, settle(world)]);
  return { decisions, violations: world.violations };
}

export interface WaitExploreResult {
  readonly runs: number;
  /** Every order was tried: the runs stopped because none was left, not at the limit. */
  readonly complete: boolean;
  readonly violations: readonly string[];
}

/** A scenario in words, for a violation or a run that stopped at its limit. */
export function describeScenario(driver: WaitDriver, scenario: WaitScenario): string {
  return `${driver.name}, pool of ${String(scenario.size)}, callers ${scenario.callers.join(" ")}, logins `
    + `${scenario.logins.join(" ") || "all answered"}${scenario.closes ? ", closing" : ""}`;
}

/**
 * Runs a scenario once for every order of the steps that can be taken together, up to `limit` runs, and stops at
 * the first run that breaks a rule: its order is named. An error nobody caught during a run (one that would end
 * the API's process) breaks a rule too.
 */
export async function exploreWaits(driver: WaitDriver, scenario: WaitScenario, limit = 20_000): Promise<WaitExploreResult> {
  const found = new Map<string, string>();
  let choices: number[] = [];
  let runs = 0;
  let complete = false;
  while (runs < limit) {
    const uncaught: string[] = [];
    const record = (error: unknown): void => { uncaught.push(`an error nobody caught: ${messageOf(error)}`); };
    process.on("uncaughtException", record);
    process.on("unhandledRejection", record);
    let ran: RunResult;
    try {
      ran = await runOnce(driver, scenario, choices);
    } finally {
      process.off("uncaughtException", record);
      process.off("unhandledRejection", record);
    }
    const result: RunResult = { decisions: ran.decisions, violations: [...ran.violations, ...uncaught] };
    runs += 1;
    for (const violation of result.violations) {
      if (!found.has(violation)) {
        found.set(violation, `${describeScenario(driver, scenario)}, order `
          + `${result.decisions.map((decision) => String(decision.chosen)).join(".") || "the only one"}: ${violation}`);
      }
    }
    if (result.violations.length > 0) break;
    let at = result.decisions.length - 1;
    while (at >= 0) {
      const decision = result.decisions[at];
      if (decision !== undefined && decision.chosen + 1 < decision.of) break;
      at -= 1;
    }
    if (at < 0) {
      complete = true;
      break;
    }
    choices = [...result.decisions.slice(0, at).map((decision) => decision.chosen), (result.decisions[at]?.chosen ?? 0) + 1];
  }
  return { runs, complete, violations: [...found.values()] };
}
