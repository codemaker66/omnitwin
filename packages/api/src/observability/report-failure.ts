import type { FastifyBaseLogger } from "fastify";
import { captureBackgroundError } from "./sentry.js";

// ---------------------------------------------------------------------------
// A failure after a write that stood, which the request answers as a success
// (an email that could not be prepared, a name the email needed that could
// not be read, the team's in-app notice that could not be written). The
// error normaliser sees only what answers 5xx, so the route
// itself reports it to error monitoring and logs it, and neither may change
// the answer: a throw here would turn a stored enquiry or a recorded decision
// into a 500, and a guest's second Send would store the enquiry twice.
// ---------------------------------------------------------------------------

/** What a failure after a stored write is named by, in the log and in error monitoring. */
export interface FailureAfterWrite {
  /** The log line's event, as `enquiry.acknowledgement_failed`. */
  readonly event: string;
  /** The log line's message. */
  readonly message: string;
  /** The ids the log line carries beside its event: never an address, a name or an email's words. */
  readonly fields: Readonly<Record<string, string>>;
  /** The same, as error monitoring's tags, in the house's dotted names. */
  readonly tags: Readonly<Record<string, string>>;
}

/**
 * Reports the failure to error monitoring, then logs it at error level with
 * the error under `err`, so the log's error serializer decides what of the
 * error's own text is written. The report goes first and never throws
 * (captureBackgroundError); the log line is guarded, because the serializer
 * runs unguarded inside the logger and throws on an error it cannot read (a
 * message or stack getter that throws), and a logger may fail on its own.
 * When the line cannot be written, the report has it.
 */
export function reportFailureAfterWrite(logger: FastifyBaseLogger, err: unknown, failure: FailureAfterWrite): void {
  captureBackgroundError(err, failure.tags);
  try {
    logger.error({ event: failure.event, ...failure.fields, err }, failure.message);
  } catch {
    // The line cannot be written; the report above has it.
  }
}
