// Starts the API's server as its health test does, without a database, and prints every address it answers.
import { writeFileSync } from "node:fs";
process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";
delete process.env["SENTRY_DSN"];
const { buildServer } = await import("../packages/api/src/index.js");
const server = await buildServer();
await server.ready();
const text = server.printRoutes({ commonPrefix: false, includeHooks: false });
writeFileSync(process.argv[2] ?? "/tmp/addresses.txt", text);
const ask = async (method: "GET" | "POST", url: string) => `${method} ${url}: ${String((await server.inject({ method, url })).statusCode)}`;
console.log(await ask("GET", "/health"));
console.log(await ask("GET", "/admin/reconstruction-foundry/releases?venueSlug=trades-hall"));
console.log(await ask("POST", "/admin/reconstruction-foundry/derivative-rights/reviews"));
console.log(await ask("GET", "/admin/reconstruction-foundry/derivative-rights/evidence-artifacts/00000000-0000-4000-8000-000000000000/content"));
console.log(`${String(text.split("\n").filter((line) => /\((?:[A-Z, ]+)\)/u.test(line)).length)} lines with an address`);
process.exit(0);
