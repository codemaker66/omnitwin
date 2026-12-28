#!/usr/bin/env bash
# Playwright's three engines, with their system libraries.
for i in 1 2; do
  if timeout --kill-after=10 400 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium firefox webkit; then exit 0; fi
  sudo pkill -TERM -x apt-get || true
  sleep 5
done
exit 1
