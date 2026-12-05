#!/usr/bin/env node
// Lets StrykerJS's instrumenter keep the Babel major it is built for, on the
// audit runner only. Never run this in a working copy whose package.json is
// committed.
//
// Why: @stryker-mutator/instrumenter 10.x declares @babel/core, @babel/parser,
// @babel/generator and @babel/traverse ~8.0.0. It parses TypeScript with
// `@babel/core`'s parseAsync and prints with `@babel/generator`. The root
// package.json pins every @babel/core in the tree with the override
// "@babel/core": "7.29.7", so the instrumenter parsed with Babel 7 and printed
// with its own @babel/generator 8, which does not know Babel 7's node types
// (TSExpressionWithTypeArguments for `interface X extends Y`, `parameters` on
// TS function types). Every leg crashed in instrumentation.
//
//   node stryker-babel.mjs prepare   (repository root, before `pnpm add`)
//     Narrows the override to "@babel/core@<8": "7.29.7". pnpm 9 applies a
//     ranged override where the requested range is a subset of it, so every
//     existing consumer (all ask for ^7) still gets 7.29.7, and Babel 8 requests
//     are left alone. It also pins the instrumenter's Babel 8 packages exactly.
//   node stryker-babel.mjs check <package dir>   (after `pnpm add`)
//     Prints the Babel versions the instrumenter resolved and exits 1 unless
//     every one of them is major 8.

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const BABEL_8 = "8.0.10";
const PINNED = ["@babel/core", "@babel/parser", "@babel/generator", "@babel/traverse"];
const CHECKED = [...PINNED, "@babel/preset-typescript"];

function prepare() {
  const manifestPath = resolve("package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const overrides = manifest.pnpm?.overrides;
  if (overrides === undefined || overrides["@babel/core"] === undefined) {
    throw new Error('The root package.json no longer has the "@babel/core" override this step narrows; re-check the cause before changing anything.');
  }
  const pinned = overrides["@babel/core"];
  delete overrides["@babel/core"];
  overrides["@babel/core@<8"] = pinned;
  for (const name of PINNED) overrides[`@stryker-mutator/instrumenter>${name}`] = BABEL_8;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const babel = Object.fromEntries(Object.entries(overrides).filter(([key]) => key.includes("@babel/")));
  process.stdout.write(`Runner-only overrides now: ${JSON.stringify(babel, null, 2)}\n`);
}

function check(packageDir) {
  // The instrumenter is a dependency of @stryker-mutator/core, so it lives in
  // the workspace's virtual store, with its own dependencies linked beside it.
  const store = resolve(packageDir, "..", "..", "node_modules", ".pnpm");
  const folders = readdirSync(store).filter((name) => name.startsWith("@stryker-mutator+instrumenter@"));
  if (folders.length === 0) throw new Error(`No @stryker-mutator/instrumenter in ${store}`);
  let ok = true;
  for (const folder of folders) {
    for (const name of CHECKED) {
      const manifestPath = join(store, folder, "node_modules", ...name.split("/"), "package.json");
      let version = "missing";
      try {
        version = JSON.parse(readFileSync(manifestPath, "utf8")).version;
      } catch {
        // reported below
      }
      const good = version.startsWith("8.");
      ok &&= good;
      process.stdout.write(`${folder}: ${name} ${version}${good ? "" : "  <- not Babel 8"}\n`);
    }
  }
  if (!ok) {
    process.stderr.write("The instrumenter would parse with one Babel major and print with another; StrykerJS would crash. Stopping here.\n");
    process.exitCode = 1;
  }
}

const [command, argument] = process.argv.slice(2);
if (command === "prepare") prepare();
else if (command === "check") check(argument ?? ".");
else {
  process.stderr.write("usage: stryker-babel.mjs prepare | check <package dir>\n");
  process.exitCode = 2;
}
