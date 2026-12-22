#!/usr/bin/env bash
# Plants one property name in what the case reads: a copy of the helper's message, with the name
# added inside its "invocation", is what the case serializes and searches. (Planting it in the
# message the helper itself receives proves nothing: the helper refuses any added name, so even a
# harmless one fails.) Runs the one case, puts the test file back, and ends with the case's status.
# A step that expects a failure must not be satisfied by a planting that did not happen, so every
# problem of this script's own ends 0.
set -u
name=${1:?a property name}
value=${2:-planted}
f=tools/reconstruction-foundry/src/__tests__/local-offline-normalization-preview.test.ts
node -e '
const fs = require("fs");
const [file, name, value] = process.argv.slice(1);
const from = "        const serialized = JSON.stringify(input, (name: string, value: unknown) => {";
const to = "        const serialized = JSON.stringify({ ...input, invocation: { ...input.invocation, " + JSON.stringify(name) + ": " + JSON.stringify(value) + " } }, (name: string, value: unknown) => {";
const text = fs.readFileSync(file, "utf8");
if (text.split(from).length !== 2) { console.log("NOT PLANTED: the place was not found exactly once"); process.exit(9); }
fs.writeFileSync(file, text.split(from).join(to));
console.log("planted " + JSON.stringify(name) + ": " + JSON.stringify(value) + " inside the invocation of the message the case reads");
' "$f" "$name" "$value" || { echo "nothing was run"; exit 0; }
git diff --stat -- "$f" | tail -n 1
( cd tools/reconstruction-foundry && pnpm exec vitest run src/__tests__/local-offline-normalization-preview.test.ts -t "sends only strict evidence" )
status=$?
git checkout -- "$f" || { echo "COULD NOT PUT THE FILE BACK"; exit 0; }
[ -z "$(git status --porcelain -- "$f")" ] || { echo "THE FILE IS STILL CHANGED"; exit 0; }
echo "the case ended with status $status with $name planted; the file is back as it was"
exit "$status"
