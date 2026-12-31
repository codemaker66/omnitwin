import type { ReactElement } from "react";
import { render } from "@react-email/render";
import { supplierPassLetter, type SupplierPassLetterFacts } from "@omnitwin/types";
import { LetterWithLink } from "./proposal-email.js";

// ---------------------------------------------------------------------------
// The letter a supplier's pass goes to them in, on the venue's letterhead. Its
// words are supplierPassLetter's, which the desk shows before the press.
// ---------------------------------------------------------------------------

export interface SupplierPassEmailData extends SupplierPassLetterFacts {
  /** The address of the letter's own link, in full. */
  readonly link: string;
}

export function SupplierPassEmail({ link, ...facts }: SupplierPassEmailData): ReactElement {
  return <LetterWithLink venueName={facts.venueName ?? ""} label="Your brief" link={link} letter={supplierPassLetter(facts)} />;
}

export async function supplierPassEmail(data: SupplierPassEmailData): Promise<{ readonly subject: string; readonly html: string }> {
  return { subject: supplierPassLetter(data).subject, html: await render(<SupplierPassEmail {...data} />) };
}
