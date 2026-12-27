#!/usr/bin/env bash
# Playwright's Chromium, with the system libraries when the Ubuntu mirror answers in time, as ci.yml does it.
if timeout --kill-after=10 180 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium; then exit 0; fi
sudo pkill -TERM -x apt-get || true
sleep 5
pnpm --filter @omnitwin/web exec playwright install chromium
