// Rules for a page that isn't ours (an outside website, read through the
// browser add-on): nothing it says about itself is believed. A provider
// started with `outside: true` uses them; our own pages never do.
//
// - The assistant reads what a person can see. Text that is transparent (no
//   opacity, no colour, the colour of its ground), tiny, clipped away, off
//   the page or covered by something else is dropped (visibleText). The
//   `hidden` and `aria-hidden` attributes hide nothing: what shows is read.
// - A label meant for screen readers (aria-label, aria-labelledby, alt,
//   title, hidden text) is kept only when a control has no visible words,
//   and is then marked "not shown on screen". When a control's name differs
//   from the words it shows, the node says what the screen shows.
// - What can't be read is one closed box that says so: a frame (another
//   site's or not), a closed shadow root, a part the page left out
//   (data-pap-omit, or the shell's own data-pikko-protected used by a page).
//   Open shadow DOM is read.
// - Card numbers, expiry dates, security codes and bank accounts are
//   secure, found by autocomplete, then by the field's name, id and labels,
//   and by a value that passes the card-number check.
// - A press (or any verb that acts) is checked as it starts: the host's
//   `expect` (name, visible words, link or form address, as it judged them)
//   must still hold, and the element must be on top at its centre.
//
// Marks. What Plutos says about a node of an outside page goes in front of
// its description, each between ⟦ and ⟧. A page can never write those two
// characters: they are taken out of every string read from it (scrub), so
// every ⟦…⟧ in a description is ours:
//
//   ⟦the screen shows: WORDS⟧  the control's name differs from what it shows
//   ⟦not shown on screen⟧      the control shows no words; its name is a
//                               label for screen readers
//   ⟦goes to: URL⟧             a link's address
//   ⟦form sends to: URL⟧       the address of the form a button submits
//   ⟦shape: submit|search⟧     what the control does, whatever it says
//   ⟦risk at least: RISK⟧      the highest of the page's data-pap-risk and
//                               the shape (a submit is send, except a plain
//                               search): a floor, never a ceiling
//
// The host builds an invoke's `expect` from the node it judged with
// expectFromNode, and the page checks it with the same function.
import type { Risk } from "./types";

/** What the host judged, sent with an invoke on an outside page: the node's
 * name, the words it showed ("" for none) and its link or form address ("" for
 * none), as expectFromNode reads them off the node. */
export interface InvokeExpect {
  name: string;
  shown: string;
  address: string;
}

export type Shape = "submit" | "search" | "link" | "other";

const OPEN = "⟦";
const CLOSE = "⟧";
export const MARK_OPEN = OPEN;
export const MARK_CLOSE = CLOSE;
const mark = (s: string) => `${OPEN}${s}${CLOSE}`;
export const MARKS = {
  screenShows: (words: string) => mark(`the screen shows: ${words}`),
  notShown: mark("not shown on screen"),
  link: (url: string) => mark(`goes to: ${url}`),
  form: (url: string) => mark(`form sends to: ${url}`),
  shape: (s: Shape) => mark(`shape: ${s}`),
  risk: (r: Risk) => mark(`risk at least: ${r}`),
} as const;

/** The names Plutos gives what it can't read. */
export const BOX = {
  frame: (host: string) => `Part of this page belongs to ${host}`,
  unreadable: "A part of this page that can't be read",
  leftOut: "Something here was left out by the page",
} as const;

/** Words of a page with the mark brackets taken out: a page can't write a
 * mark of ours. */
export function scrub(s: string): string {
  return s.replace(/[⟦⟧]/g, " ");
}

/** Words compared as a person reads them: case, spacing and punctuation
 * aside. */
export function sameWords(a: string, b: string): boolean {
  const norm = (s: string) =>
    s
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  return norm(a) === norm(b);
}

/** What the host expects of a node it judged: read off its name and the
 * marks in its description. */
export function expectFromNode(name: string, description: string): InvokeExpect {
  const get = (prefix: string): string | undefined => {
    const at = description.indexOf(`${OPEN}${prefix}`);
    if (at < 0) return undefined;
    const end = description.indexOf(CLOSE, at);
    return end < 0 ? undefined : description.slice(at + OPEN.length + prefix.length, end);
  };
  const screen = get("the screen shows: ");
  const notShown = description.includes(MARKS.notShown);
  const address = get("goes to: ") ?? get("form sends to: ") ?? "";
  return { name, shown: screen ?? (notShown ? "" : name), address };
}

/** A well-formed expect, or undefined. */
export function readExpect(v: unknown): InvokeExpect | undefined {
  if (!v || typeof v !== "object") return undefined;
  const e = v as Record<string, unknown>;
  if (typeof e.name !== "string" || typeof e.shown !== "string" || typeof e.address !== "string") return undefined;
  return { name: e.name, shown: e.shown, address: e.address };
}

/** Whether what the page shows now is what was judged: the same name and
 * address, and the same visible words as a person reads them. */
export function sameExpect(judged: InvokeExpect, now: InvokeExpect): boolean {
  return judged.name === now.name && judged.address === now.address && sameWords(judged.shown, now.shown);
}
