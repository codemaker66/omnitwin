import type { ReactElement } from "react";
import type { ProposalOutOfDate } from "@omnitwin/types";
import { outOfDateWords } from "./moved-date-words.js";

/** The mark on a proposal whose sent version is for another day than its event now (T-948): the same words on
 *  the proposals desk, on its deal and in its enquiry's panel. Nothing without one, and from an API from before it. */
export function OutOfDateMark({ mark }: { readonly mark: ProposalOutOfDate | null | undefined }): ReactElement | null {
  return mark === null || mark === undefined ? null : <span className="enq-dated" data-testid="out-of-date-mark">{outOfDateWords(mark)}</span>;
}
