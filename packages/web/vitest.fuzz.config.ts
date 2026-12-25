import base from "./vitest.config.js";

// The fuzzer of what people type and paste: the unit tests' own settings, with
// only the *.fuzz.ts files, which `test` and CI never list.
export default { ...base, test: { ...base.test, include: ["src/test/fuzz/*.fuzz.ts"] } };
