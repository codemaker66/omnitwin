import { vi } from "vitest";

// The machine's own cases, as they stand, over the device's real records: every page, clash, removal, tab and clock.
vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inASession }));

await import("../protocol/judge.test.js");
await import("../protocol/page.test.js");
await import("../protocol/people.test.js");
await import("../protocol/before-sign-in.test.js");
await import("../protocol/clash.test.js");
await import("../protocol/settle.test.js");
await import("../protocol/tabs.test.js");
await import("../protocol/timing.test.js");
await import("../protocol/traces.test.js");
await import("../protocol/versions.test.js");
await import("../protocol/removals.t8.test.js");
await import("../protocol/same-revision.test.js");
await import("../protocol/sending.test.js");
await import("../protocol/to-account.test.js");
await import("../protocol/only-what-they-saw.test.js");
await import("../protocol/words-stay-out.test.js");
await import("../protocol/words-in-copies.test.js");
