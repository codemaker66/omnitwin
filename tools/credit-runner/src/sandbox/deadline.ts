import type { SandboxApi } from "./api.js";

/**
 * How long one call to the platform may take, its whole answer and the SDK's
 * own retries included, before the launcher gives it up. The SDK's timeout
 * stops once the headers arrive, so an answer whose body stalls would otherwise
 * be waited for without end, past the run's time limit and before it is booked.
 */
export const CALL_TIMEOUT_MS = 60_000;

/** A call the launcher gave up waiting for. */
export class CallTimeoutError extends Error {
  constructor(what: string, ms: number) {
    super(`${what} had no whole answer within ${String(ms / 1000)} s`);
    this.name = "CallTimeoutError";
  }
}

/**
 * Runs `request` with an abort signal and fails it with `timedOut()` once `ms`
 * pass, response body included, or as soon as `cut` aborts (the launcher has
 * stopped waiting for this). Either way the request is aborted, and is not
 * waited for. Once `cut` has aborted, no request is made at all.
 */
export async function withDeadline<T>(ms: number, request: (signal: AbortSignal) => Promise<T>, timedOut: () => Error, cut?: AbortSignal): Promise<T> {
  const cutShort = (): Error => new Error("the launcher stopped waiting for this answer");
  if (cut?.aborted === true) throw cutShort();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onCut: () => void = () => undefined;
  const given = new Promise<never>((_resolve, reject) => {
    const giveUp = (error: Error): void => {
      reject(error);
      controller.abort();
    };
    timer = setTimeout(() => {
      giveUp(timedOut());
    }, ms);
    onCut = () => {
      giveUp(cutShort());
    };
    cut?.addEventListener("abort", onCut, { once: true });
  });
  const pending = request(controller.signal);
  // Once the deadline has answered, the request's own late failure is not reported.
  pending.catch(() => undefined);
  try {
    return await Promise.race([pending, given]);
  } finally {
    clearTimeout(timer);
    cut?.removeEventListener("abort", onCut);
  }
}

/**
 * `api` with a deadline of `ms` on each call (on each page, for a list) that
 * also ends when `cut` aborts. A stream gets the deadline for its opening alone:
 * a session that is only quiet is not one that stalls, so its events are waited
 * for until `cut`. A stream that opens after the launcher gave it up is closed.
 *
 * Left as they are: the create (CREATE_SESSION_TIMEOUT_MS) and a download
 * (DOWNLOAD_TIMEOUT_MS), which have their own, and the calls that make or change
 * the environment and the agent, before which nothing is spent.
 */
export function boundedApi(api: SandboxApi, ms: number = CALL_TIMEOUT_MS, cut?: AbortSignal): SandboxApi {
  const bounded = <T>(what: string, request: (signal: AbortSignal) => Promise<T>): Promise<T> => withDeadline(ms, request, () => new CallTimeoutError(what, ms), cut);
  async function* pages<T>(what: string, list: (signal: AbortSignal) => AsyncIterable<T>): AsyncGenerator<T> {
    // One signal for the whole list: a page given up ends the list.
    const ended = new AbortController();
    const items = list(ended.signal)[Symbol.asyncIterator]();
    try {
      for (;;) {
        const next = await bounded(what, () => items.next());
        if (next.done === true) return;
        yield next.value;
      }
    } finally {
      ended.abort();
      // Not awaited: a list stuck in a page would never come back from it.
      void Promise.resolve(items.return?.()).catch(() => undefined);
    }
  }
  return {
    createEnvironment: (params) => api.createEnvironment(params),
    retrieveEnvironment: (id) => bounded("reading the environment", (signal) => api.retrieveEnvironment(id, signal)),
    updateEnvironment: (id, params) => api.updateEnvironment(id, params),
    createAgent: (params) => api.createAgent(params),
    retrieveAgent: (id, version) => bounded("reading the agent", (signal) => api.retrieveAgent(id, version, signal)),
    updateAgent: (id, params) => api.updateAgent(id, params),
    uploadFile: (name, data) => bounded(`uploading ${name}`, (signal) => api.uploadFile(name, data, signal)),
    createSession: (params) => api.createSession(params),
    retrieveSession: (id) => bounded("reading the session's status", (signal) => api.retrieveSession(id, signal)),
    listSessions: (createdSince) => pages("the list of sessions", (signal) => api.listSessions(createdSince, signal)),
    archiveSession: (id) => bounded("archiving the session", (signal) => api.archiveSession(id, signal)),
    openStream: (sessionId) =>
      bounded("opening the event stream", async (signal) => {
        const stream = await api.openStream(sessionId, signal);
        if (signal.aborted) stream.close();
        return stream;
      }),
    listEvents: (sessionId) => pages("the session's history", (signal) => api.listEvents(sessionId, signal)),
    sendEvents: (sessionId, events) => bounded(`sending ${events[0]?.type ?? "an event"}`, (signal) => api.sendEvents(sessionId, events, signal)),
    listOutputFiles: (sessionId) => bounded("the list of the session's files", (signal) => api.listOutputFiles(sessionId, signal)),
    downloadFile: (fileId, destination, maxBytes) => api.downloadFile(fileId, destination, maxBytes),
  };
}
