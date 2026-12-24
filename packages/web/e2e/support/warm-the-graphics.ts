import { sayTheGraphicsAreWarm, toTheLog } from "./warm-the-server.js";

/** The global setup of a run against the built app: nothing there is transformed on first use, so only the capture
 *  cases' graphics libraries are read before the first case (warm-the-server.ts says why). */
export default async function warmTheGraphics(): Promise<void> {
  toTheLog(await sayTheGraphicsAreWarm());
}
