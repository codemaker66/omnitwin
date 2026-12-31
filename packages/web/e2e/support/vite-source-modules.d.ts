// Live-stack specs import the planner's own store modules inside the page,
// by the URL Vite serves them at (one module instance per URL, so the spec
// and the app share state). TypeScript cannot resolve those URLs; each spec
// narrows the import to the small typed surface it uses.
declare module "/src/stores/*";
// The app's calls to its API, for a save from a page with no planner on it (planner-work-survives).
declare module "/src/api/*";
// The editor's modules, for the bridge's autosave delay override
// (planner-work-survives). Only a wildcard pattern matches a rooted name like
// these: an exact declaration of "/src/.../EditorBridge.tsx" never does (TS2307).
declare module "/src/components/editor/*";
// The planner's commands and the lines it reads a held note by (planner-held-notes).
declare module "/src/lib/*";
// The Grand Assembly's recall store, for the opening's timeline (grand-assembly).
declare module "/src/floor/*";
