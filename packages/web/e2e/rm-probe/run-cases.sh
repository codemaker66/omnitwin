#!/usr/bin/env bash
# The two cases shard 8 begins with, optionally after one launch that warms the capture browser's graphics (the
# candidate fix). Run inside xvfb-run, and inside a throttled scope when the caller wants one.
if [ "$1" = warm-shaders ]; then node --no-warnings e2e/rm-probe/warm-shaders.mjs; fi
exec pnpm exec playwright test e2e/amissing-book-integration.spec.ts e2e/rm-first-frame-probe.spec.ts -g "blocked storage does not prevent starting|what the page does until" --workers=1 --retries=0 --reporter=list
