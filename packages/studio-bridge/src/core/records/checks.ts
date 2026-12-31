import { isFields } from "./studio-texts.js";

// ---------------------------------------------------------------------------
// What was written to a browser's storage is read whole or not at all: each
// part by the kind of thing it is.
// ---------------------------------------------------------------------------

export type Check = (value: unknown) => boolean;

export const text: Check = (value) => typeof value === "string";
export const yesOrNo: Check = (value) => typeof value === "boolean";
export const number: Check = (value) => Number.isFinite(value);
export const count: Check = (value) => Number.isSafeInteger(value) && Number(value) >= 0;
export const time: Check = (value) => typeof value === "string" && !Number.isNaN(Date.parse(value));
export const anything: Check = () => true;
export const orNull = (check: Check): Check => (value) => value === null || check(value);
export const orAbsent = (check: Check): Check => (value) => value === undefined || check(value);
export const listOf = (check: Check): Check => (value) => Array.isArray(value) && value.every(check);
export const oneOf = (...words: readonly unknown[]): Check => (value) => words.includes(value);
/** One of the shared types' own words. */
export const known = (schema: { safeParse(value: unknown): { readonly success: boolean } }): Check => (value) => schema.safeParse(value).success;
/** Every field of the type, each by its own check. */
export type Checks<Shape> = { readonly [Field in keyof Shape]-?: Check };
export const shape = (checks: Readonly<Record<string, Check>>): Check =>
  (value) => isFields(value) && Object.entries(checks).every(([field, check]) => check(value[field]));
