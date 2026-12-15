import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { expect, it } from "vitest";

// The framework answers HEAD on every GET route by running the same handler.
// With the limiter and the framework as installed here: does a HEAD request
// draw on the allowance its GET route names, or on one more of its own?
it("draws a HEAD request on the allowance its GET route names", async () => {
  const server = Fastify();
  await server.register(rateLimit, { max: 100, timeWindow: "1 minute" });
  let handled = 0;
  server.get("/layout", { config: { rateLimit: { max: 3, timeWindow: "1 minute" } } }, () => {
    handled += 1;
    return { ok: true };
  });
  await server.ready();
  const send = async (method: "GET" | "HEAD"): Promise<number> => (await server.inject({ method, url: "/layout" })).statusCode;
  const gets = [await send("GET"), await send("GET"), await send("GET"), await send("GET")];
  expect(gets).toEqual([200, 200, 200, 429]);
  const heads = [await send("HEAD"), await send("HEAD"), await send("HEAD"), await send("HEAD")];
  await server.close();
  expect({ heads, handled }).toEqual({ heads: [429, 429, 429, 429], handled: 3 });
});
