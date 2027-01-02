// Builds the one module that Studio's first module loads, dist/venviewer-bridge.js, with nothing left in it to import:
// `VITE_API_URL=… VITE_CLERK_PUBLISHABLE_KEY=… pnpm --filter @omnitwin/studio-bridge build:page`. Both settings are the
// web application's own, are written into the module, and are no secrets. Without one of them nothing is built.
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "vite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const FILE = "venviewer-bridge.js";
/**
 * What a visitor may be asked to fetch before their plan opens, compressed. Studio waits for this module and for nothing
 * else of ours. It was 75 until what the event is travelled with the plan: reading, checking, comparing and placing a
 * second record of Studio's took 3.5 KB, and nothing that the page could do without was found in the rest. It was 80 until
 * a page could read the answers of a later release than its own, which took 0.2 KB, and 81 until a plan could be shared
 * from here: asking for its links, saying what became of each and their sheet took another 4.1 KB. It was 85 until they
 * could look at the plan's earlier versions and bring one back: the list, its sheet, and what is said when no answer comes
 * took 6.8 KB. It was 92 until a plan of nobody's could be put in an account from here: the press, the sign-in that may
 * come between, and what is said of the plan before and after it took 1.9 KB. It was 94 until a plan could be taken away
 * as a PDF: having it made, keeping or handing on the file, and what is said of it took 2.3 KB. It was 97 until a plan's
 * event was told as the venue's diary has it: reading that, comparing it with the plan, and saying it took 3.2 KB. It was
 * 100 until two readers of the page asked for more: whose version is which, what the venue wrote, and a way to answer a
 * plan took 1.2 KB. It was 101 until a plan could be begun from here: finding the one that was begun last or having a new
 * one made, once however often it is asked for, which one has the work, and what is said where neither can be, took 3.6 KB.
 * It was 106 until whoever has no account could send their plan from here with an enquiry: its form, one press that is one
 * enquiry whatever becomes of the answers, and what is true to say of it took 7.2 KB. It was 113 until what was sent or
 * approved could be seen from the plan: one press that finds that version among the earlier ones took 0.5 KB. It was 114
 * until the venue's people could see beside a plan which layout each part of the event's day goes by, and choose this one
 * for it: what each goes by, a press that waits for the last change, and why one came to nothing took 2.4 KB. It was 117
 * until guests' names could be kept with a plan: reading and writing Studio's two records of them, joining what two people
 * changed so that nobody is lost, a save that no answer came to, names that are taken away for good, and what is said
 * before and after took 15.7 KB, the most that any one thing here has cost. It was 135 until the venue's people could see who
 * else of them has the plan open: a line that is kept, lost and made anew, and who is said to be there meanwhile took 1.8 KB. It was 137 until an event's
 * day that was given in another tab, or that a slower answer spoke against, counted in every window here: 0.3 KB.
 * All of it can run before the first change.
 */
export const LIMIT_KB = 138;

/** The settings as the module holds them, or an error that says which one is wrong. */
export function settingsFrom(env) {
  const [api, signInKey] = ["VITE_API_URL", "VITE_CLERK_PUBLISHABLE_KEY"].map((name) => {
    const value = env[name]?.trim() ?? "";
    if (value === "") throw new Error(`${name} is not set, and the bridge cannot work without it`);
    return value;
  });
  let address;
  try {
    address = new URL(api);
  } catch {
    throw new Error("VITE_API_URL is not an address");
  }
  const here = ["localhost", "127.0.0.1"].includes(address.hostname);
  if (address.protocol !== "https:" && !(address.protocol === "http:" && here)) throw new Error("VITE_API_URL is not an https address");
  if (address.origin !== api.replace(/\/$/u, "")) throw new Error("VITE_API_URL is more than the address of a server");
  const coded = /^pk_(?:test|live)_([A-Za-z0-9+/_=-]+)$/u.exec(signInKey)?.[1];
  if (coded === undefined) throw new Error("VITE_CLERK_PUBLISHABLE_KEY is not a publishable key");
  // The page asks the server that the key names who is signed in. With a key that names none, everybody would be taken for signed out.
  if (!/^[a-z0-9][a-z0-9.-]*\.[a-z0-9]+\$$/iu.test(Buffer.from(coded, "base64").toString("latin1"))) throw new Error("VITE_CLERK_PUBLISHABLE_KEY names no sign-in server");
  return { api: address.origin, signInKey };
}

/**
 * The library that checks what the platform sends can write a schema out as JSON Schema too. The bridge never asks it
 * to, and a visitor would wait for a sixth of the file for nothing: the calls are left out, and what they call with them.
 */
export const withoutJsonSchema = {
  name: "without-json-schema",
  transform(code, id) {
    if (!/\/zod\/v4\/classic\/schemas\.js$/u.test(id.split("?")[0].replaceAll("\\", "/"))) return null;
    const left = code
      .replace(/^ *inst\._zod\.processJSONSchema = .*;$/gmu, "")
      .replace(/\bcreate(?:ToJSON|StandardJSON)SchemaMethod\(this, (?:\{\}|"\w+")\)/gu, "notInThisFile");
    if (left === code || /processJSONSchema|SchemaMethod\(/u.test(left)) throw new Error("The library that checks what the platform sends has changed: see withoutJsonSchema in scripts/build.mjs");
    return { code: `${left}\nfunction notInThisFile() { throw new Error("This file writes no JSON Schema"); }\n`, map: null };
  },
};

/**
 * Every text that the library checks can also be asked to be any of these kinds, so all of them stand in the file. No
 * text of ours is one. A check that asks for one after all fails as the module starts, and not while somebody works.
 */
const KINDS = ["jwt", "emoji", "guid", "uuidv4", "uuidv6", "uuidv7", "nanoid", "cuid", "cuid2", "ulid", "base64", "base64url", "xid", "ksuid", "ipv4", "ipv6", "cidrv4", "cidrv6", "e164", "time", "date", "duration", "email", "url"];
function withoutTheKinds(code) {
  return KINDS.reduce((left, kind) => {
    const parts = left.split(new RegExp(`^    ${kind}\\(params\\) \\{\\r?\\n        return this\\.check\\(.*\\);\\r?\\n    \\},\\r?\\n`, "mu"));
    if (parts.length !== 2) throw new Error(`The library that checks what the platform sends has changed: see KINDS in scripts/build.mjs, "${kind}"`);
    return parts.join("");
  }, code);
}

/**
 * By itself the library also gets ready to say in English what is wrong with a value, and to follow one that goes round
 * in a circle. Nobody here reads such a sentence, and what is checked here comes out of a text or is built piece by
 * piece: neither can hold a circle. Both are left out, as in the library's own smaller edition. And it would write
 * itself a quicker check out of text, which the policy of Studio's page forbids: there it goes over an object key by key
 * in any case, so only that way is in the file.
 */
export const withoutWhatItGetsReady = {
  name: "without-what-it-gets-ready",
  transform(whole, id) {
    if (!/\/zod\/v4\/classic\/schemas\.js$/u.test(id.split("?")[0].replaceAll("\\", "/"))) return null;
    const code = withoutTheKinds(whole);
    const parts = [["core.config(en());", ";"], ["core.config({ memoizer: core.memoizer() });", ";"], ["core.$ZodObjectJIT.init(inst, def);", "core.$ZodObject.init(inst, def);"]];
    if (parts.some(([part]) => code.split(part).length !== 2)) throw new Error("The library that checks what the platform sends has changed: see withoutWhatItGetsReady in scripts/build.mjs");
    return { code: parts.reduce((left, [part, instead]) => left.replace(part, () => instead), code), map: null };
  },
};

const rootOf = (node) => (node.type === "CallExpression" ? rootOf(node.callee) : node.type === "MemberExpression" ? rootOf(node.object) : node.name ?? "");

/**
 * Making one of the shared schemas does nothing but make it. The bundler cannot know that and would keep every one, so it
 * is told: one that nothing in the bridge reads is left out of what a visitor fetches. So is a list that is frozen, or
 * looked up in, and that nothing here reads.
 */
export const schemasOnlyMade = {
  name: "schemas-are-only-made",
  transform(code, id) {
    if (!/\/packages\/types\/dist\/[^/]+\.js$/u.test(id)) return null;
    const starts = new Set();
    const look = (node) => {
      // What a function does once it is called is another matter.
      if (node === null || typeof node !== "object" || /Function/u.test(node.type ?? "")) return;
      if (node.type === "CallExpression" && /^z$|Schema$/u.test(rootOf(node))) starts.add(node.start);
      if (/^(?:Object\.freeze|new (?:Set|Map))\(/u.test(code.slice(node.start, node.start + 14)) && /^(?:Call|New)Expression$/u.test(node.type)) starts.add(node.start);
      Object.values(node).forEach(look);
    };
    for (const line of this.parse(code).body) {
      const declared = line.type === "ExportNamedDeclaration" ? line.declaration : line;
      if (declared?.type === "VariableDeclaration") look(declared.declarations.map(({ init }) => init));
    }
    const marked = [...starts].sort((a, b) => b - a).reduce((text, start) => `${text.slice(0, start)}/*#__PURE__*/ ${text.slice(start)}`, code);
    return { code: marked, map: null };
  },
};

/** The module's own text, for these settings. */
export async function moduleFor(settings) {
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const made = await build({
    root, configFile: false, envDir: false, publicDir: false, logLevel: "warn",
    define: { VENVIEWER_BRIDGE: JSON.stringify({ ...settings, version }) },
    plugins: [withoutJsonSchema, withoutWhatItGetsReady, schemasOnlyMade],
    build: {
      write: false, target: "es2022", modulePreload: false,
      rollupOptions: {
        input: join(root, "src/entry.ts"),
        preserveEntrySignatures: "strict",
        output: { format: "es", entryFileNames: FILE, inlineDynamicImports: true },
      },
    },
  });
  const files = [made].flat().flatMap(({ output }) => output);
  const [module] = files;
  if (files.length !== 1 || module.type !== "chunk") throw new Error(`The bridge is to be one file, and came out as ${files.map(({ fileName }) => fileName).join(", ")}`);
  const asks = [...module.imports, ...module.dynamicImports];
  if (asks.length > 0) throw new Error(`The bridge still imports ${asks.join(", ")}`);
  return module.code;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const code = await moduleFor(settingsFrom(process.env));
    const size = gzipSync(code).length / 1024;
    const to = join(root, "dist");
    await mkdir(to, { recursive: true });
    await writeFile(join(to, FILE), code);
    process.stdout.write(`dist/${FILE}: ${(code.length / 1024).toFixed(1)} KB, ${size.toFixed(1)} KB compressed\n`);
    if (size > LIMIT_KB) throw new Error(`That is more than the ${String(LIMIT_KB)} KB a visitor is asked to wait for`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
