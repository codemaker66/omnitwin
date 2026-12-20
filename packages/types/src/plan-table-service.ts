import { z } from "zod";

// ---------------------------------------------------------------------------
// What a dining table is laid with, as one word (T-925)
//
// A piece's `tableSetting` is null, "dinner", or "service-0" to "service-63".
// A service names its parts by a number: the sum of the parts' values below.
// The values never change, because stored plans hold them. "dinner" is the
// older planner's one full setting; its flowers are said by the table's
// centrepiece, so it is kept as its own word and never rewritten as a number.
// ---------------------------------------------------------------------------

/** The parts of a table service, each with its value in a service's number. */
export const TABLE_SERVICE_PARTS = {
  plates: 1,
  cutlery: 2,
  glasses: 4,
  napkins: 8,
  flowers: 16,
  candles: 32,
} as const;
export type TableServicePart = keyof typeof TABLE_SERVICE_PARTS;

/** How many services the six parts can make, the empty one included. */
const TABLE_SERVICE_COUNT = 64;

export type TableSettingToken = "dinner" | `service-${number}`;

/** Every word a `tableSetting` may hold: "dinner", then "service-0" to "service-63". */
export const TABLE_SETTING_TOKENS: readonly TableSettingToken[] = Object.freeze([
  "dinner" as const,
  ...Array.from({ length: TABLE_SERVICE_COUNT }, (_, service) => `service-${String(service)}` as TableSettingToken),
]);

const TOKENS: ReadonlySet<unknown> = new Set<unknown>(TABLE_SETTING_TOKENS);

export function isTableSettingToken(value: unknown): value is TableSettingToken {
  return TOKENS.has(value);
}

export const TableSettingTokenSchema = z.custom<TableSettingToken>(isTableSettingToken, "Not a table setting");
