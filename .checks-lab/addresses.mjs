// node addresses.mjs <tool folder> <capture folder>: starts the small app and asks the five addresses of the preview panel, with the right key.
import { spawn } from "node:child_process";
const [tool, folder] = process.argv.slice(2);
const app = spawn(process.execPath, ["node_modules/tsx/dist/cli.mjs", "src/entry.ts", "local-app", "--source", folder], { cwd: tool });
let said = ""; app.stdout.on("data", (d) => { said += d; }); app.stderr.on("data", (d) => { said += d; });
const ended = new Promise((done) => app.on("exit", (code) => done(code))); const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let link; for (let i = 0; i < 900 && !link; i += 1) { link = /http:\/\/127\.0\.0\.1:\d+\/[^\s"']*token=[\w-]+/.exec(said)?.[0]; if (!link) await wait(500); }
if (!link) { console.log("no address came", said.slice(0, 400)); app.kill(); process.exit(1); }
const url = new URL(link); const token = url.searchParams.get("token");
const ask = (path, body, more = {}) => fetch(`${url.origin}${path}?${new URLSearchParams({ token, ...more })}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json", Origin: url.origin }, body: JSON.stringify(body) });
let state; for (let i = 0; i < 900; i += 1) { state = await (await ask("/api/state")).json(); if (state.phase === "ready" || state.phase === "failed") break; await wait(300); }
console.log("state:", state.phase, "| speaks of the preview:", "offlineNormalizationPreview" in state);
const id = "a".repeat(32), digest = `sha256:${"0".repeat(64)}`;
for (const [method, path, body, more] of [["POST", "start", { receiptSha256: state.receipt.receiptSha256, previewAssetId: "x", requestId: id }], ["POST", "status", { requestId: id }], ["POST", "cancel", { requestId: id }], ["GET", "output", undefined, { requestId: id, digest }], ["GET", "report", undefined, { requestId: id, digest }]]) {
  const answer = await ask(`/api/offline-normalization-preview/${path}`, body, more); console.log(`${method} ${path}: ${answer.status} ${(await answer.text()).trim().slice(0, 120)}`);
}
const wrongWay = await ask("/api/offline-normalization-preview/start"); console.log("GET start:", wrongWay.status, (await wrongWay.text()).trim().slice(0, 90));
const nowhere = await ask("/api/no-such-thing"); console.log("an address that never was:", nowhere.status);
const noKey = await fetch(`${url.origin}/api/state`); console.log("without a key:", noKey.status);
const stop = await ask("/api/stop", {}); console.log("stop:", stop.status, (await stop.text()).trim()); console.log("ended with", await Promise.race([ended, wait(60_000).then(() => "NOT ENDED")])); process.exit(0);
