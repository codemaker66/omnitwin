// Moves this process's clock on by DAYS_ON whole days, and no other program's: the stack then says it is that day.
// A test that sets Date.now itself still has its way.
const Real = Date;
const by = Number(process.env.DAYS_ON ?? "0") * 86_400_000;
const now = Real.now.bind(Real);
Real.now = () => now() + by;
globalThis.Date = new Proxy(Real, {
  construct: (target, args, as) => Reflect.construct(target, args.length === 0 ? [now() + by] : args, as),
  apply: () => new Real(now() + by).toString(),
});
