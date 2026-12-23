import * as net from "node:net";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import { errorResponse, ready, REFUSED, ROLLBACK_REFUSED, SHUT_DOWN, type BeginFate } from "./refused-begin-model.js";

// ---------------------------------------------------------------------------
// A listener in front of a test's own PostgreSQL that can refuse BEGIN, for
// both drivers the API uses: over TCP for pg, and over a WebSocket, the way
// Neon's proxy speaks, for @neondatabase/serverless. It passes every byte
// through unchanged and reads only enough of the protocol to find a BEGIN, the
// server's answer to it and the server's ReadyForQuery status.
//
// While told to refuse, the BEGINs meet the given refusals in turn:
//   refused             answered with an error the connection survives (as a
//                       pooler that keeps its client does); the server never
//                       sees it
//   refused-then-ended  answered with the FATAL error of a server that is
//                       shutting down, then the connection is closed
//   cut                 the connection is closed, with no answer
//   begun-but-refused   the server begins, and the client is answered with
//                       an error: the session is left inside a transaction
// Told to refuse ROLLBACKs, it answers each with an error the connection
// survives and never passes it on: the server's session stays inside its
// transaction. Everything else passes through, so other requests run beside.
// ---------------------------------------------------------------------------

export type Refusal = Exclude<BeginFate, "answered" | "refused-and-ended" | "rollback-refused">;

export const REFUSALS: readonly Refusal[] = ["refused", "refused-then-ended", "cut", "begun-but-refused"];

/** What one connection through the listener went through. */
export interface LinkRecord {
  readonly id: number;
  /** The refusals its BEGINs and ROLLBACKs met, in order. */
  readonly refusals: (Refusal | "rollback-refused")[];
  /** BEGINs it carried to the server. */
  begins: number;
  /** Statements the client sent on it after its first refusal: a client lent again would send some. */
  statementsAfterRefusal: number;
  /**
   * Who closed the connection: the client (with a Terminate message, or by closing its side; the Neon driver
   * closes its WebSocket before its batched Terminate is sent), the listener (a refusal that ends it), or the
   * server. Null while it is open.
   */
  closedBy: "client" | "listener" | "server" | null;
  open: boolean;
}

export interface RefusingListener {
  /** The test database's own connection string, with the listener's port: for pg's pool. */
  readonly url: string;
  /** The listener's WebSocket address, for Neon's `wsProxy`. */
  readonly wsProxy: string;
  readonly links: readonly LinkRecord[];
  /** From now on BEGINs meet these refusals in turn; null when the database is back. */
  refuse(refusals: readonly Refusal[] | null): void;
  /** From now on every ROLLBACK is refused (true), or passed through again (false). */
  refuseRollbacks(on: boolean): void;
  /**
   * Holds every simple query whose text is `text` until such a query is waiting on `count` connections at
   * once, then lets them all through. Resolves when it lets them through.
   */
  holdUntil(count: number, text: string): Promise<void>;
  close(): Promise<void>;
}

interface ClientSide {
  readonly send: (bytes: Buffer) => void;
  /** Closes the connection on the client's side, after `bytes` when given. */
  readonly end: (bytes?: Buffer) => void;
}

interface Hold {
  readonly count: number;
  readonly text: string;
  readonly held: Map<number, { readonly server: net.Socket; readonly bytes: Buffer[] }>;
  readonly letThrough: () => void;
}

/** Opens a listener in front of `target`, which must be a loopback PostgreSQL the caller has already checked. */
export async function openRefusingListener(target: string): Promise<RefusingListener> {
  const to = new URL(target);
  const serverPort = Number(to.port === "" ? "5432" : to.port);
  const serverHost = to.hostname;
  const links: LinkRecord[] = [];
  const sockets = new Set<net.Socket>();
  let refusals: readonly Refusal[] | null = null;
  let refusingRollbacks = false;
  let turn = 0;
  let hold: Hold | null = null;

  function nextRefusal(): Refusal | null {
    if (refusals === null || refusals.length === 0) return null;
    const refusal = refusals[turn % refusals.length] ?? null;
    turn += 1;
    return refusal;
  }

  /**
   * One connection: the client's side as the transport gives it, and a new connection to the server. Returns
   * what to call with the client's bytes, and when the client's side has closed.
   */
  function link(client: ClientSide): { readonly feed: (chunk: Buffer) => void; readonly gone: () => void } {
    const record: LinkRecord = { id: links.length + 1, refusals: [], begins: 0, statementsAfterRefusal: 0, closedBy: null, open: true };
    links.push(record);
    const server = net.connect(serverPort, serverHost);
    server.setNoDelay(true);
    sockets.add(server);
    let fromClient = Buffer.alloc(0);
    let fromServer = Buffer.alloc(0);
    let started = false;
    let swapNextCompletion = false;
    let closed = false;
    const close = (by: "listener" | "server"): void => {
      if (closed) return;
      closed = true;
      record.open = false;
      record.closedBy ??= by;
      server.destroy();
      client.end();
    };
    server.on("error", () => { close("server"); });
    server.on("close", () => { sockets.delete(server); close("server"); });
    server.on("data", (chunk: Buffer) => {
      fromServer = Buffer.concat([fromServer, chunk]);
      const out: Buffer[] = [];
      while (fromServer.length >= 5 && fromServer.length >= 1 + fromServer.readInt32BE(1)) {
        const length = 1 + fromServer.readInt32BE(1);
        const message = fromServer.subarray(0, length);
        fromServer = fromServer.subarray(length);
        if (swapNextCompletion && message.readUInt8(0) === "C".charCodeAt(0)) {
          swapNextCompletion = false;
          out.push(errorResponse(REFUSED));
        } else {
          out.push(message);
        }
      }
      if (out.length > 0 && !closed) client.send(Buffer.concat(out));
    });

    const meet = (refusal: Refusal, message: Buffer): void => {
      record.refusals.push(refusal);
      switch (refusal) {
        case "refused":
          client.send(Buffer.concat([errorResponse(REFUSED), ready("I")]));
          return;
        case "refused-then-ended":
          closed = true;
          record.open = false;
          record.closedBy = "listener";
          server.destroy();
          client.end(errorResponse(SHUT_DOWN));
          return;
        case "cut":
          close("listener");
          return;
        case "begun-but-refused":
          record.begins += 1;
          swapNextCompletion = true;
          server.write(message);
          return;
      }
    };

    const feed = (chunk: Buffer): void => {
      if (closed) return;
      fromClient = Buffer.concat([fromClient, chunk]);
      for (;;) {
        if (!started) {
          if (fromClient.length < 4 || fromClient.length < fromClient.readInt32BE(0)) return;
          const length = fromClient.readInt32BE(0);
          server.write(fromClient.subarray(0, length));
          fromClient = fromClient.subarray(length);
          started = true;
          continue;
        }
        if (fromClient.length < 5 || fromClient.length < 1 + fromClient.readInt32BE(1)) return;
        const length = 1 + fromClient.readInt32BE(1);
        const message = Buffer.from(fromClient.subarray(0, length));
        fromClient = fromClient.subarray(length);
        const type = String.fromCharCode(message.readUInt8(0));
        if (type === "X") record.closedBy ??= "client";
        if ((type === "Q" || type === "P") && record.refusals.length > 0) record.statementsAfterRefusal += 1;
        if (type === "Q") {
          const text = message.subarray(5, message.length - 1).toString("utf8").trim().toLowerCase();
          if (refusingRollbacks && text === "rollback") {
            record.refusals.push("rollback-refused");
            client.send(Buffer.concat([errorResponse(ROLLBACK_REFUSED), ready("T")]));
            continue;
          }
          if (/^begin\b/u.test(text)) {
            const refusal = nextRefusal();
            if (refusal !== null) {
              meet(refusal, message);
              if (closed) return;
              continue;
            }
            record.begins += 1;
          }
          if (hold !== null && text === hold.text) {
            const waiting = hold.held.get(record.id) ?? { server, bytes: [] };
            waiting.bytes.push(message);
            hold.held.set(record.id, waiting);
            if (hold.held.size >= hold.count) hold.letThrough();
            continue;
          }
        }
        server.write(message);
      }
    };
    // The client closed its side: the server is let go gently, so a Terminate already sent still reaches it.
    const gone = (): void => {
      if (closed) return;
      closed = true;
      record.open = false;
      record.closedBy ??= "client";
      server.end();
      client.end();
    };
    return { feed, gone };
  }

  const tcp = net.createServer((socket) => {
    sockets.add(socket);
    socket.setNoDelay(true);
    const { feed, gone } = link({
      send: (bytes) => { if (!socket.destroyed) socket.write(bytes); },
      end: (bytes) => { if (bytes === undefined) socket.end(); else socket.end(bytes); },
    });
    socket.on("data", feed);
    socket.on("error", () => { socket.destroy(); });
    socket.on("close", () => { sockets.delete(socket); gone(); });
  });
  await new Promise<void>((resolve) => { tcp.listen(0, "127.0.0.1", resolve); });

  const ws = Fastify({ logger: false });
  await ws.register(websocket);
  ws.get("/v2", { websocket: true }, (socket) => {
    let ended = false;
    const { feed, gone } = link({
      send: (bytes) => { if (!ended) socket.send(bytes); },
      end: (bytes) => {
        if (ended) return;
        ended = true;
        if (bytes !== undefined) socket.send(bytes);
        socket.close();
      },
    });
    socket.on("message", (data: Buffer | ArrayBuffer | Buffer[]) => {
      feed(Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data));
    });
    socket.on("close", () => {
      ended = true;
      gone();
    });
  });
  await ws.listen({ host: "127.0.0.1", port: 0 });

  const tcpAddress = tcp.address();
  const wsAddress = ws.server.address();
  if (tcpAddress === null || typeof tcpAddress === "string" || wsAddress === null || typeof wsAddress === "string") {
    throw new Error("The listener has no port");
  }
  const url = new URL(target);
  url.port = String(tcpAddress.port);

  return {
    url: url.href,
    wsProxy: `127.0.0.1:${String(wsAddress.port)}/v2`,
    links,
    refuse: (next) => {
      refusals = next;
      turn = 0;
    },
    refuseRollbacks: (on) => { refusingRollbacks = on; },
    holdUntil: (count, text) => new Promise<void>((resolve) => {
      const held = new Map<number, { readonly server: net.Socket; readonly bytes: Buffer[] }>();
      hold = {
        count,
        text: text.trim().toLowerCase(),
        held,
        letThrough: () => {
          hold = null;
          for (const { server, bytes } of held.values()) for (const message of bytes) server.write(message);
          resolve();
        },
      };
    }),
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await ws.close();
      await new Promise<void>((resolve) => { tcp.close(() => { resolve(); }); });
    },
  };
}
