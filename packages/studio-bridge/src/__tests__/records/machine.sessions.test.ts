import { vi } from "vitest";

// The machine's made-up sessions, with its own judge, over the device's real records.
vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inASession }));

await import("../protocol/sessions.test.js");
await import("../protocol/sessions.send.test.js");
await import("../protocol/sessions.event.test.js");
await import("../protocol/sessions.history.test.js");
await import("../protocol/sessions.account.test.js");
