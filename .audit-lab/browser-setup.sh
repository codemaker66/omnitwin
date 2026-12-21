#!/usr/bin/env bash
# Chromium and the staged capture fixtures, as the repository's CI prepares its browser shards. From the root:
#   bash .audit-lab/browser-setup.sh
set -u
cd packages/web || exit 3
rc=0
timeout --kill-after=10 180 ./node_modules/.bin/playwright install --with-deps chromium || rc=$?
if [ "$rc" != 0 ]; then
  echo "install with system packages exited $rc; installing the browser alone, as CI does then"
  sudo pkill -TERM -x apt-get || true; sudo pkill -TERM -x dpkg || true
  for _ in $(seq 1 15); do pgrep -x apt-get >/dev/null || pgrep -x dpkg >/dev/null || break; sleep 1; done
  sudo pkill -KILL -x apt-get || true; sudo pkill -KILL -x dpkg || true
  timeout --kill-after=10 180 ./node_modules/.bin/playwright install chromium || exit 1
fi
cd ../.. || exit 3
# The planner's cases serve descriptor-pinned capture bytes; the store they come from limits its rate.
for try in 1 2 3; do
  if pnpm --filter @omnitwin/web e2e:stage-captures; then echo "captures staged, try $try"; exit 0; fi
  sleep $((try * 20))
done
echo "Error: the capture fixtures could not be staged in three tries"
exit 1
