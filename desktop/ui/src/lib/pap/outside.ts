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

// ---------------------------------------------------------------------------
// Shape and risk
// ---------------------------------------------------------------------------

const RISK_ORDER: Risk[] = ["read", "change", "send", "delete", "spend"];
export const higher = (a: Risk, b: Risk): Risk => (RISK_ORDER.indexOf(a) >= RISK_ORDER.indexOf(b) ? a : b);

/** The form `el` submits, if pressing it submits one. */
function submits(el: Element): HTMLFormElement | null {
  if (el instanceof HTMLButtonElement) return el.type === "submit" ? el.form : null;
  if (el instanceof HTMLInputElement) return el.type === "submit" || el.type === "image" ? el.form : null;
  return null;
}

/** A form's own property, never a field of it that the page named the same
 * (`<input name="action">` shadows `form.action`). */
function formProp<K extends "action" | "elements">(form: HTMLFormElement, k: K): HTMLFormElement[K] {
  return Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, k)!.get!.call(form) as HTMLFormElement[K];
}
const attrOf = (e: Element, name: string) => Element.prototype.getAttribute.call(e, name);

/** The name a search box goes by. */
const SEARCH_NAMES = /^(q|query|search|search_query|s|k|keywords?|term|text|p|wd)$/i;

/** A plain search: a GET form with one place to type, which is a search box
 * or the form is marked as a search, and nothing else but choices. */
function plainSearch(form: HTMLFormElement): boolean {
  if ((attrOf(form, "method") ?? "get").trim().toLowerCase() !== "get") return false;
  const typed: HTMLInputElement[] = [];
  for (const f of formProp(form, "elements")) {
    if (f instanceof HTMLButtonElement || f instanceof HTMLSelectElement || f instanceof HTMLFieldSetElement) continue;
    if (f instanceof HTMLTextAreaElement || f instanceof HTMLObjectElement || f instanceof HTMLOutputElement) return false;
    if (!(f instanceof HTMLInputElement)) return false;
    const t = f.type;
    if (["hidden", "submit", "image", "button", "reset", "checkbox", "radio"].includes(t)) continue;
    if (t !== "text" && t !== "search") return false;
    typed.push(f);
  }
  if (typed.length !== 1) return false;
  const box = typed[0]!;
  const marked = attrOf(form, "role") === "search" || Element.prototype.closest.call(form, "search, [role=search]") !== null;
  return box.type === "search" || marked || SEARCH_NAMES.test(box.name);
}

/** What pressing `el` does, whatever it says: submits a form, runs a plain
 * search, follows a link, or something else. */
export function shapeOf(el: Element): Shape {
  const form = submits(el);
  if (form) return plainSearch(form) ? "search" : "submit";
  if ((el instanceof HTMLAnchorElement || el instanceof HTMLAreaElement) && el.hasAttribute("href")) return "link";
  return "other";
}

/** The address a link goes to, or the form a submit sends to ("" for
 * neither), as the browser resolves it, cut to ADDRESS_MAX code points. */
export function addressOf(el: Element): string {
  let url = "";
  if ((el instanceof HTMLAnchorElement || el instanceof HTMLAreaElement) && el.hasAttribute("href")) url = el.href;
  else {
    const form = submits(el);
    // A button's own formaction wins; without one, the form's address.
    if (form) url = el.hasAttribute("formaction") ? (el as HTMLButtonElement | HTMLInputElement).formAction : formProp(form, "action");
  }
  url = scrub(url).replace(/[\s\u0000-\u001f\u007f]+/g, "");
  const cps = [...url];
  return cps.length > ADDRESS_MAX ? cps.slice(0, ADDRESS_MAX).join("") : url;
}

const ADDRESS_MAX = 500;
const PAGE_RISKS = new Set<string>(["change", "send", "delete", "spend"]);

/** The lowest risk pressing `el` can be: the highest of what the page says
 * (data-pap-risk on it or around it, which only raises) and its shape (a
 * submit is send, except a plain search). */
export function riskFloor(el: Element, shape: Shape): Risk {
  let r: Risk = shape === "submit" ? "send" : "read";
  for (let e: Element | null = el; e; e = flatParent(e)) {
    const v = (e.getAttribute("data-pap-risk") ?? "").trim().toLowerCase();
    if (PAGE_RISKS.has(v)) r = higher(r, v as Risk);
  }
  return r;
}

// ---------------------------------------------------------------------------
// Secure fields
// ---------------------------------------------------------------------------

const CARD_AUTOCOMPLETE = /\bcc-(number|exp|exp-month|exp-year|csc)\b/i;
/** Names, ids and labels of card and bank fields, in the words pages use.
 * A word ends at anything but a letter, so "card_cvc" and "ccExp" count. */
const CARD_WORDS = new RegExp(
  [
    "card.?(number|no|num)",
    "cc.?(num|number|no|exp|csc|cvv|cvc)",
    "(credit|debit).?card",
    "<pan>",
    "<c(vc|vv|vn|sc|id)2?>",
    "security.?code",
    "card.?(code|verification)",
    "<expir(y|ation|es)",
    "<exp.?(date|month|year|mm|yy)",
    "<exp>",
    "<mm\\s*/?\\s*yy",
    "<iban>",
    "(account|acct).?(number|no|num)",
    "routing.?(number|no|num)",
    "sort.?code",
  ]
    .join("|")
    .replaceAll("<", "(?<![a-z])")
    .replaceAll(">", "(?![a-z])"),
  "i",
);

/** A card number: 13 to 19 digits, spaces or dashes between, that pass the
 * Luhn check. */
export function looksLikeCard(value: string): boolean {
  if (!/^[\d \-]{13,32}$/.test(value.trim())) return false;
  const d = value.replace(/\D/g, "");
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = d.charCodeAt(d.length - 1 - i) - 48;
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

/** A field for a card number, expiry, security code or bank account: by
 * autocomplete, then by its name, id and labels, then by its value. */
export function isCardField(el: Element): boolean {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) {
    return false;
  }
  if (el instanceof HTMLInputElement && ["checkbox", "radio", "submit", "button", "reset", "image", "file", "hidden", "range", "color"].includes(el.type)) {
    return false;
  }
  if (CARD_AUTOCOMPLETE.test(el.getAttribute("autocomplete") ?? "")) return true;
  const words = [el.getAttribute("name"), el.id, el.getAttribute("aria-label"), el.getAttribute("placeholder")];
  for (const l of el.labels ?? []) words.push(l.textContent);
  if (words.some((w) => w && CARD_WORDS.test(w))) return true;
  return !(el instanceof HTMLSelectElement) && looksLikeCard(el.value);
}

// ---------------------------------------------------------------------------
// The flat tree: open shadow roots and slots as they render
// ---------------------------------------------------------------------------

/** The element a node renders under: its slot, the host of the shadow root
 * it is at the top of, or its parent. */
export function flatParent(n: Node): Element | null {
  const slot = (n as Element | Text).assignedSlot;
  if (slot) return slot;
  const p = n.parentNode;
  if (p instanceof ShadowRoot) return p.host;
  return p instanceof Element ? p : null;
}

/** The nodes `el` renders, in order: an open shadow root's, a slot's
 * assigned nodes (or its fallback), or its children. */
export function flatChildren(el: Element): Node[] {
  if (el instanceof HTMLSlotElement) {
    const a = el.assignedNodes({ flatten: true });
    if (a.length) return a;
    return [...el.childNodes];
  }
  if (el.shadowRoot) return [...el.shadowRoot.childNodes];
  return [...el.childNodes];
}

/** `outer` is `inner` or renders it, across shadow roots. */
export function flatContains(outer: Element, inner: Node): boolean {
  for (let n: Node | null = inner; n; n = n instanceof Element || n instanceof Text ? flatParent(n) : n.parentNode) {
    if (n === outer) return true;
    if (n instanceof ShadowRoot) n = n.host;
  }
  return false;
}

/** A shadow root the page closed to us. The browser add-on sees it
 * (openOrClosedShadowRoot); elsewhere a custom element that has a box but
 * shows nothing of its own children is taken to have one. */
export function closedShadow(el: Element): boolean {
  if (el.shadowRoot) return false;
  const any = (el as Element & { openOrClosedShadowRoot?: ShadowRoot | null }).openOrClosedShadowRoot;
  if (any) return true;
  if (!el.localName.includes("-")) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  for (let c = el.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === Node.ELEMENT_NODE && (c as Element).getClientRects().length > 0) return false;
    if (c.nodeType === Node.TEXT_NODE && /\S/.test((c as Text).data)) {
      const range = document.createRange();
      range.selectNodeContents(c);
      if (range.getClientRects().length > 0) return false;
    }
  }
  return true;
}

const FRAME_TAGS = new Set(["IFRAME", "FRAME", "OBJECT", "EMBED", "PORTAL", "FENCEDFRAME"]);

/** An element that shows another document: never read. */
export function isFrame(el: Element): boolean {
  return FRAME_TAGS.has(el.tagName.toUpperCase());
}

/** The box's name for frame `el`: the site it belongs to, as the browser
 * gives the address, or "can't be read" for this site's own or one with no
 * site. */
export function frameName(el: Element): string {
  const src =
    el instanceof HTMLIFrameElement || el instanceof HTMLEmbedElement
      ? el.src
      : el instanceof HTMLObjectElement
        ? el.data
        : (el.getAttribute("src") ?? "");
  if (!src) return BOX.unreadable;
  try {
    const u = new URL(src, document.baseURI);
    if ((u.protocol === "https:" || u.protocol === "http:") && u.origin !== location.origin && u.hostname) {
      return BOX.frame(scrub(u.hostname));
    }
  } catch {
    // Not an address: nothing to name.
  }
  return BOX.unreadable;
}

// ---------------------------------------------------------------------------
// What a person can see
// ---------------------------------------------------------------------------

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Below this, a part is too faint to read. */
const MIN_OPACITY = 0.1;
/** Text smaller than this (CSS px) is too small to read. */
const MIN_FONT_PX = 6;
/** A text's visible part narrower or lower than this (CSS px) is nothing. */
const MIN_PX = 2;
/** Points of a text checked for something on top of it. */
const MAX_SAMPLES = 8;
/** Two colours this close (0-255 per channel) can't be told apart. */
const SAME_COLOUR = 10;
const SKIP = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "HEAD", "META", "LINK", "TITLE"]);
const ALL: Box = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };

const meet = (a: Box, b: Box): Box => ({
  left: Math.max(a.left, b.left),
  top: Math.max(a.top, b.top),
  right: Math.min(a.right, b.right),
  bottom: Math.min(a.bottom, b.bottom),
});
const big = (b: Box) => b.right - b.left >= MIN_PX && b.bottom - b.top >= MIN_PX;
const empty = (b: Box) => b.right <= b.left || b.bottom <= b.top;

/** What the nearest ancestor that contains an element of this position must
 * be: any block, a positioned one, or (for a fixed one) a transformed one,
 * failing which the window. */
function containerNeeded(position: string): "any" | "positioned" | "fixed" {
  return position === "fixed" ? "fixed" : position === "absolute" ? "positioned" : "any";
}

/** rgba() channels of a computed colour; alpha 1 when it has none. */
function rgba(c: string): [number, number, number, number] | null {
  if (c === "transparent") return [0, 0, 0, 0];
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/.exec(c);
  if (!m) return null;
  let a = m[4] === undefined ? 1 : Number.parseFloat(m[4]);
  if (m[4]?.endsWith("%")) a /= 100;
  return [Number(m[1]), Number(m[2]), Number(m[3]), a];
}

const hides = (v: string) => v === "hidden" || v === "clip";
const scrolls = (v: string) => v === "auto" || v === "scroll" || v === "overlay";

/** What a person can see of a page, for one walk: the answers are kept, so
 * the page's styles and layout are read once per element. Make a new one
 * when the page may have changed. */
export class Sight {
  private readonly styles = new Map<Element, CSSStyleDeclaration>();
  private readonly opacities = new Map<Element, number>();
  private readonly clips = new Map<Element, Box | null>();
  private readonly texts = new Map<Text, boolean>();
  private readonly range = document.createRange();
  private page: Box | null = null;

  style(el: Element): CSSStyleDeclaration {
    let s = this.styles.get(el);
    if (!s) {
      s = getComputedStyle(el);
      this.styles.set(el, s);
    }
    return s;
  }

  /** `el`'s opacity times every opacity around it. */
  opacity(el: Element): number {
    let o = this.opacities.get(el);
    if (o === undefined) {
      const own = Number.parseFloat(this.style(el).opacity);
      const p = flatParent(el);
      o = (Number.isFinite(own) ? own : 1) * (p ? this.opacity(p) : 1);
      this.opacities.set(el, o);
    }
    return o;
  }

  /** Too faint to see, whatever is in it. */
  faint(el: Element): boolean {
    return this.opacity(el) < MIN_OPACITY;
  }

  /** Where a person can ever see the page: its scrollable area, or the
   * window along an axis the page doesn't scroll. */
  private pageBox(): Box {
    if (this.page) return this.page;
    const html = document.documentElement;
    const se = document.scrollingElement ?? html;
    const hs = this.style(html);
    const bs = document.body ? this.style(document.body) : null;
    const clipX = hides(hs.overflowX) || (hs.overflowX === "visible" && bs !== null && hides(bs.overflowX));
    const clipY = hides(hs.overflowY) || (hs.overflowY === "visible" && bs !== null && hides(bs.overflowY));
    const w = Math.max(se.scrollWidth, innerWidth);
    const h = Math.max(se.scrollHeight, innerHeight);
    this.page = {
      left: clipX ? 0 : -scrollX,
      top: clipY ? 0 : -scrollY,
      right: clipX ? innerWidth : w - scrollX,
      bottom: clipY ? innerHeight : h - scrollY,
    };
    return this.page;
  }

  /** Where `el`'s own clip and clip-path let anything in it show; null for
   * nowhere. */
  private ownClip(el: Element, s: CSSStyleDeclaration): Box | null {
    let box = ALL;
    const clip = s.getPropertyValue("clip");
    const cp = s.getPropertyValue("clip-path");
    const clips = (s.position === "absolute" || s.position === "fixed") && clip !== "" && clip !== "auto";
    if (!clips && (cp === "" || cp === "none")) return box;
    const r = el.getBoundingClientRect();
    if (clips) {
      const m = /rect\(([^)]*)\)/.exec(clip);
      if (m) {
        const v = m[1]!.split(/[\s,]+/).filter(Boolean);
        const at = (i: number, auto: number) => (v[i] === undefined || v[i] === "auto" ? auto : Number.parseFloat(v[i]!));
        box = meet(box, {
          top: r.top + at(0, 0),
          right: r.left + at(1, r.width),
          bottom: r.top + at(2, r.height),
          left: r.left + at(3, 0),
        });
      }
    }
    if (cp !== "" && cp !== "none") {
      const inset = /^inset\(([^)]*)\)/.exec(cp);
      if (inset) {
        const v = inset[1]!.split(/\s+round\s+/)[0]!.split(/\s+/).filter(Boolean);
        const len = (t: string | undefined, of: number) =>
          t === undefined ? undefined : t.endsWith("%") ? (Number.parseFloat(t) / 100) * of : Number.parseFloat(t);
        const top = len(v[0], r.height) ?? 0;
        const right = len(v[1], r.width) ?? len(v[0], r.width) ?? 0;
        const bottom = len(v[2], r.height) ?? top;
        const left = len(v[3], r.width) ?? right;
        box = meet(box, { left: r.left + left, top: r.top + top, right: r.right - right, bottom: r.bottom - bottom });
      } else if (/^(circle|ellipse)\(\s*0(px|%)?[\s)]/.test(cp)) {
        return null;
      }
    }
    return empty(box) ? null : box;
  }

  /** Where `el`'s overflow lets its content show: its padding box along an
   * axis it clips, its whole scrollable area along one it scrolls. */
  private overflowBox(el: Element, s: CSSStyleDeclaration): Box {
    const ox = s.overflowX;
    const oy = s.overflowY;
    if (ox === "visible" && oy === "visible") return ALL;
    const r = el.getBoundingClientRect();
    const left = r.left + el.clientLeft;
    const top = r.top + el.clientTop;
    const along = (o: string, start: number, size: number, scroll: number, full: number): [number, number] =>
      hides(o) ? [start, start + size] : scrolls(o) ? [start - scroll, start - scroll + Math.max(full, size)] : [-Infinity, Infinity];
    const [l, rt] = along(ox, left, el.clientWidth, el.scrollLeft, el.scrollWidth);
    const [t, b] = along(oy, top, el.clientHeight, el.scrollTop, el.scrollHeight);
    return { left: l, top: t, right: rt, bottom: b };
  }

  /** Where anything in `el` can ever be seen, in window coordinates: inside
   * its own clips and every one around it, the page's scrollable area and
   * any scroll container's included (what is scrolled away can be scrolled
   * back). Null for nowhere. An ancestor's overflow clips only what it
   * contains (absolute and fixed elements skip the ones that don't). */
  clipOf(el: Element): Box | null {
    if (this.clips.has(el)) return this.clips.get(el)!;
    const s = this.style(el);
    const own = this.ownClip(el, s);
    const box = own && this.around(el, s, own);
    this.clips.set(el, box);
    return box;
  }

  private around(el: Element, s: CSSStyleDeclaration, start: Box): Box | null {
    const html = document.documentElement;
    let box = start;
    let need = containerNeeded(s.position);
    for (let a = flatParent(el); a && a !== html; a = flatParent(a)) {
      const as = this.style(a);
      const c = this.ownClip(a, as);
      if (!c) return null;
      box = meet(box, c);
      if (empty(box)) return null;
      const transformed =
        as.transform !== "none" ||
        (as.filter !== "none" && as.filter !== "") ||
        (as.perspective !== "none" && as.perspective !== "") ||
        /\b(paint|layout|strict|content)\b/.test(as.contain ?? "");
      const contains = need === "any" || transformed || (need === "positioned" && as.position !== "static");
      if (!contains) continue;
      need = containerNeeded(as.position);
      if (a === document.body) continue;
      box = meet(box, this.overflowBox(a, as));
      if (empty(box)) return null;
      const sx = scrolls(as.overflowX);
      const sy = scrolls(as.overflowY);
      if (sx || sy) {
        // Scrolled into the container's view, the content is wherever the
        // container shows: along a scrolling axis, the container only has to
        // show somewhere.
        const outer = this.clipOf(a);
        if (!outer) return null;
        const r = a.getBoundingClientRect();
        const pad = meet({ left: r.left + a.clientLeft, top: r.top + a.clientTop, right: r.left + a.clientLeft + a.clientWidth, bottom: r.top + a.clientTop + a.clientHeight }, outer);
        if ((sx && pad.right - pad.left < 1) || (sy && pad.bottom - pad.top < 1)) return null;
        const out = {
          left: sx ? box.left : Math.max(box.left, outer.left),
          right: sx ? box.right : Math.min(box.right, outer.right),
          top: sy ? box.top : Math.max(box.top, outer.top),
          bottom: sy ? box.bottom : Math.min(box.bottom, outer.bottom),
        };
        return empty(out) ? null : out;
      }
    }
    box = meet(box, need === "fixed" ? { left: 0, top: 0, right: innerWidth, bottom: innerHeight } : this.pageBox());
    return empty(box) ? null : box;
  }

  /** The text's colour is its ground's: an opaque background close by of
   * the same colour, with no picture, shadow or outline to set it apart. */
  private sameAsGround(el: Element, s: CSSStyleDeclaration): boolean {
    if ((s.textShadow && s.textShadow !== "none") || Number.parseFloat(s.getPropertyValue("-webkit-text-stroke-width") || "0") > 0) {
      return false;
    }
    const fg = rgba(s.getPropertyValue("-webkit-text-fill-color") || s.color) ?? rgba(s.color);
    if (!fg) return false;
    for (let a: Element | null = el; a; a = flatParent(a)) {
      const as = this.style(a);
      if (as.backgroundImage && as.backgroundImage !== "none") return false;
      const bg = rgba(as.backgroundColor);
      if (!bg || bg[3] === 0) continue;
      if (bg[3] < 0.9) return false;
      return Math.max(Math.abs(fg[0] - bg[0]), Math.abs(fg[1] - bg[1]), Math.abs(fg[2] - bg[2])) <= SAME_COLOUR;
    }
    return false;
  }

  /** A person can see text node `t`: some of it is drawn, big enough,
   * neither transparent nor the colour of its ground, inside every clip
   * around it and on the page, and nothing else is on top of it where it
   * is in the window. */
  textShows(t: Text): boolean {
    let v = this.texts.get(t);
    if (v === undefined) {
      v = this.textCheck(t);
      this.texts.set(t, v);
    }
    return v;
  }

  private textCheck(t: Text): boolean {
    if (!/\S/.test(t.data)) return false;
    const p = flatParent(t);
    if (!p) return false;
    const s = this.style(p);
    if (s.visibility !== "visible" || this.faint(p)) return false;
    const colour = rgba(s.color);
    const fill = rgba(s.getPropertyValue("-webkit-text-fill-color") || s.color);
    if ((colour && colour[3] < MIN_OPACITY) || (fill && fill[3] < MIN_OPACITY)) return false;
    if (Number.parseFloat(s.fontSize) < MIN_FONT_PX) return false;
    if (this.sameAsGround(p, s)) return false;
    const clip = this.clipOf(p);
    if (!clip) return false;
    this.range.selectNodeContents(t);
    const seen = [...this.range.getClientRects()].map((r) => meet(r, clip)).filter(big);
    if (!seen.length) return false;
    // Covered: something that isn't the text's own element (or one around
    // it) is the top thing at the middle of a visible line of it.
    const root = t.getRootNode() as Document | ShadowRoot;
    const view: Box = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    for (const b of seen.slice(0, MAX_SAMPLES)) {
      const inView = meet(b, view);
      if (inView.right <= inView.left || inView.bottom <= inView.top) continue;
      const hit = topAt(root, (inView.left + inView.right) / 2, (inView.top + inView.bottom) / 2);
      if (hit && !flatContains(hit, p)) return false;
    }
    return true;
  }
}

/** The top element at a point of the window, as `root` (a document or a
 * shadow root) sees it. */
function topAt(root: Document | ShadowRoot, x: number, y: number): Element | null {
  return typeof root.elementFromPoint === "function" ? root.elementFromPoint(x, y) : document.elementFromPoint(x, y);
}

/** The words a person can see in `el`, words of separate blocks apart: text
 * that is drawn and not hidden (Sight.textShows), across open shadow roots;
 * never a field's value, an image's alt text, a secure part's text or a part
 * the page left out. */
export function visibleText(
  el: Element,
  sight: Sight = new Sight(),
  skip: (e: Element) => boolean = () => false,
  max = 2000,
): string {
  const parts: string[] = [];
  let size = 0;
  const walk = (n: Node, depth: number): boolean => {
    if (depth > 256) return true;
    if (n.nodeType === Node.TEXT_NODE) {
      if (!sight.textShows(n as Text)) return true;
      const d = (n as Text).data;
      parts.push(d);
      size += d.length;
      return size < max;
    }
    if (n.nodeType !== Node.ELEMENT_NODE) return true;
    const e = n as Element;
    if (SKIP.has(e.tagName.toUpperCase()) || skip(e) || isFrame(e)) return true;
    if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement || e instanceof HTMLSelectElement) return true;
    const block = e !== el && (BLOCKISH.has(sight.style(e).display) || e.hasAttribute("role"));
    if (block) parts.push(" ");
    for (const c of flatChildren(e)) if (!walk(c, depth + 1)) return false;
    if (block) parts.push(" ");
    return true;
  };
  walk(el, 0);
  return parts.join("").replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();
}

const BLOCKISH = new Set(["block", "flex", "grid", "list-item", "table", "table-row", "table-cell", "flow-root", "table-caption"]);

/** The middle of what shows of `el` in the window. */
function middle(el: Element, sight: Sight): { x: number; y: number } | null {
  const clip = sight.clipOf(el);
  if (!clip) return null;
  const r = el.getBoundingClientRect();
  const v = meet(meet(r, clip), { left: 0, top: 0, right: innerWidth, bottom: innerHeight });
  if (v.right - v.left < 1 || v.bottom - v.top < 1) return null;
  return { x: (v.left + v.right) / 2, y: (v.top + v.bottom) / 2 };
}

/** The page says `el` is what is on top at the middle of it: a person
 * pressing there presses it. False when it isn't in the window, or is too
 * faint to see. An option is checked at its list. */
export function onTop(el: Element, sight: Sight = new Sight()): boolean {
  const target = el instanceof HTMLOptionElement ? (el.closest("select") ?? el) : el;
  if (sight.faint(target)) return false;
  const at = middle(target, sight);
  if (!at) return false;
  const hit = topAt(target.getRootNode() as Document | ShadowRoot, at.x, at.y);
  return hit !== null && flatContains(target, hit);
}
