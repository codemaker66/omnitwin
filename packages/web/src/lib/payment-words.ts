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
