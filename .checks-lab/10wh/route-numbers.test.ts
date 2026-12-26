import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { extractRoutes } from "../test-support/route-tree.js";
// Asks every address of the whole API once, plainly, without a token and each from a network address of its own, and writes down the number that the limiter says for it, and for how many seconds.
// The same file runs in the code before the change and in the finished code. There is no database, so most of them fail afterwards.
process.env["DATABASE_URL"] = "postgresql://mock:mock@127.0.0.1:1/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";
delete process.env["CLERK_SECRET_KEY"];
const { buildServer } = await import("../index.js");

it("writes down every number", async () => {
  const server = await buildServer();
  const table = JSON.parse(readFileSync(process.env["NUMBERS_TABLE"] ?? "", "utf8")) as [string, string][];
  await server.ready();
  const routes = [...extractRoutes(server.printRoutes({ commonPrefix: false }))].filter((name) => !/^(HEAD|OPTIONS) /u.test(name)).map((name) => {
    const [method = "", route = ""] = name.split(" ");
    return { method, route, url: route.replace(/:[A-Za-z]+(\|:[A-Za-z]+)*/gu, "not-a-plan").replace("*", "none") };
  });
  expect(routes.length).toBeGreaterThan(200);
  let from = 0;
  const number = async (method: string, url: string): Promise<[string, string]> => {
    from += 1;
    const asked = server.inject({ method: method as "GET", url, headers: { "x-forwarded-for": `198.18.${String(from >> 8)}.${String(from & 255)}` }, ...(method === "GET" ? {} : { payload: {} }) });
    const answer = await Promise.race([asked, new Promise<null>((resolve) => { setTimeout(() => { resolve(null); }, 15_000); })]);
    return answer === null ? ["no answer", ""] : [String(answer.headers["x-ratelimit-limit"]), String(answer.headers["x-ratelimit-reset"])];
  };
  const all: [string, string, string][] = [];
  for (const { method, route, url } of routes) all.push([`${method} ${route}`, ...await number(method, url)]);
  const asked: [string, string, string][] = [];
  for (const [method, url] of table) asked.push([`${method} ${url}`, ...await number(method, url)]);
  writeFileSync(process.env["NUMBERS_OUT"] ?? "", JSON.stringify({ all, asked }));
}, 600_000);
