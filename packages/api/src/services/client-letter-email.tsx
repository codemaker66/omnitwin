import { render } from "@react-email/render";
import { PROPOSAL_LETTER_BUTTON, formatDepositMoney, greetedAs } from "@omnitwin/types";
import { paragraphsOf } from "./enquiry-reply-email.js";
import { LetterWithLink, oneLine, type ProposalLetter } from "./proposal-email.js";

// ---------------------------------------------------------------------------
// The letter that tells a client of one thing on their proposal, on the venue's
// letterhead, as the letter a proposal goes in is: what it is, the link, and
// what is said under it. It says nothing that the page behind the link does not.
// ---------------------------------------------------------------------------

export interface ClientLetterFacts {
  readonly venueName: string;
  /** The client's name as the proposal is addressed; null when they gave none. */
  readonly clientName: string | null;
  /** The proposal's title, as the client's page shows it. */
  readonly title: string;
}

export interface DepositLetterFacts extends ClientLetterFacts {
  readonly amountMinor: number;
  readonly currency: string;
  /** The share of the accepted total that was asked for; null for an amount. */
  readonly percentBasisPoints: number | null;
  readonly quoteTotalMinor: number;
  readonly version: number;
  readonly testMode: boolean;
}

interface Written { readonly subject: string; readonly html: string }

function greeting({ clientName }: ClientLetterFacts): readonly string[] {
  const greeted = greetedAs(oneLine(clientName ?? ""));
  return [greeted === null ? "Hello," : `Dear ${greeted},`];
}

/** What is said under every letter that carries a proposal's link. */
const underTheLink = (venue: string): readonly (readonly string[])[] => [
  ["Anybody with this link can read the proposal, so send it on only to people who should see it."],
  [`You can also reply to this email. It reaches ${venue}.`],
];

async function written(facts: ClientLetterFacts, label: string, link: string, letter: ProposalLetter): Promise<Written> {
  return { subject: letter.subject, html: await render(<LetterWithLink venueName={facts.venueName} label={label} link={link} letter={letter} />) };
}

/** The venue asks for a deposit. It names no day to pay by: a request has none. */
export function depositAskedEmail(facts: DepositLetterFacts, link: string): Promise<Written> {
  const [venue, title] = [oneLine(facts.venueName), oneLine(facts.title)];
  const total = formatDepositMoney(facts.quoteTotalMinor, facts.currency);
  const accepted = `accepted in version ${String(facts.version)} of the proposal`;
  return written(facts, "Your deposit", link, {
    subject: `${venue} asks for a deposit: ${title}`,
    opening: [
      greeting(facts),
      [`${venue} asks for a deposit of ${formatDepositMoney(facts.amountMinor, facts.currency)} for ${title}. ${facts.percentBasisPoints === null
        ? `The total ${accepted} is ${total}.` : `That is ${String(facts.percentBasisPoints / 100)}% of the ${total} ${accepted}.`}`],
    ],
    button: "See the deposit",
    closing: [
      ["You can pay it at the end of that page, on Stripe's secure page. You do not need an account. Paying the deposit does not confirm the booking; the venue team does that."],
      ...(facts.testMode ? [["Test mode: this is a rehearsal of the payment. Stripe takes no real money, and a real card is never charged."]] : []),
      ...underTheLink(venue),
    ],
  });
}

export interface AnswerLetterFacts extends ClientLetterFacts {
  /** The answer as the venue wrote it. */
  readonly words: string;
  /** The client has written on their page, so this answers them. */
  readonly clientWrote: boolean;
}

/** The venue has answered the client on their proposal: the answer itself, word for word. */
export function venueAnsweredEmail(facts: AnswerLetterFacts, link: string): Promise<Written> {
  const [venue, title] = [oneLine(facts.venueName), oneLine(facts.title)];
  return written(facts, "Your proposal", link, {
    subject: `${venue} has ${facts.clientWrote ? "answered" : "written to"} you: ${title}`,
    opening: [
      greeting(facts),
      [`${venue} has ${facts.clientWrote ? "answered your message" : "written to you"} about ${title}:`],
      ...paragraphsOf(facts.words),
    ],
    button: PROPOSAL_LETTER_BUTTON,
    closing: [["The conversation is on that page. You do not need an account."], ...underTheLink(venue)],
  });
}
