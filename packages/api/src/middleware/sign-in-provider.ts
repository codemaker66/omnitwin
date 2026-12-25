import { describeFailure } from "../observability/failure-name.js";

// ---------------------------------------------------------------------------
// What both questions to the sign-in provider share: the signing keys
// (clerk-keys.ts) and a person's verified email address (clerk-email.ts).
// ---------------------------------------------------------------------------

/** How long an answer is used, counted from the moment it was asked for: an
 *  answer can be no newer than its question. */
export const PROVIDER_ANSWER_HELD_MS = 5 * 60 * 1000;

/** How long anybody waits for an answer before they are told that none came. */
export const PROVIDER_WAIT_MS = 5_000;

/**
 * How long a question stays open when nobody waits for it any more. An answer
 * that comes late is held all the same, for whoever needs it next: with a
 * provider that takes six seconds nobody would get in otherwise, however often
 * they tried. Whoever comes meanwhile waits for the open question and asks no
 * second one, so it has to end. It ends before the next half-minute look
 * (sign-in-ready.ts), which then asks anew.
 */
export const PROVIDER_LIMIT_MS = 25_000;

/** One piece of work, given up when its time is up; the signal tells it so. */
export async function withinLimit<T>(limitMs: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const time = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeUp = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error("No answer in time"), { name: "TimeoutError" }));
      time.abort();
    }, limitMs);
  });
  try {
    return await Promise.race([work(time.signal), timeUp]);
  } finally {
    clearTimeout(timer);
  }
}

/** Waits for the answer to a question that is on its way, five seconds at most.
 *  Then it rejects with SignInProviderUnreachable; the question goes on. */
export async function waitForAnswer<T>(answer: Promise<T>): Promise<T> {
  try {
    return await withinLimit(PROVIDER_WAIT_MS, () => answer);
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") throw new SignInProviderUnreachable(error);
    throw error;
  }
}

/** The status the provider answered with, if it answered at all. */
function statusOf(error: unknown): number | undefined {
  const status: unknown = typeof error === "object" && error !== null ? Reflect.get(error, "status") : undefined;
  return typeof status === "number" ? status : undefined;
}

/** How long after a lost question it is put a second time. */
export const ASKED_AGAIN_AFTER_MS = 250;

/**
 * A question to the provider that somebody may be waiting for. When it was lost
 * on the way, or met a fault of the provider's own, it is put a second time, so
 * that one broken connection turns nobody away. "Too many", "not allowed" and
 * "no such person" are answers.
 */
export function askProvider<T>(question: () => Promise<T>): Promise<T> {
  return withinLimit(PROVIDER_LIMIT_MS, async (signal) => {
    try {
      return await question();
    } catch (error) {
      if ((statusOf(error) ?? 500) < 500) throw error;
      await new Promise((resolve) => { setTimeout(resolve, ASKED_AGAIN_AFTER_MS); });
      if (signal.aborted) throw error;
      return question();
    }
  });
}

/** What went wrong, for a log line: the status the provider answered with, or
 *  the kind of error. Never its message, which could name a person. */
export function providerFailure(error: unknown): string {
  const failure = error instanceof SignInProviderUnreachable ? error.cause : error;
  const status = statusOf(failure);
  return status === undefined ? describeFailure(failure) : `status ${String(status)}`;
}

/**
 * Said when nobody can be judged, because the provider could not be asked. The
 * person is refused, as they are for a sign-in that does not stand; but it is
 * not their sign-in that failed, so they are not told that it has ended. Nor
 * does anybody know whether an answer is still coming: it may be slow. It
 * gives the cause alone: screens print it after words of their own.
 */
export const SIGN_IN_UNAVAILABLE = {
  error: "The sign-in service is slow or not answering, so we could not check who is asking. Try again in a moment.",
  code: "SIGN_IN_UNAVAILABLE",
} as const;

/** Thrown where nobody can be judged for want of the provider's answer. */
export class SignInProviderUnreachable extends Error {
  constructor(cause: unknown) {
    super("The sign-in provider gave no answer", { cause });
    this.name = "SignInProviderUnreachable";
  }
}
