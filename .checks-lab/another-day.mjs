// Moves this process's clock on by DAYS_ON whole days, and no other program's: the stack then says it is that day.
const Real = Date;
const by = Number(process.env.DAYS_ON ?? "0") * 86_400_000;
globalThis.Date = new Proxy(Real, {
  construct: (target, args, as) => Reflect.construct(target, args.length === 0 ? [Real.now() + by] : args, as),
  apply: () => new Real(Real.now() + by).toString(),
  get: (target, key) => (key === "now" ? () => Real.now() + by : Reflect.get(target, key)),
});
