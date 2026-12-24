// the app's own test settings, and after them the setup that makes every drawing slow
import { mergeConfig } from "vitest/config";
import base from "./vitest.config.js";

export default mergeConfig(base, { test: { setupFiles: ["./busy-machine.setup.ts"] } });
