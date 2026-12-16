// The ordinary road: transactions whose BEGIN is answered, one after another and ten at once, through the API's
// own factory against the job's own PostgreSQL, timed in rounds. A note of the times and of whether the installed
// drizzle carries the patch goes to notes/ordinary-road.jsonl; the case asserts only that every transaction ran.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { createDbConnection } from "../db/client.js";

const target = process.env["VENVIEWER_DB_CLIENT_TEST_DATABASE_URL"];

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

it("times transactions on the ordinary road", async () => {
  if (target === undefined) throw new Error("VENVIEWER_DB_CLIENT_TEST_DATABASE_URL is required");
  const patched = readFileSync(resolve("node_modules/drizzle-orm/node-postgres/session.js"), "utf8").includes("Patched in this repository");
  const { db, close } = createDbConnection(target);
  let ran = 0;
  const one = async (): Promise<void> => {
    await db.transaction((tx) => tx.execute(sql`select 1`));
    ran += 1;
  };
  try {
    for (let n = 0; n < 300; n += 1) await one();
    const oneAfterAnother: number[] = [];
    const tenAtOnce: number[] = [];
    for (let round = 0; round < 9; round += 1) {
      let started = process.hrtime.bigint();
      for (let n = 0; n < 500; n += 1) await one();
      oneAfterAnother.push(Number(process.hrtime.bigint() - started) / 500 / 1000);
      started = process.hrtime.bigint();
      for (let n = 0; n < 50; n += 1) await Promise.all(Array.from({ length: 10 }, one));
      tenAtOnce.push(Number(process.hrtime.bigint() - started) / 500 / 1000);
    }
    const note = {
      label: process.env["LAB_NOTES"] ?? "ordinary-road",
      drizzlePatched: patched,
      microsecondsPerTransaction: {
        oneAfterAnotherMedian: median(oneAfterAnother),
        tenAtOnceMedian: median(tenAtOnce),
        oneAfterAnother,
        tenAtOnce,
      },
    };
    console.log(JSON.stringify(note));
    const out = process.env["LAB_OUT"];
    if (out !== undefined) {
      mkdirSync(join(out, "notes"), { recursive: true });
      appendFileSync(join(out, "notes", "ordinary-road.jsonl"), `${JSON.stringify(note)}\n`);
    }
  } finally {
    await close();
  }
  expect(ran).toBe(300 + 9 * 1000);
}, 600_000);
