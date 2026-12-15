import type { LiveSocket } from "../live-client.js";
import type { Person, StandInServer } from "./stand-in-layout.js";

// ---------------------------------------------------------------------------
// The link between the planners' pages and the stand-in API, watched: each
// save and each read of the layout, who sent it, when, and how it ended. It
// can also make a person's reads fail, or be refused, for a while, and refuse
// every save once the layout has been sent for review.
// ---------------------------------------------------------------------------

/** How a read fails: the status and code the API would answer with. */
export interface ReadFailure {
  readonly status: number;
  readonly code: string;
}

export const READ_UNAVAILABLE: ReadFailure = { status: 503, code: "SERVICE_UNAVAILABLE" };
export const READ_REFUSED: ReadFailure = { status: 401, code: "UNAUTHORIZED" };

/** One request: who sent it, when (the fake clock's milliseconds), and the status it was answered with (null: none yet, or lost). */
export interface Sent {
  readonly person: string;
  readonly atMs: number;
  status: number | null;
}

function answer(status: number, body: unknown): Response {
  const text = JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(JSON.parse(text)), headers: new Headers() } as Response;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

export class WatchedLink {
  readonly saves: Sent[] = [];
  readonly reads: Sent[] = [];
  /** Says, as a person's read is sent, what it fails with when its answer is due; null when it answers. */
  readFails: (person: string) => ReadFailure | null = () => null;
  /** The layout has been sent for review: every save is refused for it. */
  locked = false;

  constructor(readonly server: StandInServer) {}

  /** The browser's fetch: watched, then answered by the stand-in. */
  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(href, "http://stand-in.invalid").pathname;
    const method = init?.method ?? "GET";
    const person = new Headers(init?.headers).get("Authorization")?.replace(/^Bearer /u, "") ?? "guest";
    const isSave = method === "POST" && /^\/(?:public\/)?configurations\/[^/]+\/objects\/batch$/u.test(path);
    const isRead = method === "GET" && /^\/(?:public\/)?configurations\/[^/]+$/u.test(path);
    const request: Sent = { person, atMs: Date.now(), status: null };
    if (isSave) this.saves.push(request);
    if (isRead) this.reads.push(request);
    if (isSave && this.locked) {
      await wait(this.server.timing.commitMs);
      request.status = 409;
      return answer(409, { error: "This plan is with the venue for review, so it cannot be changed now.", code: "CONFIG_LOCKED", reviewStatus: "submitted" });
    }
    const failure = isRead ? this.readFails(person) : null;
    if (failure !== null) {
      await wait(this.server.timing.readMs);
      request.status = failure.status;
      return answer(failure.status, { error: "The read did not answer", code: failure.code });
    }
    const response = await this.server.fetch(input, init);
    request.status = response.status;
    return response;
  };

  /** Requests sent so far are forgotten (the planner's opening of the layout). */
  forget(): void {
    this.saves.length = 0;
    this.reads.length = 0;
  }

  /** The most requests of this list sent within any one minute. */
  static mostInAMinute(requests: readonly Sent[]): number {
    const times = requests.map((request) => request.atMs).sort((a, b) => a - b);
    let most = 0;
    let first = 0;
    for (let last = 0; last < times.length; last += 1) {
      while ((times[last] ?? 0) - (times[first] ?? 0) >= 60_000) first += 1;
      most = Math.max(most, last - first + 1);
    }
    return most;
  }
}

/** Someone else's page in the live room that only listens: the planner sees them there, and saves at the room's pace. */
export function joinTheRoom(server: StandInServer, person: Person): LiveSocket {
  const socket = server.socketFor(person);
  socket.onopen = () => { socket.send(JSON.stringify({ type: "auth", token: person.userId })); };
  return socket;
}
