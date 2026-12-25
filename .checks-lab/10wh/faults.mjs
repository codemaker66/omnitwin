// One thing wrong at a time, in packages/api of this checkout: node faults.mjs <name>
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const LAB = dirname(fileURLToPath(import.meta.url)); const search = "src/services/client-search.ts", file = "src/services/client-file.ts", lists = "src/utils/lists-together.ts";
const change = (name, from, to, times = 1) => { const text = readFileSync(name, "utf8"); if (text.split(from).length - 1 !== times) throw new Error(`${text.split(from).length - 1} times in ${name}: ${from}`); writeFileSync(name, text.replaceAll(from, () => to)); };
const faults = {
  "before-this-change": () => { for (const n of ["client-search", "client-file"]) writeFileSync(`src/services/${n}.ts`, readFileSync(join(LAB, `${n}.before.txt`), "utf8")); },
  "ties-as-they-come": () => change(search, "clientAccounts.name, clientAccounts.id)", "clientAccounts.name)"),
  "people-as-they-come": () => change(search, "desc(contactRank), contacts.name, contacts.id)", "desc(contactRank), contacts.name)"),
  "a-question-too-many": () => change(search, "  return listsTogether(db, {", "  await db.execute(sql`SELECT 1`);\n  return listsTogether(db, {"),
  "told-as-the-readers-mistake": () => change(lists, "if (!rows.success) throw new Error(`The rows of the list \"${name}\" are not what its schema says`, { cause: rows.error });", "if (!rows.success) throw rows.error;"),
  "a-bad-row-let-through": () => change(lists, "if (!rows.success) throw new Error(`The rows of the list \"${name}\" are not what its schema says`, { cause: rows.error });", "if (!rows.success) return [name, []] as const;"),
  "no-early-stop": () => change(file, "    if (settled) break;\n", ""),
  "leads-in-one-go": () => change(file, "sql`(SELECT ${leadGivenToVenue(OUTER_GUEST_LEAD, venueId)})`", "leadGivenToVenue(OUTER_GUEST_LEAD, venueId)"),
  "accounts-in-one-go": () => change(file, "(SELECT ${userAtVenue(outerColumn(guestLeads.convertedToUserId), venueId)})", "${userAtVenue(outerColumn(guestLeads.convertedToUserId), venueId)}"),
  "one-row-too-many": () => { change(file, "addContacts(people.filter((row) => linkedIds.has(row.id)));", "addContacts(people);"); change(file, "      if (asked && isUnshared(lead.email))", "      if (isUnshared(lead.email))"); },
  "account-of-another-venue": () => change(file, "(!userIds.has(account.userId) && !account.here)", "false"),
  "shared-address-followed": () => change(file, "!lookedUp || heldByTwo.has(key) || filedByTwo.has(address)", "!lookedUp"),
  "spaces-alone": () => { change(file, "btrim(\"address\", ${BLANKS})", "btrim(\"address\")"); change(file, "!lookedUp || ", ""); },
  "blanks-left-out": () => change(file, "btrim(\"address\", ${BLANKS})", "btrim(\"address\")"),
  "key-not-compared": () => change(file, "!lookedUp || ", ""),
};
faults[process.argv[2]]();
