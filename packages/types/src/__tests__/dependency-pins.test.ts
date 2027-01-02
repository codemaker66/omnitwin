import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

type DependencyMap = Record<string, string>;

interface PackageManifest {
  readonly dependencies?: DependencyMap;
  readonly devDependencies?: DependencyMap;
  readonly peerDependencies?: DependencyMap;
  readonly optionalDependencies?: DependencyMap;
  /** `pnpm.overrides`: what every dependent resolves a package to, whatever range it asks for. */
  readonly pnpmOverrides?: DependencyMap;
}

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, "../../../..");

const MANIFESTS = [
  "packages/api/package.json",
  "packages/types/package.json",
  "packages/web/package.json",
] as const;

const EXACT_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readDependencyMap(value: unknown): DependencyMap | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) throw new Error("Dependency block is not an object");

  const entries = Object.entries(value).map(([name, specifier]) => {
    if (typeof specifier !== "string") {
      throw new Error(`Dependency ${name} has a non-string specifier`);
    }
    return [name, specifier] as const;
  });

  return Object.fromEntries(entries);
}

async function readManifest(relativePath: string): Promise<PackageManifest> {
  const raw = await readFile(path.join(REPO_ROOT, relativePath), "utf-8");
  const parsed = JSON.parse(raw) as unknown;
  if (!isRecord(parsed)) throw new Error(`${relativePath} is not a JSON object`);
  const pnpm = parsed["pnpm"];

  return {
    dependencies: readDependencyMap(parsed["dependencies"]),
    devDependencies: readDependencyMap(parsed["devDependencies"]),
    peerDependencies: readDependencyMap(parsed["peerDependencies"]),
    optionalDependencies: readDependencyMap(parsed["optionalDependencies"]),
    pnpmOverrides: isRecord(pnpm) ? readDependencyMap(pnpm["overrides"]) : undefined,
  };
}

function directDependencyBlocks(manifest: PackageManifest): readonly DependencyMap[] {
  return [
    manifest.dependencies,
    manifest.devDependencies,
    manifest.peerDependencies,
    manifest.optionalDependencies,
  ].filter((block): block is DependencyMap => block !== undefined);
}

function isAllowedSpecifier(specifier: string): boolean {
  return specifier === "workspace:*" || EXACT_VERSION_PATTERN.test(specifier);
}

describe("direct dependency reproducibility", () => {
  it("pins every direct workspace package dependency to an exact version", async () => {
    const violations: string[] = [];

    for (const manifestPath of MANIFESTS) {
      const manifest = await readManifest(manifestPath);
      for (const block of directDependencyBlocks(manifest)) {
        for (const [name, specifier] of Object.entries(block)) {
          if (!isAllowedSpecifier(specifier)) {
            violations.push(`${manifestPath} ${name}: ${specifier}`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("keeps the native Three renderer matrix pinned together", async () => {
    const web = await readManifest("packages/web/package.json");

    expect(web.dependencies?.["@sparkjsdev/spark"]).toBeUndefined();
    expect(web.dependencies?.["three"]).toBe("0.186.0");
    expect(web.devDependencies?.["@types/three"]).toBe("0.186.0");
    expect(web.dependencies?.["@react-three/fiber"]).toBe("8.18.0");
    expect(web.dependencies?.["@react-three/drei"]).toBe("9.122.0");
  });

  it("keeps auth and build tooling on exact audited pins", async () => {
    const root = await readManifest("package.json");
    const api = await readManifest("packages/api/package.json");
    const web = await readManifest("packages/web/package.json");

    expect(api.dependencies?.["@clerk/backend"]).toBe("3.4.1");
    // The API reads the session token itself (@clerk/backend). Nothing imported this one, and the image carried it.
    expect(api.dependencies?.["@clerk/fastify"]).toBeUndefined();
    // 6.11.0 audited with the OAuth consent route work (9fcfe339, 2026-06-25).
    expect(web.dependencies?.["@clerk/react"]).toBe("6.11.0");
    // 6.4.6 is the first 6.x past GHSA-p4f5-76q4-ffq7 (network-exposed development server,
    // 2026-12-16), after 6.4.5 for GHSA-8g5g-mxqh-grgj (server.fs.deny bypassed with queries,
    // 2026-10-29) and 6.4.4 for GHSA-698v-4r3x-3vcv (launch-editor, 2026-10-20).
    expect(web.devDependencies?.["vite"]).toBe("6.4.6");
    // The root override decides which vite every dependent resolves to, so it moves with the pin.
    expect(root.pnpmOverrides?.["vite"]).toBe("6.4.6");
    // Past GHSA-42h4-gpjh-8xhf and four more in domutils up to 4.0.2 (2026-12-22). No 3.x has the
    // fix; the mail renderer's htmlparser2 8 asks for 3.x, so the override moves it a major on.
    expect(root.pnpmOverrides?.["domutils@<4.1.0"]).toBe("4.1.2");
    // Past GHSA-p9q2-3w37-w9wr in minimatch 11.0.0 to 11.0.24 and GHSA-j45f-28x4-x885 up to 11.0.30
    // (2026-12-30). glob 15.0.20 asks for 11.0.31 at least. minimatch asks for
    // brace-expansion ^5.1.6; an override is laid over that range in silence, so the two move together.
    expect(root.pnpmOverrides?.["minimatch@>=7.0.0 <11.0.31"]).toBe("11.0.31");
    expect(root.pnpmOverrides?.["brace-expansion@>=4"]).toBe("5.1.6");
    // Past GHSA-rx28-c24h-x234 and GHSA-w7p6-25gg-jppr (8.23.2) and GHSA-8862-65x6-997w and
    // GHSA-25qv-j4h4-x525 (8.23.4) in ws, which carries the live connections (2026-12-30).
    expect(root.pnpmOverrides?.["ws@>=8.0.0 <8.23.4"]).toBe("8.23.4");
    // Past GHSA-2xrw-5p2q-h55j in js-yaml, and GHSA-c2rc-mfgr-7g6v, GHSA-hp5p-9wvv-f553 and
    // GHSA-ph72-6qx5-m2gq in glob (2026-12-30). No 14.x has the last fix, so the override moves the
    // web build's Sentry plug-in and the mail preview, which ask for older ones, a major on.
    expect(root.pnpmOverrides?.["js-yaml"]).toBe("4.3.3");
    expect(root.pnpmOverrides?.["glob@>=9.0.0 <15.0.20"]).toBe("15.0.20");
    // 4.1.12 is the first release past GHSA-qxg6-89mg-rqv8 and the @vitest/mocker
    // backslash-traversal advisory (2026-10-22).
    expect(web.devDependencies?.["vitest"]).toBe("4.1.12");
    expect(api.devDependencies?.["vitest"]).toBe("4.1.12");
  });
});
