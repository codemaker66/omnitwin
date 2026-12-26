import { vi } from "vitest";

// The machine's searches, every order of what can happen next and a crash between any two effects, over the device's real records.
vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inAWorld }));

await import("../protocol/crash-points.test.js");
await import("../protocol/explore.save.test.js");
await import("../protocol/explore.send.test.js");
await import("../protocol/explore.tabs.test.js");
