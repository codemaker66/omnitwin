// Checks lab: a made-up venue whose hall the new planner furnishes, with sending open, in the whole app's own throwaway database.
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createDbConnection } from "./src/db/client.js";
import { GRAND_HALL_E57_INTERIOR as hall } from "./src/db/grand-hall-e57.js";
import * as schema from "./src/db/schema.js";
import { setPlanSwitches } from "./src/services/plan-switches.js";
if (process.env["GITHUB_ACTIONS"] !== "true") throw new Error("only on a hosted runner");
const { db, close } = createDbConnection("postgresql://postgres:postgres@127.0.0.1:55477/venviewer_journeys_test");
const venueId = randomUUID(), hallId = randomUUID(), x = hall.widthM / 2, y = hall.lengthM / 2;
await db.insert(schema.venues).values({ id: venueId, name: "Trades Hall Glasgow", slug: "trades-hall-glasgow", address: "A made-up copy for a walk" });
await db.insert(schema.spaces).values({
  id: hallId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: String(hall.widthM), lengthM: String(hall.lengthM), heightM: String(hall.heightM),
  floorPlanOutline: [{ x: -x, y: -y }, { x, y: -y }, { x, y }, { x: -x, y }], sortOrder: 0,
});
const id = randomUUID(), manager = { id, email: "morag.kerr@example.test", name: "Morag Kerr", role: "manager", platformRole: "none", venueId };
await db.insert(schema.users).values({ ...manager, clerkId: `user_${id.replaceAll("-", "")}` });
await db.insert(schema.assetDefinitions).values([
  { id: "a1ef4d89-7786-5878-bee1-87b3fac28200", name: "Round table 1.83 m", category: "table", widthM: "1.83", depthM: "1.83", heightM: "0.76" },
]).onConflictDoNothing();
await setPlanSwitches(db, { saveRoute: "open", adoption: "closed", sendRoute: "open" }, "the walk of the desk");
await close();
writeFileSync(process.argv[2] ?? "", JSON.stringify({ venueId, hallId, manager }));
console.log("a made-up venue stands");
