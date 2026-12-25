// ---------------------------------------------------------------------------
// What both questions to the sign-in provider share: the signing keys
// (clerk-keys.ts) and a person's verified email address (clerk-email.ts).
// ---------------------------------------------------------------------------

/** How long an answer is used, counted from the moment it was asked for: an
 *  answer can be no newer than its question. */
export const PROVIDER_ANSWER_HELD_MS = 5 * 60 * 1000;

/** How long one question may take. Everybody who needs the same answer waits
 *  for the same question, so one that never ended would hold them all up for
 *  good. */
export const PROVIDER_LIMIT_MS = 5_000;

/** One question, given up when its time is up. One that takes the signal is
 *  also broken off then. */
export async function withinLimit<T>(question: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const time = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeUp = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error("No answer in time"), { name: "TimeoutError" }));
      time.abort();
    }, PROVIDER_LIMIT_MS);
  });
  try {
    return await Promise.race([question(time.signal), timeUp]);
  } finally {
    clearTimeout(timer);
  }
}

/** What went wrong, for a log line: the status the provider answered with, or
 *  the kind of error. Never its message, which could name a person. */
export function providerFailure(error: unknown): string {
  const status: unknown = typeof error === "object" && error !== null ? Reflect.get(error, "status") : undefined;
  if (typeof status === "number") return `status ${String(status)}`;
  return error instanceof Error ? error.name : "unknown";
}

/**
 * Said when nobody can be judged, because the provider could not be asked. The
 * person is refused, as they are for a sign-in that does not stand; but it is
 * not their sign-in that failed, so they are not told that it has ended. It
 * gives the cause alone: screens print it after words of their own.
 */
export const SIGN_IN_UNAVAILABLE = {
  error: "We could not reach the sign-in service to check who is asking. Try again in a moment.",
  code: "SIGN_IN_UNAVAILABLE",
} as const;

/** Thrown where a token cannot be judged for want of the provider's keys. */
export class SignInProviderUnreachable extends Error {
  constructor(cause: unknown) {
    super("The sign-in provider's keys could not be read", { cause });
    this.name = "SignInProviderUnreachable";
  }
}
