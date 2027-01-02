/**
 * A second window that books sessions, for the test that two processes never
 * charge one session twice. Started twice from the package folder as
 * `node --import tsx src/__tests__/book-child.ts <folder> <name> <rounds>`:
 * in each round both say they are ready, wait for the other, and then book the
 * same session (sesn_<round>) in `<folder>/ledger.jsonl`.
 */
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { bookSession } from "../sandbox/launcher.js";
import { FakeApi } from "./fake-api.js";

const [folder, name, count] = process.argv.slice(2);
if (folder === undefined || (name !== "a" && name !== "b") || count === undefined) throw new Error("usage: book-child.ts <folder> <a|b> <rounds>");
const other = name === "a" ? "b" : "a";
const rounds = Number(count);
const api = new FakeApi([]);
api.earlierSessions = Array.from({ length: rounds }, (_, round) => ({
  id: `sesn_${String(round)}`,
  status: "idle",
  metadata: { lane: "sandbox", job: "race", task: "x", run: `run-${String(round)}` },
}));
const deadline = Date.now() + 240_000;
for (let round = 0; round < rounds; round += 1) {
  writeFileSync(path.join(folder, `${name}-${String(round)}`), "");
  const ready = path.join(folder, `${other}-${String(round)}`);
  // A busy wait: both then go on within a fraction of a millisecond.
  while (!existsSync(ready)) if (Date.now() > deadline) throw new Error(`the other window never came: ${readdirSync(folder).join(", ")}`);
  await bookSession({ api, ledgerFile: path.join(folder, "ledger.jsonl"), lane: "sandbox", sessionId: `sesn_${String(round)}` });
}
