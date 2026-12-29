import { fireEvent, screen } from "@testing-library/react";
import type { EventNumbersReading, EventNumbersWritten } from "@omnitwin/types";

// An event's guest numbers for the tests of the pages that show them. How the
// form itself behaves is tested beside it (components/shared/guest-numbers).

const numbers = (expected: number | null) => ({ headcountExpected: expected, headcountGuaranteed: null, headcountSetFor: null });

export function numbersReading(expected: number | null): EventNumbersReading {
  return { numbers: numbers(expected), follows: { deal: null, enquiries: [], phases: [] }, keeps: { phases: [], proposals: [], layouts: [] } };
}

export function numbersWritten(expected: number | null): EventNumbersWritten {
  return { ...numbers(expected), carried: { deal: null, enquiries: [], phases: [] } };
}

/** Gives the event's expected number on the page, as somebody at the desk would. */
export async function giveExpected(count: string): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: "Change the guest numbers" }));
  fireEvent.change(await screen.findByRole("textbox", { name: "Expected" }), { target: { value: count } });
  fireEvent.click(screen.getByRole("button", { name: "Save the numbers" }));
}
