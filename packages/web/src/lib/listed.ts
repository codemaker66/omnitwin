/** "Kitchen", "Kitchen and Bar", "Kitchen, Bar and Cellar". */
export function listed(names: readonly string[]): string {
  const last = names.at(-1) ?? "";
  return names.length < 2 ? last : `${names.slice(0, -1).join(", ")} and ${last}`;
}
