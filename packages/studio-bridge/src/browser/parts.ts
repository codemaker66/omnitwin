import type { Ports, StudioPort } from "../ports/index.js";
import { browserClaims } from "./claims.js";
import { browserClock } from "./clock.js";
import { browserDevice } from "./device.js";
import { browserFiles } from "./files.js";
import { browserLargeStore } from "./large.js";
import { browserLine } from "./line.js";
import { browserLock } from "./lock.js";
import { browserNetwork } from "./network.js";
import { browserPage, type Leave } from "./page.js";
import { signInScript } from "./sign-in-script.js";
import { librarySignIn, maybeSignedIn, nobodySignedIn, signedInHere, type SignInLibrary } from "./sign-in.js";

/** What the build writes into the module. Neither is a secret: both stand in the web application's own pages. */
export interface PageSettings {
  /** The API's own address, with no slash at its end. */
  readonly api: string;
  readonly signInKey: string;
}
export interface PageRequest {
  readonly studio: StudioPort;
  readonly leave?: Leave;
  /** Whether this browser remembers a person who worked here. */
  readonly knowsSomebody: boolean;
}
export type BrowserWindow = Window & typeof globalThis & { readonly Clerk?: SignInLibrary };

/** A random id (version 4) of the browser's own source, which every page has. `crypto.randomUUID` is newer than some that open Studio. */
export function randomId(random: (bytes: Uint8Array) => void): string {
  const bytes = new Uint8Array(16);
  random(bytes);
  const hex = Array.from(bytes, (byte, at) => (at === 6 ? (byte & 0x0f) | 0x40 : at === 8 ? (byte & 0x3f) | 0x80 : byte).toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** What a page may not even ask for is not there. */
function given<T>(ask: () => T): T | undefined {
  try {
    return ask();
  } catch {
    return undefined;
  }
}

/** What the device's records stand on. They come first: they know whether somebody has worked here. */
export type DeviceParts = Pick<Ports, "device" | "large" | "clock">;
export const deviceParts = (page: BrowserWindow): DeviceParts => ({
  device: browserDevice(page),
  large: browserLargeStore(given(() => page.indexedDB)),
  clock: browserClock(),
});

/** 32 random bytes, in the letters an address may hold: what the platform takes as a link's secret part. */
export function randomToken(random: (bytes: Uint8Array) => void): string {
  const bytes = new Uint8Array(32);
  random(bytes);
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** The bridge's parts, from the page's own window. */
export function browserParts(page: BrowserWindow, settings: PageSettings, own: DeviceParts, { studio, leave, knowsSomebody }: PageRequest): Ports {
  const pagePort = browserPage(page, leave);
  const random = (bytes: Uint8Array): void => { page.crypto.getRandomValues(bytes); };
  // Whoever has never signed in here opens their plan without waiting for a library that has nothing to say of them.
  const cookies = (): string => given(() => page.document.cookie) ?? "";
  const here = signedInHere(cookies);
  const library = knowsSomebody || maybeSignedIn(cookies())
    ? signInScript(settings.signInKey, { document: page.document, library: () => page.Clerk })
    : null;
  return {
    ...own,
    network: browserNetwork({ api: settings.api, fetch: (address, init) => page.fetch(address, init), visible: () => pagePort.visible() }),
    line: browserLine(settings.api, (address) => new page.WebSocket(address), random),
    lock: browserLock(given(() => page.navigator.locks)),
    signIn: library === null ? nobodySignedIn(here) : librarySignIn(library, here),
    page: { ...pagePort, ...browserFiles(page) },
    studio,
    claims: browserClaims(own.device, random),
    newId: () => randomId(random),
    newLinkToken: () => randomToken(random),
  };
}
