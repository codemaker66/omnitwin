# Three.js r186 Gaussian addon integration patch

`three@0.186.0.patch` extends the pinned first-party `GaussianSplat` addon and
`CountingSort`; the renderer, projection, GPU sort and SH evaluation remain Three.js.
The patch exposes opacity and SH-direction node hooks, a source color-space option,
a kernel cutoff, sort cadence and explicit disposal of owned GPU resources.
Its CPU-sort dispatch hook also lets the application run the same first-party
CountingSort in a worker. Completed orders are copied into attached native
storage; an explicit synchronous capture scope restores main-camera ordering
before asynchronous readback. WebGPU continues to use Three's GPU sort.

These hooks support one globally sorted room with per-tile fades, scene-space
clipping and correct SH under object transforms. The application keeps the normal
linear working space for furniture and converts capture colors explicitly.

Depth sorting uses 65,536 buckets with the same `log1p(depth - near)` mapping
in GPU and CPU paths. The environment shell extends over a kilometre; the
upstream 4,096 linear buckets then mix nearby room surfaces and expose colored
splats through walls. The shifted mapping also supports nonpositive orthographic
near planes. Every source splat and the original depth bounds remain present.
The depth-order regression exercises the real Gaussian addon and CountingSort
with nearby layers plus a distant outlier; both native backends require visual
qualification and performance must be measured again after this change.

The root pnpm patched dependency makes this reproducible in a clean install.
Keep patch bytes LF, inspect upstream changes when upgrading, and exercise both
WebGPU and native WebGL in a real browser. Read [the runtime note](../docs/engineering/native-splats.md).

The former Spark lifecycle/ZIP64 patch and its vendor-only tests were removed with
the Spark dependency. This does not claim those issues are fixed upstream. SOG now
uses the maintained direct `@zip.js/zip.js` dependency and raw WebP decoding; the
native decoder and lifecycle have their own behavior tests.

## Drei instance upload compatibility

`@react-three__drei@9.122.0.patch` translates the legacy `offset` argument into
Three's current `updateRanges[].start` field in both module builds. The unchanged
React 18/R3F 8/Drei stack otherwise submits an undefined offset to WebGPU when
updating instanced furniture. This was reproduced in the furnished Grand Hall
and in the native instance-upload regression test. The patch changes no geometry,
instance count or update count; remove it when upgrading to a compatible helper.

## drizzle-orm: a refused BEGIN gives its connection back

`drizzle-orm@0.45.2.patch` changes `transaction()` in the two pooled sessions the API
uses, `node-postgres` (pg's pool, local databases) and `neon-serverless` (production),
in both module builds of each (`session.js`, which `import` loads and the API runs, and
`session.cjs`, which `require` loads). Upstream sends BEGIN before the `try` whose
`finally` gives the pooled client back. When the database takes the connection but
refuses or cuts the BEGIN (a pooler in front of a server that is restarting, a server
that ends the session, a link that drops in that instant), the client was never given
back. The pool holds ten: ten such requests during a short outage, and every later query
in the API waited for a connection that never came, after the database was back, until
the process was restarted, while `/health/live` stayed green.

The patch puts BEGIN in a `try` of its own. When it fails, the client goes back to the
pool with a truthy argument, which tells the pool to close it instead of lending it
again, and the caller gets the very same error: drizzle's own, naming the statement, with
the driver's error (message, SQLSTATE, severity) as its cause, so a route answers as it
did. Nothing else changes; a transaction whose BEGIN succeeds runs as upstream wrote it.

A client whose BEGIN failed is closed even when its connection survived. Its rejection
arrives with the server's error message, before the ReadyForQuery that carries the
session's state, so nothing short of another statement can show the session is clean: a
refusal can come from a session stuck in a failed transaction, from a server about to
close it (its FATAL message arrives while the client still looks usable), or from one
whose BEGIN ran although the client was told otherwise. Another statement would go to
the very server or pooler that just refused, and behind a transaction-mode pooler could
wait its whole queue limit while holding the client. The cost is one new connection per
refused BEGIN, only while something is failing. pg's pool closes a client after any
failed one-shot query for the same reason, and drizzle's own fix (its 1.0 release
candidates) also closes the client when BEGIN fails.

Why a patch: 0.45.4 still has the fault and 1.0.0-rc.6 is a release candidate of a new
major version. A wrapper where the API builds its pool would have to recognise BEGIN by
its text, would miss every script and test that builds a pool of its own, and on the day
drizzle gives the client back itself it would release it twice: pg's pool hands a
released client to the next waiting caller at once, so the second release returns a
connection another request is using, without an error.

When upgrading drizzle-orm, pnpm refuses to install while this patch names a version that
is no longer installed, so the cure cannot be dropped in silence. Read the new version's
`transaction()` in both sessions and both builds: if it gives the client back with a
truthy argument when BEGIN fails, delete the patch and its entries in `package.json` and
the lockfile; otherwise make the same change for the new version. The suites
`db-client-refused-begin-postgres`, `db-client-refused-begin-neon-postgres` (a real
PostgreSQL behind a listener that refuses BEGIN, for each driver) and
`db-client-refused-begin-model` (every order of refusal, end of connection, answer and
release, on the pools and drivers as installed, in both builds) fail without the change.
The source maps beside the patched files still describe upstream's lines, so a stack
trace inside these functions can point a few lines off.
