import { Socket } from "node:net";
import type { FastifyInstance } from "fastify";

/**
 * Ends the connection of a WebSocket request that was answered like any other
 * (an address with no socket on it: 404). Node hands the connection over as
 * soon as a request asks to be upgraded, and from then on neither its
 * timeouts nor its keep-alive apply; the socket plugin ends only those that
 * reach its own scope. Left alone, each stays open for good, and a release
 * waits on it. Call before the routes register. A real socket is not touched:
 * its response is never finished.
 */
export function registerRefusedUpgrades(server: FastifyInstance): void {
  server.addHook("onResponse", (request, _reply, done) => {
    const { socket } = request.raw;
    if (request.headers.upgrade !== undefined && socket instanceof Socket) socket.destroySoon();
    done();
  });
}
