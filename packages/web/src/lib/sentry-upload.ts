import { sentryVitePlugin, type SentryVitePluginOptions } from "@sentry/vite-plugin";
import type { PluginOption } from "vite";
import type { SentrySourceMapUploadConfig } from "./production-env.js";
import { steadyMarksPlugin } from "./steady-marks-plugin.js";

/**
 * How a release's source maps reach Sentry.
 *
 * `inject: false` matters. Left on, the plugin writes the release's name into
 * every script it builds, and a script's file name is made from its contents:
 * each release then renamed all of them, and every returning visitor
 * downloaded the whole app again (T-1058). The page itself names the release
 * (release-meta-plugin.ts) and Sentry.init is given it from there; the maps
 * are matched to a script by its mark, the debug id, which steadyMarksPlugin
 * keeps the same for as long as the script is the same.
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

/** The reporter's plugin as the build uses it, with steady marks. */
export function sentryPlugins(options: SentryVitePluginOptions): PluginOption[] {
  return [...sentryVitePlugin(options), steadyMarksPlugin()];
}
