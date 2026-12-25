// One thing wrong at a time, in packages/api of this checkout: node faults.mjs <name>
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const LAB = dirname(fileURLToPath(import.meta.url)); const search = "src/services/client-search.ts", file = "src/services/client-file.ts";
const change = (name, from, to, times = 1) => { const text = readFileSync(name, "utf8"); if (text.split(from).length - 1 !== times) throw new Error(`${text.split(from).length - 1} times in ${name}: ${from}`); writeFileSync(name, text.replaceAll(from, () => to)); };
const faults = {
  "before-this-change": () => { for (const n of ["client-search", "client-file"]) writeFileSync(`src/services/${n}.ts`, readFileSync(join(LAB, `${n}.before.txt`), "utf8")); },
  "settings-left-out": () => change(search, "  await setForSearch(db);\n", ""),
  "settings-outlast": () => { change(search, "${String(WORD_SIMILARITY_THRESHOLD)}, true)", "${String(WORD_SIMILARITY_THRESHOLD)}, false)"); },
  "phone-words-differ": () => change(search, "const typed = sql`regexp_replace(${column}, '[^0-9]', '', 'g')`;", "const typed = sql`regexp_replace(${column}, '[^0-9]+', '', 'g')`;"),
  "phone-with-its-nought": () => change(search, "digits.replace(/^0/u, \"\")", "digits"),
  "ties-as-they-come": () => change(search, "clientAccounts.name, clientAccounts.id)", "clientAccounts.name)"),
  "no-early-stop": () => change(file, "    if (settled) break;\n", ""),
  "deals-by-title-alone": () => change(search, "or(match.found(opportunities.title), sql`${outerColumn(opportunities.primaryContactId)} = ANY(ARRAY(", "or(match.where(opportunities.title), sql`${outerColumn(opportunities.primaryContactId)} = ANY(ARRAY("),
  "leads-in-one-go": () => change(file, "sql`(SELECT ${leadGivenToVenue(OUTER_GUEST_LEAD, venueId)})`", "leadGivenToVenue(OUTER_GUEST_LEAD, venueId)"),
  "one-row-too-many": () => { change(file, "addContacts(people.filter((row) => linkedIds.has(row.id)));", "addContacts(people);"); change(file, "      if (asked && isUnshared(lead.email))", "      if (isUnshared(lead.email))"); },
  "account-of-another-venue": () => change(file, "(!userIds.has(account.userId) && !account.here)", "false"),
  "shared-address-followed": () => change(file, "!lookedUp || heldByTwo.has(key) || filedByTwo.has(address)", "!lookedUp"),
  "spaces-alone": () => { change(file, "btrim(\"address\", ${BLANKS})", "btrim(\"address\")"); change(file, "!lookedUp || ", ""); },
  "blanks-left-out": () => change(file, "btrim(\"address\", ${BLANKS})", "btrim(\"address\")"),
  "key-not-compared": () => change(file, "!lookedUp || ", ""),
};
faults[process.argv[2]]();
