import { PAYMENT_METHODS, type PaymentMethod } from "@omnitwin/types";

// How money the venue took itself was paid, in the words every page uses.

const METHOD_WORDS: Readonly<Record<PaymentMethod, string>> = {
  bank_transfer: "by bank transfer",
  card: "by card",
  cash: "in cash",
  cheque: "by cheque",
};

/** "by bank transfer", "in cash"; null for a way this page does not know yet. */
export function paymentMethodWords(method: string | undefined): string | null {
  const known = PAYMENT_METHODS.find((candidate) => candidate === method);
  return known === undefined ? null : METHOD_WORDS[known];
}

/** Every record a venue wrote down, the newest money first: its own money, and what it gave back itself of a payment by card, which its sums leave out. */
export function allRecords<T extends { readonly paidOn: string }>({ payments, cardReturns = [] }: { readonly payments: readonly T[]; readonly cardReturns?: readonly T[] }): readonly T[] {
  return cardReturns.length === 0 ? payments : [...payments, ...cardReturns].sort((a, b) => b.paidOn.localeCompare(a.paidOn));
}
