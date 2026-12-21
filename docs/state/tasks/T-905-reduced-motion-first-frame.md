# T-905: the reduced-motion room-resolve case's first frame on a fresh runner

- Status: done. [#687](https://github.com/codemaker66/omnitwin/pull/687) merged on 20 December 2026 (master 22b7a66d6); in the first run on master every browser shard warmed the capture browser's graphics in 1.0 to 5.1 s, drawn by Mesa's llvmpipe, with no warning.
- Impact: 3. Effort: 1 day. Dependencies: T-876 (the browser shards' warm-up).
- Source: #618's run 49803047892, attempt 1, shard 8: `packages/web/e2e/plan-room-resolve-reduced-motion.spec.ts:45` waited 21.9 s for the stage to read developing, against its 20 s, and passed on its retry at 1.8 s. The browser release gate refuses a retried case, so each one costs a full re-run. Since the eight shards began on 12 December 2026 it was 1 in 160 runs of shard 8; the file's header records 2 in 198 in November.

## Cause

- The capture cases launch Chromium with `captureLaunchOptions`, which draws through the system's OpenGL, Mesa's llvmpipe. Its GPU process maps 26 more files than an ordinary launch, 227.5 MB, nearly all of it LLVM, Mesa's gallium driver and ICU's data.
- The page's first 2D draw, a one-pixel `fillRect` run as the planner imports one of its modules, waits for the GPU process, which first reads about 83 MB of those files in some thousand page faults.
- That happens once per machine. On a hosted runner's first run of such a browser the page was held for up to 6 s and the first frame came at 2.7 to 8.5 s; on every later run the same draw took 2 to 3 ms. Every CI job is a fresh machine, and this case is the first in shard 8 to use those options.
- Measured and ruled out, on hosted runners:
  - the GPU process starting slowly: a fresh browser's first WebGL context took 0.16 to 0.22 s at the median over 1,600 launches;
  - a stalled runner: stopping the test process, or the whole machine, for 0.7 s did not make the wait more frequent;
  - the page cache alone: with those files emptied from memory, checked by the kernel's own account, the first frame was as quick as on a warm machine;
  - Mesa's shader cache: deleting it cost 0.2 s;
  - SwiftShader: with it kept out, the wait was the same.
- Shown: with the disk read at 4 MB/s and those files out of memory, the page was held for 14 to 15 s in 48 runs of 48. At 3 MB/s the case's own check failed in 48 of 48, its first frame at 22.5 to 23.0 s.

## What has changed

- #687: beside the planner warm-up, the shards' warm-up launches one browser with the same capture options, draws 2D canvases and a WebGL frame on a page set from a string, and closes it.
  - It reaches nothing: every address goes to a proxy where nothing listens, and its context is offline and refuses every request.
  - Its own limit is two minutes. Its line says how long it took and which renderer drew.
  - If it fails, the shard goes on as before: its line says so and the run shows a warning. The planner warm-up still stops the shard when it fails.
- The case's 20 s window stays.

## Checked

- Shard 8's real opening on hosted runners (the warm-up, then its first two cases), with the disk read at 3 MB/s and the graphics files out of memory: 48 of 48 failed with the warm-up as it was, and 0 of 48 with the change, the first frame at 2.4 to 3.8 s. With the disk at full speed, 0 of 48.
- On a runner's first run the graphics warm-up took 1.5 to 5.1 s, and 0.4 to 0.5 s after. The planner warm-up beside it took as long as before on the same kind of runner.
- ESLint clean, no type error, and the warm-up's stand-in cases passed 15 of 15.

## Open

- That proof ran on the change's first commit. The renderer in the line, the run warning and the stand-in case's acceptance of either line came after it; #687's own shards and master's first run show them.
