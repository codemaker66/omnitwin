import { type ReactElement, type ReactNode } from "react";
import type { InvoiceLess, WorkedOut } from "@omnitwin/types";
import { aboutWords, amountLines, lessWords, longDay, pounds, priceOfOne, rowWords, taxPointLines } from "./invoice-format.js";
import "./InvoicePaper.css";

// ---------------------------------------------------------------------------
// The paper of an invoice that is worked out and not issued (T-NNN), on the
// screen and in print. It says so above itself, and again at the head of every
// printed page; it has no number, no place for one and no day of issue.
//
// It is one table. On a narrow page each row becomes a block, its figures with
// their names beside them. In print its head stands on every page, and the last
// row stays with the sums and all that follows them.
// ---------------------------------------------------------------------------

type Sums = Omit<InvoiceLess, "label" | "issuedOn">;

/** One figure, with the name of its column beside it where the columns are not there to be read. */
function Figure({ name, children }: { readonly name: string; readonly children: ReactNode }): ReactElement {
  return <td className="inv-paper__figure"><span className="inv-paper__name">{name} </span>{children}</td>;
}

const minus = (minor: number): string => `−${pounds(minor)}`;

export function InvoicePaper({ worked: { paper, leftMinor, bookingVatMinor }, beneath }: {
  readonly worked: Pick<WorkedOut, "paper" | "leftMinor" | "bookingVatMinor">;
  /** What stands in place of the bank details where there are none: on the page alone, never in print. */
  readonly beneath?: ReactNode;
}): ReactElement {
  const { test, from, to, about, rows, less, received, totalMinor, payTo, dueOn } = paper;
  const taxed = from.vatNumber !== null, listed = rows.some(({ quantity }) => quantity !== null);
  const notIssued = test ? "Test, not an invoice" : "Not issued";
  const columns = [...(listed ? ["Qty", taxed ? "Each, before VAT" : "Each"] : []), ...(taxed ? ["Before VAT", "VAT", "With VAT"] : ["Amount"])];
  const sums = ({ rate, netMinor, vatMinor, grossMinor }: Sums, money: (minor: number) => string): ReactElement => (
    <>
      {taxed && <Figure name="Before VAT">{money(netMinor)}</Figure>}
      {taxed && <Figure name="VAT">{rate !== null && rate.basisPoints > 0 ? money(vatMinor) : "none"}</Figure>}
      <Figure name={taxed ? "With VAT" : "Amount"}>{money(grossMinor)}</Figure>
    </>
  );
  const lines: readonly ReactElement[] = [
    ...rows.map((row, index) => (
      <tr key={`row ${String(index)}`}>
        <th scope="row">{rowWords(row)}</th>
        {listed && <Figure name="Quantity">{row.quantity}</Figure>}
        {listed && <Figure name={taxed ? "Each, before VAT" : "Each"}>{row.each === null ? null : priceOfOne(row.each)}</Figure>}
        {sums(row, pounds)}
      </tr>
    )),
    ...less.map((one, index) => (
      <tr key={`less ${String(index)}`}>
        <th scope="row">{lessWords(one)}</th>
        {listed && <td className="inv-paper__none" colSpan={2} />}
        {sums(one, minus)}
      </tr>
    )),
  ];
  return (
    <article className="inv-paper" data-testid="invoice-paper">
      <p className="inv-paper__banner">{test
        ? <><strong>Test, not an invoice.</strong> This is a test venue: nothing here is to be paid.</>
        : <><strong>Not issued.</strong> Nothing has been sent, and no number is taken.</>}</p>
      <h5>{test ? "Test, not an invoice" : "Invoice"}</h5>
      <div className="inv-paper__from">
        <p className="inv-paper__who">{from.name}</p>
        <p className="inv-paper__address">{from.address}</p>
        {(from.companyNumber !== null || from.vatNumber !== null) && (
          <p>{[from.companyNumber === null ? null : `Company number ${from.companyNumber}`, from.vatNumber === null ? null : `VAT number ${from.vatNumber}`].filter((one) => one !== null).join(" · ")}</p>
        )}
        {from.contact !== null && <p>Questions about this invoice: {from.contact}</p>}
      </div>
      <div className="inv-paper__to">
        <p>To <span className="inv-paper__who">{to.name}</span></p>
        <p className="inv-paper__address">{to.address}</p>
        {to.reference !== null && <p>Your reference: {to.reference}</p>}
      </div>
      <div className="inv-paper__about">
        <p>For: {about.title}{about.eventDay !== null && `, ${longDay(about.eventDay)}`}</p>
        <p>{aboutWords(paper)}</p>
      </div>
      <table>
        <thead>
          <tr className="inv-paper__again"><th colSpan={columns.length + 1}>{notIssued}</th></tr>
          <tr><th scope="col">What it is for</th>{columns.map((name) => <th key={name} scope="col" className="inv-paper__figure">{name}</th>)}</tr>
        </thead>
        {lines.length > 1 && <tbody>{lines.slice(0, -1)}</tbody>}
        <tbody className="inv-paper__last">
          {lines.at(-1)}
          <tr>
            <td className="inv-paper__sums" colSpan={columns.length + 1}>
              {amountLines(paper).map((line) => <p key={line}>{line}</p>)}
              {bookingVatMinor !== null && <p>The VAT is what is left of the {pounds(bookingVatMinor)} agreed for the whole booking.</p>}
              <p className="inv-paper__total">{received.length === 0 ? `To pay ${pounds(totalMinor)}, by ${longDay(dueOn)}` : `Comes to ${pounds(totalMinor)}`}</p>
              {received.map(({ on, how, amountMinor }) => <p key={`${on} ${how}`}>Received {longDay(on)} {how}: {pounds(amountMinor)}</p>)}
              {received.length > 0 && (
                <p className="inv-paper__total">{leftMinor === 0 ? "Nothing is left to pay." : `Left to pay ${pounds(leftMinor)}, by ${longDay(dueOn)}`}</p>
              )}
              {taxPointLines(paper).map((line) => <p key={line}>{line}</p>)}
              {leftMinor > 0 && payTo !== null && (
                <p className="inv-paper__bank">Pay by bank transfer to {payTo.accountName} · sort code {payTo.sortCode} · account number {payTo.accountNumber}</p>
              )}
              {leftMinor > 0 && payTo === null && !test && beneath}
              {!test && <Foot later={about.payments.some(({ number }) => number > 1)} />}
            </td>
          </tr>
        </tbody>
      </table>
    </article>
  );
}

function Foot({ later }: { readonly later: boolean }): ReactElement {
  return (
    <p className="inv-paper__foot">
      <span className="inv-paper__onscreen">To use it in your own accounts, copy or print it. </span>
      It is not an invoice until your accounts give it a number.
      {later && " It takes the earlier payments as invoiced the way they were agreed."}
    </p>
  );
}

