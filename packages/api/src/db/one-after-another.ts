/**
 * Queries run one after another, for a reader that may be handed a transaction: a transaction is one client,
 * and a client takes one query at a time (pg 9 refuses a second while the first runs). drizzle's queries start
 * only when awaited, so each here starts once the one before it has answered.
 */
export async function oneAfterAnother<T extends readonly PromiseLike<unknown>[]>(
  queries: readonly [...T],
): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  const answers: unknown[] = [];
  for (const query of queries) answers.push(await query);
  return answers as { -readonly [K in keyof T]: Awaited<T[K]> };
}
