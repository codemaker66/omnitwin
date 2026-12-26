/**
 * Studio is told something, or asked. What it throws then is Studio's own, and the page reports it as it reports any
 * other error: no save, no change and no reload of the bridge's is left half done for it.
 */
export function toStudio(call: () => void): void {
  try {
    call();
  } catch (error) {
    (globalThis as { reportError?: (error: unknown) => void }).reportError?.(error);
  }
}
