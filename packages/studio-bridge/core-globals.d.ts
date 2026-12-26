// What the core may use beside the language itself: the one thing that every browser, worker and Node have alike.
// Read by tsconfig.core.json alone, which knows no page. Anything else the core needs from outside is a port.
declare class TextEncoder {
  encode(text: string): Uint8Array;
}
