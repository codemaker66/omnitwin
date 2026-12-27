# @omnitwin/web

React, Vite, and React Three Fiber web application for Venviewer. This package
owns the customer-facing routes, planner/editor UI, dashboard and hallkeeper
surfaces, client-side API adapters, and lazy native Three.js runtime entry points.

## Owns

- Route registration in `src/router.tsx`.
- Public and authenticated page components under `src/pages`.
- Planner/editor components, Zustand stores, local draft behavior, and
  browser-side validation.
- Client API adapters under `src/api`.
- R3F/native Three.js route chunks and visual fallback states.
- Public-claim guard tests for deployable and customer-facing copy.

## Does Not Own

- Database schema, server-side auth verification, or migrations.
- Shared contract vocabulary that belongs in `@omnitwin/types`.
- Runtime asset registration or storage signing; the browser consumes approved
  API responses.
- Training, XGRIDS/RunPod processing, or raw capture storage.

## Commands

Run from the repository root:

```bash
pnpm --filter @omnitwin/web lint
pnpm --filter @omnitwin/web typecheck
pnpm --filter @omnitwin/web test
VITE_CLERK_PUBLISHABLE_KEY=pk_live_local_validation_only pnpm --filter @omnitwin/web build
```

Local development:

```bash
pnpm --filter @omnitwin/web dev
```

Playwright:

```bash
pnpm --filter @omnitwin/web e2e
```

Three fuzzers look for what breaks the app; CI runs none of them. The first gives every function
that reads typed, pasted or uploaded text any text at all (seconds). The second is a monkey in a
real browser: it presses, types, drags and goes back on every page while the API's answers are
spoiled (about five minutes a group). It needs the journeys' stack running
(`e2e/journeys/README.md`), and leaves what broke, with the steps before it, under
`packages/web/test-results/fuzz-monkey/`. The third is for `src/lib/translated-page.ts`: it draws
small random pages in Chromium, Firefox and WebKit, translates each the way that browser does it
while React goes on changing them, and compares every line with a page nobody translated (a minute;
the three browsers must be installed, and it needs no stack).

```bash
FUZZ_SEED=7 pnpm --filter @omnitwin/web exec vitest run --config vitest.fuzz.config.ts
FUZZ_SEED=7 FUZZ_SECONDS=10 pnpm --filter @omnitwin/web exec playwright test -c playwright.fuzz.config.ts -g "the Diary"
FUZZ_SEED=7 pnpm --filter @omnitwin/web exec playwright test -c playwright.fuzz.config.ts -g "translated pages"
```

For the internal Trades Hall visual route:

```bash
pnpm --filter @omnitwin/web exec vitest run TradesHallVisualPage runtime-visual-asset native-splat-stack bundle-splitting
pnpm --filter @omnitwin/web e2e e2e/trades-hall-visual.spec.ts --workers=1
```

Leave out the `--` that npm needs: pnpm hands it on, and Vitest then ignores the names after it
and runs the whole suite.

## Runtime Asset Rules

- Use `NativeCanvas`, `NativeSplatLayer` and the shared scene host for Gaussian
  splats. The host supplies one globally sorted draw through Three's
  `WebGPURenderer`, including its WebGL2 fallback. See
  [the native runtime note](../../docs/engineering/native-splats.md) for supported
  formats, lifecycle, source fidelity limits and qualification status.
- Prefer the registered RuntimePackage selected by the shared source resolver.
  Where staged captures are enabled, retain their explicit staged evidence label;
  staging does not imply a registered or reviewed runtime package.
- Manual runtime URLs are local-dev tools only; deployed builds use the approved
  source-resolution path.
- Fixture/demo URLs, including historical Spark fixture paths, must stay blocked
  from the real runtime asset path.
- If neither a runtime package nor an allowed staged capture is available, show
  the procedural/fallback scene with evidence-backed wording.

## Copy And UX Rules

- Customer-facing copy must stay evidence-backed and pass
  `public-claim-guard.test.ts`.
- Prefer explicit loading, empty, and error states over blank routes.
- Keep mobile planner surfaces touch-native; do not compress desktop chrome into
  phone layouts.
- Keep Three/native Gaussian imports lazy and route-scoped unless a measured
  need says otherwise.

## Environment

Use `packages/web/.env.example` for local development and
`packages/web/.env.production.example` for provider configuration. Only
`VITE_*` variables reach the browser; never put server secrets in this package's
client environment. Production web builds deliberately reject Clerk `pk_test_`
publishable keys so venviewer.com cannot ship Clerk's Development mode banner.
