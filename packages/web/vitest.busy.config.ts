import { mergeConfig } from "vitest/config";
import base from "./vitest.config";

// Lab only: every page test as if on a busy machine.
export default mergeConfig(base, { test: { setupFiles: ["./src/test/busy-machine.setup.ts"], testTimeout: 60000, hookTimeout: 60000 } });
