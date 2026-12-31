/**
 * `pnpm run <script> -- <arguments>` forwards the separator as a literal
 * argument, so the `--` words at the very start are dropped before anything is
 * read. A `--` anywhere later was typed by a person and is left for the parser
 * to refuse.
 */
export function withoutLeadingSeparators(args: readonly string[]): readonly string[] {
  const start = args.findIndex((argument) => argument !== "--");
  return start === -1 ? [] : args.slice(start);
}
