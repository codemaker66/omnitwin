// The command `pnpm --filter @omnitwin/credit-runner shift` runs: it always
// runs runShift, however its path was spelled (through a junction or symlink
// too). cli.ts only defines it, so tests can import it without starting anything.
import { describeError } from "../task.js";
import { processDeps, runShift } from "./cli.js";

runShift(process.argv.slice(2), processDeps()).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`shift: ${describeError(error)}\n`);
    process.exitCode = 1;
  },
);
