// ---------------------------------------------------------------------------
// Where a journeys run lives: three pinned addresses, all on this machine.
// The web app is served on its own port, so a run never attaches to another
// suite's server; the stack listens on the other two (its API, and its control
// port, which answers for the providers of mail and of card payments and hands
// out the seed's manifest). The stack pins the same numbers on its side.
// ---------------------------------------------------------------------------

export const WEB_PORT = 5183;
export const WEB_ORIGIN = `http://127.0.0.1:${String(WEB_PORT)}`;
export const API_ORIGIN = "http://127.0.0.1:3183";
export const CONTROL_ORIGIN = "http://127.0.0.1:3184";
