import { ApiError } from "../../api/client.js";

/** Whether nobody can tell what became of a request: no answer, or one that
 *  does not say. A refusal says that nothing was changed. */
export function answerUnknown(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status === 0 || error.status >= 500;
}
