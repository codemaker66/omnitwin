import { ApiError } from "./client.js";

/** An API from before `seen` answers it with a 400 naming it as a key it does
 *  not know (its schemas are strict). Only that answer: any other 400 is a
 *  refusal like any other. The web and the API go live minutes apart, in
 *  either order, so a change that says what the person saw may meet one. */
export function refusedSeenAsUnknownField(caught: unknown): boolean {
  if (!(caught instanceof ApiError) || caught.status !== 400 || caught.code !== "VALIDATION_ERROR") return false;
  const issues: unknown = caught.details;
  return Array.isArray(issues) && issues.some((issue: unknown) => typeof issue === "object" && issue !== null
    && "code" in issue && issue.code === "unrecognized_keys"
    && "keys" in issue && Array.isArray(issue.keys) && issue.keys.includes("seen"));
}
