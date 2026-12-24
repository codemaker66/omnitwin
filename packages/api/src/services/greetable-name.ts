// ---------------------------------------------------------------------------
// Which names a letter greets by. An enquirer can leave their name out and be
// filed under an email address or a phone number, and "Dear 07700," is no
// greeting: whatever writes to them asks here first, and says "Hello,".
// ---------------------------------------------------------------------------

/**
 * A name a letter greets by: at most 60 characters, all of them letters and their marks,
 * spaces, hyphens, straight or curly apostrophes and full stops, a letter
 * among them. The reply goes in the venue's name to an address nobody has
 * confirmed, so a "name" holding digits, '@', '/' or ':' (a phone number, an
 * address, a link) is never repeated to it.
 */
const GREETABLE_NAME = /^(?=[^\p{L}]*\p{L})[\p{L}\p{M} '’.-]{1,60}$/u;

/**
 * A full stop that joins two words, as in a web address: letters, a hyphen
 * and a full stop are enough to write one ("th-deposit.example"), and mail
 * programs make a link of it. A name's own stops end a word ("Dr. Grant",
 * "Jr.") or follow an initial ("J.R.R. Tolkien"). So a stop followed by
 * anything but the end, a space, a hyphen, or one initial with its own stop
 * means the name is not repeated; "Dr.Smith" is greeted "Hello," for it.
 */
const JOINING_STOP = /\.(?!$|[ -]|\p{L}\p{M}*\.)/u;

/** Whether a letter may greet somebody by this. */
export function readsAsAName(name: string): boolean {
  return GREETABLE_NAME.test(name) && !JOINING_STOP.test(name);
}
