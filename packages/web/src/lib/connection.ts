// ---------------------------------------------------------------------------
// What the browser says about the connection (navigator.connection), for code
// that spends the visitor's data before they have asked for anything. Chromium
// answers; Safari and Firefox have no such setting to read, and count as an
// ordinary connection.
// ---------------------------------------------------------------------------

function connection(): object | null {
  const found: unknown = (navigator as { readonly connection?: unknown }).connection;
  return typeof found === "object" && found !== null ? found : null;
}

/** Whether the browser says Data Saver is on; false where it cannot say. */
export function dataSaverOn(): boolean {
  const found = connection();
  return found !== null && "saveData" in found && found.saveData === true;
}

/** Whether the browser measures the line as 3G or worse; false where it cannot say. */
export function connectionIsSlow(): boolean {
  const found = connection();
  return found !== null && "effectiveType" in found && typeof found.effectiveType === "string" && found.effectiveType !== "4g";
}
