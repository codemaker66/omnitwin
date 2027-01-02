import { Duplex } from "node:stream";

// ---------------------------------------------------------------------------
// A model of a BEGIN the database refuses, run on the pools and drivers as
// installed (pg's pool, the copy of it inside @neondatabase/serverless, both
// clients, and drizzle's transaction as this repository patches it). Only the
// far end is a stand-in: each connection reaches a small server of the model's
// own, over a socket (pg) or a WebSocket (Neon) that it hands the driver, so
// the drivers' own code reads every byte and every end of a connection.
//
// A run starts a few transactions and a one-shot query at once on a pool of
// one or two clients. Each BEGIN that reaches the server meets a fate: it is
// answered; refused with an error the connection survives; refused with the
// FATAL error of a server shutting down, the connection ending later or in the
// same turn of the event loop; cut with no answer; or begun by the server
// while the client is told it was refused, so the session is left inside a
// transaction; or answered, after which the transaction's own statement fails
// and its ROLLBACK is refused with an error the connection survives, leaving
// the session inside the transaction. Every answer, every ReadyForQuery after
// an error and every end of a connection is a step of its own, and the model
// tries every order of the steps that can be taken together, one run per
// order. Then the database is back: as many transactions as the pool holds,
// and a query, must all be answered.
//
// What must hold in every run: every caller is answered, with the error the
// driver gave for its BEGIN (or, for a refused ROLLBACK, the ROLLBACK's, as
// drizzle has always thrown it); a client whose connection is gone, or whose
// session is inside a transaction, is never lent; a client whose BEGIN or
// ROLLBACK failed is closed, never lent again; no connection carries a statement while the
// pool holds its client idle, and none is sent BEGIN inside a transaction
// (either would follow a client released twice); and once the database is
// back the pool lends every client it may hold.
//
// Erasable TypeScript only, with nothing imported but node:stream, so the
// model can also be read and run outside the test runner. What is not about a
// refused BEGIN (the protocol's messages, the sockets, a world of steps and the
// search through their orders) serves connection-wait-model.ts too.
// ---------------------------------------------------------------------------

/** What becomes of a BEGIN that reaches the model's server. */
export type BeginFate =
  | "answered"
  | "refused"
  | "refused-then-ended"
  | "refused-and-ended"
  | "cut"
  | "begun-but-refused"
  | "rollback-refused";

export const BEGIN_FATES: readonly BeginFate[] = [
  "answered",
  "refused",
  "refused-then-ended",
  "refused-and-ended",
  "cut",
  "begun-but-refused",
  "rollback-refused",
];

/** The error a refused BEGIN gets when the connection survives, as a pooler that keeps the client sends it. */
export const REFUSED = { severity: "ERROR", code: "08P01", message: "this BEGIN was refused" } as const;
/** The error a PostgreSQL server that is shutting down sends before it ends the session. */
export const SHUT_DOWN = { severity: "FATAL", code: "57P01", message: "terminating connection due to administrator command" } as const;
/** The error a refused ROLLBACK gets when the connection survives, the session still inside its transaction. */
export const ROLLBACK_REFUSED = { severity: "ERROR", code: "08P01", message: "this ROLLBACK was refused" } as const;
/** The error the transaction's own statement meets before its ROLLBACK is refused. */
export const STATEMENT_FAILED = { severity: "ERROR", code: "22012", message: "division by zero" } as const;
/** What pg's client rejects a query with when the connection ends with no answer. */
export const ENDED_MESSAGE = "Connection terminated unexpectedly";

/**
 * The shape of an error a caller saw, read without trusting it. drizzle wraps a driver's error in its own,
 * which names the statement (`query`) and keeps the driver's error as its cause: the message, SQLSTATE and
 * severity here are the driver's.
 */
export interface ErrorShape {
  /** The statement drizzle names, trimmed; null when the error is not drizzle's. */
  readonly query: string | null;
  readonly message: string;
  readonly code: string | null;
  readonly severity: string | null;
}

function stringOr<T>(value: unknown, otherwise: T): string | T {
  return typeof value === "string" ? value : otherwise;
}

export function shapeOf(error: unknown): ErrorShape {
  if (typeof error !== "object" || error === null) return { query: null, message: String(error), code: null, severity: null };
  const query = stringOr(Reflect.get(error, "query"), null);
  const cause: unknown = query === null ? error : Reflect.get(error, "cause");
  if (typeof cause !== "object" || cause === null) return { query: query?.trim() ?? null, message: String(cause), code: null, severity: null };
  return {
    query: query?.trim() ?? null,
    message: stringOr(Reflect.get(cause, "message"), ""),
    code: stringOr(Reflect.get(cause, "code"), null),
    severity: stringOr(Reflect.get(cause, "severity"), null),
  };
}

/** What a transaction's caller is given when its BEGIN meets this fate; null when it is answered. */
export function expectedShape(fate: BeginFate): ErrorShape | null {
  switch (fate) {
    case "answered":
      return null;
    case "refused":
    case "begun-but-refused":
      return { query: "begin", ...REFUSED };
    case "refused-then-ended":
    case "refused-and-ended":
      return { query: "begin", ...SHUT_DOWN };
    case "cut":
      return { query: "begin", message: ENDED_MESSAGE, code: null, severity: null };
    case "rollback-refused":
      return { query: "rollback", ...ROLLBACK_REFUSED };
  }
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

export function cstring(text: string): Buffer {
  return Buffer.from(`${text}\0`, "utf8");
}

export function frame(type: string, ...parts: readonly Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from(type, "ascii"), int32(body.length + 4), body]);
}

/** A ReadyForQuery message: the session idle (I), inside a transaction (T) or inside a failed one (E). */
export function ready(status: "I" | "T" | "E"): Buffer {
  return frame("Z", Buffer.from(status, "ascii"));
}

/** An ErrorResponse message with a severity, a SQLSTATE and a message. */
export function errorResponse(error: { readonly severity: string; readonly code: string; readonly message: string }): Buffer {
  return frame("E",
    Buffer.from("S"), cstring(error.severity),
    Buffer.from("V"), cstring(error.severity),
    Buffer.from("C"), cstring(error.code),
    Buffer.from("M"), cstring(error.message),
    Buffer.from([0]));
}

function done(tag: string): Buffer {
  return frame("C", cstring(tag));
}

export const ONE_ROW = Buffer.concat([
  frame("T", int16(1), cstring("?column?"), int32(0), int16(0), int32(23), int16(4), int32(-1), int16(0)),
  frame("D", int16(1), int32(1), Buffer.from("1")),
  done("SELECT 1"),
]);

export function loggedIn(pid: number): Buffer {
  return Buffer.concat([
    frame("R", int32(0)),
    frame("S", cstring("server_version"), cstring("16.0")),
    frame("K", int32(pid), int32(pid)),
    ready("I"),
  ]);
}

// --- The model's server ---------------------------------------------------

/** How a connection's far end reaches the driver: bytes, then optionally the end, in one turn of the event loop. */
type Deliver = (bytes: Buffer | null, thenEnd: boolean) => void;

interface Step {
  readonly label: string;
  readonly take: () => void;
}

/** What a driver's socket needs of the far end of its connection. */
interface FarEnd {
  fromClient(chunk: Buffer): void;
  end(): void;
}

/** What one run keeps, whatever its server does with a statement. */
export abstract class ModelWorld {
  readonly violations: string[] = [];
  readonly lent = new Set<number>();
  progress = 0;
  inFlight = 0;
  protected readonly steps: Step[] = [];

  /** A new connection's far end. `toClient` puts bytes in the driver's hands; `hangUp` ends the connection there. */
  abstract accept(toClient: (bytes: Buffer) => void, hangUp: () => void): FarEnd;

  touch(): void {
    this.progress += 1;
  }

  violate(what: string): void {
    this.violations.push(what);
  }

  released(pid: number): void {
    this.touch();
    this.lent.delete(pid);
  }

  /** The steps that can be taken now, in a fixed order so that a run can be repeated. */
  enabled(): readonly Step[] {
    return [...this.steps].sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  }

  take(step: Step): void {
    const at = this.steps.indexOf(step);
    if (at >= 0) this.steps.splice(at, 1);
    this.touch();
    step.take();
  }
}

class Backend {
  readonly pid: number;
  inTransaction = false;
  ended = false;
  /** The fate of the BEGIN this connection was sent last; null before its first. */
  lastFate: BeginFate | null = null;
  /** The transaction's own statement fails, and then its ROLLBACK is refused. */
  failNextStatement = false;
  refuseRollback = false;
  private readonly world: World;
  private readonly deliver: Deliver;
  private pending: Buffer = Buffer.alloc(0);
  private started = false;

  constructor(world: World, pid: number, deliver: Deliver) {
    this.world = world;
    this.pid = pid;
    this.deliver = deliver;
  }

  fromClient(chunk: Buffer): void {
    if (this.ended) return;
    this.pending = Buffer.concat([this.pending, chunk]);
    for (;;) {
      if (!this.started) {
        if (this.pending.length < 4) return;
        const length = this.pending.readInt32BE(0);
        if (this.pending.length < length) return;
        this.pending = this.pending.subarray(length);
        this.started = true;
        this.world.touch();
        this.reply(loggedIn(this.pid));
        continue;
      }
      if (this.pending.length < 5) return;
      const length = this.pending.readInt32BE(1);
      if (this.pending.length < 1 + length) return;
      const type = String.fromCharCode(this.pending.readUInt8(0));
      const body = this.pending.subarray(5, 1 + length);
      this.pending = this.pending.subarray(1 + length);
      this.world.touch();
      if (type === "X") {
        this.end();
        return;
      }
      if (type !== "Q") {
        this.world.violate(`connection ${String(this.pid)} was sent a "${type}" message; the model reads simple queries only`);
        continue;
      }
      this.world.statement(this, body.subarray(0, body.length - 1).toString("utf8"));
    }
  }

  reply(bytes: Buffer): void {
    if (!this.ended) this.deliver(bytes, false);
  }

  replyAndEnd(bytes: Buffer): void {
    if (this.ended) return;
    this.ended = true;
    this.world.touch();
    this.deliver(bytes, true);
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.world.touch();
    this.deliver(null, true);
  }
}

/** One run of the model. */
class World extends ModelWorld {
  readonly backends: Backend[] = [];
  readonly begins: { readonly pid: number; readonly fate: BeginFate }[] = [];
  answerAtOnce = false;
  private readonly fates: readonly BeginFate[];

  constructor(fates: readonly BeginFate[]) {
    super();
    this.fates = fates;
  }

  accept(toClient: (bytes: Buffer) => void, hangUp: () => void): Backend {
    const deliver: Deliver = (bytes, thenEnd) => {
      this.inFlight += 1;
      setImmediate(() => {
        this.inFlight -= 1;
        this.touch();
        if (bytes !== null) toClient(bytes);
        if (thenEnd) hangUp();
      });
    };
    const backend = new Backend(this, this.backends.length + 1, deliver);
    this.backends.push(backend);
    this.touch();
    return backend;
  }

  acquired(pid: number): void {
    this.touch();
    const backend = this.backends[pid - 1];
    if (backend === undefined) {
      this.violate(`the pool lent a client the model never connected (process ${String(pid)})`);
      return;
    }
    if (backend.ended) this.violate(`the pool lent connection ${String(pid)} after it had ended`);
    if (backend.inTransaction) this.violate(`the pool lent connection ${String(pid)} inside a transaction`);
    if (backend.lastFate !== null && backend.lastFate !== "answered") {
      this.violate(`the pool lent connection ${String(pid)} again after its transaction met "${backend.lastFate}"`);
    }
    if (this.lent.has(pid)) this.violate(`the pool lent connection ${String(pid)} while it was already lent`);
    this.lent.add(pid);
  }

  statement(backend: Backend, text: string): void {
    const pid = String(backend.pid);
    if (!this.lent.has(backend.pid)) this.violate(`connection ${pid} was sent "${text}" while the pool held its client`);
    const statement = text.trim().toLowerCase();
    if (statement.startsWith("begin")) {
      if (backend.inTransaction) this.violate(`connection ${pid} was sent BEGIN inside a transaction`);
      const fate: BeginFate = this.fates[this.begins.length] ?? "answered";
      this.begins.push({ pid: backend.pid, fate });
      backend.lastFate = fate;
      this.meet(backend, fate);
      return;
    }
    if (statement === "rollback" && backend.refuseRollback) {
      backend.refuseRollback = false;
      this.step(backend, "ROLLBACK refused", () => {
        backend.reply(errorResponse(ROLLBACK_REFUSED));
        this.step(backend, "ReadyForQuery after the refused ROLLBACK", () => { backend.reply(ready("E")); });
      });
      return;
    }
    if (statement === "commit" || statement === "rollback") {
      backend.inTransaction = false;
      backend.reply(Buffer.concat([done(statement.toUpperCase()), ready("I")]));
      return;
    }
    if (statement === "select 1") {
      if (backend.failNextStatement) {
        backend.failNextStatement = false;
        backend.reply(Buffer.concat([errorResponse(STATEMENT_FAILED), ready("E")]));
        return;
      }
      backend.reply(Buffer.concat([ONE_ROW, ready(backend.inTransaction ? "T" : "I")]));
      return;
    }
    this.violate(`connection ${pid} was sent a statement the model does not know: "${text}"`);
  }

  /** A step the model takes in its own turn, or at once when the database is back. */
  private step(backend: Backend, label: string, take: () => void): void {
    if (this.answerAtOnce) take();
    else this.steps.push({ label: `${label} on connection ${String(backend.pid)}`, take });
  }

  private meet(backend: Backend, fate: BeginFate): void {
    const step = (label: string, take: () => void): void => { this.step(backend, label, take); };
    // An error and the ReadyForQuery after it reach the client in turns of their own.
    const thenReady = (status: "I" | "T" | "E"): void => {
      step("ReadyForQuery after the refusal", () => { backend.reply(ready(status)); });
    };
    switch (fate) {
      case "answered":
        step("BEGIN answered", () => {
          backend.inTransaction = true;
          backend.reply(Buffer.concat([done("BEGIN"), ready("T")]));
        });
        return;
      case "refused":
        step("BEGIN refused", () => {
          backend.reply(errorResponse(REFUSED));
          thenReady("I");
        });
        return;
      case "begun-but-refused":
        step("BEGIN begun but refused", () => {
          backend.inTransaction = true;
          backend.reply(errorResponse(REFUSED));
          thenReady("T");
        });
        return;
      case "rollback-refused":
        step("BEGIN answered, its statement to fail and its ROLLBACK to be refused", () => {
          backend.inTransaction = true;
          backend.failNextStatement = true;
          backend.refuseRollback = true;
          backend.reply(Buffer.concat([done("BEGIN"), ready("T")]));
        });
        return;
      case "refused-then-ended":
        step("BEGIN refused as FATAL", () => {
          backend.reply(errorResponse(SHUT_DOWN));
          step("the connection ended", () => { backend.end(); });
        });
        return;
      case "refused-and-ended":
        step("BEGIN refused as FATAL and the connection ended in one turn", () => { backend.replyAndEnd(errorResponse(SHUT_DOWN)); });
        return;
      case "cut":
        step("the connection cut under BEGIN", () => { backend.end(); });
        return;
    }
  }
}

// --- What the drivers are handed ------------------------------------------

/** A socket for pg's client: what the client writes reaches the model's server; what the server sends, it reads. */
export class ModelSocket extends Duplex {
  private readonly world: ModelWorld;
  private backend: FarEnd | null = null;

  constructor(world: ModelWorld) {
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

/** The WebSocket the Neon driver opens, as a class it can construct. */
export type ModelWebSocketClass = new (url: string) => {
  binaryType: string;
  addEventListener(type: string, listener: SocketEventListener): void;
  send(data: Uint8Array): void;
  close(): void;
};

export function webSocketClass(world: ModelWorld): ModelWebSocketClass {
  return class ModelWebSocket {
    binaryType = "arraybuffer";
    private readonly listeners = new Map<string, SocketEventListener[]>();
    private readonly backend: FarEnd;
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

export interface ModelTransport {
  /** A new socket for pg's client: the pool's `stream` option. */
  readonly socket: () => Duplex;
  /** The WebSocket class for Neon's client: `neonConfig.webSocketConstructor`. */
  readonly WebSocket: ModelWebSocketClass;
}

export interface ModelPoolEvents {
  readonly acquired: (pid: number) => void;
  readonly released: (pid: number) => void;
}

/** A pool and the drizzle database over it, wired as the API's factory wires its own. */
export interface ModelRun {
  /** A transaction that runs one `select 1`. */
  readonly transaction: () => Promise<unknown>;
  /** A one-shot `select 1` on the pool. */
  readonly query: () => Promise<unknown>;
  readonly counts: () => { readonly total: number; readonly idle: number; readonly waiting: number };
  readonly end: () => Promise<void>;
  /**
   * A client the caller takes from the pool by hand: a drizzle transaction on it (one `select 1`), then the
   * caller's own release. Says what the transaction threw (null when it ran) and what the release threw.
   */
  readonly held?: () => Promise<{ readonly error: unknown; readonly releaseError: unknown }>;
}

export interface ModelDriver {
  readonly name: string;
  readonly open: (max: number, transport: ModelTransport, events: ModelPoolEvents) => ModelRun;
}

/** The process id a client learnt from the server, which the model's server sets to its connection's number. */
export function processIdOf(client: object): number {
  const id: unknown = Reflect.get(client, "processID");
  return typeof id === "number" ? id : -1;
}

// --- Runs -----------------------------------------------------------------

interface Tracked {
  settled: boolean;
  error: unknown;
  failed: boolean;
}

function track(world: World, promise: Promise<unknown>): Tracked {
  const tracked: Tracked = { settled: false, error: undefined, failed: false };
  promise.then(
    () => { tracked.settled = true; world.touch(); },
    (error: unknown) => { tracked.settled = true; tracked.failed = true; tracked.error = error; world.touch(); },
  );
  return tracked;
}

function nextTurn(): Promise<void> {
  return new Promise((resolve) => { setImmediate(resolve); });
}

/** Lets everything the last step set going happen. False when the model never came to rest. */
export async function settle(world: ModelWorld): Promise<boolean> {
  let quiet = 0;
  for (let turn = 0; turn < 20_000; turn += 1) {
    const before = world.progress;
    await nextTurn();
    quiet = world.progress === before && world.inFlight === 0 ? quiet + 1 : 0;
    if (quiet >= 3) return true;
  }
  return false;
}

export interface Scenario {
  /** How many clients the pool may hold. */
  readonly max: number;
  /** What the BEGINs meet, in the order they reach the server; any later BEGIN is answered. */
  readonly fates: readonly BeginFate[];
  /** The callers, started together in this order. */
  readonly callers: readonly ("transaction" | "query")[];
}

interface Decision {
  readonly chosen: number;
  readonly of: number;
}

export interface RunResult {
  readonly decisions: readonly Decision[];
  readonly violations: readonly string[];
}

/** Takes the steps one at a time, each the one `choices` names, until none is left. Says which of how many it took. */
export async function takeSteps(world: ModelWorld, choices: readonly number[]): Promise<readonly Decision[]> {
  const decisions: Decision[] = [];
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
  return decisions;
}

/** The order to try after this one; null when it was the last. */
export function nextOrder(decisions: readonly Decision[]): number[] | null {
  let at = decisions.length - 1;
  while (at >= 0) {
    const decision = decisions[at];
    if (decision !== undefined && decision.chosen + 1 < decision.of) break;
    at -= 1;
  }
  return at < 0 ? null : [...decisions.slice(0, at).map((decision) => decision.chosen), (decisions[at]?.chosen ?? 0) + 1];
}

export function sameShape(seen: ErrorShape, expected: ErrorShape): boolean {
  return seen.query === expected.query && seen.message === expected.message && seen.code === expected.code
    && seen.severity === expected.severity;
}

async function runOnce(driver: ModelDriver, scenario: Scenario, choices: readonly number[]): Promise<RunResult> {
  const world = new World(scenario.fates);
  const transport: ModelTransport = { socket: () => new ModelSocket(world), WebSocket: webSocketClass(world) };
  const run = driver.open(scenario.max, transport, {
    acquired: (pid) => { world.acquired(pid); },
    released: (pid) => { world.released(pid); },
  });
  const callers = scenario.callers.map((kind) => ({ kind, tracked: track(world, kind === "transaction" ? run.transaction() : run.query()) }));
  const decisions = await takeSteps(world, choices);

  // Every caller is answered, each failed transaction with the error the driver gave its BEGIN.
  const unanswered = callers.filter((caller) => !caller.tracked.settled).length;
  if (unanswered > 0) world.violate(`${String(unanswered)} of ${String(callers.length)} callers were never answered`);
  for (const caller of callers) {
    if (caller.kind === "query" && caller.tracked.failed) world.violate(`a one-shot query failed: ${shapeOf(caller.tracked.error).message}`);
  }
  const expected = world.begins.map((begin) => expectedShape(begin.fate)).filter((shape): shape is ErrorShape => shape !== null);
  const seen = callers.filter((caller) => caller.kind === "transaction" && caller.tracked.failed).map((caller) => shapeOf(caller.tracked.error));
  for (const shape of seen) {
    const at = expected.findIndex((candidate) => sameShape(shape, candidate));
    if (at < 0) world.violate(`a transaction failed with an error no refusal gave: ${JSON.stringify(shape)}`);
    else expected.splice(at, 1);
  }
  if (unanswered === 0 && expected.length > 0) world.violate(`${String(expected.length)} refusals reached no caller as their error`);

  // A client whose BEGIN or ROLLBACK failed is closed, never kept.
  for (const backend of world.backends) {
    if (!backend.ended && backend.lastFate !== null && backend.lastFate !== "answered") {
      world.violate(`connection ${String(backend.pid)}, whose transaction met "${backend.lastFate}", is still open`);
    }
  }

  // The database is back: the pool lends every client it may hold, and a query is answered.
  world.answerAtOnce = true;
  const back = [
    ...Array.from({ length: scenario.max }, () => track(world, run.transaction())),
    track(world, run.query()),
  ];
  if (!(await settle(world))) world.violate("the model never came to rest once the database was back");
  const notBack = back.filter((caller) => !caller.settled).length;
  if (notBack > 0) world.violate(`once the database was back, ${String(notBack)} of ${String(back.length)} callers were never answered`);
  for (const caller of back) {
    if (caller.failed) world.violate(`once the database was back, a caller failed: ${shapeOf(caller.error).message}`);
  }
  const counts = run.counts();
  if (counts.total > scenario.max) world.violate(`the pool holds ${String(counts.total)} clients, more than ${String(scenario.max)}`);
  if (counts.waiting !== 0) world.violate(`${String(counts.waiting)} callers still wait for a client`);
  if (notBack === 0 && counts.idle !== counts.total) world.violate(`${String(counts.total - counts.idle)} clients were never given back`);

  // Close everything, without waiting on a pool that lost clients (its end would wait for ever).
  const ended = run.end().catch(() => undefined);
  for (const backend of world.backends) backend.end();
  await Promise.race([ended, settle(world)]);
  return { decisions, violations: world.violations };
}

export interface HeldResult {
  /** What the caller's transaction threw; null when it ran. */
  readonly error: ErrorShape | null;
  /** What the caller's own release threw; null when it gave the client back. */
  readonly releaseError: string | null;
  readonly violations: readonly string[];
}

/**
 * A client the caller holds, whose BEGIN meets `fate`: drizzle must leave the client to its holder, so the
 * caller gets its BEGIN's error and its own release works. Every step is taken in the one order there is.
 */
export async function heldClient(driver: ModelDriver, fate: BeginFate): Promise<HeldResult> {
  const world = new World([fate]);
  const transport: ModelTransport = { socket: () => new ModelSocket(world), WebSocket: webSocketClass(world) };
  const run = driver.open(1, transport, {
    acquired: (pid) => { world.acquired(pid); },
    released: (pid) => { world.released(pid); },
  });
  if (run.held === undefined) throw new Error(`${driver.name} gives the model no client to hold`);
  const box: { outcome: { readonly error: unknown; readonly releaseError: unknown } | null } = { outcome: null };
  run.held().then(
    (outcome) => { box.outcome = outcome; world.touch(); },
    (error: unknown) => { box.outcome = { error, releaseError: "the held run itself failed" }; world.touch(); },
  );
  let rested = await settle(world);
  for (let turn = 0; rested && turn < 100; turn += 1) {
    const [next] = world.enabled();
    if (next === undefined) break;
    await new Promise<void>((resolve) => { setImmediate(() => { world.take(next); resolve(); }); });
    rested = await settle(world);
  }
  if (!rested) world.violate("the model never came to rest");
  const outcome = box.outcome;
  if (outcome === null) world.violate("the caller holding the client was never answered");
  const ended = run.end().catch(() => undefined);
  for (const backend of world.backends) backend.end();
  await Promise.race([ended, settle(world)]);
  return {
    error: outcome === null || outcome.error === null ? null : shapeOf(outcome.error),
    releaseError: outcome === null || outcome.releaseError === null ? null : shapeOf(outcome.releaseError).message,
    violations: world.violations,
  };
}

export interface ExploreResult {
  readonly runs: number;
  /** Each distinct violation, with the first run that showed it. */
  readonly violations: readonly string[];
}

/** Runs a scenario once for every order of the steps that can be taken together. */
export async function explore(driver: ModelDriver, scenario: Scenario, limit = 5_000): Promise<ExploreResult> {
  const found = new Map<string, string>();
  let choices: number[] = [];
  let runs = 0;
  for (; runs < limit;) {
    const result = await runOnce(driver, scenario, choices);
    runs += 1;
    for (const violation of result.violations) {
      if (!found.has(violation)) {
        found.set(violation, `${driver.name}, pool of ${String(scenario.max)}, BEGINs ${scenario.fates.join(" / ")}, `
          + `order ${result.decisions.map((decision) => String(decision.chosen)).join(".") || "the only one"}: ${violation}`);
      }
    }
    const next = nextOrder(result.decisions);
    if (next === null) break;
    choices = next;
  }
  return { runs, violations: [...found.values()] };
}

/** Every combination of `count` fates. */
export function fateCombinations(count: number, fates: readonly BeginFate[] = BEGIN_FATES): readonly (readonly BeginFate[])[] {
  if (count === 0) return [[]];
  return fateCombinations(count - 1, fates).flatMap((rest) => fates.map((fate) => [fate, ...rest]));
}
