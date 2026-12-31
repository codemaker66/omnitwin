import { NumbersSeenSchema, type NumbersSeen } from "@omnitwin/types";

/** Who knows an event's guest numbers, for a story that is about something else: a venue that has named no department, and a floor that was asked nothing. */
export function nobodyNamed(expected: number, over: Partial<NumbersSeen> = {}): NumbersSeen {
  return NumbersSeenSchema.parse({
    numbers: { headcountExpected: expected, headcountGuaranteed: null, headcountSetFor: null },
    floor: { state: "not_asked" }, departments: [], over: false, mayName: false, ...over,
  });
}
