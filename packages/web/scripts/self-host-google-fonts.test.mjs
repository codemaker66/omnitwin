import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

// The real script, run in a process of its own on a folder that already holds fonts, with every
// request answered here: nothing is asked of Google, and nothing in the repository is touched.
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "self-host-google-fonts.mjs");

const face = (family, url) => `/* latin */
@font-face {
  font-family: '${family}';
  font-style: normal;
  font-weight: 400;
  src: url(${url}) format('woff2');
  unicode-range: U+0000-00FF;
}
`;
const CINZEL = "https://fonts.gstatic.com/s/cinzel/test.woff2";
const INTER = "https://fonts.gstatic.com/s/inter/test.woff2";
const licenceOf = (family) => `https://raw.githubusercontent.com/google/fonts/main/ofl/${family}/OFL.txt`;
const LICENCE = "SIL OPEN FONT LICENSE Version 1.1";
/** What each address answers, by how it begins. Licences are fetched in the families' order: Inter's comes last. */
const EVERYTHING = {
  "https://fonts.googleapis.com/css2?": face("Cinzel", CINZEL) + face("Inter", INTER),
  [CINZEL]: "wOF2 the new Cinzel",
  [INTER]: "wOF2 the new Inter",
  [licenceOf("cinzel")]: `Cinzel's, ${LICENCE}`,
  [licenceOf("inter")]: `Inter's, ${LICENCE}`,
};

/** What an earlier run left; this one makes no stylesheet for macOS. */
const OLD = {
  "files/old-normal-latin.woff2": "wOF2 an old font",
  "licences/old-OFL.txt": "an old licence",
  "provenance.json": "{ \"fetchedOn\": \"2026-01-01\" }\n",
  "quiz.macos.css": "/* an old stylesheet */\n",
};

/** Runs the script on a copy of OLD where only `answers` can be reached; an address that is not in it fails. */
function run(t, answers, prepare = () => {}) {
  const folder = mkdtempSync(join(tmpdir(), "self-host-google-fonts-test-"));
  t.after(() => { rmSync(folder, { recursive: true, force: true }); });
  const fonts = join(folder, "fonts");
  for (const [file, text] of Object.entries(OLD)) {
    mkdirSync(dirname(join(fonts, file)), { recursive: true });
    writeFileSync(join(fonts, file), text);
  }
  prepare(fonts);
  // No waiting between the attempts either.
  const network = join(folder, "network.mjs");
  writeFileSync(network, `const answers = ${JSON.stringify(answers)};
const later = globalThis.setTimeout;
globalThis.setTimeout = (callback, _ms, ...rest) => later(callback, 0, ...rest);
globalThis.fetch = async (url) => {
  const known = Object.keys(answers).find((start) => String(url).startsWith(start));
  if (known === undefined) throw new Error("the connection failed");
  return new Response(answers[known]);
};
`);
  const result = spawnSync(process.execPath, ["--import", pathToFileURL(network).href, SCRIPT, fonts], { encoding: "utf8", timeout: 10_000 });
  assert.equal(result.error, undefined);
  return { result, fonts };
}

/** Every file in the folder with its text, by path. */
const contents = (folder) => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name))
  .map((file) => [relative(folder, file).split(sep).join("/"), readFileSync(file, "utf8")])
  .sort(([a], [b]) => (a < b ? -1 : 1)));

for (const { what, answers, says } of [
  { what: "every request fails", answers: {}, says: /fonts\.googleapis\.com.*: the connection failed/u },
  { what: "a font is another page", answers: { ...EVERYTHING, [INTER]: "<html>" }, says: /inter\/test\.woff2 is not woff2/u },
  { what: "everything arrives but the last licence", answers: { ...EVERYTHING, [licenceOf("inter")]: undefined }, says: /ofl\/inter\/OFL\.txt: the connection failed/u },
  { what: "the last licence is another page", answers: { ...EVERYTHING, [licenceOf("inter")]: "<html>" }, says: /ofl\/inter\/OFL\.txt is not the OFL/u },
]) {
  test(`when ${what}, the run fails and the fonts that were there stay as they were`, (t) => {
    const { result, fonts } = run(t, answers);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, says);
    assert.deepEqual(contents(fonts), OLD);
  });
}

test("when everything arrives, the new fonts, licences, stylesheets and record take the old ones' place", (t) => {
  const { result, fonts } = run(t, EVERYTHING);
  assert.equal(result.status, 0, result.stderr);
  const now = contents(fonts);
  assert.deepEqual(Object.keys(now), [
    "cockpit.css", "files/cinzel-normal-latin.woff2", "files/inter-normal-latin.woff2",
    "licences/cinzel-OFL.txt", "licences/inter-OFL.txt", "provenance.json", "quiz.css", "quiz.macos.css", "site.css",
  ]);
  assert.equal(now["files/inter-normal-latin.woff2"], EVERYTHING[INTER]);
  assert.equal(now["licences/inter-OFL.txt"], EVERYTHING[licenceOf("inter")]);
  for (const stylesheet of ["site.css", "cockpit.css", "quiz.css"]) {
    assert.match(now[stylesheet], /^\/\* Generated by scripts\/self-host-google-fonts\.mjs from Google Fonts \([^)]*\d{4}-\d\d-\d\d\); see provenance\.json\. \*\/\n/u);
    assert.ok(now[stylesheet].endsWith(face("Cinzel", "./files/cinzel-normal-latin.woff2") + face("Inter", "./files/inter-normal-latin.woff2")), now[stylesheet]);
  }
  assert.equal(now["quiz.macos.css"], OLD["quiz.macos.css"]);
  const record = JSON.parse(now["provenance.json"]);
  assert.deepEqual(Object.keys(record.files), ["cinzel-normal-latin.woff2", "inter-normal-latin.woff2"]);
  assert.deepEqual(record.files["inter-normal-latin.woff2"], {
    source: INTER, bytes: EVERYTHING[INTER].length, sha256: createHash("sha256").update(EVERYTHING[INTER]).digest("hex"),
  });
});

test("when the writing breaks off, the fonts are there before what names them, and there is no new record", (t) => {
  // A folder stands where the first stylesheet goes, so it cannot be written.
  const { result, fonts } = run(t, EVERYTHING, (folder) => { mkdirSync(join(folder, "site.css")); });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /site\.css/u);
  const now = contents(fonts);
  assert.equal(now["files/inter-normal-latin.woff2"], EVERYTHING[INTER]);
  assert.equal(now["licences/inter-OFL.txt"], EVERYTHING[licenceOf("inter")]);
  assert.equal(now["provenance.json"], OLD["provenance.json"]);
});
