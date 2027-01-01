// The tool's other commands still answer: its help names every one, a wrong name is refused, and one of them reads a small folder.
import { spawnSync } from "node:child_process"; import { mkdirSync, writeFileSync } from "node:fs";
const run = (...a) => spawnSync("pnpm", ["--silent", "--filter", "@omnitwin/reconstruction-foundry-cli", "foundry", "--", ...a], { encoding: "utf8", timeout: 240000 });
const help = run("--help"); const text = help.stdout + help.stderr; const names = ["local-app", "inspect-intake", "admit-intake-draft", "stage-intake-draft", "plan-job-draft", "verify-training-candidate", "prepare", "upload-candidate", "verify-candidate", "prepare-signing-request", "assemble-attestation"];
const missing = names.filter((n) => !text.includes(` ${n} `)); console.log("help:", help.status, "commands named:", names.length - missing.length, "of", names.length);
const wrong = run("no-such-command"); console.log("a wrong name:", wrong.status, (wrong.stderr + wrong.stdout).trim().split("\n")[0]);
mkdirSync("/tmp/other-source", { recursive: true }); writeFileSync("/tmp/other-source/notes.csv", "a,b\n1,2\n");
const look = run("inspect-intake", "--source", "/tmp/other-source"); let paper; try { paper = JSON.parse(look.stdout); } catch { /* said below */ } console.log("inspect-intake:", look.status, paper?.schemaVersion);
if (missing.length || wrong.status === 0 || look.status !== 0 || !paper?.schemaVersion) { console.log(look.stderr.slice(0, 600)); process.exit(1); }
