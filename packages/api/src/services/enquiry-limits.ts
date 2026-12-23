import { createHash } from "node:crypto";

// ---------------------------------------------------------------------------
// How many enquiries the public form takes, and from whom (T-963).
//
// POST /public/enquiries is public: anyone may post to it, and every enquiry
// it keeps emails the venue's team and acknowledges the address it gives. Its
// one limit was ten an hour per network address, so on one shared connection
// (an open evening on the venue's Wi-Fi, an office, a phone network) the
// eleventh guest in an hour was refused, whoever they were. Three limits hold
// now, each by the network address the request came from, never by a
// signed-in token (each account would otherwise bring an allowance of its own):
//
//   - Posts: at most ENQUIRY_LIMITS.postsPerMinute a minute from one address,
//     whatever they hold. @fastify/rate-limit counts them on the route before
//     the body is read or the database is asked anything. It keeps floods off
//     the route, and refuses that network while a flood goes on and for up to
//     a minute after it stops.
//   - Each sender: at most ENQUIRY_LIMITS.perSender enquiries an hour. A sender
//     is a guest plan when the request carries the plan's claim secret and it
//     matches the hash stored for the plan (only the browser that made the plan
//     was given it; services/configuration-claim-secrets.ts). Any other
//     enquiry's sender is the email address it gives, from that network
//     address: a guest on the website's own form, the walkthrough, or a plan
//     opened from a link.
//   - The network: at most ENQUIRY_LIMITS.perNetwork enquiries an hour from one
//     address, every sender together.
//
// The two hourly limits count only the enquiries they take. A post the route
// cannot read, a plan or venue it cannot find, an enquiry either limit refuses,
// and one taken but then not kept (the write failed) change no count, so one
// guest pressing Send again and again uses up their own ten and never the
// network's sixty.
//
// So on one connection each guest sends up to ten, and everyone together sixty
// in an hour. Whatever one address sends (plans it made itself, invented
// secrets or email addresses, a signed-in token), at most sixty enquiries are
// kept from it in each hour counted from the first, and at most ten from a
// plan its own browser sends, or from one email address on one network
// address. As with any count in fixed windows, the end of
// one window and the start of the next can fall within the same sixty minutes.
//
// The hourly counts are kept here, in this process, by the plugin's own
// store's rule: a fixed window from the first enquiry taken, read from the
// same wall clock, at most MAX_COUNTS at once, the one used longest ago dropped
// first. An email address is held only as a digest, with the network address
// it came from.
// ---------------------------------------------------------------------------

export const ENQUIRY_LIMITS = {
  /** From one sender: a plan its own browser sends, or one email address from one network address. */
  perSender: 10,
  /** From one network address, every sender together. The same sixty an hour one address may make plans. */
  perNetwork: 60,
  /** The window both hourly limits are counted over. */
  windowMs: 60 * 60 * 1000,
  /** Posts of any kind from one network address, before the body is read: the API's own baseline for a route. */
  postsPerMinute: 100,
  /** The window posts are counted over. */
  postsWindowMs: 60 * 1000,
} as const;

const MAX_COUNTS = 10_000;

/** Who an enquiry is counted against, beside its network address. */
export type EnquirySender =
  /** A guest plan, by its id as the database holds it, sent by the browser that made it. */
  | { readonly kind: "plan"; readonly configurationId: string }
  /** Anyone else: the email address the enquiry gives, from one network address. */
  | { readonly kind: "email"; readonly address: string; readonly email: string };

/** The limit a refusal met: one of the two hourly ones, or the posts a minute. */
export type EnquiryLimitMet = EnquirySender["kind"] | "network" | "posts";

/** One of the hourly limits, full, and how long until it takes this sender again. */
interface FullLimit {
  readonly limit: Exclude<EnquiryLimitMet, "posts">;
  readonly retryAfterSeconds: number;
}

export type EnquiryDecision =
  /** `release` gives both counts back when the enquiry taken could not be kept after all. */
  | { readonly allowed: true; readonly release: () => void }
  | ({ readonly allowed: false } & FullLimit);

export interface EnquiryLimits {
  /** Takes one enquiry from a sender at a network address, or refuses it and changes nothing. */
  readonly take: (sender: EnquirySender, address: string) => EnquiryDecision;
  /** Seconds until a network address may send again, when its sixty for the hour are taken; otherwise null. */
  readonly networkWait: (address: string) => number | null;
}

interface CountWindow {
  readonly count: number;
  readonly startedAtMs: number;
}

function senderKey(sender: EnquirySender): string {
  if (sender.kind === "plan") return `plan:${sender.configurationId}`;
  const digest = createHash("sha256").update(`${sender.address}\n${sender.email.toLowerCase()}`, "utf8").digest("base64url");
  return `email:${digest}`;
}

export function createEnquiryLimits(now: () => number = () => Date.now(), maxCounts: number = MAX_COUNTS): EnquiryLimits {
  const windows = new Map<string, CountWindow>();
  const windowSeconds = ENQUIRY_LIMITS.windowMs / 1000;

  /** The window still running for a key, or null when there is none. */
  function running(key: string, at: number): CountWindow | null {
    const held = windows.get(key);
    return held === undefined || held.startedAtMs + ENQUIRY_LIMITS.windowMs <= at ? null : held;
  }

  /** Seconds until a window ends: never under one, never over the hour (a clock set back). */
  function waitFor(window: CountWindow, at: number): number {
    const left = Math.ceil((window.startedAtMs + ENQUIRY_LIMITS.windowMs - at) / 1000);
    return Math.min(Math.max(left, 1), windowSeconds);
  }

  /** Counts one against a key; returns when its window began. */
  function counted(key: string, held: CountWindow | null, at: number): number {
    // Map order is the order of last use: the first key is the one used longest ago.
    const window = held === null ? { count: 1, startedAtMs: at } : { count: held.count + 1, startedAtMs: held.startedAtMs };
    windows.delete(key);
    windows.set(key, window);
    return window.startedAtMs;
  }

  /** Gives one back to a key, while the window it was counted in still holds it. */
  function givenBack(key: string, startedAtMs: number): void {
    const held = windows.get(key);
    if (held !== undefined && held.startedAtMs === startedAtMs && held.count > 0) windows.set(key, { count: held.count - 1, startedAtMs });
  }

  return {
    take(sender, address) {
      const at = now();
      const ownKey = senderKey(sender);
      const networkKey = `network:${address}`;
      const own = running(ownKey, at);
      const network = running(networkKey, at);
      const full: FullLimit[] = [];
      if (own !== null && own.count >= ENQUIRY_LIMITS.perSender) full.push({ limit: sender.kind, retryAfterSeconds: waitFor(own, at) });
      if (network !== null && network.count >= ENQUIRY_LIMITS.perNetwork) full.push({ limit: "network", retryAfterSeconds: waitFor(network, at) });
      // When both are full the later wait is named: before it, one of them still refuses.
      let latest: FullLimit | null = null;
      for (const one of full) if (latest === null || one.retryAfterSeconds > latest.retryAfterSeconds) latest = one;
      if (latest !== null) return { allowed: false, ...latest };
      const ownStarted = counted(ownKey, own, at);
      const networkStarted = counted(networkKey, network, at);
      while (windows.size > maxCounts) {
        const oldest = windows.keys().next();
        if (oldest.done === true) break;
        windows.delete(oldest.value);
      }
      let released = false;
      return {
        allowed: true,
        release: () => {
          if (released) return;
          released = true;
          givenBack(ownKey, ownStarted);
          givenBack(networkKey, networkStarted);
        },
      };
    },

    networkWait(address) {
      const at = now();
      const network = running(`network:${address}`, at);
      return network !== null && network.count >= ENQUIRY_LIMITS.perNetwork ? waitFor(network, at) : null;
    },
  };
}

/** When a refused guest can send again, as a person says it, rounded up. A
 *  refusal names the later wait of the limits that are full, so at the time it
 *  names none of those limits refuses for what it had counted; others on the
 *  same network may have used the network's share again by then. */
export function sendAgainIn(retryAfterSeconds: number): string {
  if (retryAfterSeconds <= 60) return "in a minute";
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return minutes >= 60 ? "in an hour" : `in ${String(minutes)} minutes`;
}

/**
 * A refusal's sentence: which limit was met, and when the guest can send
 * again. It says nothing about any form. The web's forms say the same in
 * their own words, from the refusal's details (enquiryRefusalBody).
 */
export function enquiryRefusal(limit: EnquiryLimitMet, retryAfterSeconds: number): string {
  const when = sendAgainIn(retryAfterSeconds);
  switch (limit) {
    case "plan":
      return `This plan has been sent ${String(ENQUIRY_LIMITS.perSender)} times in the last hour. You can send it again ${when}.`;
    case "email":
      return `This email address has sent ${String(ENQUIRY_LIMITS.perSender)} enquiries in the last hour. You can send another ${when}.`;
    case "network":
      return `Many enquiries have been sent from this network in the last hour. You can send yours ${when}.`;
    case "posts":
      return `Too many enquiries are coming from this network just now. You can send yours ${when}.`;
  }
}

/** How many enquiries, or posts, each limit takes in its window. */
const LIMIT_MAX: Readonly<Record<EnquiryLimitMet, number>> = {
  plan: ENQUIRY_LIMITS.perSender,
  email: ENQUIRY_LIMITS.perSender,
  network: ENQUIRY_LIMITS.perNetwork,
  posts: ENQUIRY_LIMITS.postsPerMinute,
};

/** What a refusal's details say: the limit met, how many it takes, and the wait in seconds. */
export interface EnquiryRefusalDetails {
  readonly limit: EnquiryLimitMet;
  readonly max: number;
  readonly retryAfterSeconds: number;
}

/**
 * The body of a refusal, in the API's error envelope (`{ error, code, details }`,
 * lib/errors.ts), which the error normaliser passes on whole. The details are
 * what a form reads to say the refusal in its own words: the web app calls the
 * API from another origin, so it cannot read Retry-After, and the wait has to
 * come in the body.
 */
export function enquiryRefusalBody(limit: EnquiryLimitMet, retryAfterSeconds: number): {
  readonly error: string;
  readonly code: "RATE_LIMITED";
  readonly details: EnquiryRefusalDetails;
} {
  return {
    error: enquiryRefusal(limit, retryAfterSeconds),
    code: "RATE_LIMITED",
    details: { limit, max: LIMIT_MAX[limit], retryAfterSeconds },
  };
}
