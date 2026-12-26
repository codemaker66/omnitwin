// The kit for Studio's own tests (the interface, section 13.1): the same `open` as the real bridge's over a platform
// and a device that are made up, what drives them, and the checks. scripts/pack-kit.mjs makes one file of it.
export { open, control } from "./fake.js";
export { checks, proposed } from "./checks.js";
export { ROW_NAMES as rows } from "./rows.js";
export { FORM_NAMES as forms } from "./forms.js";
