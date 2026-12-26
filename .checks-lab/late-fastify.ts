// Lab only: the Fastify that the API's code and its tests get here (vitest's alias, run.sh). Each of its requests runs in a context of its own, so
// that what it goes on doing after its answer can be told apart from what it does before (late.ts).
import type { AsyncLocalStorage } from "node:async_hooks";
import { createRequire } from "node:module";

interface Asked { answered: boolean }
interface Reply { readonly raw: { once: (event: string, run: () => void) => void } }
interface App { addHook: (name: string, hook: (request: unknown, reply: Reply, done: () => void) => void) => void }
const real = createRequire(import.meta.url)("fastify") as ((...options: unknown[]) => App) & Record<string, unknown>;
const request = (globalThis as Record<string, unknown>)["lateRequest"] as AsyncLocalStorage<Asked> | undefined;
const seen = (globalThis as Record<string, unknown>)["lateSeen"] as { servers: number } | undefined;

const fastify = Object.assign((...options: unknown[]): App => {
  const app = real(...options);
  if (request === undefined) return app;
  if (seen !== undefined) seen.servers += 1;
  app.addHook("onRequest", (_request, reply, done) => {
    const of: Asked = { answered: false };
    reply.raw.once("finish", () => { of.answered = true; });
    request.run(of, done);
  });
  return app;
}, real);
export default fastify;
export { fastify };
