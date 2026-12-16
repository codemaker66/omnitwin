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

## drizzle-orm: a refused BEGIN or ROLLBACK gives its connection back

`drizzle-orm-0.45.2.patch` changes `transaction()` in the two pooled sessions the API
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
did. The same function gave a client back plainly after a ROLLBACK that failed; when the
connection survives that (a pooler that refuses the statement and keeps its client), the
session is still inside the transaction, and the next request lent that client would
commit the earlier request's writes with its own. The patch closes that client too; the
caller still gets the ROLLBACK's error, as before. A transaction that ends normally runs
as upstream wrote it. A client the caller holds itself (`drizzle(await pool.connect())`)
is left to its holder, as upstream leaves it.

A client whose BEGIN failed is closed even when its connection survived. Its rejection
arrives with the server's error message, before the ReadyForQuery that carries the
session's state, so nothing short of another statement can show the session is clean: a
refusal can come from a session stuck in a failed transaction, from a server about to
close it (its FATAL message arrives while the client still looks usable), or from one
whose BEGIN ran although the client was told otherwise. Another statement would go to
the very server or pooler that just refused, and behind a transaction-mode pooler could
wait its whole queue limit while holding the client. The cost is one new connection per
refused statement, only while something is failing. pg's pool closes a client after any
failed one-shot query for the same reason, and drizzle's own fix (its 1.0 release
candidates) also closes the client when BEGIN fails.

Why a patch: 0.45.4 still has the fault and 1.0.0-rc.6 is a release candidate of a new
major version. A wrapper where the API builds its pool would have to recognise BEGIN by
its text, would miss every script and test that builds a pool of its own, and on the day
drizzle gives the client back itself it would release it twice: pg's pool hands a
released client to the next waiting caller at once, so the second release returns a
connection another request is using, without an error.

What holds the patch in place, and what does not:

- Keep the exact version key, `drizzle-orm@0.45.2`. pnpm 9 treats a key without a version
  as optional: a hunk that no longer applies to a new version only warns, and the install
  goes on unpatched.
- An install that resolves the dependencies again (a root `pnpm install` after a manifest
  changes the version) refuses while the patch names a version that is no longer
  installed: `ERR_PNPM_PATCH_NOT_APPLIED`. A frozen install, which CI and the Dockerfile
  run, never makes that check, and a filtered command may not; neither notices an unused
  patch.
- The image check (`.github/scripts/verify-api-native-image.mjs`, run inside the real API
  image on every pull request that touches the API) fails when the image's drizzle-orm is
  another version, or when any of the four files lacks the patch. The image comes from an
  install of its own (`pnpm deploy`), so the suites below, which run on the workspace's
  install, say nothing about it.
- The suites `db-client-refused-begin-postgres`, `db-client-refused-begin-neon-postgres` (a
  real PostgreSQL behind a listener that refuses BEGIN and ROLLBACK, for each driver) and
  `db-client-refused-begin-model` (every order of refusal, end of connection, answer and
  release, on the pools and drivers as installed, in both builds) fail without the change
  while the installed drizzle still has the fault.

When upgrading drizzle-orm, read the new version's `transaction()` in both sessions and both
builds. If it closes the client (a truthy argument to `release`) when BEGIN fails and when
ROLLBACK fails, delete the patch, its entries in `package.json` and the lockfile, and the
image check's drizzle case together. Otherwise make the same change for the new version
with `pnpm patch`, and name the file without an at sign (as `drizzle-orm-<version>.patch`):
`pnpm patch-commit` writes `drizzle-orm@<version>.patch`, which the repository's
public-content check reads as an e-mail address. The source maps beside the patched files
still describe upstream's lines, so a stack trace inside these functions can point a few
lines off.
