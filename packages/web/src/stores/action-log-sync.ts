import { z } from "zod";
import { ACTION_LOG_MAX_BATCH, utf8ByteLength, type Action, type ActionLogBatch } from "@omnitwin/types";
import { signedInIdentityNow } from "../api/auth-bridge.js";
import { ActionLogLimitsSchema, type ActionLogLimits } from "../lib/action-log-limits.js";
import { useActionLogStore, type ActionSetAsideReason } from "./action-log-store.js";
import { useAuthStore } from "./auth-store.js";

// ---------------------------------------------------------------------------
// action-log-sync — G4 Slice 3. Ships the log's unsent tail to the API on
// the existing save/config boundaries (the log never does per-frame work).
//
// What goes: at a save, everything unsent from the cursor on, in order, in
// requests of about 256 kB, less once one has been given up (an entry larger
// than a request goes alone, never split), each with a fresh batchId. The
// cursor advances only over entries the API recorded or set aside, and
// failures are swallowed — the audit channel must never break the save it
// rides beside.
//
// A try without a save and an absorbed save's attempt, both below, send nothing
// after the last entry the log held when their save asked. What was recorded
// since may never be saved, if the person takes someone else's version or the
// page closes: it goes with the next save. When a fold has taken that last entry
// into a summary, which may hold later ones too, a try sends nothing and the
// tries end; an absorbed save's attempt sends the copy kept for it, entry by
// entry as they were before the fold.
//
// When it goes:
// - A tail that fits one request goes at once while what of the layout's
//   history is going up, this tail included, is ACTION_LOG_AT_ONCE_BYTES at
//   most. A request counts as going up until it is answered, fails or is given
//   up, and no longer than its bytes take at the slowest uplink this is made
//   for. After that its bytes no longer count, but what it carries stays in
//   every later tail until it is answered: while a request carrying more than
//   ACTION_LOG_AT_ONCE_BYTES waits for its answer, every later save waits
//   behind it, until it is answered or given up. On an uplink of at least that
//   speed that the history has to itself, copies of a tail add at most
//   ACTION_LOG_AT_ONCE_BYTES beside the layout's one larger upload. What other
//   layouts send, and the layouts' own saves, are not counted.
// - Any other tail goes one upload at a time per layout. A save that comes
//   meanwhile and does not go at once is absorbed: what it found unsent is
//   kept, and gets one attempt after that upload, whatever became of it, even
//   when another layout has opened by then.
// - A request is given up after a time tied to its size, as a network failure.
//   The requests after it then carry half as much, down to a floor, for the
//   rest of the visit, whatever was given up: a small one that the server
//   stalled on halves them as a large one that the uplink could not carry does.
// - An upload that failed in a way time can cure (no answer, 408, any 5xx) is
//   tried again without a save, while the log it came from is still the open
//   one and something its save found is still unsent: one try waiting at a
//   time, longer apart each time, six at most. A save sends at once, in place
//   of a try still waiting, and starts that count again. An answer only a
//   save can follow (below) ends the tries only when it answers a request of
//   the latest save.
//
// Why two requests in the air are safe, though the history is replayed in the
// order the server stored it: no request starts past the cursor. In one log,
// everything before a request's first entry is recorded or set aside by the
// time it is sent, and the request holds what follows in order, with nothing
// left out but what is set aside. So whichever lands first stores the next
// entries in order, and the other finds those already there and adds only what
// comes after them (the server keeps each id once, ON CONFLICT DO NOTHING). A
// small entry never overtakes a larger one recorded before it, because the
// larger one is in the same tail, which is then too large to go at once. This
// holds within one log as long as no fold has put a summary in place of its
// oldest entries. A log after a fold, or a new log of a layout opened again,
// holds nothing of what the earlier requests carry (an absorbed save's copy
// from before the fold among them), so what it has to send waits until each of
// those has been answered or given up. A request given up may still land.
// Within one log, with no fold since it was sent, that changes nothing: it adds
// the next entries in order, or none. One from an earlier log, or from before a
// fold of this one, may land after what was sent since, out of turn; nothing
// here can tell that it will.
//
// What can never be recorded is the server's word, not this file's: an entry
// a 400 names, or one refused when sent alone (400 or 413), is set aside in
// the store and never sent again. Anything else that is not tried again by
// itself (401, 403, 404, the rate limit's 429, or a refusal that names the
// request's revision or batch id rather than an entry) waits for the next
// save. An API that states no limits in its answers is older than this sender,
// so its refusals are waited out too: during a deploy it may refuse a large
// entry the new API takes a few minutes later. The one local refusal is for
// what no request could ever carry: an entry that cannot be serialized, or one
// larger on its own than the request limit the server has stated.
// ---------------------------------------------------------------------------

export type { ActionLogLimits } from "../lib/action-log-limits.js";

/** About how much one request carries, unless a single entry is larger. */
export const ACTION_LOG_PACK_BYTES = 256 * 1024;

/** The smallest that requests are made after requests have been given up:
 *  about this much each, unless a single entry is larger. */
export const ACTION_LOG_LEAST_PACK_BYTES = 64 * 1024;

/** How much of a layout's history may be going up when a tail goes at once,
 *  that tail included. */
export const ACTION_LOG_AT_ONCE_BYTES = 32 * 1024;

/** The slowest uplink this is made for. A request counts as going up for no
 *  longer than its bytes take at this rate. */
export const ACTION_LOG_SLOWEST_UPLINK_BYTES_PER_SECOND = 4_000;

export type ActionLogPost = (
  configId: string,
  batch: ActionLogBatch,
  signal?: AbortSignal,
) => Promise<{ readonly accepted: number; readonly duplicates: number; readonly limits?: ActionLogLimits | undefined }>;

/** The longest any request may take before it is given up as a network
 *  failure: 60 seconds, the API's own limit for receiving a body. */
export const ACTION_LOG_UPLOAD_TIMEOUT_MS = 60_000;

/** How long a request of this many bytes may take: 25 seconds for the server,
 *  and the time its bytes take at 2,000 bytes a second (one second more for
 *  every 2,000 bytes), up to ACTION_LOG_UPLOAD_TIMEOUT_MS. A request given up
 *  may still have landed; sent again, its entries are answered as duplicates
 *  (the server keeps each id once) and settle. */
export function actionLogAnswerWaitMs(bytes: number): number {
  return Math.min(ACTION_LOG_UPLOAD_TIMEOUT_MS, 25_000 + bytes / 2);
}

/** How long after each failure in turn the unsent tail is tried again without
 *  a save. After the last of them it waits for the next save. */
export const ACTION_LOG_RETRY_WAITS_MS: readonly number[] = [5_000, 10_000, 20_000, 40_000, 60_000, 60_000];

/** The limits the server stated in the latest answer that stated any; null
 *  until one has, or when the API is older than this sender. */
let statedLimits: ActionLogLimits | null = null;

/** About how much one request carries now: ACTION_LOG_PACK_BYTES, halved by
 *  each request given up down to ACTION_LOG_LEAST_PACK_BYTES, for the rest of
 *  the visit. */
let packBytes = ACTION_LOG_PACK_BYTES;

/** A request whose bytes count as going up. */
interface GoingUp {
  readonly configId: string;
  readonly bytes: number;
}

/** The requests going up: each from when it is sent until it is answered,
 *  fails or is given up, and for no longer than its bytes take at
 *  ACTION_LOG_SLOWEST_UPLINK_BYTES_PER_SECOND. */
const goingUp = new Set<GoingUp>();

/** What a save asks for. */
interface SaveOrder {
  readonly revision: number;
  readonly post: ActionLogPost;
  /** The id of the last entry the log held then; null when it held none.
   *  Nothing after it is sent in this save's name. */
  readonly through: string | null;
  /** Who was signed in: the person the API confirmed, and the sign-in identity
   *  of that person or of a check under way. The server records whoever is
   *  signed in when a request goes as the one who sent it. */
  readonly person: string | null;
  readonly identity: string | null;
}

/** Entries on their way, in one request or several, one after another. */
interface Upload {
  readonly configId: string;
  /** The open log they were read from (the store's generation), or null when
   *  another layout was open by then. */
  readonly generation: number | null;
  readonly order: SaveOrder;
  /** The ids settled so far, recorded or set aside, lower-cased. */
  readonly settled: Set<string>;
}

/** How an upload, or one request of it, ended. "settled": every entry is
 *  recorded or set aside. Otherwise a request failed and the rest was not
 *  sent: "later" when the same request may well succeed in a while, "save"
 *  when it is left to the next save. */
type Outcome = "settled" | "later" | "save";

/** Something sending a layout's entries. */
interface Sending {
  readonly configId: string;
  /** The first entry of the log its entries were read from. A fold puts a new
   *  first entry there and another log has its own, so two sendings with the
   *  same one read one log, with no fold between them. Null for entries of
   *  more than one log. */
  head: Action | null;
  done: Promise<void>;
}

/** A layout's one larger upload: a tail that did not go at once. */
interface Flight extends Sending {
  /** The latest save absorbed while this flight was up. */
  again: SaveOrder | null;
  /** What each absorbed save found unsent, by the log it found it in (the
   *  store's generation). Opening another layout replaces the log, so after a
   *  switch this is the only copy of what was recorded during the upload. It
   *  holds the same entries the log held, and goes when the flight ends. */
  readonly kept: Map<number, { readonly head: Action; readonly entries: readonly Action[] }>;
  /** The ids this flight has settled, recorded or set aside, lower-cased. */
  readonly settled: Set<string>;
}

/** The larger uploads, one per layout: a stale layout's upload never holds
 *  back another's. */
const flights = new Map<string, Flight>();

/** The tails that went at once, until each is over. */
const atOnce = new Set<Sending>();

/** The tries a failed upload has without a save: one record for the open log,
 *  made new by every save, so at most one try waits at a time. */
interface Retry {
  /** The log it is for (the store's generation). */
  readonly generation: number;
  readonly order: SaveOrder;
  /** How many have been set waiting since that save. */
  tries: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

let retry: Retry | null = null;

/** Nothing is tried again until the next save: all of it is recorded, only a
 *  save can help, or the person who made the changes has gone. */
export function endActionLogRetries(): void {
  clearTimeout(retry?.timer);
  retry = null;
}

export function resetActionLogSyncForTests(): void {
  statedLimits = null;
  packBytes = ACTION_LOG_PACK_BYTES;
  goingUp.clear();
  flights.clear();
  atOnce.clear();
  endActionLogRetries();
}

function signedIn(): { readonly person: string | null; readonly identity: string | null } {
  const { user, accessIdentity } = useAuthStore.getState();
  return { person: user?.id ?? null, identity: accessIdentity };
}

/** The whole of a flush is fenced (not just the POST): callers fire-and-forget
 *  it with no .catch, so even a store subscriber throwing from markSentThrough
 *  must never surface as an unhandled rejection. */
async function fenced(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    // eslint-disable-next-line no-console -- deliberate: the only trace of a swallowed audit-flush failure
    console.error("action log flush failed unexpectedly", error);
  }
}

export function flushActionLog(options: {
  readonly revision: number;
  readonly post: ActionLogPost;
}): Promise<void> {
  return fenced(() => {
    const { entries, generation } = useActionLogStore.getState();
    const order: SaveOrder = { revision: options.revision, post: options.post, through: entries.at(-1)?.id ?? null, ...signedIn() };
    endActionLogRetries();
    retry = { generation, order, tries: 0, timer: undefined };
    return sendUnsent(order);
  });
}

/** Sends what the open log has unsent, up to where the save found its end: at
 *  once when it is small enough, else as the layout's one larger upload, or
 *  after the one already in the air. */
function sendUnsent(order: SaveOrder): Promise<void> {
  const { configId, generation, entries } = useActionLogStore.getState();
  const [head] = entries;
  if (configId === null || head === undefined) return Promise.resolve();
  // A snapshot: opening another layout starts a fresh log, so after a switch
  // this is the only copy of the old log's unsent entries, and they are still
  // sent (their answers never touch the new log).
  const tail = unsentOf(configId, order.through);
  if (tail.length === 0) return Promise.resolve();

  if (ofAnotherLog(configId, head).length === 0 && goesAtOnce(configId, tail, order.revision)) {
    const sending: Sending = { configId, head, done: Promise.resolve() };
    atOnce.add(sending);
    sending.done = goAtOnce(sending, { configId, generation, order, settled: new Set() }, tail);
    return sending.done;
  }

  const running = flights.get(configId);
  if (running !== undefined) {
    // Kept now, while the store still holds this layout's log: the caller may
    // open another layout in the same tick.
    // Nothing kept for one person, or for nobody, goes with the next one's.
    if (running.again !== null && (running.again.person !== order.person || running.again.identity !== order.identity)) running.kept.clear();
    running.again = order;
    running.kept.set(generation, { head, entries: tail });
    return running.done;
  }
  const flight: Flight = { configId, head, done: Promise.resolve(), again: null, kept: new Map(), settled: new Set() };
  flights.set(configId, flight);
  flight.done = fly(flight, order, tail);
  return flight.done;
}

/** What is sending entries of this layout read from another log of it, or from
 *  this one before a fold: what the log with this first entry has to send
 *  waits for them, or their entries could be stored after its own. */
function ofAnotherLog(configId: string, head: Action | null): readonly Sending[] {
  return [...atOnce, ...flights.values()].filter((sending) => sending.configId === configId && sending.head !== head);
}

async function goAtOnce(sending: Sending, upload: Upload, tail: readonly Action[]): Promise<void> {
  try {
    conclude(upload, await uploadAll(upload, tail));
  } finally {
    atOnce.delete(sending);
  }
}

async function fly(flight: Flight, firstOrder: SaveOrder, tail: readonly Action[]): Promise<void> {
  const { configId, settled } = flight;
  try {
    let order = firstOrder;
    let entries = tail;
    for (;;) {
      const log = useActionLogStore.getState();
      const upload: Upload = { configId, generation: log.configId === configId ? log.generation : null, order, settled };
      const earlier = ofAnotherLog(configId, flight.head);
      if (earlier.length > 0) await Promise.allSettled(earlier.map((sending) => sending.done));
      const outcome = await uploadAll(upload, entries);
      const again = flight.again;
      flight.again = null;
      if (again === null) {
        conclude(upload, outcome);
        break;
      }
      // An absorbed save gets its attempt whatever became of the upload it
      // waited for. Only an absorbed save sets `again`, so this is never a
      // loop.
      entries = followUp(flight);
      if (entries.length === 0) break;
      order = again;
    }
  } finally {
    flights.delete(configId);
  }
}

/** A failed upload whose log is still the one last saved from is tried again
 *  after a while, if time can cure the failure and something that save found
 *  is still unsent, else not before the next save. */
function conclude(upload: Upload, outcome: Outcome): void {
  if (outcome === "settled" || retry === null || retry.generation !== upload.generation) return;
  // An earlier save's request refused (its sign-in ran out on a slow upload,
  // say) says nothing of the latest save's own: those tries stay.
  if (outcome === "save" && upload.order !== retry.order) return;
  if (outcome === "save" || unsentOf(upload.configId, retry.order.through).length === 0) {
    endActionLogRetries();
    return;
  }
  const wait = ACTION_LOG_RETRY_WAITS_MS[retry.tries];
  if (retry.timer !== undefined || wait === undefined) return;
  const due = retry;
  due.tries += 1;
  due.timer = setTimeout(() => {
    due.timer = undefined;
    // Sends nothing once another log has opened, or the store was reset: the
    // entry its save ended at is in no other log.
    void fenced(() => sendUnsent(due.order));
  }, wait);
}

/** The ids of this layout's entries that are set aside. */
function asideOf(configId: string): ReadonlySet<string> {
  return new Set(useActionLogStore.getState().setAside.filter((item) => item.configId === configId).map((item) => item.action.id));
}

/** Entries of the open log, after the cursor and up to the one with this id,
 *  that are not set aside. None when the log does not hold that one. */
function unsentOf(configId: string, through: string | null): readonly Action[] {
  const state = useActionLogStore.getState();
  if (state.configId !== configId || through === null) return [];
  const end = state.entries.map((entry) => entry.id).lastIndexOf(through) + 1;
  const aside = asideOf(configId);
  return state.entries.slice(state.sentCount, end).filter((entry) => !aside.has(entry.id));
}

/** What the follow-up sends, in order, once: what the absorbed saves found
 *  unsent, as they found it, log after log. Nothing this flight has settled,
 *  nor anything the open log's cursor has passed since. */
function followUp(flight: Flight): readonly Action[] {
  const state = useActionLogStore.getState();
  const passed = state.configId === flight.configId ? state.entries.slice(0, state.sentCount) : [];
  const taken = new Set([...flight.settled, ...passed.map((entry) => entry.id.toLowerCase())]);
  const next: Action[] = [];
  const heads = new Set<Action>();
  for (const { head, entries } of flight.kept.values()) {
    for (const action of entries) {
      const id = action.id.toLowerCase();
      if (taken.has(id)) continue;
      taken.add(id);
      heads.add(head);
      next.push(action);
    }
  }
  flight.kept.clear();
  const [only = null] = heads;
  flight.head = heads.size === 1 ? only : null;
  return next;
}

interface Measured {
  readonly action: Action;
  /** UTF-8 bytes of its JSON, or null when it cannot be serialized. */
  readonly bytes: number | null;
}

/** An entry a request can carry. */
interface Sized extends Measured {
  readonly bytes: number;
}

function bytesOf(action: Action): number | null {
  try {
    return utf8ByteLength(JSON.stringify(action));
  } catch {
    // Nested too deep for JSON.stringify: no request could ever carry it.
    return null;
  }
}

/** A request's bytes around its entries. Every batchId is as long as this one. */
function envelopeBytes(revision: number): number {
  return utf8ByteLength(JSON.stringify({ batchId: "00000000-0000-4000-8000-000000000000", revision, actions: [] }));
}

/** As many of these entries as one request carries, from the first on and in
 *  order: to about packBytes (within the stated request limit and batch
 *  size), a first entry larger than that alone, and never two entries
 *  with one id, however its letters are cased (a uuid column holds them as
 *  one). None when no request could ever carry the first. Reads no further
 *  than it has to: a save that finds a long tail measures one request of it. */
function pack(entries: readonly Action[], revision: number): { readonly items: readonly Sized[]; readonly bytes: number } {
  const alone = statedLimits?.requestBytes ?? Number.POSITIVE_INFINITY;
  const together = Math.min(packBytes, alone);
  const most = Math.min(ACTION_LOG_MAX_BATCH, statedLimits?.batchActions ?? ACTION_LOG_MAX_BATCH);
  const items: Sized[] = [];
  const ids = new Set<string>();
  let bytes = envelopeBytes(revision);
  for (const action of entries) {
    const id = action.id.toLowerCase();
    if (items.length === most || ids.has(id)) break;
    const own = bytesOf(action);
    if (own === null) break;
    const withIt = bytes + own + (items.length > 0 ? 1 : 0);
    if (withIt > (items.length > 0 ? together : alone)) break;
    items.push({ action, bytes: own });
    ids.add(id);
    bytes = withIt;
  }
  return { items, bytes };
}

/** Whether this tail goes at once: it fits one request, and with what of the
 *  layout's history is going up it comes to ACTION_LOG_AT_ONCE_BYTES at most. */
function goesAtOnce(configId: string, tail: readonly Action[], revision: number): boolean {
  let beside = 0;
  for (const request of goingUp) if (request.configId === configId) beside += request.bytes;
  const { items, bytes } = pack(tail, revision);
  return items.length === tail.length && bytes + beside <= ACTION_LOG_AT_ONCE_BYTES;
}

/** Sends these entries request after request, each only once the one before it
 *  is settled, and stops at the first that fails. */
async function uploadAll(upload: Upload, entries: readonly Action[]): Promise<Outcome> {
  let left = entries;
  for (;;) {
    // Another request in the air may have had one of them refused meanwhile.
    const aside = asideOf(upload.configId);
    left = left.filter((entry) => !aside.has(entry.id));
    const [first] = left;
    if (first === undefined) return "settled";
    const { items } = pack(left, upload.order.revision);
    if (items.length === 0) {
      const bytes = bytesOf(first);
      setAside(upload, { action: first, bytes }, bytes === null ? "unserializable" : "too-large");
      left = left.slice(1);
      continue;
    }
    const outcome = await send(upload, items);
    if (outcome !== "settled") return outcome;
    left = left.slice(items.length);
  }
}

const RefusalSchema = z.object({
  status: z.number(),
  details: z.array(z.object({ path: z.array(z.union([z.string(), z.number()])) }).loose()).optional().catch(undefined),
  body: z.object({ limits: ActionLogLimitsSchema.optional().catch(undefined) }).loose().optional().catch(undefined),
}).loose();

/** What a failed request's error says: its status, the limits the answer
 *  stated (none from an older API, a proxy or the network), the positions of
 *  the entries it named, and whether it named the request itself (its
 *  revision or batch id) rather than anything in its list of actions. */
function readRefusal(error: unknown): {
  readonly status: number | null;
  readonly limits: ActionLogLimits | null;
  readonly named: readonly number[];
  readonly namesRequest: boolean;
} {
  const parsed = RefusalSchema.safeParse(error);
  if (!parsed.success) return { status: null, limits: null, named: [], namesRequest: false };
  const issues = parsed.data.details ?? [];
  const named = issues.flatMap((issue) => {
    const [field, position] = issue.path;
    return field === "actions" && typeof position === "number" ? [position] : [];
  });
  return {
    status: parsed.data.status,
    limits: parsed.data.body?.limits ?? null,
    named: [...new Set(named)],
    namesRequest: issues.some((issue) => issue.path[0] !== "actions"),
  };
}

/** Whether the same request may well succeed later with nothing else changed:
 *  no answer (no status, or 0 from the API client), a timeout, or a failure of
 *  the server's own. Never the rate limit (429): one more request then draws
 *  on an allowance already used up, which on an older API is the one the
 *  layout's own saves draw on. An older save's request answered so ends no
 *  newer save's tries (conclude): a newer request that got no answer is still
 *  tried, the first time 5 seconds later. */
function timeCanCure(status: number | null): boolean {
  return status === null || status === 0 || status === 408 || status >= 500;
}

/** One request, given up after the wait its size allows: the request is
 *  aborted, the requests after it carry half as much, and the upload fails as
 *  a network failure does. */
async function request(post: ActionLogPost, configId: string, batch: ActionLogBatch, bytes: number): ReturnType<ActionLogPost> {
  const controller = new AbortController();
  const wait = actionLogAnswerWaitMs(bytes);
  const up: GoingUp = { configId, bytes };
  goingUp.add(up);
  const sent = setTimeout(() => { goingUp.delete(up); }, (bytes * 1000) / ACTION_LOG_SLOWEST_UPLINK_BYTES_PER_SECOND);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      packBytes = Math.max(ACTION_LOG_LEAST_PACK_BYTES, packBytes / 2);
      reject(new Error(`action log upload gave no answer in ${(wait / 1000).toFixed(1)} seconds`));
    }, wait);
  });
  try {
    return await Promise.race([post(configId, batch, controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
    clearTimeout(sent);
    goingUp.delete(up);
  }
}

async function send(upload: Upload, items: readonly Sized[]): Promise<Outcome> {
  const { configId, order } = upload;
  // Nothing of this save goes out in the session of someone who signed in
  // since. The person is known once the API has answered their check, their
  // identity as the check begins, and before that, for the moment until this
  // page has noticed them, only by the sign-in provider's own word, which is
  // also whose token the request would carry. With nobody signed in a request
  // still goes, as it always did: the last one is often sent as the planner
  // closes.
  const { person, identity } = signedIn();
  const bearer = signedInIdentityNow();
  if ((person !== null && person !== order.person) || (identity !== null && identity !== order.identity)
    || (bearer !== null && bearer !== order.identity)) return "save";
  const bytes = items.reduce((sum, item) => sum + item.bytes, envelopeBytes(order.revision) + items.length - 1);
  try {
    const answer = await request(order.post, configId, {
      batchId: crypto.randomUUID(),
      revision: order.revision,
      actions: items.map((item) => item.action),
    }, bytes);
    if (answer.limits !== undefined) statedLimits = answer.limits;
    for (const item of items) upload.settled.add(item.action.id.toLowerCase());
    acknowledge(configId, items);
    return "settled";
  } catch (error) {
    const refusal = readRefusal(error);
    if (refusal.limits !== null) statedLimits = refusal.limits;
    // Only an API that states its limits decides that an entry is refused for
    // good, and only by a 400 or a 413; everything else waits, for a later try
    // or a later save. A refusal that names the request itself says nothing
    // about any entry: sent one by one, every entry would be refused and set
    // aside for it. A refusal naming a position that is no entry of this
    // request does not conform, and is waited out rather than answered by
    // sending again.
    const isEntry = (position: number): boolean => Number.isInteger(position) && position >= 0 && position < items.length;
    if (refusal.limits === null || (refusal.status !== 400 && refusal.status !== 413) || refusal.namesRequest
      || (refusal.status === 400 && !refusal.named.every(isEntry))) {
      // eslint-disable-next-line no-console -- deliberate: the only trace of a swallowed audit-flush failure
      console.error("action log flush failed", configId, error);
      return timeCanCure(refusal.status) ? "later" : "save";
    }
    const named = refusal.status === 400 ? refusal.named : [];
    if (named.length > 0) {
      for (const position of [...named].sort((a, b) => a - b)) {
        const item = items[position];
        if (item !== undefined) setAside(upload, item, "refused");
      }
      const aside = asideOf(configId);
      const rest = items.filter((item, position) => !named.includes(position) && !aside.has(item.action.id));
      return rest.length === 0 ? "settled" : send(upload, rest);
    }
    if (items.length > 1) {
      // The refusal names no entry: find it by sending them one at a time.
      for (const item of items) {
        if (asideOf(configId).has(item.action.id)) continue;
        const outcome = await send(upload, [item]);
        if (outcome !== "settled") return outcome;
      }
      return "settled";
    }
    const [only] = items;
    if (only !== undefined) setAside(upload, only, refusal.status === 413 ? "too-large" : "refused");
    return "settled";
  }
}

/** The answer may come after another layout opened: it then touches nothing
 *  (the new log is not this one). Fold-safe: resolved by the last id. */
function acknowledge(configId: string, items: readonly Sized[]): void {
  if (useActionLogStore.getState().configId !== configId) return;
  const last = items.at(-1);
  if (last !== undefined) useActionLogStore.getState().markSentThrough(last.action.id);
  // Nothing the last save found is left: no try has anything to send.
  if (retry !== null && unsentOf(configId, retry.order.through).length === 0) endActionLogRetries();
}

/** Kept in the store for the session, with one console line that says what
 *  was given up and why, and nothing a person typed. Two requests in the air
 *  can both have the entry refused: it is set aside, and said, once. */
function setAside(upload: Upload, item: Measured, reason: ActionSetAsideReason): void {
  const { configId } = upload;
  upload.settled.add(item.action.id.toLowerCase());
  if (asideOf(configId).has(item.action.id)) return;
  useActionLogStore.getState().setAsideAction(configId, item.action, reason, item.bytes);
  // eslint-disable-next-line no-console -- deliberate: the one trace of a change the server will never record
  console.warn("action log entry set aside", {
    layout: configId,
    id: item.action.id,
    kind: item.action.intent,
    reason,
    bytes: item.bytes,
  });
}
