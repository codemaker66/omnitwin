import type { ReactElement } from "react";
import type { ClientPayTo } from "@omnitwin/types";
import { AccountDigits } from "../../shared/AccountDigits.js";

/** The whole of an account in one line, sort code first (T-NNN). */
export function Account({ of }: { readonly of: ClientPayTo }): ReactElement {
  return <><AccountDigits of="sortCode" digits={of.sortCode} />, <AccountDigits of="accountNumber" digits={of.accountNumber} />, {of.accountName}</>;
}
