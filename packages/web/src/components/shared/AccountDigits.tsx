import type { ReactElement } from "react";
import { sortCodeWords } from "@omnitwin/types";
import "./AccountDigits.css";

// ---------------------------------------------------------------------------
// A sort code or an account number as it is read (T-NNN): on one line, taken
// whole by one press where somebody selects it by hand. Whoever hears the page
// hears its digits one after the other, in their groups, and never as a sum.
// ---------------------------------------------------------------------------

/** "1 2, 3 4, 5 6": the digits of a number in groups of so many. */
function spoken(digits: string, groupOf: number): string {
  return (digits.match(new RegExp(`.{1,${String(groupOf)}}`, "gu")) ?? []).map((group) => group.replace(/.(?=.)/gu, "$& ")).join(", ");
}

export function AccountDigits({ of, digits }: { readonly of: "sortCode" | "accountNumber"; readonly digits: string }): ReactElement {
  return (
    <span className="account-digits">
      <span className="account-digits__shown" aria-hidden="true">{of === "sortCode" ? sortCodeWords(digits) : digits}</span>
      <span className="account-digits__spoken vv-sr-only">{spoken(digits, of === "sortCode" ? 2 : 4)}</span>
    </span>
  );
}
