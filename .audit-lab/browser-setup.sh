#!/usr/bin/env bash
# Chromium, as the repository's CI prepares its browser shards, without the staged capture fixtures, which the timing
# probe never loads. From the root:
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
echo "the browser is installed"
exit 0
