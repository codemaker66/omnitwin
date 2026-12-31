import type { ReactElement } from "react";
import type { PublicProposal } from "../../api/proposals.js";

type Booked = PublicProposal["booked"][number];

/** "the Grand Hall, Saturday 18 September 2027, 12 noon to midnight" */
const roomWords = ({ room, day, hours }: Booked): string => `${room}, ${day}, ${hours}`;

const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

/**
 * Above the proposal, and no part of it: what the Diary has confirmed for its
 * client, in the words of the letter that tells them. It is never printed with
 * the document, which stays as it was sent.
 */
export function BookedBand({ booked }: { readonly booked: PublicProposal["booked"] }): ReactElement | null {
  const [first, ...others] = booked;
  if (first === undefined) return null;
  return (
    <section className="pd-band pd-booked" aria-label="Your booking" data-testid="client-booked">
      {others.length === 0 ? <p><strong>You are booked:</strong> {roomWords(first)}.</p> : (
        <>
          <p><strong>You are booked:</strong></p>
          <ul>{booked.map((room, index) => <li key={index}>{sentence(roomWords(room))}.</li>)}</ul>
        </>
      )}
    </section>
  );
}
