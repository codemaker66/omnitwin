// The kept offset against the formatter itself: every zone this machine knows, every change of its clocks from 2000 to 2050, and instants drawn at random.
import { venueOffsetMs } from "./venue-clock.ts";
const zones = Intl.supportedValuesOf("timeZone"); const from = Date.UTC(2000, 0, 1), to = Date.UTC(2050, 0, 1); let looked = 0, wrong = 0, changes = 0;
const direct = (f: Intl.DateTimeFormat, ms: number): number => { const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, Number(x.value)])); return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!) - Math.floor(ms / 60_000) * 60_000; };
const part = Number(process.argv[3] ?? 0), of = Number(process.argv[4] ?? 1);
const mine = process.argv[2] === "all" ? zones.filter((_, i) => i % of === part) : ["Europe/London", "America/St_Johns", "Africa/Casablanca", "Africa/Cairo", "Australia/Lord_Howe", "Asia/Tehran", "Pacific/Apia", "America/New_York"];
for (const zone of mine) {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const look = (ms: number): void => { looked += 1; if (direct(f, ms) !== venueOffsetMs(ms, zone)) { wrong += 1; if (wrong < 10) console.log("WRONG", zone, new Date(ms).toISOString(), direct(f, ms), venueOffsetMs(ms, zone)); } };
  // Every day's start; between two days that differ, the very minute of the change and its neighbours.
  let before = direct(f, from);
  for (let day = from; day < to; day += 86_400_000) {
    const next = direct(f, day + 86_400_000); if (direct(f, day) !== venueOffsetMs(day, zone)) { wrong += 1; console.log("WRONG", zone, new Date(day).toISOString()); } looked += 1;
    if (next !== before) { changes += 1; let a = day, b = day + 86_400_000; while (b - a > 1000) { const m = Math.floor((a + b) / 2); if (direct(f, m) === before) a = m; else b = m; } for (const ms of [a - 60_000, a, b, b + 1, b + 60_000, b - 3_600_000, b + 3_600_000]) look(ms); }
    before = next;
  }
  for (let i = 0; i < 300; i += 1) look(from + Math.floor(Math.random() * (to - from)));
}
console.log(JSON.stringify({ zones: mine.length, changes, looked, wrong }));
