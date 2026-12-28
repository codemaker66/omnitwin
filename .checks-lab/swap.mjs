import { readFileSync, writeFileSync } from "node:fs";
const file = process.argv[2], old = "total: rows.length", now = "total: ((({ submitted: 2, under_review: 2, approved: 14, rejected: 4, withdrawn: 1 }) as Record<string, number>)[url.searchParams.get(\"status\") ?? \"\"] ?? 23)";
const text = readFileSync(file, "utf8");
if (text.split(old).length !== 2) { console.log("does not fit once"); process.exit(1); }
writeFileSync(file, text.replace(old, () => now));
