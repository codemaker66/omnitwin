#!/usr/bin/env bash
# The production API image, built here from the Dockerfile as CI builds it, and the checkout's own image check run
# inside it with CI's flags (.github/scripts/verify-api-native-image.mjs). Prints the drizzle case and the receipt's
# counts, and exits as the check exited. The image is removed afterwards to keep the runner's disk.
set -u
ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT" || exit 2
T="${RUNNER_TEMP:-/tmp}/image-$$"
mkdir -p "$T"
grep -n '"drizzle-orm@' package.json || echo "the manifest names no drizzle patch"
# Only the tracked files, as they stand in the checkout: the job has built the packages already, and the compiler's
# own "already built" files (*.tsbuildinfo) would reach the image without what they speak of (dist is left out).
SRC="$T/source"; mkdir -p "$SRC"
git ls-files -z | tar --null --files-from=- -cf - | tar -xf - -C "$SRC" || { echo "Error: the tracked files could not be copied"; exit 71; }
echo "tracked files copied: $(find "$SRC" -type f | wc -l); already-built files among them: $(find "$SRC" -name '*.tsbuildinfo' | wc -l)"
if ! docker build --platform linux/amd64 --iidfile "$T/image-id.txt" --build-arg BUILD_APP_VERSION=0.0.4 "$SRC" > "$T/build.log" 2>&1; then
  tail -n 40 "$T/build.log"
  echo "Error: the image did not build"
  exit 70
fi
tail -n 3 "$T/build.log"
IMAGE="$(cat "$T/image-id.txt")"
rc=0
docker run --rm --network none --read-only --memory 2g --cpus 2 --pids-limit 128 \
  --tmpfs /tmp:rw,nosuid,nodev,noexec,size=1g,mode=1777 \
  --mount "type=bind,source=$ROOT/.github/scripts/verify-api-native-image.mjs,target=/tmp/native-image-check.mjs,readonly" \
  "$IMAGE" node --conditions=omnitwin-dist /tmp/native-image-check.mjs > "$T/check.jsonl" 2>&1 || rc=$?
grep -F '"name":"drizzle-orm as this repository patches it"' "$T/check.jsonl" || echo "the check ran no drizzle case"
node -e '
const lines = require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n");
const receipt = lines.map((line) => { try { return JSON.parse(line); } catch { return null; } }).find((entry) => entry && entry.kind === "receipt");
if (!receipt) { console.log("no receipt"); process.exit(0); }
console.log(`receipt: ${receipt.status}, ${receipt.passed} passed, ${receipt.failed} failed${receipt.error ? `, error: ${receipt.error.message}` : ""}`);
for (const c of receipt.cases.filter((c) => c.status !== "passed")) console.log(`failed case: ${c.name}: ${c.error?.message ?? ""}`);
' "$T/check.jsonl"
docker image rm -f "$IMAGE" > /dev/null 2>&1 || true
exit $rc
