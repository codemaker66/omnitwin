import { createBridge } from "../core/protocol/bridge.js";
import { createDeviceRecords } from "../core/records/device-records.js";
import type { StudioPort } from "../ports/index.js";
import type { Outcome } from "../ports/studio-surface.js";
import type { Leave } from "./page.js";
import { browserParts, deviceParts, type BrowserWindow, type PageSettings } from "./parts.js";

/** What Studio's first module asks for, before any other module of Studio's runs. */
export interface OpenRequest {
  /** The plan's id or its six-character code, as the page's address has it. */
  readonly ref: string;
  readonly page: "3d" | "2d";
  /** Studio's own reading of a room record. */
  readonly decode: StudioPort["decode"];
  readonly leave?: Leave;
  /** Studio's build, sent beside each save. */
  readonly version?: string;
}
export type Open = (request: OpenRequest) => Promise<Outcome>;

/** The platform takes up to eighty characters, and not none (PlanSaveRequest). */
const VERSION_LIMIT = 80;
const NOT_SAID = "not said";

/** One page opens one plan, once: asked for the same one again it gives the same answer, and it never opens a second. */
export function opener(page: BrowserWindow, settings: PageSettings, bridgeVersion: string): Open {
  let first: { readonly ref: string; readonly answer: Promise<Outcome> } | null = null;
  return (request) => {
    if (first !== null) return first.ref === request.ref ? first.answer : Promise.reject(new Error("This page has a plan open already"));
    const answer = openIn(page, settings, bridgeVersion, request);
    first = { ref: request.ref, answer };
    return answer;
  };
}

async function openIn(page: BrowserWindow, settings: PageSettings, bridgeVersion: string, { ref, page: which, decode, leave, version = "" }: OpenRequest): Promise<Outcome> {
  const own = deviceParts(page);
  const records = createDeviceRecords(own);
  const studio: StudioPort = { decode, busy: null, version: version.trim().slice(0, VERSION_LIMIT) || NOT_SAID };
  const ports = browserParts(page, settings, own, { studio, leave, knowsSomebody: records.lastPerson() !== null });
  return createBridge(ports, records, { bridgeVersion }).open({ ref, page: which });
}
