// The browser half as a page has it, hung on the window for the cases in real-browsers.mjs. Measuring only.
import { browserParts, deviceParts } from "../packages/studio-bridge/src/browser/parts.js";

const api = new URLSearchParams(location.search).get("api") ?? "";
const parts = browserParts(window, { api, signInKey: "" }, deviceParts(window), { studio: { decode: () => null, busy: null, version: "lab" }, knowsSomebody: false });
Object.assign(window, { half: parts });
