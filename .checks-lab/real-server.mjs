// The API started as a program of its own, as its host starts it, with three settings for who writes the AI drafts, on the
// throwaway database of the whole-app check with its made-up venue. A small server on this machine stands in for every
// provider and notes what it is asked. Nothing leaves the machine, and no key in here opens anything.
//   node --import tsx real-server.mjs after|before     (inside packages/api, while whole-app.sh --hold is up)
// "after": only one provider can be called. "before", with every package as it is live: any other name was called at an address
// of one's own. With anthropic both print the request's whole text as one number, which must be the same.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

if (process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a hosted runner");
const mode = process.argv[2];
if (mode !== "after" && mode !== "before") throw new Error("say after or before");
const target = await import(pathToFileURL(resolve("src/scripts/journeys-stack-target.ts")).href);
const wrong = [];
const hold = (what, right, seen) => { console.log(`${right ? "right" : "WRONG"}: ${what}${right ? "" : ` | seen: ${JSON.stringify(seen)}`}`); if (!right) wrong.push(what); };

for (let n = 0; ; n += 1) {
  const ready = await fetch(`${target.JOURNEYS_CONTROL_ORIGIN}/journeys/ready`).then((answer) => answer.ok, () => false);
  if (ready) break;
  if (n > 600) throw new Error("the made-up venue was not ready within ten minutes");
  await pause(1000);
}
const manifest = await fetch(`${target.JOURNEYS_CONTROL_ORIGIN}/journeys/manifest`).then((answer) => answer.json());
const { id, email, name, role, venueId } = manifest.people.manager;
const authorization = `Bearer ${JSON.stringify({ id, email, name, role, platformRole: "none", venueId })}`;

const asked = [];
const standIn = createServer((request, response) => {
  let text = "";
  request.on("data", (part) => { text += String(part); });
  request.on("end", () => {
    asked.push({ path: request.url.split("?")[0], body: JSON.parse(text === "" ? "{}" : text) });
    const claude = {
      id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "end_turn", stop_sequence: null, stop_details: null,
      content: [{ type: "text", text: "A draft from Claude's stand-in.", citations: null }], usage: { input_tokens: 12, output_tokens: 34 },
    };
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(request.url.startsWith("/v1/messages") ? claude : { text: "A draft from the other service." }));
  });
});
standIn.listen(0, "127.0.0.1");
await once(standIn, "listening");
const standInAddress = `http://127.0.0.1:${String(standIn.address().port)}`;

/** Starts the server, asks its status and one draft as the made-up manager, and stops it. */
async function look(port, settings) {
  asked.length = 0;
  const environment = {
    ...target.stackEnvironment(target.JOURNEYS_DATABASE_TARGET, process.env, resolve("src/index.ts", "no-env-file")),
    PORT: String(port),
    AI_ASSISTANT_ENABLED: "true", AI_ASSISTANT_MODEL: "claude-opus-5-5", AI_ASSISTANT_API_KEY: "opens-nothing",
    AI_ASSISTANT_VENUE_IDS: venueId, AI_ASSISTANT_FEATURES: "truth_mode_explanation,event_brief",
    // A client of Anthropic's that is given no address would go here, so that "nothing was sent" can fail.
    ANTHROPIC_BASE_URL: standInAddress, ...settings,
  };
  const server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], { env: environment, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  for (const stream of [server.stdout, server.stderr]) stream.on("data", (part) => { log += String(part); });
  const ended = once(server, "exit").then(([code]) => ({ code }));
  const address = `http://127.0.0.1:${String(port)}`;
  let started = false;
  for (let n = 0; n < 180 && !started && server.exitCode === null; n += 1) {
    started = await fetch(`${address}/health/ready`).then((answer) => answer.ok, () => false);
    if (!started) await pause(500);
  }
  if (!started) {
    if (server.exitCode === null) server.kill("SIGKILL");
    const { code } = await ended;
    return { started, code, log };
  }
  const ask = async (path, init) => {
    const answer = await fetch(`${address}${path}`, { ...init, headers: { authorization, "content-type": "application/json" } });
    return { status: answer.status, body: await answer.json() };
  };
  const status = await ask("/ai/status?feature=truth_mode_explanation", { method: "GET" });
  const briefs = await ask("/event-architect/brief-drafts/status", { method: "GET" });
  const draft = await ask("/ai/drafts", { method: "POST", body: JSON.stringify({ useCase: "truth_mode_explanation", context: { room: "A hall for 300 at dinner" } }) });
  const stranger = await fetch(`${address}/ai/status`).then((answer) => answer.status);
  server.kill("SIGTERM");
  const { code } = await ended;
  return { started, code, log, status, briefs, draft, stranger, asked: [...asked] };
}

const claude = await look(3191, { AI_ASSISTANT_PROVIDER: "anthropic", AI_ASSISTANT_BASE_URL: standInAddress });
hold("anthropic: the server starts, and its status says that drafts are on", claude.started && claude.status.status === 200 && claude.status.body.data.configured === true && claude.status.body.data.provider === "anthropic", claude);
hold("anthropic: one request to the Messages address, and its words are the draft", claude.asked?.length === 1 && claude.asked[0].path === "/v1/messages" && claude.draft.status === 200 && JSON.stringify(claude.draft.body).includes("A draft from Claude's stand-in."), claude);
const sent = claude.asked?.[0]?.body ?? {};
hold("anthropic: the request holds the model, the rules and the details of the draft", sent.model === "claude-opus-5-5" && typeof sent.system === "string" && sent.system.length > 100 && JSON.stringify(sent.messages).includes("A hall for 300 at dinner"), sent);
console.log(`anthropic: the request's fields ${Object.keys(sent).sort().join(", ")}; its whole text in one number ${createHash("sha256").update(JSON.stringify(sent)).digest("hex")}`);
hold("anthropic: event briefs are on, with the same provider", claude.briefs?.status === 200 && claude.briefs.body.data.configured === true && claude.briefs.body.data.provider === "anthropic", claude.briefs);
hold("anthropic: the status is for somebody signed in", claude.stranger === 401, claude.stranger);

const withAddress = await look(3192, { AI_ASSISTANT_PROVIDER: "house", AI_ASSISTANT_BASE_URL: standInAddress });
const without = await look(3193, { AI_ASSISTANT_PROVIDER: "house" });
const OFF = "AI drafts are off: the only provider this service can call is anthropic.";
if (mode === "after") {
  for (const [what, seen] of [["with an address", withAddress], ["without one", without]]) {
    hold(`another name, ${what}: the server starts`, seen.started, seen);
    hold(`another name, ${what}: the status says that drafts are off, and why`, seen.status?.status === 200 && seen.status.body.data.configured === false && seen.status.body.data.disabledReason === OFF, seen.status);
    hold(`another name, ${what}: a draft is refused with the same sentence`, seen.draft?.status === 503 && seen.draft.body.code === "AI_ASSISTANT_DISABLED" && seen.draft.body.error === OFF, seen.draft);
    hold(`another name, ${what}: event briefs are off, and why`, seen.briefs?.status === 200 && seen.briefs.body.data.configured === false && seen.briefs.body.data.disabledReason === OFF, seen.briefs);
    hold(`another name, ${what}: nothing was sent to anybody`, seen.asked?.length === 0, seen.asked);
  }
} else {
  hold("another name, with an address: the draft went there", withAddress.started && withAddress.asked.length === 1 && withAddress.draft.status === 200 && JSON.stringify(withAddress.draft.body).includes("A draft from the other service."), withAddress);
  hold("another name, with an address: event briefs were off", withAddress.briefs?.status === 200 && withAddress.briefs.body.data.configured === false, withAddress.briefs);
  hold("another name, without one: the server refused to start and named the setting", !without.started && without.code !== 0 && without.log.includes("AI_ASSISTANT_BASE_URL"), without);
}
standIn.close();
console.log(wrong.length === 0 ? "every answer as expected" : `${String(wrong.length)} WRONG`);
process.exit(wrong.length === 0 ? 0 : 1);
