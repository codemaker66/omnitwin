import { TIMING } from "../core/protocol/timing.js";
import type { HistoryRequest, LinksRequest, NetworkAnswer, NetworkPort, RequestAuth } from "../ports/index.js";

// ---------------------------------------------------------------------------
// The requests of the contract. An address is built from a reference or an
// id alone (3.1). A redirect is not followed, nothing is kept by the browser,
// and no request rejects.
// ---------------------------------------------------------------------------

/** The name the API reads a browser's secret for a plan under (services/configuration-claim-secrets.ts). */
const CLAIM_SECRET = "X-Plan-Claim-Secret";

/** Browsers finish a request for a page that has gone only while all of them together hold less than 64 KiB. */
const OUTLIVES_THE_PAGE_BYTES = 60_000;

export interface NetworkOptions {
  /** The API's own address, with no slash at its end. */
  readonly api: string;
  readonly fetch: (address: string, init: RequestInit) => Promise<Response>;
  /** Whether the page can still be seen: a save sent as it goes is one the browser is asked to finish without it. */
  readonly visible: () => boolean;
}

interface Asked {
  readonly method: "GET" | "PUT" | "POST";
  readonly path: string;
  readonly auth?: RequestAuth;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
}

const segment = (text: string): string => encodeURIComponent(text);

/** The answer's body, when it says that it is JSON and is all there. */
async function jsonOf(response: Response): Promise<{ readonly isJson: boolean; readonly json: unknown }> {
  if (!/^application\/(?:[\w.+-]+\+)?json\b/iu.test(response.headers.get("content-type") ?? "")) return { isJson: false, json: null };
  try {
    return { isJson: true, json: JSON.parse(await response.text()) as unknown };
  } catch {
    return { isJson: false, json: null };
  }
}

export function browserNetwork({ api, fetch, visible }: NetworkOptions): NetworkPort {
  async function ask({ method, path, auth, body, headers, timeoutMs = TIMING.requestLimitMs }: Asked): Promise<NetworkAnswer> {
    if (timeoutMs <= 0) return { kind: "none", why: "timeout" };
    const text = body === undefined ? null : JSON.stringify(body);
    const limit = new AbortController();
    const timer = setTimeout(() => { limit.abort(); }, timeoutMs);
    try {
      const response = await fetch(`${api}${path}`, {
        method,
        headers: {
          Accept: "application/json",
          ...(text === null ? {} : { "Content-Type": "application/json" }),
          ...headers,
          ...(auth === undefined || auth.token === null ? {} : { Authorization: `Bearer ${auth.token}` }),
          ...(auth === undefined || auth.claimSecret === null ? {} : { [CLAIM_SECRET]: auth.claimSecret }),
        },
        ...(text === null ? {} : { body: text }),
        redirect: "manual",
        cache: "no-store",
        // Whose request it is stands in the two headers above. No cookie goes along, and no address of a page.
        credentials: "omit",
        referrerPolicy: "no-referrer",
        keepalive: text !== null && !visible() && new TextEncoder().encode(text).length < OUTLIVES_THE_PAGE_BYTES,
        signal: limit.signal,
      });
      const read = await jsonOf(response);
      // The body of an answer that ran past the limit is cut short like any other, and says nothing.
      return limit.signal.aborted ? { kind: "none", why: "timeout" } : { kind: "response", status: response.status, ...read };
    } catch {
      return { kind: "none", why: limit.signal.aborted ? "timeout" : "failed" };
    } finally {
      clearTimeout(timer);
    }
  }
  const linksOf = (planId: string, does: LinksRequest, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer> => {
    const path = `/plans/${segment(planId)}/links`;
    switch (does.what) {
      case "read": return ask({ method: "GET", path, auth, timeoutMs });
      case "make": return ask({ method: "POST", path, auth, body: does.body, timeoutMs });
      case "stop": return ask({ method: "POST", path: `${path}/${segment(does.link)}/stop`, auth, body: {}, timeoutMs });
    }
  };
  const historyOf = (planId: string, does: HistoryRequest, auth: RequestAuth, timeoutMs: number): Promise<NetworkAnswer> => {
    const path = `/plans/${segment(planId)}/history`;
    switch (does.what) {
      case "list": {
        const asked = [...(does.before === null ? [] : [`before=${String(does.before)}`]), ...(does.each ? ["each=save"] : [])].join("&");
        return ask({ method: "GET", path: asked === "" ? path : `${path}?${asked}`, auth, timeoutMs });
      }
      case "version": return ask({ method: "GET", path: `${path}/${String(does.revision)}`, auth, timeoutMs });
      case "bring-back": return ask({ method: "POST", path: `${path}/${String(does.revision)}/bring-back`, auth, body: { expectedRevision: does.expectedRevision }, timeoutMs });
    }
  };
  return {
    links: linksOf,
    history: historyOf,
    enquire: (key, body, auth, timeoutMs) => ask({ method: "POST", path: "/public/enquiries", auth: { token: null, claimSecret: auth.claimSecret }, body, headers: { "Idempotency-Key": key }, timeoutMs }),
    paper: (planId, auth, timeoutMs) => ask({ method: "GET", path: `/plans/${segment(planId)}/paper`, auth, timeoutMs }),
    around: (planId, auth, timeoutMs) => ask({ method: "GET", path: `/plans/${segment(planId)}/around`, auth, timeoutMs }),
    // Guests are kept for somebody with an account and for nobody else, so the browser's own secret has no business here.
    guests: (planId, body, auth, timeoutMs) => ask({ method: "PUT", path: `/plans/${segment(planId)}/guests`, auth: { token: auth.token, claimSecret: null }, body, timeoutMs }),
    guestsDay: (planId, eventDay, auth, timeoutMs) => ask({ method: "PUT", path: `/plans/${segment(planId)}/guests/day`, auth: { token: auth.token, claimSecret: null }, body: { eventDay }, timeoutMs }),
    choose: (planId, { eventId, actId, revision }, auth, timeoutMs) =>
      ask({ method: "POST", path: `/events/${segment(eventId)}/phases/${segment(actId)}/layout-snapshots`, auth: { token: auth.token, claimSecret: null }, timeoutMs, body: { configurationId: planId, revision } }),
    load: (ref, auth, timeoutMs) => ask({ method: "GET", path: `/plans/${segment(ref)}`, auth, timeoutMs }),
    state: (planId, auth, timeoutMs) => ask({ method: "GET", path: `/plans/${segment(planId)}/state`, auth, timeoutMs }),
    save: (planId, saveId, body, auth, timeoutMs) => ask({ method: "PUT", path: `/plans/${segment(planId)}/document`, auth, body, headers: { "Idempotency-Key": saveId }, timeoutMs }),
    newOpen: () => ask({ method: "GET", path: "/plans/new" }),
    make: (body, auth, timeoutMs) => ask({ method: "POST", path: "/plans", auth, body, timeoutMs }),
    // Today's own routes, which know people. A browser's secret is for the plan's routes, and in the body of the one that takes a plan by it.
    claim: (planId, auth, timeoutMs) => ask({ method: "POST", path: `/configurations/${segment(planId)}/claim`, auth: { token: auth.token, claimSecret: null }, body: { claimSecret: auth.claimSecret }, timeoutMs }),
    withdraw: (planId, auth, timeoutMs) => ask({ method: "POST", path: `/configurations/${segment(planId)}/review/withdraw`, auth: { token: auth.token, claimSecret: null }, body: {}, timeoutMs }),
    send: (planId, key, body, auth, timeoutMs) => ask({ method: "POST", path: `/configurations/${segment(planId)}/review/submit`, auth: { token: auth.token, claimSecret: null }, body, headers: { "Idempotency-Key": key }, timeoutMs }),
  };
}
