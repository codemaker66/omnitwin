import { useSyncExternalStore } from "react";
import { readOnlineStatus, subscribeOnlineStatus } from "../lib/online-status.js";

/** Whether the browser has a network, kept current from its online/offline events. */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribeOnlineStatus, readOnlineStatus);
}
