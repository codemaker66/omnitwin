// The setup sheet, the day's cover and a busy day's cover as PDFs, in each state of how many a room is set for (T-1091).
// Every name is made up (the suites' own fixtures). Not part of the product.
//   cd <tree>/packages/api && node node_modules/tsx/dist/cli.mjs <this file> <tree>/packages/api <folder for the PDFs>
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [api, out] = process.argv.slice(2);
if (api === undefined || out === undefined) throw new Error("make-pdfs.mts <packages/api> <folder>");
const from = async (path: string): Promise<any> => import(pathToFileURL(resolve(api, "src", path)).href);
const days = await from("__tests__/fixtures/hallkeeper-day-fixtures.ts");
const sheets = await from("__tests__/fixtures/hallkeeper-sheet-fixtures.ts");
const { generateDayPdf } = await from("services/hallkeeper-day-pdf.ts");
const { generateSheetPdfV2 } = await from("services/hallkeeper-pdf-v2.ts");
mkdirSync(out, { recursive: true });

const STATES = [
  ["1-set-for", { setFor: 130, expected: 126 }, 130],
  ["2-only-expected", { setFor: null, expected: 126 }, 126],
  ["3-only-the-layouts", { setFor: null, expected: null }, 120],
  ["4-nobodys", { setFor: null, expected: null }, 0],
  ["5-approved-with-another", { setFor: 130, expected: 126 }, 120],
  ["6-four-figures", { setFor: 1250, expected: 1200 }, 1100],
] as const;

for (const [name, numbers, drawn] of STATES) {
  const wedding = days.copyOf(sheets.weddingSheet(), 80);
  wedding.config = { ...wedding.config, guestCount: drawn };
  writeFileSync(join(out, `sheet-${name}.pdf`), await generateSheetPdfV2({ ...wedding, eventNumbers: numbers }));
  const use = days.useOf({
    booking: 80, event: 80, numbers, room: days.room("grand-hall"), title: days.STUDY_WEDDING_TITLE, startsAt: days.bst(14, 30), endsAt: days.bst(0, 30, 1), printed: [wedding],
  });
  writeFileSync(join(out, `cover-${name}.pdf`), await generateDayPdf(days.dayOf(days.STUDY_DATE, days.STUDY_PRINTED_AT, [days.studyBoardUse(), use])));
}
// A busy day, its rows: four figures, one only expected, one only the layout's, one nobody's, the rest their own.
const crowded = days.crowdedDay();
const four = [{ setFor: 1250, expected: 1200 }, { setFor: null, expected: 1250 }, { setFor: null, expected: null }];
const seen = new Map<string, number>();
const uses = crowded.uses.map((use: any) => {
  if (use.numbers === null) return use;
  const at = seen.get(use.booking.eventId ?? use.booking.bookingId) ?? seen.size;
  seen.set(use.booking.eventId ?? use.booking.bookingId, at);
  return { ...use, numbers: four[at] ?? use.numbers };
});
writeFileSync(join(out, "busy-day.pdf"), await generateDayPdf({ ...crowded, uses }));
// Printed in another year than the day it is for.
const early = days.studyDay();
writeFileSync(join(out, "another-year.pdf"), await generateDayPdf(days.dayOf(days.STUDY_DATE, "2025-12-30T09:00:00.000Z", early.uses)));
console.log("made");
