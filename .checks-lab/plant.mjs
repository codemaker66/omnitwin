// plant.mjs <what>: puts an old text back, or writes lab copies of a test beside it. A text that is not there exactly
// once stops the part, so nothing is proven on a file that has moved on.
import { readFileSync, writeFileSync } from "node:fs";
const swap = (text, pairs) => pairs.reduce((now, [from, to]) => {
  const n = now.split(from).length - 1;
  if (n !== 1) throw new Error(`found ${n} times, not once: ${from.slice(0, 90)}`);
  return now.replace(from, () => to);
}, text);
const edit = (path, pairs, to = path) => { writeFileSync(to, swap(readFileSync(path, "utf8"), pairs)); console.log(`planted ${to}`); };

const ACK = "packages/api/src/__tests__/enquiries-acknowledgement-postgres.test.ts";
const WAIT = "    await nothingLeftRunning();\n    await emptyTables();\n";
const DAY = "packages/web/src/pages/hallkeeper/__tests__/DayBoardPage";
// A read of the arrivals is out as the tap is made, and lands after the tap's own answer.
const HELD = [[
  '    fireEvent.click(await within(section).findByRole("button", { name: "Mark Clyde Staging gone" }));\n',
  `    const tap = await within(section).findByRole("button", { name: "Mark Clyde Staging gone" });
    let letReadLand: () => void = () => undefined;
    const readsBefore = arrivalsApi.list.mock.calls.length;
    arrivalsApi.list.mockImplementationOnce(() => new Promise((resolve) => { letReadLand = () => { resolve([clyde]); }; }));
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(arrivalsApi.list.mock.calls.length).toBe(readsBefore + 1); });
    fireEvent.click(tap);
    await waitFor(() => { expect(arrivalsApi.step).toHaveBeenCalled(); });
    await act(async () => { await Promise.resolve(); letReadLand(); await new Promise((resolve) => { setTimeout(resolve, 50); }); });
`]];
const BEFORE_723 = [
  ["    arrivalsApi.step.mockImplementation(() => { arrivalsApi.list.mockResolvedValue([left]); return Promise.resolve(left); });\n", "    arrivalsApi.step.mockResolvedValue(left);\n"],
  ["    arrivalsApi.undo.mockImplementation(() => { arrivalsApi.list.mockResolvedValue([clyde]); return Promise.resolve(clyde); });\n", "    arrivalsApi.undo.mockResolvedValue(clyde);\n"],
];
const DIARY = "packages/web/src/pages/diary/__tests__/DiaryBoardPage";
/** One case, 25 times over in one run. */
const many = (name) => [[`  it("${name}", async () => {`, `  it.each(Array.from({ length: 25 }, (_, n) => n))("${name} (%i)", async () => {`]];
const FOUNDRY = "tools/reconstruction-foundry/src/__tests__/local-offline-normalization-preview";
// The fixture's key and signature are made until the signature holds "url", which about one in 2,800 does.
const URL_SIGNATURE = [
  ['  const keyPair = generateKeyPairSync("ed25519");\n  const signature = sign(\n', '  let keyPair = generateKeyPairSync("ed25519");\n  const signWith = () => sign(\n'],
  ["    keyPair.privateKey,\n  );\n  if (options.tamperSignature === true) {\n",
    '    keyPair.privateKey,\n  );\n  let signature = signWith();\n  while (!signature.toString("base64").includes("url")) {\n    keyPair = generateKeyPairSync("ed25519");\n    signature = signWith();\n  }\n  if (options.tamperSignature === true) {\n'],
];
const BEFORE_715 = [[
  '        expect(propertyNames.has("permitEnvelope")).toBe(true);\n',
  '        for (const forbidden of ["absolutePath", "outputPath", "command", "url"]) expect(serialized).not.toContain(forbidden);\n        expect(propertyNames.has("permitEnvelope")).toBe(true);\n']];

const what = process.argv[2];
if (what === "emails-no-wait") edit(ACK, [[WAIT, "    await emptyTables();\n"]]);
else if (what === "emails-back") edit(ACK, [["  async function clearTheCaseBefore(): Promise<void> {\n    await emptyTables();\n", `  async function clearTheCaseBefore(): Promise<void> {\n${WAIT}`]]);
else if (what === "day-board") {
  edit(`${DAY}.test.tsx`, HELD, `${DAY}.lab-today.test.tsx`);
  edit(`${DAY}.test.tsx`, [...HELD, ...BEFORE_723], `${DAY}.lab-before.test.tsx`);
  edit(`${DAY}.test.tsx`, many("keeps a supplier marked gone from the building's list, with Undo, once a read leaves them out as their booking is cancelled"), `${DAY}.lab-many.test.tsx`);
  const saved = "holds a booking saved from the drawer until the board has read it again, ";
  edit(`${DIARY}.test.tsx`, [...many(`${saved}so reopened at once it says what was saved`), ...many(`${saved}however late the board starts that read`)], `${DIARY}.lab-many.test.tsx`);
} else if (what === "foundry") {
  edit(`${FOUNDRY}.test.ts`, URL_SIGNATURE, `${FOUNDRY}.lab-today.test.ts`);
  edit(`${FOUNDRY}.test.ts`, [...URL_SIGNATURE, ...BEFORE_715], `${FOUNDRY}.lab-before.test.ts`);
  edit(`${FOUNDRY}.test.ts`, BEFORE_715, `${FOUNDRY}.lab-control.test.ts`);
} else if (what === "journeys-no-init") edit(".github/workflows/journeys.yml", [["          --init\n", ""]]);
else throw new Error(`nothing to plant for ${what}`);
