// dependency-cruiser rules for the T-798 audit: circular dependencies only.
// Run once per package with --include-only "^packages/<name>/src/" and that
// package's tsconfig (see .github/workflows/audit-instruments.yml), so each
// report holds that package's own modules and nothing from node_modules.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular-at-runtime",
      comment:
        "A cycle made only of static value imports: these modules evaluate each other while loading, so an import can be read before it is initialised.",
      severity: "error",
      from: {},
      to: {
        circular: true,
        viaOnly: { dependencyTypesNot: ["type-only", "dynamic-import"] },
      },
    },
    {
      name: "no-circular",
      comment:
        "Any cycle, including ones that pass through a type-only or dynamic import (a design smell rather than a load-order hazard).",
      severity: "warn",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: {
      path: "(^|/)(dist|coverage|node_modules)/|/__tests__/|\\.(test|spec)\\.(ts|tsx|mts|cts|js|mjs)$|^packages/web/src/test/",
    },
    moduleSystems: ["es6", "cjs"],
    // Needed to tell type-only imports apart (the runtime rule above).
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default"],
      mainFields: ["module", "main"],
    },
    skipAnalysisNotInRules: true,
  },
};
