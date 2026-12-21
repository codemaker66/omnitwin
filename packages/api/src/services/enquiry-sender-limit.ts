// ---------------------------------------------------------------------------
// How many enquiries the public form takes in an hour, and from whom (T-963).
//
// POST /public/enquiries is public: anyone may post to it, and every enquiry
// it keeps emails the venue's team. Its one limit was ten an hour per network
// address, so on one shared connection (an open evening on the venue's Wi-Fi,
// an office, a phone network) the eleventh guest in an hour was refused,
// whoever they were. Two limits now hold together:
//
//   - The network: at most ENQUIRY_LIMITS.perNetwork an hour from one address,
//     all senders together. @fastify/rate-limit keeps it on the route, keyed
//     as every other route is (middleware/rate-limit-identity.ts), before the
//     body is read or the database is asked anything.
//   - The sender: at most ENQUIRY_LIMITS.perSender an hour from one sender. A
//     sender is a guest plan when the request carries that plan's claim secret
//     and it matches the hash stored for the plan: only the browser that made
//     the plan was given it (services/configuration-claim-secrets.ts).
//     Anything else (no plan, a plan with no stored secret, no secret, a wrong
//     or invented one) is counted against its network address, so a sender
//     nobody can tell apart keeps the address's ten an hour, as before.
//
// So each guest who made their plan on their own phone has ten of their own,
// up to sixty from one network. A script cycling invented secrets has its
// address's ten. A script cycling plans it made itself has sixty at most:
// one address may make sixty plans an hour (routes/public-configs.ts), and
// whatever it holds, the network limit stops it at sixty enquiries.
//
// The plugin keeps one count on a request and skips any second limiter, so the
// sender's count is kept here, by the plugin's own store's rule: a fixed window
// from a sender's first enquiry, held in this process, at most MAX_SENDERS at
// once, the one used longest ago dropped first.
// ---------------------------------------------------------------------------

export const ENQUIRY_LIMITS = {
  /** From one sender: a plan its own browser sends, or one address's enquiries that prove no plan. */
  perSender: 10,
  /** From one network address, every sender together. The same sixty an hour one address may make plans. */
  perNetwork: 60,
  /** The window both are counted over. */
  windowMs: 60 * 60 * 1000,
} as const;

const MAX_SENDERS = 10_000;

/** Who an enquiry is counted against. */
export type EnquirySender =
  | { readonly kind: "plan"; readonly configurationId: string }
  | { readonly kind: "network"; readonly address: string };

export type EnquirySenderDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly retryAfterSeconds: number };

export interface EnquirySenderLimit {
  /** Counts one enquiry against its sender and says whether it may be taken. */
  readonly take: (sender: EnquirySender) => EnquirySenderDecision;
}

interface SenderWindow {
  readonly count: number;
  readonly startedAtMs: number;
}

function senderKey(sender: EnquirySender): string {
  return sender.kind === "plan" ? `plan:${sender.configurationId}` : `network:${sender.address}`;
}

export function createEnquirySenderLimit(now: () => number = () => Date.now(), maxSenders: number = MAX_SENDERS): EnquirySenderLimit {
  const windows = new Map<string, SenderWindow>();
  return {
    take(sender) {
      const key = senderKey(sender);
      const at = now();
      const held = windows.get(key);
      const window: SenderWindow = held === undefined || held.startedAtMs + ENQUIRY_LIMITS.windowMs <= at
        ? { count: 1, startedAtMs: at }
        : { count: held.count + 1, startedAtMs: held.startedAtMs };
      // Map order is the order of last use: the first key is the one used longest ago.
      windows.delete(key);
      windows.set(key, window);
      while (windows.size > maxSenders) {
        const oldest = windows.keys().next();
        if (oldest.done === true) break;
        windows.delete(oldest.value);
      }
      if (window.count <= ENQUIRY_LIMITS.perSender) return { allowed: true };
      const left = Math.ceil((window.startedAtMs + ENQUIRY_LIMITS.windowMs - at) / 1000);
      return { allowed: false, retryAfterSeconds: Math.min(Math.max(left, 1), ENQUIRY_LIMITS.windowMs / 1000) };
    },
  };
}

/** When a refused guest can send again, as a person says it. Rounded up, so
 *  sending at the time it names is taken. */
export function sendAgainIn(retryAfterSeconds: number): string {
  if (retryAfterSeconds <= 60) return "in a minute";
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return minutes >= 60 ? "in an hour" : `in ${String(minutes)} minutes`;
}

/**
 * What a refused guest reads: which limit they met, and when they can send
 * again. The forms show it as it comes and keep everything typed, so it says
 * nothing about the form. "plan": one plan sent ENQUIRY_LIMITS.perSender
 * times. "network": the address's limit, which every sender on it shares.
 */
export function enquiryRefusal(kind: EnquirySender["kind"], retryAfterSeconds: number): string {
  return kind === "plan"
    ? `This plan has been sent ${String(ENQUIRY_LIMITS.perSender)} times in the last hour. You can send it again ${sendAgainIn(retryAfterSeconds)}.`
    : `Many enquiries have been sent from this network in the last hour. You can send yours ${sendAgainIn(retryAfterSeconds)}.`;
}
