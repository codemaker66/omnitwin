import { readFileSync, writeFileSync } from "node:fs";
const file = process.argv[2];
let text = readFileSync(file, "utf8");
for (const [old, now] of [["name: \"Elaine Kerr\"","name: \"Ross Hay\""],["    <path d=\"M470 250h260v300H470z\" fill=\"none\" stroke=\"#d8b978\" stroke-width=\"26\"/><path d=\"M455 550h290v40H455z\" fill=\"#7a2f35\"/>\n    <path d=\"M480 590v190M720 590v90l46 96\" fill=\"none\" stroke=\"#d8b978\" stroke-width=\"24\"/>","    ${number % 2 === 1 ? '<path d=\"M470 250h260v300H470z\" fill=\"none\" stroke=\"#d8b978\" stroke-width=\"26\"/><path d=\"M455 550h290v40H455z\" fill=\"#7a2f35\"/><path d=\"M480 590v190M720 590v90l46 96\" fill=\"none\" stroke=\"#d8b978\" stroke-width=\"24\"/>' : '<path d=\"M540 170l34 290M640 520l110 300\" fill=\"none\" stroke=\"#d8b978\" stroke-width=\"84\" stroke-linecap=\"round\"/>'}"]]) {
  if (text.split(old).length !== 2) { console.log("does not fit once: " + old.slice(0, 60)); process.exit(1); }
  text = text.replace(old, () => now);
}
writeFileSync(file, text);
