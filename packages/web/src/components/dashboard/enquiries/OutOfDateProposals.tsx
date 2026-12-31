import { useEffect, useId, useRef, type ReactElement } from "react";
import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router-dom";
import { ApiError } from "../../../api/client.js";
import { getEnquiryOutOfDate, type OutOfDateProposal } from "../../../api/enquiries.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import { OutOfDateMark } from "../OutOfDateMark.js";
import { useWatchedRead } from "./use-watched-read.js";

const nothingOnItsWay = (): boolean => false;

/** An API from before the mark has nothing to say of it, which is not a read that failed. */
async function read(enquiryId: string, signal: AbortSignal): Promise<readonly OutOfDateProposal[]> {
  try {
    return await getEnquiryOutOfDate(enquiryId, signal);
  } catch (caught) {
    if (caught instanceof ApiError && caught.status === 404) return [];
    throw caught;
  }
}

/** The proposals of an enquiry whose client has a version for a day the hall is not held for any more (T-948), each
 *  with its mark and the way to it. Nothing while there are none. */
export function OutOfDateProposals({ enquiryId }: { readonly enquiryId: string }): ReactElement | null {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const marked = useWatchedRead(enquiryId, (signal) => read(enquiryId, signal), nothingOnItsWay);
  const failed = marked.status === "failed";
  // The button goes once it has been read: focus it held moves to the heading, where one stands.
  const retried = useRef(false);
  useEffect(() => {
    if (failed || !retried.current) return;
    retried.current = false;
    if (document.activeElement === null || document.activeElement === document.body) headingRef.current?.focus();
  }, [failed]);
  const proposals = marked.value ?? [];
  if (!failed && proposals.length === 0) return null;
  return (
    <section className="enq-section" aria-labelledby={headingId} data-testid="enquiry-out-of-date">
      <h3 id={headingId} ref={headingRef} tabIndex={-1}>{proposals.length > 1 ? "Their proposals" : "Their proposal"}</h3>
      {failed && (
        <>
          <p className="enq-diary__note">Whether a proposal of theirs is out of date could not be read.</p>
          <div className="enq-actions">
            <button type="button" className="enq-quiet" aria-disabled={marked.reading}
              onClick={() => { if (!marked.reading) { retried.current = true; marked.again(); } }}>
              {marked.reading && <ActivityIndicator size={16} />}
              Read their proposals again
            </button>
          </div>
        </>
      )}
      {proposals.length > 0 && (
        <ul className="enq-dated-list">
          {proposals.map(({ id, title, outOfDate }) => (
            <li key={id}>
              <OutOfDateMark mark={outOfDate} />
              <Link className="enq-quiet" to={`/dashboard?view=proposals&proposal=${encodeURIComponent(id)}`}>
                Open “{title}” <ArrowUpRight size={14} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
