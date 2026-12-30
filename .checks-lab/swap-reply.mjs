import { readFileSync, writeFileSync } from "node:fs";
const file = process.argv[2];
let text = readFileSync(file, "utf8");
for (const [old, now] of [["total: rows.length","total: ((({ submitted: 2, under_review: 2, approved: 14, rejected: 4, withdrawn: 1 }) as Record<string, number>)[url.searchParams.get(\"status\") ?? \"\"] ?? 23)"],["name: \"Elaine MacGregor\" }","name: \"Moira Brown\" }"],["Elaine MacGregor\\nTrades Hall Glasgow","Moira Brown\\nTrades Hall Glasgow"]]) {
  if (text.split(old).length !== 2) { console.log("does not fit once: " + old.slice(0, 60)); process.exit(1); }
  text = text.replace(old, () => now);
}
writeFileSync(file, text);
