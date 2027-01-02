import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";
import { vi } from "vitest";

// ---------------------------------------------------------------------------
// A stand-in for Sentry's ingest on this machine, for the tests that start the
// real SDK and read what would have left the process.
// ---------------------------------------------------------------------------

/** Opens a server on a free port of this machine and gives back its address. */
export const listen = (server: Server): Promise<string> => new Promise((resolve) => {
  server.listen(0, "127.0.0.1", () => { resolve(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}`); });
});

/** Closes it again; one that was never made is closed already. */
export const close = (server: Server | undefined): Promise<void> => new Promise((resolve) => {
  if (server === undefined) resolve();
  else server.close(() => { resolve(); });
});

export interface Ingest {
  /** Sends the SDK here. */
  readonly dsn: string;
  readonly close: () => Promise<void>;
}

/** Opens the stand-in, which adds every envelope it is sent, unpacked, to
 *  `envelopes`. The test puts the environment back with vi.unstubAllEnvs(). */
export async function openIngest(envelopes: string[]): Promise<Ingest> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    request.on("end", () => {
      // The SDK's transport gzips an envelope over 32 KB (@sentry/node-core
      // 10.60 transports/http.js); unread, it would hide what it carries.
      const body = Buffer.concat(chunks);
      envelopes.push((request.headers["content-encoding"] === "gzip" ? gunzipSync(body) : body).toString("utf8"));
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{}");
    });
  });
  const base = await listen(server);
  // The SDK's transport honours http_proxy; the stand-in is local.
  vi.stubEnv("http_proxy", "");
  vi.stubEnv("HTTP_PROXY", "");
  return { dsn: `${base.replace("http://", "http://public@")}/1`, close: () => close(server) };
}

/** One item of an envelope, read and as it was sent. */
export interface SentItem<Item> {
  readonly event: Item;
  readonly raw: string;
}

/** The items of one type in these envelopes (an envelope is newline-separated
 *  JSON: its header, then item header and payload pairs). */
export function itemsIn<Item>(envelopes: readonly string[], type: "event" | "transaction"): SentItem<Item>[] {
  const items: SentItem<Item>[] = [];
  for (const envelope of envelopes) {
    const lines = envelope.split("\n").filter((line) => line.trim() !== "");
    for (let index = 1; index + 1 < lines.length; index += 2) {
      const header = JSON.parse(lines[index] ?? "{}") as { type?: unknown };
      const raw = lines[index + 1] ?? "{}";
      if (header.type === type) items.push({ event: JSON.parse(raw) as Item, raw });
    }
  }
  return items;
}
