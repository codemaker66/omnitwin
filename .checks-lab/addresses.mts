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
const ask = async (url: string) => { const r = await server.inject({ method: "GET", url }); return `GET ${url}: ${String(r.statusCode)} ${r.body.slice(0, 160)}`; };
console.log((await ask("/health")).slice(0, 80));
console.log(await ask("/assets/runtime-packages/public-room-visual?venue=trades-hall&room=reception-room"));
console.log(await ask("/assets/runtime-packages/public-room-visual"));
console.log(`${String(text.split("\n").filter((line) => /\((?:[A-Z, ]+)\)/u.test(line)).length)} lines with an address`);
process.exit(0);
