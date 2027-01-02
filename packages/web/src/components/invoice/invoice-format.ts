import { formatDepositMoney, type InvoiceContent, type InvoiceLess, type InvoiceRate, type InvoiceRow } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// The words and the figures of an invoice's paper (T-NNN). Every figure is a
// field of the answer: nothing is added up or taken off here.
// ---------------------------------------------------------------------------

export const pounds = (minor: number): string => formatDepositMoney(minor, "GBP");

/** The price of one: with four decimals where pence are not enough ("£15.4167"). */
export function priceOfOne(each: string): string {
  const decimals = each.length - each.indexOf(".") - 1;
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(Number(each));
}

const LONG_DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/** "3 March 2027", of a day in the calendar. */
export const longDay = (day: string): string => LONG_DAY.format(new Date(`${day}T12:00:00.000Z`));

const percent = ({ basisPoints }: InvoiceRate): string => `${String(basisPoints / 100)}%`;

/** "20%", "exempt from VAT": how a row stands with VAT, in a sentence. */
export function rateWords(rate: InvoiceRate): string {
  if (rate.treatment === "exempt") return "exempt from VAT";
  return rate.treatment === "outside" ? "outside VAT" : percent(rate);
}
/** The same in a column of rates. */
const rateAlone = (rate: InvoiceRate): string => ({ exempt: "Exempt", outside: "Outside VAT" } as Partial<Record<InvoiceRate["treatment"], string>>)[rate.treatment] ?? percent(rate);

/** What a row says, and how it stands with VAT. */
export const rowWords = ({ words, rate }: Pick<InvoiceRow, "words" | "rate">): string => (rate === null ? words : `${words} · ${rateWords(rate)}`);
/** What an earlier invoice took of the booking. */
export const lessWords = ({ label, rate }: Pick<InvoiceLess, "label" | "rate">): string => rowWords({ words: `Less ${label ?? "what was credited"}`, rate });

/** What the amounts come to at each rate. Nothing at a venue that is not registered, whose paper has no word of VAT. */
export function amountLines({ amounts }: Pick<InvoiceContent, "amounts">): readonly string[] {
  return amounts.flatMap(({ rate, netMinor, vatMinor }) => {
    if (rate === null) return [];
    if (rate.basisPoints > 0 && amounts.length === 1) return [`Before VAT ${pounds(netMinor)} · VAT at ${percent(rate)} ${pounds(vatMinor)}`];
    if (rate.basisPoints > 0) return [`At ${percent(rate)}: ${pounds(netMinor)} and ${pounds(vatMinor)} VAT`];
    const words = rate.treatment === "zero" ? "At 0%" : rateWords(rate);
    return [`${words.charAt(0).toUpperCase()}${words.slice(1)}: ${pounds(netMinor)}`];
  });
}

/** The days of tax that are not the day it is issued on. */
export function taxPointLines({ taxPoints, totalMinor }: Pick<InvoiceContent, "taxPoints" | "totalMinor">): readonly string[] {
  const [first] = taxPoints;
  if (first === undefined) return [];
  if (first.amountMinor === totalMinor) return [`Tax point: ${longDay(first.on)}`];
  return taxPoints.map(({ on, amountMinor, vatMinor }) => `Tax point of ${pounds(amountMinor)}, with ${pounds(vatMinor)} VAT in it: ${longDay(on)}`);
}

/** What it is about: "Deposit, of £12,889.80 agreed in version 2". */
export function aboutWords({ about: { part, agreedTotalMinor, version } }: Pick<InvoiceContent, "about">): string {
  const agreed = `${pounds(agreedTotalMinor)} agreed in version ${String(version)}`;
  return part === null ? `The ${agreed}` : `${part}, of ${agreed}`;
}

// What is copied. ------------------------------------------------------------

/** "-112.50": as a spreadsheet and a field of an accounts program take a figure. */
const plain = (minor: number): string => `${minor < 0 ? "-" : ""}${(Math.abs(minor) / 100).toFixed(2)}`;
/** What a spreadsheet would take for a formula. */
const FORMULA_START = /^'*[=+\-@]/u;
const cell = (words: string): string => {
  const line = words.replace(/\s+/gu, " ").trim();
  return FORMULA_START.test(line) ? `'${line}` : line;
};

/**
 * The lines, one for each row of the paper, with a tab between the figures:
 * the words, how many and the price of one where the paper lists them, before
 * VAT, the rate, the VAT, with VAT. Without a pound sign or a comma in a figure.
 * Where there is no word of VAT, the words and the amount. A test says so first.
 */
export function linesToCopy({ test, rows, less }: Pick<InvoiceContent, "test" | "rows" | "less">): string {
  const listed = rows.some(({ quantity }) => quantity !== null);
  const line = (words: string, { rate, netMinor, vatMinor, grossMinor }: Omit<InvoiceLess, "label" | "issuedOn">, sign: 1 | -1, of: Partial<Pick<InvoiceRow, "quantity" | "each">> = {}): string => [
    cell(words), ...(listed ? [String(of.quantity ?? ""), of.each ?? ""] : []),
    ...(rate === null ? [] : [plain(sign * netMinor), rateAlone(rate), plain(sign * vatMinor)]), plain(sign * grossMinor),
  ].join("\t");
  return [
    ...(test ? ["Test, not an invoice"] : []),
    ...rows.map((row) => line(row.words, row, 1, row)), ...less.map((one) => line(lessWords({ label: one.label, rate: null }), one, -1)),
  ].join("\n");
}

export const addressToCopy = ({ to }: Pick<InvoiceContent, "to">): string => `${to.name}\n${to.address}`;
