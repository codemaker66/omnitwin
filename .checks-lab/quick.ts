
// Lab only: a machine ten times slower than its own clock. Every wait of 300 ms or more that the PRODUCT itself asks for is a tenth as long;
// the tests' own waits and limits stay as they are. What turns red here is a test that a slow machine turns red by itself.
{
  const FROM = 300, BY = 10;
  const wait = globalThis.setTimeout, again = globalThis.setInterval;
  const product = (): boolean => {
    const limit = Error.stackTraceLimit; Error.stackTraceLimit = 8;
    // Who asked: the first line of the stack that is not this file's own.
    const at = (new Error().stack ?? "").split("\n").slice(1).find((line) => !line.includes("vitest-setup")) ?? "";
    Error.stackTraceLimit = limit;
    return at.includes("/packages/web/src/") && !/__tests__|\/src\/test\/|\.test\./u.test(at);
  };
  const shorter = (ms: unknown): number => {
    const asked = typeof ms === "number" ? ms : 0;
    return asked >= FROM && product() ? asked / BY : asked;
  };
  globalThis.setTimeout = ((then: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) => wait(then, shorter(ms), ...rest)) as unknown as typeof setTimeout;
  globalThis.setInterval = ((then: (...a: unknown[]) => void, ms?: number, ...rest: unknown[]) => again(then, shorter(ms), ...rest)) as unknown as typeof setInterval;
}
