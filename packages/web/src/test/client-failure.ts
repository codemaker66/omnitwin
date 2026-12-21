import { z } from "zod";
import { ApiError, api } from "../api/client.js";

/** The ways the client asks: one read, and the four that change something. */
export type ClientMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** What the answer to a write is read as, so that an answer of another shape cannot be read. */
const ANSWER = z.object({ id: z.string() });

/**
 * The error the real API client makes of one answer, as a screen is handed it:
 * `answer` is what the server sends back to a request of `method`. The words a
 * person reads come from the client itself, never from a test's own copy.
 */
export async function clientFailure(answer: Response, method: ClientMethod = "POST"): Promise<ApiError> {
  const before = globalThis.fetch;
  globalThis.fetch = () => Promise.resolve(answer);
  try {
    const path = "/stand-in";
    if (method === "GET") await api.get(path, ANSWER);
    else if (method === "POST") await api.post(path, {}, false, ANSWER);
    else if (method === "PUT") await api.put(path, {}, ANSWER);
    else if (method === "PATCH") await api.patch(path, {}, ANSWER);
    else await api.delete(path, ANSWER);
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  } finally {
    globalThis.fetch = before;
  }
  throw new Error(`the client took ${String(answer.status)} as an answer it could read`);
}

/** A JSON answer, as the API and the proxies in front of it send one. */
export function jsonAnswer(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** An answer of a status alone, as a proxy gives while the API restarts. */
export function bareAnswer(status: number): Response {
  return new Response(null, { status });
}

/** A 2xx answer to a write that this page cannot read: the server took it, in a shape the page does not know. */
export function unreadableAnswer(status = 200): Response {
  return jsonAnswer({ data: { reference: "changed-shape" } }, status);
}
