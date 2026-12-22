// ---------------------------------------------------------------------------
// What the API does with a promise rejection nobody catches (T-986).
//
// Left alone, the answer depended on one setting: Node ends the process, for
// every venue, while the monitoring library, where it is on, keeps it alive
// and prints the raw error past the API's own log. One rule now, either way:
// the failure is logged, redacted as every line is, and reported, and the API
// goes on serving. One step that failed is no reason to drop every venue's
// open page, however often it fails: whether the process itself is well is the
// readiness check's to say.
// ---------------------------------------------------------------------------

export interface UnhandledRejectionPolicy {
  readonly log: (fields: { readonly event: string; readonly err: unknown }, message: string) => void;
  readonly report: (error: unknown, tags: Readonly<Record<string, string>>) => void;
}

/** The handler for the process's "unhandledRejection". It never throws: a
 *  throw here would itself end the process. */
export function unhandledRejectionHandler(policy: UnhandledRejectionPolicy): (reason: unknown) => void {
  const quietly = (step: () => void): void => {
    try {
      step();
    } catch {
      // The step is a log line or a report: failing to say it changes nothing else.
    }
  };
  return (reason) => {
    quietly(() => { policy.log({ event: "api.unhandled_rejection", err: reason }, "a promise was rejected and nothing caught it"); });
    quietly(() => { policy.report(reason, { "api.failure": "unhandled_rejection" }); });
  };
}
