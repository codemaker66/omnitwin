import type { ZodType } from "zod";
import { API_URL } from "../config/env.js";
import { askAhead, forgetAnswersAhead, takeAhead, untilStopped, type Answered, type AskMore } from "./answers-ahead.js";
import { getTokenGetter } from "./auth-bridge.js";
import { limitReading } from "./reading-limit.js";

// ---------------------------------------------------------------------------
// Typed API error
// ---------------------------------------------------------------------------

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  /** The error answer's parsed body, untrusted, for a caller that reads a
   *  field this class does not lift out (the action log's stated limits). */
  readonly body: unknown;
  /** The request the API or what stands in front of it answered with this
   *  failure ("GET /calendar"). No screen shows it: the message is read by
   *  people and never names a request. Kept beside the status, code and details
   *  for a debugger, and to tell a change, which a lost answer leaves in doubt,
   *  from a read, which it does not. */
  readonly request: string | undefined;

  constructor(status: number, message: string, code: string, details?: unknown, body?: unknown, request?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.body = body;
    this.request = request;
  }
}

// ---------------------------------------------------------------------------
// Token retrieval — uses the registered token getter from auth-bridge.
//
// Exported because non-JSON endpoints (PDF download, file streams) bypass
// the typed `request<T>()` helper and need to attach the auth header
// themselves. They MUST go through this function — never read from
// localStorage directly. The legacy `omnitwin_access_token` localStorage
// key is dead and is always null for Clerk users; using it silently 401s.
//
// Punch list #9: previously read from `window.__clerk_getToken` (a
// window-global mutation set by ClerkAuthBridge). Now uses the typed
// auth-bridge module — no window mutation, no `as unknown` casts.
// ---------------------------------------------------------------------------

export async function getAuthToken(): Promise<string | null> {
  const getToken = getTokenGetter();
  if (getToken === null) return null;
  try {
    return await getToken();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Core fetch wrapper
//
// Punch list #8: every call site previously cast the response with `as T`,
// trusting whatever JSON the server sent. If the API contract drifted (a
// renamed field, a missing column, a string-where-a-number-was-expected),
// the app would crash deep in component code with no useful error.
//
// The fix: every call site can now pass a Zod schema. When a schema is
// present, the response is parsed and a `RESPONSE_VALIDATION_ERROR` is
// thrown if it doesn't match. When no schema is present, the legacy
// unsafe-cast path runs (with a dev-mode warning so we can track which
// modules still need migration). New code MUST use schemas.
// ---------------------------------------------------------------------------

interface RequestOptions {
  readonly method: string;
  readonly path: string;
  readonly body?: unknown;
  readonly skipAuth?: boolean;
  readonly signal?: AbortSignal;
  /** T-538: a client-minted uuid commandId sent as `Idempotency-Key` —
   *  keyed diary mutations dedupe server-side via the diary_commands
   *  ledger, so a retry can never re-execute a committed write. */
  readonly idempotencyKey?: string;
  /** Validate the whole body instead of unwrapping `{ data }`, for an
   *  envelope whose siblings matter (a paginated list's `meta`). */
  readonly keepEnvelope?: boolean;
  /** Ask the browser to finish sending this request even if the page goes
   *  (a save sent as the planner hides or closes). Browsers refuse a
   *  keepalive body over 64 KiB, so a larger one is sent as an ordinary
   *  request: it still goes while the page stays, and not after. */
  readonly keepalive?: boolean;
  /** The secret this browser was given when it made a guest plan, sent as
   *  `X-Plan-Claim-Secret`: the API returns such a plan's notes only to its
   *  maker. A header, never the address, so it stays out of logs and history. */
  readonly planClaimSecret?: string;
  /** Further headers a module sends with this request, such as the one by
   *  which a page asks for staff's own words as written (api/event-day-ops.ts).
   *  Never the sign-in or the content type, which the client sets over them. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** Under the 64 KiB browsers allow all pending keepalive bodies together. */
export const KEEPALIVE_BODY_LIMIT_BYTES = 60_000;

type ResponseSchema<T> = ZodType<T>;

function objectField(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  return (value as Record<string, unknown>)[key];
}

function readableString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

// What a person reads when a failure brings no words of its own: every desk
// shows an error's message as it comes, so it is never the request's own text,
// and it asks for another go only where another go can help and can do no harm.

/** How these words ask for another go, where waiting can mend the failure. */
const ANOTHER_GO = "Try again in a moment.";

/** Said where the API may have made the change already. It names no next step:
 *  one screen holds the work and retries it safely, another would make it twice. */
const IN_DOUBT = "It may or may not have gone through.";

/** An answer to a read that this page cannot read: nothing changed, so asking
 *  again is safe. */
const UNREADABLE_ANSWER = `Something went wrong at our end. ${ANOTHER_GO}`;

/** Nothing came back to a read for as long as anything could (reading-limit.ts). */
const NO_ANSWER = `No answer came. ${ANOTHER_GO}`;

/** An answer that this page cannot read to a change the API took (it answered
 *  2xx): the API has it, so sending it again could make it twice. */
const UNREADABLE_CHANGE = "It reached us, but the answer could not be read. Reload to see where it stands before you try again.";

/** What came back to a change is no answer of the API's, or only the start of one. */
const UNHEARD_CHANGE = `No clear answer came back. ${IN_DOUBT}`;

/** The methods that only read. Any other one asks the API to change something. */
const READ_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD"]);

/** Whether a failure answers a request that asked the API to change something. */
function askedForAChange(error: ApiError): boolean {
  const method = error.request?.split(" ")[0];
  return method !== undefined && !READ_METHODS.has(method);
}

/** A failure that waiting can mend: a timeout, too early, too many at once, or
 *  the server's own failure. A refusal (403, 404, 413 and the like) stays one. */
function waitingMayMend(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/** The words for a failure that came with nothing but its status. A timeout or
 *  a 5xx can come after the API made a change (a gateway gives up on an answer
 *  that is still being written), so a change that met one is never said not to
 *  have worked, nor asked for again blind. */
function bareStatusWords(status: number, change: boolean): string {
  const number = `(error ${String(status)}).`;
  if (change && (status === 408 || status >= 500)) return `No clear answer came back ${number} ${IN_DOUBT}`;
  return waitingMayMend(status) ? `That did not work ${number} ${ANOTHER_GO}` : `That did not work ${number}`;
}

/**
 * Whether the API took a change (it answered 2xx) and only its answer could
 * not be read. A screen then shows the error's own words alone: never its own
 * "Couldn't…" or "was not…" before them, and never its own next step after
 * them, as the change went through.
 */
export function reachedButUnread(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code === "RESPONSE_VALIDATION_ERROR" && askedForAChange(error);
}

/**
 * Whether these are the client's own words for a change that may have gone
 * through: its answer could not be read, or none came from the API itself. A
 * screen with no next step of its own shows them alone, never after its own
 * "Couldn't…".
 */
export function saysItMayHaveGoneThrough(error: unknown): error is Error {
  return reachedButUnread(error) || (error instanceof Error && error.message.endsWith(IN_DOUBT));
}

/**
 * A failure's words for a screen that says around them what is in doubt and
 * what to do next ("The note may not have been removed. … Try again, or ask
 * the venue's events team"): without the client's own last sentence, "Try
 * again in a moment." or "It may or may not have gone through.", so that
 * nothing is said twice. Any other words come back as they are.
 */
export function withoutAnotherGo(words: string): string {
  const last = [ANOTHER_GO, IN_DOUBT].find((one) => words.endsWith(` ${one}`));
  return last === undefined ? words : words.slice(0, words.length - last.length - 1);
}

/** The codes of the API's catch-alls: its own failure, and its limit on how
 *  many requests come at once. Their words ("Internal server error.", "Too
 *  many requests — please slow down.") are a developer's, and say nothing a
 *  guest can act on. */
const CATCH_ALL_CODES: ReadonlySet<string> = new Set(["INTERNAL_ERROR", "RATE_LIMITED"]);

/**
 * A failure's words for a screen that guests read: the client's own plain
 * words for the status where the API answered with one of its catch-alls, and
 * the error's own words otherwise (a route's sentence that says what to do,
 * the client's for no answer or an answer it could not read).
 */
export function plainFailureWords(error: unknown): string {
  if (error instanceof ApiError && error.status > 0 && CATCH_ALL_CODES.has(error.code)) return bareStatusWords(error.status, askedForAChange(error));
  return error instanceof Error ? error.message : "";
}

/** Error bodies are untrusted too; never coerce an object into visible copy. */
function responseError(status: number, body: unknown, method: string, path: string): ApiError {
  const error = objectField(body, "error");
  const code = readableString(objectField(body, "code"))
    ?? readableString(objectField(error, "code"));
  // The API gives every failure of its own a code. A 5xx without one is the
  // answer of what stands in front of it, whose words ("Application failed to
  // respond") are not for the person reading.
  const own = code === undefined && status >= 500 ? undefined : readableString(error)
    ?? readableString(objectField(error, "message"))
    ?? readableString(objectField(body, "message"));
  const details = objectField(body, "details");
  return new ApiError(status, own ?? bareStatusWords(status, !READ_METHODS.has(method)), code ?? "UNKNOWN",
    details === undefined ? objectField(error, "details") : details, body, `${method} ${path}`);
}

function authorization(token: string | null): Record<string, string> {
  return token === null ? {} : { Authorization: `Bearer ${token}` };
}

/** One question a page will ask, asked before it does (answers-ahead.ts). */
async function sendAhead(path: string): Promise<Answered> {
  const askedWith = await getAuthToken();
  return { askedWith, response: await fetch(`${API_URL}${path}`, { method: "GET", headers: authorization(askedWith) }) };
}
/** Asks for the page being opened what it will ask with `api.get`, as its link
 *  goes down; whatever was asked for another page is let go. Hands back the way
 *  to ask for more of the same page. */
export function askPageAhead(paths: readonly string[]): AskMore {
  return askAhead(paths, sendAhead);
}

/** An answer's JSON. A reading's is taken in piece by piece, and `heard` is told of each. */
async function jsonOf(res: Response, signal: AbortSignal | undefined, heard: (() => void) | undefined): Promise<unknown> {
  const pieces = heard === undefined ? undefined : res.body?.getReader();
  if (pieces === undefined) return res.json();
  const words = new TextDecoder();
  let said = "";
  try {
    for (;;) {
      const { done, value } = await untilStopped(pieces.read(), signal);
      if (done) return JSON.parse(said + words.decode());
      heard?.();
      said += words.decode(value, { stream: true });
    }
  } catch (cause) {
    // An answer that was asked for ahead does not end with this signal.
    void pieces.cancel().catch(() => undefined);
    throw cause;
  }
}

/** A reading, which comes to an end though no answer does (reading-limit.ts). */
async function read<T>(opts: RequestOptions, schema?: ResponseSchema<T>): Promise<T> {
  const limit = limitReading(opts.signal);
  try {
    return await exchange({ ...opts, signal: limit.signal }, schema, limit.heard);
  } catch (error) {
    // A refusal that fell silent after its status is still that refusal.
    if (limit.ranOut() && !(error instanceof ApiError)) throw new ApiError(0, NO_ANSWER, "NETWORK_ERROR", error);
    throw error;
  } finally {
    limit.end();
  }
}

async function request<T>(opts: RequestOptions, schema?: ResponseSchema<T>): Promise<T> {
  if (READ_METHODS.has(opts.method)) return read(opts, schema);
  // What was read before a change, or while it was being made, is not shown
  // after it.
  forgetAnswersAhead();
  try {
    return await exchange(opts, schema);
  } finally {
    forgetAnswersAhead();
  }
}

/** One request and its answer. `heard` is a reading's: called as each step of it is done. */
async function exchange<T>(opts: RequestOptions, schema?: ResponseSchema<T>, heard?: () => void): Promise<T> {
  const headers: Record<string, string> = { ...opts.headers };

  if (opts.idempotencyKey !== undefined) {
    headers["Idempotency-Key"] = opts.idempotencyKey;
  }

  if (opts.planClaimSecret !== undefined) {
    headers["X-Plan-Claim-Secret"] = opts.planClaimSecret;
  }

  let token: string | null = null;
  if (opts.skipAuth !== true) {
    token = await (heard === undefined ? getAuthToken() : untilStopped(getAuthToken(), opts.signal));
    heard?.();
    Object.assign(headers, authorization(token));
  }
  // Only a plain signed-in reading can have been asked ahead.
  const plain = opts.method === "GET" && opts.skipAuth !== true && opts.headers === undefined && opts.planClaimSecret === undefined;

  const fetchOpts: RequestInit = {
    method: opts.method,
    headers,
  };

  if (opts.signal !== undefined) {
    fetchOpts.signal = opts.signal;
  }

  if (opts.body !== undefined) {
    const body = JSON.stringify(opts.body);
    fetchOpts.body = body;
    headers["Content-Type"] = "application/json";
    if (opts.keepalive === true && new TextEncoder().encode(body).byteLength <= KEEPALIVE_BODY_LIMIT_BYTES) {
      fetchOpts.keepalive = true;
    }
  }

  let res: Response;
  try {
    const ahead = plain ? await takeAhead(opts.path, token, opts.signal) : null;
    heard?.();
    res = ahead ?? await fetch(`${API_URL}${opts.path}`, fetchOpts);
    heard?.();
  } catch (err) {
    // A reading that its page stopped fails as it did: the connection is fine.
    // A change is left out: stopping it does not call it back, so the API may
    // have made it, and a screen reads this error as "may have arrived".
    if (opts.signal?.aborted === true && READ_METHODS.has(opts.method)) throw err;
    throw new ApiError(0, "Network error — check your connection", "NETWORK_ERROR", err);
  }

  // 401 — Clerk handles session refresh automatically. Just report the error.
  if (res.status === 401 && opts.skipAuth !== true) {
    throw new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED");
  }

  // 204 No Content — only used by delete<void>(). Asserting to T here is
  // intentional and only safe when T is void/undefined; api.delete is the
  // single caller and is typed accordingly.
  if (res.status === 204) return undefined as T;

  if (!res.ok) {
    // A proxy may return nested errors, HTML, or an empty body. Preserve the
    // HTTP failure even when JSON parsing fails; do not expose raw body text.
    const body: unknown = await jsonOf(res, opts.signal, heard).catch(() => undefined);
    throw responseError(res.status, body, opts.method, opts.path);
  }

  // An answer cut short, or one that is not JSON: a change may be made (the
  // connection dropped as the API answered) or never have reached the API
  // (something in front of it answered with a page of its own). What the
  // browser says of it ("Unexpected end of JSON input") is for nobody to read.
  // It stays no ApiError, which callers go by; a request that its caller
  // stopped fails as it did.
  let json: { data?: unknown };
  try {
    json = (await jsonOf(res, opts.signal, heard)) as { data?: unknown };
  } catch (cause) {
    if (opts.signal?.aborted === true) throw cause;
    throw new Error(READ_METHODS.has(opts.method) ? UNREADABLE_ANSWER : UNHEARD_CHANGE, { cause });
  }

  // CRUD endpoints use { data } envelope; some endpoints return raw JSON.
  const payload = opts.keepEnvelope !== true && json.data !== undefined ? json.data : json;

  if (schema !== undefined) {
    const result = schema.safeParse(payload);
    if (!result.success) {
      throw new ApiError(
        0,
        READ_METHODS.has(opts.method) ? UNREADABLE_ANSWER : UNREADABLE_CHANGE,
        "RESPONSE_VALIDATION_ERROR",
        result.error.issues,
        undefined,
        `${opts.method} ${opts.path}`,
      );
    }
    return result.data;
  }

  // Legacy unvalidated path — emits a warning in dev mode so migration
  // progress is visible. Production stays silent to avoid console spam.
  if (import.meta.env.DEV) {
    // eslint-disable-next-line no-console
    console.warn(`[api] ${opts.method} ${opts.path} called without a Zod schema — response is unvalidated`);
  }
  return payload as T;
}

// ---------------------------------------------------------------------------
// Typed convenience methods
//
// Each method takes an optional `schema` as the LAST argument. New code
// must pass a schema. Old call sites without one continue to work (with
// the dev-mode warning) until they are migrated.
// ---------------------------------------------------------------------------

export const api = {
  get: <T>(
    path: string,
    schema?: ResponseSchema<T>,
    signal?: AbortSignal,
    options?: { planClaimSecret?: string; headers?: Readonly<Record<string, string>> },
  ): Promise<T> =>
    request<T>({ method: "GET", path, signal, ...options }, schema),

  /** GET without the visitor's sign-in, for a public read whose answer is the
   *  same for everyone: it can be shared between readers (T-685), and it needs
   *  no CORS preflight. The schema is required. */
  getPublic: <T>(path: string, schema: ResponseSchema<T>, signal?: AbortSignal): Promise<T> =>
    request<T>({ method: "GET", path, signal, skipAuth: true }, schema),

  /** The same public read, validated as the whole `{ data, meta }` envelope. */
  getPublicEnvelope: <T>(path: string, schema: ResponseSchema<T>, signal?: AbortSignal): Promise<T> =>
    request<T>({ method: "GET", path, signal, skipAuth: true, keepEnvelope: true }, schema),

  /** GET validated as the whole `{ data, meta }` envelope; the schema is required. */
  getEnvelope: <T>(path: string, schema: ResponseSchema<T>, signal?: AbortSignal): Promise<T> =>
    request<T>({ method: "GET", path, signal, keepEnvelope: true }, schema),

  post: <T>(
    path: string,
    body?: unknown,
    skipAuth?: boolean,
    schema?: ResponseSchema<T>,
    options?: { idempotencyKey?: string; signal?: AbortSignal; keepEnvelope?: boolean; keepalive?: boolean; planClaimSecret?: string; headers?: Readonly<Record<string, string>> },
  ): Promise<T> =>
    request<T>({ method: "POST", path, body, skipAuth, ...options }, schema),

  /** PUT: the whole of one thing the caller owns, idempotent by nature; a
   *  keyed PUT (goal 19 S6, the proposed window) also carries the house
   *  Idempotency-Key so the ledger can answer a retry. */
  put: <T>(
    path: string,
    body: unknown,
    schema?: ResponseSchema<T>,
    options?: { idempotencyKey?: string; signal?: AbortSignal },
  ): Promise<T> =>
    request<T>({ method: "PUT", path, body, ...options }, schema),

  patch: <T>(
    path: string,
    body: unknown,
    schema?: ResponseSchema<T>,
    options?: { idempotencyKey?: string; signal?: AbortSignal },
  ): Promise<T> =>
    request<T>({ method: "PATCH", path, body, ...options }, schema),

  delete: <T = void>(path: string, schema?: ResponseSchema<T>): Promise<T> =>
    request<T>({ method: "DELETE", path }, schema),
} as const;
