import { defineConfig } from "vitest/config";
import base from "./vitest.config";

// The package's own test settings with one more setup file in front: the slow, busy machine (see that file).
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    setupFiles: ["./zz-lab-slow-machine-setup.tsx", ...(Array.isArray(base.test?.setupFiles) ? base.test.setupFiles : [])],
  },
});
