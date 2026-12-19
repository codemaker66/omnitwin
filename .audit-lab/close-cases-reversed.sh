#!/usr/bin/env bash
# The two closing-pool cases in the other order: a copy of the unit suite with the two cases changed places, run for
# those two alone, then removed. Exits as vitest does. Run from packages/api.
set -u
node -e '
const fs = require("fs");
const text = fs.readFileSync("src/__tests__/db-connection-wait.test.ts", "utf8").replace(/\r\n/g, "\n");
const block = (title) => {
  const at = text.indexOf(`  it("${title}`);
  const end = text.indexOf("\n  }, 10_000);\n", at) + "\n  }, 10_000);\n".length;
  if (at === -1 || text.indexOf(`  it("${title}`, at + 1) !== -1 || end < at) throw new Error(`not found once: ${title}`);
  return { at, end, body: text.slice(at, end) };
};
const email = block("a closing pool waits for an e-mail handed on just before it closes");
const later = block("a closing pool waits for work that starts while it waits");
if (email.end > later.at) throw new Error("the e-mail case is not the first of the two");
fs.writeFileSync("src/__tests__/zz-lab-close-cases-reversed.test.ts",
  text.slice(0, email.at) + later.body + text.slice(email.end, later.at) + email.body + text.slice(later.end));
' || exit 2
npx vitest run --reporter=verbose src/__tests__/zz-lab-close-cases-reversed.test.ts -t "work that starts while it waits|handed on just before it closes"
rc=$?
rm -f src/__tests__/zz-lab-close-cases-reversed.test.ts
exit $rc
