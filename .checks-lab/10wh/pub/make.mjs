// Makes the links that a made-up venue's clients would open, through the API as the staff's pages do it, and writes their addresses to results/links.json.
//   node make.mjs --db=tenx_busy --port=3627
// Straight into the throwaway database go only: the venue's web name (its room photographs hang on it) and a compiled handoff pack, which has a whole approval behind it.
import { createRequire } from "node:module";
import { request } from "node:http";
import { writeFileSync } from "node:fs";
import { RESULTS, TREE } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
if (!/^tenx_[a-z0-9_]+$/u.test(args.db ?? "")) throw new Error("--db=tenx_* is needed");
const { Client } = createRequire(`${TREE}/packages/api/package.json`)("pg");
const db = new Client({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55631/${args.db}` });
await db.connect();
const V = "7a000000-0000-4000-8000-000000000001", ADMIN = "7a000000-0000-4000-8000-000000000011";
const staff = JSON.stringify({ id: ADMIN, email: "admin@example.test", name: "Made Up", role: "admin", platformRole: "none", venueId: V });
let turn = 0;
function ask(method, path, body, signed = true) {
  turn += 1;
  return new Promise((done, failed) => {
    const words = body === undefined ? undefined : JSON.stringify(body);
    const r = request({ host: "127.0.0.1", port: Number(args.port), method, path, headers: { ...(signed ? { authorization: `Bearer ${staff}` } : {}), "x-forwarded-for": `10.9.${turn >> 8}.${turn & 255}`, ...(words === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(words) }) } }, (response) => {
      const parts = []; response.on("data", (p) => parts.push(p));
      response.on("end", () => { const text = Buffer.concat(parts).toString("utf8"); if (response.statusCode >= 300) failed(new Error(`${method} ${path}: ${response.statusCode} ${text.slice(0, 500)}`)); else done(text === "" ? null : JSON.parse(text).data); });
    });
    r.on("error", failed); r.end(words);
  });
}
const one = async (sql, values) => (await db.query(sql, values)).rows[0];

await db.query("UPDATE venues SET slug = 'trades-hall-glasgow' WHERE id = $1", [V]);
const room = await one("UPDATE spaces SET name = 'Grand Hall', slug = 'grand-hall' WHERE id = (SELECT id FROM spaces WHERE venue_id = $1 AND slug IN ('assembly-hall', 'grand-hall') LIMIT 1) RETURNING id, width_m, length_m", [V]);
const assets = (await db.query("SELECT id, name, category FROM asset_definitions ORDER BY category, name")).rows;
const pick = (word) => assets.filter((a) => String(a.category).includes(word));
const tables = pick("table"), chairs = pick("chair");
if (tables.length === 0 || chairs.length === 0) throw new Error(`no tables or chairs among ${assets.map((a) => a.category).join(",")}`);

/** A guest's plan with this many pieces: tables of ten with their chairs, set out in rows across the room. */
async function plan(name, pieces) {
  const made = await ask("POST", "/public/configurations", { spaceId: room.id, name }, false);
  const objects = [], W = Number(room.width_m) - 3, L = Number(room.length_m) - 3, groups = Math.ceil(pieces / 9), across = Math.ceil(Math.sqrt(groups * W / L));
  for (let g = 0; objects.length < pieces; g += 1) {
    const x = -W / 2 + W * ((g % across) + 0.5) / across, z = -L / 2 + L * (Math.floor(g / across) + 0.5) / Math.ceil(groups / across);
    for (let k = 0; k < 9 && objects.length < pieces; k += 1) {
      const turnOf = (k / 8) * 2 * Math.PI, asset = k === 0 ? tables[g % Math.min(3, tables.length)] : chairs[g % Math.min(2, chairs.length)];
      objects.push({ assetDefinitionId: asset.id, positionX: k === 0 ? x : x + Math.cos(turnOf) * 1.1, positionY: 0, positionZ: k === 0 ? z : z + Math.sin(turnOf) * 1.1, rotationY: k === 0 ? 0 : -turnOf, sortOrder: objects.length });
    }
  }
  await ask("POST", `/public/configurations/${made.id}/objects/batch`, { expectedRevision: made.revision ?? 1, objects }, false);
  return made.id;
}
const plan60 = await plan("Sixty pieces", 60), plan400 = await plan("Four hundred pieces", 400);
const view = async (id) => `/plan-view/${(await ask("POST", `/public/configurations/${id}/view-tokens`, undefined, false)).token}`;
const links = { "plan-60": await view(plan60), "plan-400": await view(plan400) };

const MESSAGE = "Thank you for coming to see the hall on Thursday. We have put together what we talked about: the room for the whole day, dinner for your guests, and the evening with the band. If anything is not as you had it in mind, write it below and we will change it.";
/** A proposal as the desk makes one: the proposal, a version, the link. */
async function proposal(title, layout, { lines, included, message }) {
  const id = await plan(title, layout);
  await db.query("UPDATE configurations SET is_public_preview = false, user_id = $2 WHERE id = $1", [id, ADMIN]);
  const { id: deal } = await one("SELECT id FROM opportunities WHERE venue_id = $1 AND source_enquiry_id IN (SELECT id FROM enquiries WHERE venue_id = $1) AND id NOT IN (SELECT opportunity_id FROM proposals WHERE opportunity_id IS NOT NULL) ORDER BY id OFFSET $2 LIMIT 1", [V, lines]) ?? {};
  // As in life: the layout of a proposal is the one on the client's own enquiry.
  if (deal !== undefined) await db.query("UPDATE enquiries SET configuration_id = $1 WHERE id = (SELECT source_enquiry_id FROM opportunities WHERE id = $2)", [id, deal]);
  const made = await ask("POST", "/proposals", { venueId: V, title, configurationId: id, ...(deal === undefined ? {} : { opportunityId: deal }) });
  const lineItems = Array.from({ length: lines }, (_, i) => ({ description: i === 0 ? "Grand Hall, the whole day" : `Course and service, line ${i}: three courses with coffee and tablet`, quantity: i === 0 ? 1 : 120, unitAmountMinor: i === 0 ? 300_000 : 400 + i, lineTotalMinor: i === 0 ? 300_000 : 120 * (400 + i) }));
  const sum = lineItems.reduce((a, l) => a + l.lineTotalMinor, 0);
  await ask("POST", `/proposals/${made.id}/versions`, { schemaVersion: "venviewer.proposal-version.v1", title, clientMessage: message, configurationId: id, layoutRevision: 1, capacityNote: null, quote: { quoteId: null, currency: "GBP", lineItems, subtotalMinor: sum, totalMinor: sum }, packageSummary: Array.from({ length: included }, (_, i) => `Included ${i + 1}: linen, glassware and a member of the team for table ${i + 1}`) });
  const sent = await ask("POST", `/proposals/${made.id}/share-token`, { version: 1 });
  return { id: made.id, token: sent.token };
}
const ordinary = await proposal("The Muir wedding", 60, { lines: 6, included: 5, message: MESSAGE });
const long = await proposal("The guild's anniversary dinner", 400, { lines: 60, included: 20, message: Array.from({ length: 12 }, () => MESSAGE).join("\n\n") });
for (let i = 0; i < 15; i += 1) {
  await ask("POST", `/proposal-share/${long.token}/comment`, { body: `Could we have the round tables by the windows, and a vegan main for six? (${i + 1})`, authorName: "Someone Made Up", version: 1 }, false);
  await ask("POST", `/proposals/${long.id}/comments`, { body: `Yes, both can be done. We have noted it for the kitchen. (${i + 1})` });
}
const accepted = await proposal("The Baird wedding", 60, { lines: 6, included: 5, message: MESSAGE });
await ask("POST", `/proposal-share/${accepted.token}/approve`, { authorName: "Someone Made Up", version: 1 }, false);
await ask("POST", `/proposals/${accepted.id}/contract`, { version: 1, terms: Array.from({ length: 20 }, (_, i) => `${i + 1}. A made-up term for measuring only: the hall is open from nine until one.`).join("\n\n") });
Object.assign(links, { proposal: `/proposal-share/${ordinary.token}`, "proposal-long": `/proposal-share/${long.token}`, "proposal-accepted": `/proposal-share/${accepted.token}` });

// The supplier's brief: its pack through the API, on a handoff pack put straight in.
const event = await one("SELECT event_id AS id FROM bookings WHERE venue_id = $1 AND kind = 'ink' AND starts_at > now() + interval '3 days' AND event_id IS NOT NULL ORDER BY starts_at LIMIT 1", [V]);
const snapshot = await one("INSERT INTO configuration_sheet_snapshots (configuration_id, version, payload, source_hash, approved_at, approved_by) VALUES ($1, 1, '{}'::jsonb, repeat('a', 64), now(), $2) RETURNING id", [plan60, ADMIN]);
const pack = await one("INSERT INTO handoff_packs (event_id, config_id, snapshot_id, snapshot_hash, status, source_label, summary) VALUES ($1, $2, $3, repeat('a', 64), 'compiled', 'Approved snapshot v1', 'Handoff') RETURNING id", [event.id, plan60, snapshot.id]);
const supplier = await one("INSERT INTO suppliers (venue_id, name, category, contact_name, email, phone) VALUES ($1, 'Made Up Flowers', 'florist', 'Sam', 'sam@example.test', '07700 900001') RETURNING id", [V]);
const told = (await db.query("INSERT INTO supplier_instructions (handoff_pack_id, supplier_id, category, title, detail, arrival_window, sort_order) SELECT $1, $2, 'florist', 'Table flowers, part ' || n, 'Twelve low arrangements, LED candles only. Unload at the side door and clear the pavement.', CASE WHEN n < 3 THEN '07:00-08:00' END, n FROM generate_series(1, 6) n RETURNING id", [pack.id, supplier.id])).rows.map((r) => r.id);
const made = await ask("POST", "/supplier-coordination/packs", { handoffPackId: pack.id, supplierInstructionIds: told, title: "Made Up Flowers" });
links.supplier = `/supplier-share/${(await ask("POST", `/supplier-coordination/packs/${made.pack.id}/share-token`, {})).token}`;

// A client with an account, an event and a plan of it.
const client = await one("SELECT u.id, u.email, l.event_id FROM event_configuration_links l JOIN configurations c ON c.id = l.configuration_id JOIN users u ON u.id = c.user_id JOIN events e ON e.id = l.event_id WHERE u.role = 'client' AND NOT c.is_public_preview AND c.deleted_at IS NULL AND e.deleted_at IS NULL AND e.venue_id = $1 AND c.venue_id = $1 ORDER BY e.starts_at DESC LIMIT 1", [V]);
const who = client === undefined ? null : { id: client.id, email: client.email, name: "Someone Made Up", role: "client", platformRole: "none", venueId: null };
links["client-home"] = "/events"; if (client !== undefined) links["client-event"] = `/events/${client.event_id}`;
const sizes = {};
for (const [name, path] of Object.entries(links)) {
  const api = path.startsWith("/plan-view/") ? `/public/plan-views/${path.slice(11)}` : /^\/(proposal|supplier)-share\//u.test(path) ? path : null;
  if (api !== null) sizes[name] = Math.round(JSON.stringify(await ask("GET", api, undefined, false)).length / 102.4) / 10;
}
await db.query("ANALYZE"); await db.end();
writeFileSync(`${RESULTS}/links.json`, JSON.stringify({ links, who, sizes }, null, 1));
console.log(JSON.stringify({ made: Object.keys(links), answerKb: sizes, client: who !== null }));
