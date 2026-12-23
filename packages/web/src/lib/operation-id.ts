/**
 * A v4 UUID for one piece of work done on the floor (a tap, a report), minted
 * once when it is made and kept with it on the device, so that it is known by
 * that id and nothing else: never by the device's clock, which two taps can
 * share and which can step back. A page served without a secure context has no
 * randomUUID, but it has getRandomValues, so the id is as random there.
 */
export function newOperationId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
