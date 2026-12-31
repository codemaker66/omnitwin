import {
  isCalendarDate, isClockTime, normaliseEmail, normalisePhone, normaliseReferrerHost, normaliseUtmValue, normaliseWords, parseLiveServerFrame, readEventInstructions, readNoteCursor,
  readPlanLoadResponse, slugifyLayoutName,
} from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { parseMinutes } from "../../components/dashboard/changeovers/changeover-format.js";
import { poundsTyped } from "../../components/dashboard/pricing/competitor-watch-format.js";
import { parsePercentToBasisPoints } from "../../components/dashboard/proposals/deposit-format.js";
import { parseWhenEntry } from "../../components/editor/cockpit/when-ribbon-entry.js";
import { toCsv } from "../../lib/guest-list/export.js";
import { emptyGuestList, firstChars, GUEST_NAME_MAX, GuestListSchema, oneLine, PARTY_MAX, SEATS_DEFAULT, type GuestList } from "../../lib/guest-list/model.js";
import { parsePaste, takeNames } from "../../lib/guest-list/parse-paste.js";
import { parseGdtfDescription } from "../../lib/gdtf.js";
import { formatMinorAsCurrency, parsePoundsToMinor } from "../../lib/money-input.js";
import { parseMvrScene } from "../../lib/mvr.js";
import { parsePlannerFeatureList } from "../../lib/planner-features.js";
import { parseRuntimeSplatUrl } from "../../lib/runtime-visual-asset.js";
import { parseSplatOverrides } from "../../lib/splat-runtime-profile.js";
import { msToWallInput, readWallInput } from "../../pages/diary/lib/board-time.js";
import { parseGoToDate, saidWeekday } from "../../pages/diary/lib/go-to-date.js";
import { parseLiveMessage } from "../../pages/diary/lib/live-protocol.js";
import { parsePlannerMarkup } from "../../stores/markup-store.js";
import { decodeTwinLook, encodeTwinLook } from "../../twin/twin-look.js";
import { anyText, dice, EXTREME_TEXTS, seedFrom, type Dice } from "./seeded.js";

// ---------------------------------------------------------------------------
// What people type, paste, upload and arrive with, read by the functions that
// read it: none may throw on any text at all, and where a round trip is
// promised the text comes back as it went.
//
//   pnpm --filter @omnitwin/web exec vitest run --config vitest.fuzz.config.ts
//   (FUZZ_SEED=7 repeats a run, FUZZ_TEXTS=20000 makes it longer)
//
// A failure prints the seed and the text. It is not part of `test`: its name
// does not end in .test.ts.
// ---------------------------------------------------------------------------

const SEED = Number(process.env["FUZZ_SEED"] ?? Date.now() % 1_000_000);
const COUNT = Number(process.env["FUZZ_TEXTS"] ?? 4_000);
const TODAY = "2026-12-24";

/** Texts of the kind this reader gets: the extreme ones, random ones, and real ones with a piece changed. */
function* textsFor(name: string, real: readonly string[]): Generator<string> {
  const roll = dice(SEED ^ seedFrom(name));
  yield* EXTREME_TEXTS;
  yield* real;
  for (let count = 0; count < COUNT; count += 1) yield real.length === 0 || roll.chance(0.4) ? anyText(roll) : bent(roll, real[roll.between(0, real.length - 1)] ?? "");
}

/** A real text with a few places cut, doubled, swapped or written over. */
function bent(roll: Dice, text: string): string {
  let changed = text;
  for (let times = roll.between(1, 4); times > 0; times -= 1) {
    const at = roll.between(0, changed.length);
    const to = Math.min(changed.length, at + roll.between(0, 6));
    changed = roll.pick([
      changed.slice(0, at) + changed.slice(to), changed.slice(0, to) + changed.slice(at), changed.slice(0, at) + anyText(roll, 5) + changed.slice(to),
      changed.slice(0, at) + roll.pick(EXTREME_TEXTS).slice(0, 40) + changed.slice(at),
    ]);
  }
  return changed;
}

const shown = (text: string): string => `seed ${String(SEED)}, text ${JSON.stringify(text.length > 300 ? `${text.slice(0, 300)}… (${String(text.length)})` : text)}`;

const LIVE_FRAME = JSON.stringify({ type: "live-op", configId: "00000000-0000-4000-8000-000000000001", ops: [{ kind: "move", id: "a", x: 1, z: 2 }], seq: 3 });
const MARKUP = JSON.stringify({ version: 1, strokes: [{ id: "markup-1", color: "gold", width: 0.034, points: [[0, 0, 0], [1, 0, 1]] }] });
const GDTF = "<GDTF DataVersion=\"1.2\"><FixtureType Name=\"Spot\" Manufacturer=\"Acme\"><PhysicalDescriptions><Properties><Weight Value=\"21.5\"/></Properties></PhysicalDescriptions><DMXModes><DMXMode Name=\"16 bit\"><DMXChannels><DMXChannel Offset=\"1,2\"/></DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>";
const MVR = "<GeneralSceneDescription><Scene><Layers><Layer><ChildList><Fixture name=\"A\" uuid=\"1\"><Matrix>{1,0,0}{0,1,0}{0,0,1}{10,20,30}</Matrix><GDTFSpec>a.gdtf</GDTFSpec><Addresses><Address break=\"0\">513</Address></Addresses></Fixture></ChildList></Layer></Layers></Scene></GeneralSceneDescription>";

/** Every reader, the real texts it is given and what it does with one. */
const READERS: readonly { readonly name: string; readonly real: readonly string[]; readonly read: (text: string) => unknown }[] = [
  { name: "pounds", real: ["12", "12.5", "£12.50", "1234567.89"], read: parsePoundsToMinor },
  { name: "a competitor's price", real: ["11,000", "£130.50", "1,234,567"], read: poundsTyped },
  { name: "a percentage", real: ["25", "12.5", "33.33%"], read: parsePercentToBasisPoints },
  { name: "minutes", real: ["45", "1440"], read: parseMinutes },
  { name: "go to date", real: ["5 Jun 27", "the 5th of June", "05/06/2027", "Sat 5 Jun", "tomorrow", "2027-02-28", "29 feb"], read: (text) => [parseGoToDate(text, TODAY), saidWeekday(text)] },
  { name: "a date and time field", real: ["2026-10-25T01:30", "2026-03-29T01:30", "2026-06-01T10:00", "0202-06-05T10:00"], read: readWallInput },
  { name: "the time ribbon", real: ["12-4pm", "7 for 7:30", "half 7 till late", "from noon to midnight", "1930 - 01:00", "quarter to 8 onwards"], read: (text) => parseWhenEntry(text, { date: "2026-10-24", timeZone: "Europe/London", current: null, defaultDurationMs: 4 * 3_600_000 }) },
  { name: "the time ribbon with a window", real: ["12-4pm", "7", "at 23.30"], read: (text) => parseWhenEntry(text, { date: "2026-03-28", timeZone: "Europe/London", current: { startMs: Date.UTC(2026, 2, 28, 12), endMs: Date.UTC(2026, 2, 28, 18) }, defaultDurationMs: 3_600_000 }) },
  { name: "a pasted guest list", real: ["Name,Party\r\nAilsa Fraser,\"Fraser, family\"\r\nJo Hall,", "Ailsa Fraser\tHead table\nJo\t", "Fraser, Ailsa\nHall, Jo", "\"Granny\" Fraser\n\"Two\nlines\"", "\ufeff\"Name\",\"Party\",\"Table\",\"Seat\"\r\n\"'=1+1\",\"\",\"1\",\"2\"\r\n"], read: (text) => {
    for (const opts of [undefined, { header: true }, { header: false, commasDivide: true }, { commasDivide: false }]) {
      const parsed = parsePaste(text, opts);
      const taken = takeNames(parsed, { nameColumn: parsed.nameColumn, secondNameColumn: parsed.secondNameColumn, secondFirst: false, partyColumn: parsed.partyColumn }, 600);
      for (const guest of taken.guests) if (guest.name === "" || Array.from(guest.name).length > GUEST_NAME_MAX || Array.from(guest.party).length > PARTY_MAX) throw new Error("A guest the list would refuse was taken");
    }
  } },
  { name: "a lighting fixture file", real: [GDTF], read: parseGdtfDescription },
  { name: "a lighting scene file", real: [MVR], read: parseMvrScene },
  { name: "kept drawings", real: [MARKUP], read: parsePlannerMarkup },
  { name: "a look in the tour's address", real: ["scan_045,12.3,-4.5,68.5"], read: decodeTwinLook },
  { name: "a capture's address", real: ["https://example.test/a/room.sog?x=1", "/splats/a.ply"], read: (text) => { parseRuntimeSplatUrl(text); parseSplatOverrides(text); parsePlannerFeatureList(text); } },
  { name: "a message on the live channel", real: [LIVE_FRAME, "{\"type\":\"pong\"}"], read: (text) => { parseLiveMessage(text); parseLiveServerFrame(text); } },
  { name: "a plan or a brief from the server", real: [JSON.stringify({ data: { id: "x", objects: [{ id: 1 }] } }), "{\"arrivals\":[]}"], read: (text) => {
    let value: unknown = text;
    try { value = JSON.parse(text); } catch { /* the text itself, then */ }
    // The load's reader says what is wrong by throwing, as its callers expect.
    try { readPlanLoadResponse(value); } catch (error) { if (!(error instanceof ZodError)) throw error; }
    readEventInstructions(value);
  } },
  { name: "contact details and campaign words", real: ["Jo.Hall@Example.test", "+44 (0)141 552 2418", "https://www.example.test/a?b", "spring_sale", "18:30", "2028-02-29", "2026-12-24T10:00:00.000Z|00000000-0000-4000-8000-000000000001", "Ailsa & Jo: the big day!"], read: (text) => {
    normaliseEmail(text); normalisePhone(text); normaliseReferrerHost(text); normaliseUtmValue(text); normaliseWords(text); isClockTime(text); isCalendarDate(text); readNoteCursor(text); slugifyLayoutName(text);
  } },
];

describe(`any text at all (seed ${String(SEED)}, ${String(COUNT)} texts each)`, () => {
  it.each(READERS)("reads $name without throwing", ({ name, real, read }) => {
    for (const text of textsFor(name, real)) {
      const began = performance.now();
      try { read(text); } catch (error) { throw new Error(`${shown(text)}: ${error instanceof Error ? error.message : String(error)}`, { cause: error }); }
      // Far beyond a slow machine's hiccup: a pattern that takes this long on a short text grows without end.
      if (performance.now() - began > 3_000) throw new Error(`${shown(text)}: took ${String(Math.round(performance.now() - began))} ms`);
    }
  }, 120_000);
});

/** A name as the page keeps it: on one line, nothing unseen in it, within the limit; and composed (NFC), as a paste makes every name. */
const asKept = (text: string, max: number): string =>
  firstChars(oneLine(oneLine(text.replace(/\p{Cs}/gu, "")).replace(/\p{Cc}/gu, "")).normalize("NFC"), max).trim();

describe("round trips", () => {
  const roll = dice(SEED);

  it("money shown and typed again is the same money", () => {
    for (let count = 0; count < COUNT; count += 1) {
      const pence = roll.between(1, 999_999_999);
      const words = formatMinorAsCurrency(pence);
      expect(poundsTyped(words), shown(words)).toBe(pence);
      expect(parsePoundsToMinor(words.replaceAll(",", "")), shown(words)).toBe(pence);
    }
  });

  it("an instant written in a date and time field is read back as itself, but for the hour the clocks repeat", () => {
    for (let count = 0; count < COUNT; count += 1) {
      const ms = roll.between(Date.UTC(1990, 0, 1) / 60_000, Date.UTC(2090, 0, 1) / 60_000) * 60_000;
      const written = msToWallInput(ms);
      const back = readWallInput(written);
      expect(back.kind, shown(written)).toBe("instant");
      if (back.kind === "instant") expect([0, 3_600_000], shown(written)).toContain(Math.abs(back.ms - ms));
    }
  });

  it("a camera's look put in the address is the look that comes back", () => {
    for (let count = 0; count < COUNT; count += 1) {
      const look = { nodeId: `scan_${String(roll.between(0, 999))}`, yawDeg: roll.between(-3600, 3600) / 10, pitchDeg: roll.between(-850, 850) / 10, fovDeg: roll.between(60, 190) / 2 };
      expect(decodeTwinLook(encodeTwinLook(look)), shown(encodeTwinLook(look))).toEqual(look);
    }
  });

  it("a guest list downloaded and pasted back is the same guests, parties, tables and seats", () => {
    for (let count = 0; count < Math.ceil(COUNT / 20); count += 1) {
      const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
      const guests = Array.from({ length: roll.between(1, 12) }, (_, at) => {
        const written = roll.chance(0.3) ? roll.pick(EXTREME_TEXTS) : anyText(roll);
        const name = asKept(written, GUEST_NAME_MAX);
        const party = asKept(anyText(roll), PARTY_MAX);
        return { id: id(at + 1), name: name === "" ? "Jo" : name, party, tableId: roll.chance(0.5) && at < SEATS_DEFAULT ? id(900) : null, seat: null as number | null };
      }).map((guest, at) => (guest.tableId === null ? guest : { ...guest, seat: at + 1 }));
      const list: GuestList = GuestListSchema.parse({ ...emptyGuestList(id(1), "2026-12-24T10:00:00.000Z"), guests, tables: [{ id: id(900), number: 7, name: "", seats: 24 }] });
      const csv = toCsv(list);
      const parsed = parsePaste(csv);
      const taken = takeNames(parsed, { nameColumn: parsed.nameColumn, secondNameColumn: parsed.secondNameColumn, secondFirst: false, partyColumn: parsed.partyColumn }, 600);
      expect(taken.guests, shown(csv)).toEqual(guests.map((guest) => ({ name: guest.name, party: guest.party, ...(guest.seat === null ? {} : { table: 7, seat: guest.seat }) })));
    }
  });
});
