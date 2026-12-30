// ---------------------------------------------------------------------------
// Serves a built site and a stand-in API the way the live ones answer, for
// measure.mjs. `vite preview` answers in no time, over HTTP/1.1, uncompressed
// and with every file on one origin, which hides most of what a move between
// pages waits for. So this has HTTP/2 over TLS, Brotli, the hosting's cache
// rules (vercel.json) and the API on an origin of its own, with the preflight
// a browser really sends it. As there, a browser that was cut off gets the
// rest of a picture and not all of it again, and is told in a word when what it
// keeps is still right.
//
// Delays, in milliseconds (setNet): every answer waits one round trip, the
// first on a new connection two more (TCP and TLS), and an API answer also
// waits `apiMs`, the server's own time. How fast the bytes come is the
// browser's side of it (measure.mjs, Network.emulateNetworkConditions) or the
// line's (narrow-line.sh).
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
/**
 * How the live host hands out what a page asks for in one moment. Of a few simple rules, this one with these figures came
 * nearest to what 104 visits found there on two lines (28 Dec 2026; the visits are in T-1080's record): each file begins
 * after a chance wait, 8 ms on average, and then a piece of 32 KB goes out of this file or that one, whichever of those that
 * have begun, however urgent the browser calls the others.
 */
const BEGINS_AFTER_MS = 8;
const PIECE_BYTES = 32 * 1024;
/** 160 Mbit/s: how fast the pieces go out, as long as the line behind takes them. */
const BYTES_PER_MS = 20 * 1024;
/** A browser may stop reading one file, a film above all: after this long the others go on without it. */
const HELD_MS = 2_000;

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

/** Whether a browser already has this very file: a tag counts as the same with or without its W/. */
function keptAlready(headers, tag) {
  const plain = (one) => one.trim().replace(/^W\//u, "");
  return (headers["if-none-match"] ?? "").split(",").some((one) => plain(one) === plain(tag));
}

/** The bytes that are asked for, first and last, where a browser goes on with a file it has a part of; null for all of it. */
function partAskedFor(headers, length, tag) {
  const asked = /^bytes=(\d+)-(\d*)$/u.exec(headers.range ?? "");
  if (asked === null || (headers["if-range"] ?? tag) !== tag) return null;
  const [from, to] = [Number(asked[1]), asked[2] === "" ? length - 1 : Math.min(Number(asked[2]), length - 1)];
  return from <= to ? { from, to } : null;
}

/** Starts both. `dist` is the built site and `publicDir` holds what the build copies as it stands. */
export async function startServer({ dist, publicDir }) {
  const net = { rtt: 0, apiMs: 0, plantMs: 0, refuse: null };
  const notAnswered = new Set();
  const { key, cert, spki } = makeCertificate();
  const files = new Map();
  const sessions = new Set();
  const turns = new WeakMap();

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
    const mark = `"${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}"`;
    const entry = {
      type: TYPES[extension] ?? "application/octet-stream",
      compressed,
      // Packed on the way, a file has the weak kind there, and no browser goes on with half of one.
      tag: compressed ? `W/${mark}` : mark,
      // The hosting packs about as tightly as quality 4: the planner's files are 1.56 MB there, 1.49 so and 1.37 at 6.
      body: compressed ? brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }) : bytes,
    };
    files.set(file, entry);
    return entry;
  }
  /** Runs `send` once an answer could have come back, if anyone still wants it. */
  function answerAfter(stream, extraMs, send) {
    const connecting = Math.max(0, stream.session.readyAt - performance.now());
    setTimeout(() => { if (!stream.destroyed) send(); }, connecting + net.rtt + extraMs);
  }
  /** Hands out `body`, a piece at a time, among the other files that the same browser is waiting for. */
  function handOut(stream, body) {
    const turn = turns.get(stream.session) ?? { files: [], busy: false, due: 0 };
    turns.set(stream.session, turn);
    turn.files.push({ stream, body, at: 0, held: false });
    if (!turn.busy) nextPiece(turn);
  }
  function nextPiece(turn) {
    turn.files = turn.files.filter((file) => !file.stream.destroyed);
    const ready = turn.files.filter((file) => !file.held);
    turn.busy = ready.length > 0;
    if (!turn.busy) return;
    const early = turn.due - performance.now();
    if (early > 0) {
      setTimeout(nextPiece, early, turn);
      return;
    }
    const file = ready[Math.floor(Math.random() * ready.length)];
    const piece = file.body.subarray(file.at, file.at + PIECE_BYTES);
    file.at += piece.length;
    // A timer may be a few milliseconds late, and the pieces then catch up.
    turn.due = Math.max(turn.due, performance.now() - 5) + piece.length / BYTES_PER_MS;
    // The next one goes once the line has taken this one. Of two that wait here side by side, Node sends the one first that
    // the browser calls more urgent, which the live host does not.
    file.held = true;
    let waiting = true;
    const goOn = () => {
      waiting = false;
      nextPiece(turn);
    };
    const limit = setTimeout(goOn, HELD_MS);
    const taken = () => {
      clearTimeout(limit);
      file.held = false;
      file.stream.off("close", taken);
      if (waiting || !turn.busy) goOn();
    };
    file.stream.once("close", taken);
    if (file.at < file.body.length) {
      file.stream.write(piece, taken);
      return;
    }
    turn.files.splice(turn.files.indexOf(file), 1);
    file.stream.end(piece, taken);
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
    answerAfter(stream, -Math.log(1 - Math.random()) * BEGINS_AFTER_MS, () => {
      if (file === null) {
        stream.respond({ ":status": 404 });
        stream.end();
        return;
      }
      const { type, compressed, tag, body } = read(file);
      const always = { "cache-control": cacheControl(pathname), etag: tag };
      if (keptAlready(headers, tag)) {
        stream.respond({ ":status": 304, ...always });
        stream.end();
        return;
      }
      const part = compressed ? null : partAskedFor(headers, body.length, tag);
      const sent = part === null ? body : body.subarray(part.from, part.to + 1);
      stream.respond({
        ":status": part === null ? 200 : 206, "content-type": type, "content-length": sent.length, ...always,
        ...(compressed ? { "content-encoding": "br" } : { "accept-ranges": "bytes" }),
        ...(part === null ? {} : { "content-range": `bytes ${String(part.from)}-${String(part.to)}/${String(body.length)}` }),
      });
      handOut(stream, sent);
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
    // Closing ends the listening at once. Node's word that the last connection has gone is not waited for: once
    // the planner had been open it never came, and the tool ended with exit code 13 behind all its figures.
    stop() {
      for (const session of sessions) session.destroy();
      for (const server of [site, api]) server.close();
    },
  };
}
