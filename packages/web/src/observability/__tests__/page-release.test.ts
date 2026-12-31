import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { releaseMetaTags } from "../../lib/release-meta-plugin.js";
import { pageRelease, RELEASE_META_NAME } from "../page-release.js";

function page(head: string): Document {
  return new DOMParser().parseFromString(`<!doctype html><html><head>${head}</head><body></body></html>`, "text/html");
}

/** The head the build writes for a release, as Vite writes a tag. */
function written(release: string | undefined): string {
  return releaseMetaTags(release)
    .map(({ tag, attrs }) => `<${tag} ${Object.entries(attrs ?? {}).map(([name, value]) => `${name}="${String(value)}"`).join(" ")}>`)
    .join("");
}

afterEach(() => {
  document.head.querySelector(`meta[name="${RELEASE_META_NAME}"]`)?.remove();
  vi.unstubAllEnvs();
  vi.doUnmock("../sentry-sdk.js");
  vi.resetModules();
});

describe("the page's release", () => {
  it("is what the build wrote into it", () => {
    expect(pageRelease(page(written("4b1c0de")))).toBe("4b1c0de");
  });

  it("is none where the build named none, or named nothing", () => {
    expect(written(undefined)).toBe("");
    expect(pageRelease(page(""))).toBeUndefined();
    expect(pageRelease(page(`<meta name="${RELEASE_META_NAME}" content="  ">`))).toBeUndefined();
  });

  it("is the release an error report carries", async () => {
    const init = vi.fn();
    vi.resetModules();
    vi.doMock("../sentry-sdk.js", () => ({ init }));
    vi.stubEnv("VITE_SENTRY_DSN", "https://key@o0.ingest.example.test/1");
    document.head.insertAdjacentHTML("beforeend", written("4b1c0de"));
    const { initBrowserSentry } = await import("../sentry.js");
    await initBrowserSentry();
    expect(init).toHaveBeenCalledTimes(1);
    expect(init).toHaveBeenCalledWith(expect.objectContaining({ release: "4b1c0de" }));
  });
});

// `import.meta.env` used by itself, or read by a name worked out as it runs, is
// written into the script whole: the deployment's address and commit with it,
// and so a new file at every release. Each setting is named instead.
describe("the build's settings in the scripts", () => {
  /** Whether a source uses the object itself, as the compiler reads it (a comment or a string is not a use). */
  function usesTheWholeObject(source: string): boolean {
    let found = false;
    const visit = (node: ts.Node): void => {
      if (ts.isPropertyAccessExpression(node) && node.name.text === "env" && ts.isMetaProperty(node.expression)) {
        const user = node.parent;
        const named = (ts.isPropertyAccessExpression(user) && user.expression === node)
          || (ts.isElementAccessExpression(user) && user.expression === node && ts.isStringLiteralLike(user.argumentExpression));
        if (!named) found = true;
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile("module.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
    return found;
  }

  it("tells a named setting from the whole object", () => {
    expect(usesTheWholeObject('const a = import.meta.env.MODE; const b = import.meta.env["VITE_API_URL"]; // import.meta.env')).toBe(false);
    expect(usesTheWholeObject("start(import.meta.env);")).toBe(true);
    expect(usesTheWholeObject("const on = import.meta.env[NAME];")).toBe(true);
    expect(usesTheWholeObject("const { MODE } = import.meta.env;")).toBe(true);
  });

  it("are each named, never passed whole", async () => {
    const root = resolve("src");
    const files = (await readdir(root, { recursive: true }))
      .filter((file) => /\.tsx?$/u.test(file) && !file.endsWith(".d.ts") && !/__tests__|__fixtures__/u.test(file));
    expect(files.length).toBeGreaterThan(500);
    const whole: string[] = [];
    for (const file of files) {
      const source = await readFile(join(root, file), "utf-8");
      if (source.includes("import.meta.env") && usesTheWholeObject(source)) whole.push(file.replaceAll("\\", "/"));
    }
    expect(whole).toEqual([]);
  });
});
