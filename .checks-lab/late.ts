// Lab only: the word that comes later than the deed. A test that waits for one thing and then reads another at once is green only as long as
// both come by the same road at the same speed. Three roads are made slower here, none of them the test's own way of looking:
// 1. what the database has kept is there for everybody 120 ms before the one who wrote it hears so;
// 2. what a request goes on doing after its answer begins 300 ms late, and each of its own questions to the database 25 ms late;
// 3. the first screen of a live line hears at once, the second 40 ms later, the third 80 ms (LATE_TURN=1: the other way round).
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const load = createRequire(import.meta.url);
const wait = globalThis.setTimeout;
const later = (ms: number): Promise<void> => new Promise((done) => { wait(done, ms); });
interface Asked { answered: boolean }
const request = new AsyncLocalStorage<Asked>();
export const seen = { kept: 0, before: 0, after: 0, frames: 0, servers: 0 };
(globalThis as Record<string, unknown>)["lateSeen"] = seen;

// ---- 1 and 2: the database -------------------------------------------------
type Answer = (error: unknown, result?: unknown) => void;
type Query = (this: object, config: unknown, values?: unknown, callback?: Answer) => unknown;
const client = (load("pg") as { Client: { prototype: { query: Query } } }).Client.prototype;
const ask = client.query;
const inside = new WeakSet<object>();
// Only a test file that waits for something can be caught this way: the others are spared the time.
const worker = (globalThis as { __vitest_worker__?: { filepath?: string; ctx?: { files?: readonly (string | { filepath?: string })[] } } }).__vitest_worker__;
const first = worker?.ctx?.files?.[0];
const path = worker?.filepath ?? (typeof first === "string" ? first : first?.filepath);
const POLLS = path === undefined || /setTimeout\(|waitFor\(|[sS]leep\(|[uU]ntil\(|eventually\(|while \(/u.test(readFileSync(path, "utf8"));
client.query = function late(this: object, config, values, callback) {
  const text = typeof config === "string" ? config : (config as { text?: unknown } | null)?.text;
  if (typeof text !== "string" || typeof (config as { submit?: unknown }).submit === "function") return ask.call(this, config, values, callback);
  const word = /^\s*(\w+)/u.exec(text)?.[1]?.toLowerCase() ?? "";
  if (word === "begin" || word === "start") inside.add(this);
  const changes = /^\s*(?:insert|update|delete)\b/iu.test(text) || /^\s*with\b[\s\S]*\b(?:insert\s+into|update|delete\s+from)\b/iu.test(text);
  const kept = word === "commit" || (changes && !inside.has(this));
  if (word === "commit" || word === "rollback" || word === "end") inside.delete(this);
  const of = request.getStore();
  const before = of === undefined ? 0 : of.answered ? 300 : 25;
  const after = kept && POLLS && (of === undefined || of.answered) ? 120 : 0;
  if (before === 0 && after === 0) return ask.call(this, config, values, callback);
  if (of?.answered === true) seen.after += 1; else if (of !== undefined) seen.before += 1;
  if (after > 0) seen.kept += 1;
  const tell = typeof values === "function" ? (values as Answer) : callback;
  const given = typeof values === "function" ? undefined : values;
  if (tell !== undefined) {
    const now = (): void => { ask.call(this, config, given, (error, result) => { if (after === 0) tell(error, result); else wait(() => { tell(error, result); }, after); }); };
    if (before === 0) now(); else wait(now, before);
    return undefined;
  }
  return (async () => {
    if (before > 0) await later(before);
    const result = await (ask.call(this, config, given) as Promise<unknown>);
    if (after > 0) await later(after);
    return result;
  })();
};

// Whose question it is: late-fastify.ts runs every request of a server in a context of its own.
(globalThis as Record<string, unknown>)["lateRequest"] = request;

// ---- 3: the live lines -----------------------------------------------------
interface Line { readonly _isServer?: boolean }
type Send = (this: Line, ...given: unknown[]) => void;
// The very copy that the server's own plugin uses: the package is no direct dependency of the API.
const socket = (createRequire(load.resolve("@fastify/websocket"))("ws") as { prototype: { send: Send; close: Send; terminate: Send } }).prototype;
const turns = new WeakMap<Line, number>(); let lines = 0;
const REVERSED = process.env["LATE_TURN"] === "1";
const turnOf = (line: Line): number => {
  const known = turns.get(line);
  if (known !== undefined) return known;
  const place = lines % 3; lines += 1;
  const turn = (REVERSED ? 2 - place : place) * 40;
  turns.set(line, turn);
  return turn;
};
for (const name of ["send", "close", "terminate"] as const) {
  const does = socket[name];
  socket[name] = function late(this: Line, ...given: unknown[]) {
    const ms = this._isServer === true ? turnOf(this) : 0;
    if (ms === 0) { does.apply(this, given); return; }
    seen.frames += 1;
    wait(() => { try { does.apply(this, given); } catch { /* the line has gone meanwhile */ } }, ms);
  };
}
