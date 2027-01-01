import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";

// ---------------------------------------------------------------------------
// The app's own modules, for the cases that reach into them, in a built app.
//
// Some cases import a module of the app inside the page, by the address the
// development server gives it, and share its state with the app:
//
//   const editor = await import("/src/stores/editor-store.ts");
//
// A built app has no such address: the module is somewhere in a chunk. This
// plugin puts a small file at each address a case imports, which passes on
// everything the module exports from the chunk the app itself uses. So a case
// is written once and shares the app's one instance on either server.
//
// The addresses are read from the cases, so there is no list to keep.
// ---------------------------------------------------------------------------

const IMPORTED_BY_A_CASE = /import\(\s*["'](\/src\/[\w./-]+\.tsx?)["']\s*\)/gu;

/** The addresses under /src that the files of this folder import inside a page. */
export function modulesTheCasesImport(folder: string): readonly string[] {
  const found = new Set<string>();
  for (const file of readdirSync(folder, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".ts") || file.endsWith(".d.ts")) continue;
    for (const [, address] of readFileSync(join(folder, file), "utf8").matchAll(IMPORTED_BY_A_CASE)) {
      if (address !== undefined) found.add(address);
    }
  }
  return [...found].sort();
}

/** What stands at a module's address: everything its chunk exports. */
export function passedOn(chunk: string, exported: readonly string[]): string {
  const from = JSON.stringify(`/${chunk}`);
  return `export * from ${from};\n${exported.includes("default") ? `export { default } from ${from};\n` : ""}`;
}

export function caseModulesPlugin(webFolder: string): Plugin {
  const addresses = modulesTheCasesImport(join(webFolder, "e2e"));
  const references = new Map<string, string>();
  let built = "";
  return {
    name: "venviewer:case-modules",
    configResolved(config) { built = resolve(config.root, config.build.outDir); },
    buildStart() {
      for (const address of addresses) {
        references.set(address, this.emitFile({ type: "chunk", id: join(webFolder, address), preserveSignature: "strict" }));
      }
    },
    generateBundle(_options, bundle) {
      for (const [address, reference] of references) {
        const fileName = this.getFileName(reference);
        const chunk = bundle[fileName];
        if (chunk?.type !== "chunk") throw new Error(`${address} has no chunk in the built app`);
        this.emitFile({ type: "asset", fileName: address.slice(1), source: passedOn(fileName, chunk.exports) });
      }
    },
    configurePreviewServer(server) {
      server.middlewares.use((request, response, next) => {
        const { pathname } = new URL(request.url ?? "/", "http://built.invalid");
        if (!pathname.startsWith("/src/")) { next(); return; }
        if (!addresses.includes(pathname)) {
          response.writeHead(404, { "Content-Type": "text/plain" }).end(`No case imports ${pathname}, so the built app has nothing there.`);
          return;
        }
        // By its name alone the server would call a .ts file a video, and the browser would refuse to run it.
        response.writeHead(200, { "Content-Type": "text/javascript" }).end(readFileSync(join(built, pathname)));
      });
    },
  };
}
