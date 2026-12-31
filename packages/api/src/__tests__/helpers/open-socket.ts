import type { IncomingMessage } from "node:http";
import type { FastifyInstance } from "fastify";

type Opened = Awaited<ReturnType<FastifyInstance["injectWS"]>>;

/**
 * Opens a socket on a server that listens to no port, as a browser would.
 * `@fastify/websocket` 11.2.0 writes the version header of its own test helper
 * (`injectWS`) as a number. A header that came over a connection is always
 * text, and ws has compared it as text since 8.23.1, so the number is refused
 * with 400. The plugin's 11.3.8 writes text itself; from there on this only
 * passes the call on.
 */
export async function openSocket(server: FastifyInstance, path: string): Promise<Opened> {
  const asText = (request: IncomingMessage): void => {
    const version: unknown = request.headers["sec-websocket-version"];
    if (typeof version === "number") request.headers["sec-websocket-version"] = String(version);
  };
  server.server.prependListener("upgrade", asText);
  try {
    return await server.injectWS(path);
  } finally {
    server.server.removeListener("upgrade", asText);
  }
}
