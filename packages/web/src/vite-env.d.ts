/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Clerk publishable key. Required in production. */
  readonly VITE_CLERK_PUBLISHABLE_KEY?: string;
  /** Enable Clerk social providers only after production OAuth provider credentials are verified. */
  readonly VITE_CLERK_GOOGLE_SIGN_IN_ENABLED?: string;
  /** Backend API URL. Defaults to http://localhost:3001. */
  readonly VITE_API_URL?: string;
  /**
   * Origin serving captured splat tiles. Optional.
   *
   * Tiles are staged outside the repository, so production points this at
   * R2. Unset, the app requests them from /splats, which the dev server
   * serves from SPLAT_STAGING_ROOT.
   */
  readonly VITE_SPLAT_BASE_URL?: string;
  /** Vercel's VERCEL_ENV at build time (vite.config.ts define); empty outside Vercel. */
  readonly VITE_DEPLOY_ENV?: string;
  /** Base URL twin bundles are served from. Defaults to /twin (local public dir). */
  readonly VITE_TWIN_ASSET_BASE?: string;
  /** Sentry browser DSN. Optional; when omitted, browser error tracking is disabled. */
  readonly VITE_SENTRY_DSN?: string;
  /** Sentry environment label. Defaults to the current Vite mode. */
  readonly VITE_SENTRY_ENVIRONMENT?: string;
  /** Sentry release name, usually a git SHA or deployment id. */
  readonly VITE_SENTRY_RELEASE?: string;
  /** Optional browser traces sample rate in the inclusive range 0..1. */
  readonly VITE_SENTRY_TRACES_SAMPLE_RATE?: string;
  /** Share of page loads that report field web vitals: a decimal below 1,
   *  such as 0.5. Unset is off and keeps the code out of the build; 1 or more,
   *  or anything not written as a decimal, is off (web-vitals-rate.ts,
   *  docs/engineering/web-vitals.md). */
  readonly VITE_WEB_VITALS_SAMPLE_RATE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare const __VENVIEWER_CLERK_PUBLISHABLE_KEY__: string | undefined;

interface Window {
  /** index.html's first script: settles once every "no such file" that the
   *  browser had kept, and handed to this page, has been asked for anew. */
  readonly __vvFilesMended?: () => Promise<unknown>;
  /** index.html's planner script (home-route-preload-plugin.ts): fetches the
   *  planner's code for the next page, or what is still to come of it, all at
   *  once or in portions. Absent in development. */
  readonly __vvPlannerPrefetch?: (atOnce: boolean) => void;
  /** Calls off the files that are on their way, until that is called again.
   *  Whether any were still to come. */
  readonly __vvPlannerPrefetchStop?: () => boolean;
  /** index.html's boot script, where it has asked for the picture that the
   *  planner opens on: whether that is over, and what settles once it is. */
  readonly __vvPlannerPicture?: { readonly over: boolean; readonly wait: Promise<void> };
  /** index.html's planner script, on the planner's own addresses: told once
   *  that the app runs (app-runs.ts). Absent in development. */
  readonly __vvAppRuns?: () => void;
}
