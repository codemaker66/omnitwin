import type { IncomingMessage, ServerResponse } from "node:http";

// ---------------------------------------------------------------------------
// How the journeys' stand-ins read what they are asked and answer it. They
// stand in for the providers of mail and of card payments, on this machine
// only (scripts/journeys-stack.ts).
// ---------------------------------------------------------------------------

const MOST_BYTES = 2_000_000;

export function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MOST_BYTES) {
        reject(new Error("too large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => { resolveBody(Buffer.concat(chunks).toString("utf8")); });
    request.on("error", reject);
  });
}

export function answer(response: ServerResponse, status: number, body: unknown): void {
  // No connection is kept: one held to a stack that has stopped would fail the first request to the next.
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", connection: "close" });
  response.end(JSON.stringify(body));
}
