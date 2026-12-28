import { vi } from "vitest";
import { eventDetails } from "../protocol/event-details.js";

// Over the device's real records: Studio keeps an event in a record of its own, with remarks that never leave the device.
vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inASession }));

eventDetails();
