import { ApiError } from "../../api/client.js";
import { senderNotChecked } from "../../lib/may-have-landed.js";

/** Whether nobody can tell what became of a request: no answer, or one that
 *  does not say. A refusal says that nothing was changed. */
export function answerUnknown(error: unknown): boolean {
  if (senderNotChecked(error)) return false;
  return !(error instanceof ApiError) || error.status === 0 || error.status >= 500;
}
