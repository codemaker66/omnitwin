// Plants one fault at a time in the finished change, so that the tests have to notice it. node faults.mjs <name>; run from the root of the checkout.
import { readFileSync, writeFileSync } from "node:fs";
const L = "packages/api/src/middleware/rate-limits.ts", I = "packages/api/src/middleware/rate-limit-identity.ts", D = "packages/api/src/ws/diary-live.ts";
const W = "packages/web/src/lib/when-looked-at.ts", A = "packages/web/src/lib/ask-again.ts", U = "packages/web/src/pages/diary/hooks/useDiaryLive.ts", R = "packages/web/src/lib/requests-live.ts";
const faults = {
  "api-as-before": [[L, "  return reads && route", "  return reads && !reads && route"], [D, ", config: { rateLimit: LIVE_LINES_LIMIT }", ""]],
  "api-lines-on-the-ordinary-hundred": [[D, ", config: { rateLimit: LIVE_LINES_LIMIT }", ""]],
  "api-refusals-not-counted": [[L, "rateLimitIdentity.refused(request);", "void 0;"]],
  "api-refusals-counted-after-the-answer": [[L, `server.addHook("onSend", (request, reply, payload, done) => {`, `server.addHook("onResponse", (request, reply, done) => {`], [L, "    done(null, payload);\n", "    done();\n"]],
  "api-bad-minutes-counted": [[L, "(reply.statusCode === 401 || reply.statusCode === 403)", "reply.statusCode >= 400"]],
  "api-one-budget-for-each-token": [[L, "keyGenerator: networkAddressKey }", "keyGenerator: (request) => `${networkAddressKey(request)}:${String(request.headers.authorization)}` }"]],
  "api-only-a-hundred-new-tokens": [[L, "max: NEW_PASS_READS_A_MINUTE", "max: 100"]],
  "api-writes-too": [[L, `every((method) => method === "GET" || method === "HEAD")`, `every(() => true)`]],
  "api-open-routes-too": [[L, "[route.preHandler].flat()[0] === authenticate", "authenticate !== undefined"]],
  "api-routes-with-a-limit-too": [[L, "route.config?.rateLimit === undefined && ", ""]],
  "api-never-forgives": [[I, "if (held.untilMs > now()) return held;", "if (held.untilMs > 0) return held;"]],
  "web-reads-while-hidden": [[W, `return document.visibilityState === "hidden";`, `return document.visibilityState === "hidden" && document.title === "never";`]],
  "web-forgets-a-change": [[U, "if (isHidden()) owed = true;", "if (isHidden()) void 0;"]],
  "web-forgets-a-return": [[U, "            owed = true;\n", ""]],
  "web-says-live-before-the-read": [[U, "      setConnected(false);\n      readThenLive", "      readThenLive"]],
  "web-says-live-before-the-hello": [[U, "ws === null || greeted !== ws", "greeted !== ws && greeted !== null"]],
  "web-the-bell-comes-back-late": [[R, "comeBack(attempt, connect, RETURN_SPREAD_MS.inView)", "comeBack(attempt, connect)"]],
  "web-one-try-for-every-week": [[A, "askedForRef.current === of", "askedForRef.current !== null"]],
  "web-waits-though-looked-at": [[W, `if (hidden) document.addEventListener("visibilitychange", onShown);`, ""]],
  "web-no-spread": [[W, "nextBackoffMs(attempt) + spread", "nextBackoffMs(attempt)"]],
  "web-comes-back-after-it-is-called-off": [[W, "    window.clearTimeout(timer);\n", ""]],
  "web-never-asks-again": [[A, "if (!wasTooOften(error) || askedForRef.current === of) return;", "if (error !== undefined) return;"]],
  "web-asks-before-the-minute-is-over": [[A, "LIMIT_WINDOW_MS = 60_000", "LIMIT_WINDOW_MS = 20_000"]],
  "web-asks-for-ever": [[A, "      askedForRef.current = of;\n", ""]],
  "web-asks-after-any-failure": [[A, "error instanceof ApiError && error.status === 429", "error instanceof ApiError"]],
};
const name = process.argv[2];
if (name === "names") { console.log(Object.keys(faults).filter((one) => one.startsWith(process.argv[3])).join(" ")); process.exit(0); }
for (const [file, a, b] of faults[name]) {
  const text = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  if (text.split(a).length !== 2) { console.error(`${name}: ${file} does not hold it once: ${a.slice(0, 60)}`); process.exit(1); }
  writeFileSync(file, text.replace(a, () => b));
}
