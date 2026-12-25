# Lab only: the race helper also says whose statement each one is, and the suite plays a case many times and counts how it ends.
import sys
def edit(path, pairs):
    raw = open(path, 'rb').read().decode('utf8'); crlf = '\r\n' in raw; text = raw.replace('\r\n', '\n')
    for old, new in pairs:
        if text.count(old) != 1: print(f'LAB NOT PLACED in {path}: {old[:70]!r} stands {text.count(old)} times'); sys.exit(1)
        text = text.replace(old, new)
    open(path, 'wb').write((text.replace('\n', '\r\n') if crlf else text).encode('utf8'))
edit('src/__tests__/helpers/plan-race.ts', [
  ('import { Pool, type PoolClient } from "pg";\n', 'import { AsyncLocalStorage } from "node:async_hooks";\nimport { Pool, type PoolClient } from "pg";\nconst whose = new AsyncLocalStorage<object>();\nlet writer: object = {};\nexport const strays: { text: string; stopped: boolean }[] = [];\nexport const held = { text: "" };\n'),
  ('      statements.push(text);\n      const now = what;\n', '      statements.push(text);\n      const now = what;\n      if (now !== null && whose.getStore() !== writer) strays.push({ text: text.replace(/\\s+/gu, " ").slice(0, 60), stopped: typeof now.at === "number" ? statements.length === now.at : now.at(text) });\n'),
  ('  stopped.follow({ at, before: () => {\n', '  writer = {};\n  const mine = writer;\n  held.text = "";\n  stopped.follow({ at, before: (text) => {\n    held.text = text.replace(/\\s+/gu, " ").slice(0, 70);\n'),
  ('    const one = first();\n', '    const one = whose.run(mine, first);\n'),
])
edit('src/__tests__/plan-save-races-postgres.test.ts', [
  ('import { race, watchedDatabase,', 'import { held, strays, race, watchedDatabase,'),
  ('    await writer.after?.(scene);\n    await writer.tidy?.(scene);\n    return { reached: true,', '    if (!stopTheSave) { const row = `${typeof at === "number" ? String(at).padStart(2) : "-"} | ${fell.waited ? "the save WAITED " : "it did not wait "} | ${saved} ${did} | ${held.text}`; places.set(row, (places.get(row) ?? 0) + 1); }\n    await writer.after?.(scene);\n    await writer.tidy?.(scene);\n    return { reached: true,'),
  ('  /** The gate\'s own places in a save: every third, from the first, the second or the third. */\n', '  const places = new Map<string, number>();\n  /** The gate\'s own places in a save: every third, from the first, the second or the third. */\n'),
  ('("%s", async (name) => bench.whileOpen(async () => {\n    const writer = OTHERS[name];', '("%s", async (name) => bench.whileOpen(async () => {\n    const writer = OTHERS[name];\n    const times = Number(process.env["LAB_TIMES"] ?? "0");\n    if (times > 0 && writer !== undefined) {\n      let red = 0; strays.length = 0; const said = new Set<string>();\n      const only = (process.env["LAB_ONLY"] ?? "").split(",").filter((one) => one !== "").map(Number); for (let n = 0; n < times; n += 1) { try { if (only.length === 0) await everyPlace(writer); else { let waited = false; for (const at of only) { const one = await raceAt(writer, at, false); waited ||= one.waited; } if (!waited) { red += 1; said.add("the save waited at neither of them"); } } } catch (error) { red += 1; said.add(String(error).split("\\n")[0] ?? ""); } }\n      const held = strays.filter((one) => one.stopped).length;\n      const kinds = new Map<string, number>(); for (const { text } of strays) kinds.set(text, (kinds.get(text) ?? 0) + 1);\n      process.stdout.write(`\\nLABCOUNT ${name}: ${String(red)} of ${String(times)} red; ${String(strays.length)} foreign statements counted, ${String(held)} of them stopped in the writer\'s place\\n${[...said].map((one) => `LABCOUNT   said: ${one}\\n`).join("")}${[...kinds].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([text, n]) => `LABCOUNT   ${String(n)} x ${text}\\n`).join("")}${process.env["LAB_PLACES"] === "yes" ? [...places].sort().map(([row, n]) => `LABCOUNT   place ${row} | ${String(n)}\\n`).join("") : ""}`);\n      return;\n    }'),
])
