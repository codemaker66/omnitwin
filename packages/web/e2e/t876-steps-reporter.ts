// T-876 probe only: where each case's time goes, step by step. Never to be merged.
import { appendFileSync } from "node:fs";
import path from "node:path";
import type { Reporter, TestCase, TestResult, TestStep } from "@playwright/test/reporter";

type Row = [depth: number, category: string, title: string, duration: number, startedAt: number, line: number | null];

class StepsReporter implements Reporter {
  onTestEnd(test: TestCase, result: TestResult): void {
    const rows: Row[] = [];
    const walk = (steps: readonly TestStep[], depth: number): void => {
      for (const step of steps) {
        rows.push([depth, step.category, step.title.slice(0, 100), step.duration, step.startTime.getTime() - result.startTime.getTime(), step.location?.line ?? null]);
        if (depth < Number(process.env["T876_STEPS_DEPTH"] ?? "2")) walk(step.steps, depth + 1);
      }
    };
    walk(result.steps, 0);
    const label = process.env["T876_LABEL"] ?? "";
    const file = path.basename(test.location.file);
    appendFileSync("t876-steps.ndjson", `${JSON.stringify({ label, file, line: test.location.line, title: test.title, status: result.status, duration: result.duration, steps: rows })}\n`);
    const top = rows.filter(([depth]) => depth === 0).sort((a, b) => b[3] - a[3]).slice(0, 10)
      .map(([, , title, duration, , line]) => `${String(duration)}ms L${String(line)} ${title.slice(0, 40)}`).join(" | ");
    console.log(`T876STEPS ${label} ${file}:${String(test.location.line)} ${result.status} ${String(result.duration)}ms :: ${top}`);
  }

  printsToStdio(): boolean {
    return false;
  }
}

export default StepsReporter;
