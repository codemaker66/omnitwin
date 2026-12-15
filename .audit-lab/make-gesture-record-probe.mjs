// Measuring only: writes a copy of the planner's action-log contract test that, in its note-places case, writes
// what each gesture sent with a piece's note in it (its label, kind, and every place in its payload and inverse)
// to $LAB_OUT/note-places-by-gesture.json before any assertion runs. Run from packages/web.
import { readFileSync, writeFileSync } from "node:fs";

const source = "src/__tests__/action-log-contract.test.tsx";
const probe = "src/__tests__/zz-lab-note-places-by-gesture.test.tsx";
const text = readFileSync(source, "utf8").split("\r\n").join("\n");
const anchor = "    const run = await recordOneOfEveryKind(\"00000000-0000-4000-8000-0000000000c3\");\n";
const at = text.indexOf(anchor);
if (at < 0 || text.indexOf(anchor, at + 1) >= 0) {
  console.error("the note-places case's first line was not found exactly once");
  process.exit(3);
}
const record = [
  "    {",
  "      const lab = await import(\"node:fs\");",
  "      const rows: { label: unknown; kind: string; payload: NotePath[]; inverse: NotePath[]; actions: number; notes: number }[] = [];",
  "      for (const action of sentActions()) {",
  "        const payload = new Map<string, NotePath>();",
  "        const inverse = new Map<string, NotePath>();",
  "        const notes = notePlacesIn(action.payload, payload) + notePlacesIn(action.inverse, inverse);",
  "        if (notes === 0) continue;",
  "        const label = (action.payload as { label?: unknown } | null)?.label ?? null;",
  "        const row = { label, kind: action.intent, payload: [...payload.values()], inverse: [...inverse.values()], actions: 1, notes };",
  "        const last = rows[rows.length - 1];",
  "        if (last !== undefined && JSON.stringify([last.label, last.kind, last.payload, last.inverse]) === JSON.stringify([row.label, row.kind, row.payload, row.inverse])) {",
  "          last.actions += 1;",
  "          last.notes += notes;",
  "        } else {",
  "          rows.push(row);",
  "        }",
  "      }",
  "      const found = notePlaces(sentActions());",
  "      lab.writeFileSync(`${String(process.env[\"LAB_OUT\"])}/note-places-by-gesture.json`,",
  "        JSON.stringify({ notesExpected: run.notes.expected, notesFound: found.notes, takenWithoutNote: run.notes.takenWithoutNote,",
  "          copiesWithNote: run.notes.copiesWithNote, foldedNoted: run.foldedNoted, kinds: found.kinds, gestures: rows }, null, 1));",
  "    }",
  "",
].join("\n");
writeFileSync(probe, text.slice(0, at + anchor.length) + record + text.slice(at + anchor.length));
console.log(`wrote ${probe}`);
