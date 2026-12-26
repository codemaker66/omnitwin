// ---------------------------------------------------------------------------
// Serves a built site and a stand-in API the way the live ones answer, for
// measure.mjs. `vite preview` answers in no time, over HTTP/1.1, uncompressed
// and with every file on one origin, which hides most of what a move between
// pages waits for. So this has HTTP/2 over TLS, Brotli, the hosting's cache
// rules (vercel.json) and the API on an origin of its own, with the preflight
// a browser really sends it.
//
// Delays, in milliseconds (setNet): every answer waits one round trip, the
// first on a new connection two more (TCP and TLS), and an API answer also
// waits `apiMs`, the server's own time. How fast the bytes come is the
// browser's side of it (measure.mjs, Network.emulateNetworkConditions).
//
// The certificate is made for the run by openssl, which Git for Windows, macOS
// and Linux have, and is thrown away after it. Nothing here is reachable from
// another computer: both servers listen on 127.0.0.1 only.
// ---------------------------------------------------------------------------

import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import http2 from "node:http2";
import { tmpdir } from "node:os";
import { extname, join, normalize, sep } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { answer } from "./sample-answers.mjs";

const SITE_PORT = 48443;
const API_PORT = 48444;
export const SITE = `https://site.localhost:${String(SITE_PORT)}`;
/** The build has to name this as its API (measure.mjs, how to run it). */
export const API = `https://api.localhost:${String(API_PORT)}`;

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif",
  ".ico": "image/x-icon", ".woff2": "font/woff2", ".mp4": "video/mp4", ".glb": "model/gltf-binary", ".wasm": "application/wasm",
};
const COMPRESSED = new Set([".html", ".js", ".css", ".json", ".svg", ".webmanifest"]);

/** A certificate for *.localhost, and the fingerprint by which the browser is told to accept that one key. */
function makeCertificate() {
  const folder = mkdtempSync(join(tmpdir(), "page-moves-"));
  try {
    const [keyFile, certFile] = [join(folder, "key.pem"), join(folder, "cert.pem")];
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=page-moves", "-addext", "subjectAltName=DNS:*.localhost",
      "-keyout", keyFile, "-out", certFile,
    ], { stdio: "ignore", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
    const cert = readFileSync(certFile);
    const publicKey = new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" });
    return { key: readFileSync(keyFile), cert, spki: createHash("sha256").update(publicKey).digest("base64") };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** As vercel.json has it: hashed files for ever, pictures for an hour, pages asked for again each time. */
function cacheControl(pathname) {
  if (pathname.startsWith("/assets/")) return "public, max-age=31536000, immutable";
  if (/^\/(?:images|media|rooms|room-plans|demo)\//u.test(pathname)) return "public, max-age=3600, stale-while-revalidate=604800";
  return "public, max-age=0, must-revalidate";
}

/** Starts both. `dist` is the built site and `publicDir` holds what the build copies as it stands. */
export async function startServer({ dist, publicDir }) {
  const net = { rtt: 0, apiMs: 0, plantMs: 0, refuse: null };
  const notAnswered = new Set();
  const { key, cert, spki } = makeCertificate();
  const files = new Map();
  const sessions = new Set();

  function fileAt(pathname) {
    for (const root of [dist, publicDir].map(normalize)) {
      const file = normalize(join(root, decodeURIComponent(pathname)));
      if (file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile()) return file;
    }
    return null;
  }
  function read(file) {
    const known = files.get(file);
    if (known !== undefined) return known;
    const extension = extname(file);
    const bytes = readFileSync(file);
    const compressed = COMPRESSED.has(extension);
    const entry = {
      type: TYPES[extension] ?? "application/octet-stream",
      compressed,
      body: compressed ? brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }) : bytes,
    };
    files.set(file, entry);
    return entry;
  }
  /** Runs `send` once an answer could have come back, if anyone still wants it. */
  function answerAfter(stream, extraMs, send) {
    const connecting = Math.max(0, stream.session.readyAt - performance.now());
    setTimeout(() => { if (!stream.destroyed) send(); }, connecting + net.rtt + extraMs);
  }
  function listen(port, onStream) {
    const server = http2.createSecureServer({ key, cert, allowHTTP1: false });
    server.on("session", (session) => {
      session.readyAt = performance.now() + 2 * net.rtt;
      sessions.add(session);
      session.on("close", () => { sessions.delete(session); });
      session.on("error", () => undefined);
    });
    server.on("stream", (stream, headers) => {
      stream.on("error", () => undefined);
      onStream(stream, headers);
    });
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => { resolve(server); });
    });
  }

  const site = await listen(SITE_PORT, (stream, headers) => {
    const { pathname } = new URL(headers[":path"], SITE);
    // A page's address has no file: it gets index.html, as the hosting's rewrites do.
    const file = fileAt(pathname) ?? (extname(pathname) === "" ? fileAt("/index.html") : null);
    answerAfter(stream, 0, () => {
      if (file === null) {
        stream.respond({ ":status": 404 });
        stream.end();
        return;
      }
      const { type, compressed, body } = read(file);
      stream.respond({
        ":status": 200, "content-type": type, "content-length": body.length, "cache-control": cacheControl(pathname),
        ...(compressed ? { "content-encoding": "br" } : {}),
      });
      stream.end(body);
    });
  });

  const api = await listen(API_PORT, (stream, headers) => {
    const url = new URL(headers[":path"], API);
    const method = headers[":method"];
    const allowed = { "access-control-allow-origin": headers.origin ?? "*", "access-control-allow-credentials": "true", vary: "Origin" };
    if (method === "OPTIONS") {
      answerAfter(stream, 0, () => {
        stream.respond({
          ...allowed, ":status": 204, "access-control-max-age": "7200", "access-control-allow-methods": "GET, HEAD, POST, PUT, PATCH, DELETE",
          "access-control-allow-headers": headers["access-control-request-headers"] ?? "*",
        });
        stream.end();
      });
      return;
    }
    const refused = net.refuse !== null && net.refuse.test(url.pathname);
    const reply = refused ? { status: 503, json: { error: "Service unavailable", code: "UNAVAILABLE" } } : answer(method, url);
    if (reply.status === 404) notAnswered.add(`${method} ${url.pathname}`);
    const words = Buffer.from(JSON.stringify(reply.json));
    // As the API does (packages/api/src/index.ts): from a kilobyte up, at Brotli's quality 4.
    const compressed = words.length >= 1024;
    const body = compressed ? brotliCompressSync(words, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }) : words;
    answerAfter(stream, net.apiMs + net.plantMs, () => {
      stream.respond({ ...allowed, ":status": reply.status, "content-type": "application/json", ...(compressed ? { "content-encoding": "br" } : {}) });
      stream.end(body);
    });
  });

  return {
    spki,
    /** What the pages asked the API for that sample-answers.mjs does not know. */
    notAnswered,
    setNet(next) { Object.assign(net, next); },
    async stop() {
      for (const session of sessions) session.destroy();
      await Promise.all([site, api].map((server) => new Promise((resolve) => { server.close(resolve); })));
    },
  };
}
