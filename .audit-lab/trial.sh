#!/usr/bin/env bash
# One trial on this machine: what machine it is, the storage-refused case three times over with no retries
# and its steps timed, then the laser drawing case once for a time to read beside it. From the root:
#   bash .audit-lab/trial.sh
set -u
: "${LAB_OUT:?LAB_OUT is not set}"
NEW_CASE="refuses the site its storage"
LASER_CASE="laser diagram tool draws persisted floor markup"
echo "machine: vendor '$(cat /sys/class/dmi/id/sys_vendor 2>/dev/null)' product '$(cat /sys/class/dmi/id/product_name 2>/dev/null)' cpus $(nproc)"
echo "apt mirrors: $(grep -rhoE '[a-z0-9.-]*archive\.ubuntu\.com' /etc/apt 2>/dev/null | sort -u | tr '\n' ' ')"
rc=0
bash .audit-lab/browser-run.sh new-case e2e/editor.spec.ts -g "$NEW_CASE" --repeat-each=3 --retries=0 --trace on || rc=$?
node .audit-lab/case-times.mjs "$LAB_OUT/browser/new-case/results.json" "$NEW_CASE"
n=0
for z in "$LAB_OUT"/browser/new-case/evidence/*/trace.zip; do
  [ -f "$z" ] || continue
  n=$((n + 1)); d="$(mktemp -d)"
  if unzip -q -o "$z" -d "$d"; then
    echo "== steps of try $n ($(basename "$(dirname "$z")"))"
    node .audit-lab/trace-times.mjs "$d" | grep "test.t" | grep -v "Fulfill request\|Route requests\|Fixture\|Launch browser\|Create context\|Create page\|Attach\|Close context" | cut -c1-170
  fi
  rm -rf "$d" "$z"
done
bash .audit-lab/browser-run.sh laser e2e/editor.spec.ts -g "$LASER_CASE" --retries=0 || rc=$?
node .audit-lab/case-times.mjs "$LAB_OUT/browser/laser/results.json" "$LASER_CASE"
exit "$rc"
