import type { SentryVitePluginOptions } from "@sentry/vite-plugin";
import type { SentrySourceMapUploadConfig } from "./production-env.js";

/**
 * How a release's source maps reach Sentry.
 *
 * `inject: false` matters. Left on, the plugin writes the release's name into
 * every script it builds, and a script's file name is made from its contents:
 * each release then renamed all of them, and every returning visitor
 * downloaded the whole app again (T-1058). The page itself names the release
 * (release-meta-plugin.ts) and Sentry.init is given it from there; the maps
 * are matched to a script by its debug id, which depends on its code alone.
 */
export function sentryUploadOptions(upload: SentrySourceMapUploadConfig): SentryVitePluginOptions {
  return {
    authToken: upload.authToken,
    org: upload.org,
    project: upload.project,
    release: {
      name: upload.release,
      inject: false,
      setCommits: false,
    },
    sourcemaps: {
      assets: "./dist/assets/**",
      filesToDeleteAfterUpload: "./dist/assets/**/*.map",
    },
    telemetry: false,
    // Keep the upload result in the build log: a skipped or failed upload
    // ships unreadable production stack traces, and silence would hide it.
    silent: false,
    bundleSizeOptimizations: {
      excludeReplayCanvas: true,
      excludeReplayIframe: true,
      excludeReplayShadowDom: true,
      excludeReplayWorker: true,
    },
  };
}
