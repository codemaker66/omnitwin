/** For zod, with an answer of the API. The first time zod checks something, it otherwise writes a function for every
 *  object in it and has the browser compile them. That pays where the same is checked many times over; an answer is
 *  checked once or twice, as its page opens. What is found is the same either way. */
export const CHECKED_AS_IT_IS = { jitless: true } as const;
