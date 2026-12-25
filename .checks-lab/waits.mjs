// A Playwright reporter: every wait and every action of the browser cases that took long, with where it stands in its file, and
// every case beside its own limit. It changes nothing in the cases; it only listens.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, relative } from "node:path";

const LONG_MS = Number(process.env.WAITS_FROM_MS ?? 1000);

export default class Waits {
  steps = [];
  cases = [];
  onBegin(config) { this.root = config.rootDir; }
  onStepEnd(test, result, step) {
    if (step.category !== "expect" && step.category !== "pw:api") return;
    // A wait inside a wait (the tries of a poll) is told by the outer one.
    for (let above = step.parent; above !== undefined; above = above.parent) if (above.category === "expect") return;
    if (step.duration < LONG_MS) return;
    this.steps.push({ file: relative(this.root, step.location?.file ?? test.location.file).replaceAll("\\", "/"), line: step.location?.line ?? 0, kind: step.category === "expect" ? "expect" : "action", what: step.title.slice(0, 160), ms: step.duration, failed: step.error !== undefined, retry: result.retry, of: `${relative(this.root, test.location.file).replaceAll("\\", "/")}:${test.location.line} ${test.title}`.slice(0, 200) });
  }
  onTestEnd(test, result) { this.cases.push({ of: `${relative(this.root, test.location.file).replaceAll("\\", "/")}:${test.location.line} ${test.title}`.slice(0, 200), ms: result.duration, limit: test.timeout, status: result.status, retry: result.retry }); }
  onEnd() {
    const file = process.env.WAITS_FILE ?? "waits.json"; mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ steps: this.steps, cases: this.cases }));
    process.stdout.write(`WAITS ${this.cases.length} cases, ${this.steps.length} steps of ${LONG_MS} ms or more -> ${file}\n`);
  }
  printsToStdio() { return false; }
}
