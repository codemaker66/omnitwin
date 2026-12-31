/**
 * The six characters that a plan can be opened by, as somebody typed them: what was read out to them may come back in
 * capitals. Null for anything else, a plan's id above all. The letters are ShortCodeSchema's (@omnitwin/types), written
 * out here so that the site's first file does not carry the schema; a test holds the two together.
 */
export function planShortCode(typed: string | undefined): string | null {
  const code = typed?.trim().toLowerCase() ?? "";
  return /^[2-9a-hj-km-np-z]{6}$/u.test(code) ? code : null;
}
