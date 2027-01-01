// Writes the two letters, as the API makes them, beside the look spec. Run in packages/api: node --import tsx <this file> <out file>
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const { eventInvitationEmail } = await import(pathToFileURL(`${process.cwd()}/src/services/event-invitation-email.tsx`).href);
const link = "https://venviewer.test/events/50000000-0000-4000-8000-000000000001";
const full = await eventInvitationEmail({ venueName: "Trades Hall Glasgow", eventName: "Sinclair wedding", day: "2027-05-14", signedBy: "Catherine Tait", name: "Anna Sinclair", email: "anna@example.test", link });
const bare = await eventInvitationEmail({ venueName: "Trades Hall Glasgow", eventName: "Sinclair wedding", day: null, signedBy: null, name: null, email: "a.very.long.address.for.the.two.of.us.together@planners-of-weddings.example.test", link });
writeFileSync(process.argv[2] ?? "", `// Made by make-letters.ts from the API's own letter.\nexport const LETTERS = ${JSON.stringify({ full: full.html, bare: bare.html }, null, 2)} as const;\n`);
console.log(full.subject);
