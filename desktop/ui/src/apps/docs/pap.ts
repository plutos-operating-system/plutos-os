// Docs' app verbs for the agent: insert text and set a paragraph style, each
// one step in the editor's own undo history, each with an undo token that
// takes back exactly that change (`doc.undo`). A kept change follows the text
// as the student goes on editing (its positions are mapped through every
// transaction), and is taken back only while what it did is still there.
import { closeHistory } from "prosemirror-history";
import { Fragment, Slice, type Attrs } from "prosemirror-model";
import type { Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { VerbResult } from "@plutos/app/pap/verbs";
import { done, refused, UndoTokens } from "@plutos/app/frame/pap";
import { setHeading, setParagraph } from "./commands";
import { schema } from "./schema";

/** The styles `doc.set_style` sets. */
export const STYLES = ["heading1", "heading2", "body"] as const;
export type Style = (typeof STYLES)[number];

/** The most text one `doc.insert_text` puts in, in code points. */
export const MAX_INSERT = 100_000;

interface Block {
  pos: number;
  was: { type: string; attrs: Attrs };
  now: { type: string; attrs: Attrs };
}

type Change =
  /** Text from `from` to `to` (document positions), reading `text`. */
  | { kind: "insert"; from: number; to: number; text: string; gone: boolean }
  /** Blocks whose type changed, by their start. */
  | { kind: "style"; blocks: Block[]; gone: boolean };

const NOT_READY = "The document isn't open yet.";
const NO_UNDO = "That change can't be undone here any more.";
const CHANGED = "That part of the document changed since, so I left it as it is.";

const same = (a: { type: string; attrs: Attrs }, b: { type: string; attrs: Attrs }) =>
  a.type === b.type && JSON.stringify(a.attrs) === JSON.stringify(b.attrs);

export class DocVerbs {
  private readonly tokens = new UndoTokens<Change>("doc");

  constructor(private readonly view: () => EditorView | null) {}

  /** Every transaction the editor applies: kept changes follow the text. */
  mapped(tr: Transaction): void {
    if (!tr.docChanged) return;
    for (const c of this.tokens.values()) {
      if (c.kind === "insert") {
        const a = tr.mapping.mapResult(c.from, 1);
        const b = tr.mapping.mapResult(c.to, -1);
        c.from = a.pos;
        c.to = b.pos;
        if (a.deleted && b.deleted && c.from >= c.to) c.gone = true;
      } else {
        for (const b of c.blocks) {
          const r = tr.mapping.mapResult(b.pos, 1);
          if (r.deletedAfter) c.gone = true;
          b.pos = r.pos;
        }
      }
    }
  }

  /** Another document took the editor's place: nothing can be taken back. */
  reset(): void {
    this.tokens.clear();
  }

  /** Puts `text` in after the cursor (or after what is selected: nothing is
   * replaced). Lines become paragraphs. */
  insertText(raw: string): VerbResult {
    const view = this.view();
    if (!view) return refused(NOT_READY);
    const text = raw.replace(/\r\n?/g, "\n");
    if (text === "") return refused("There is no text to put in.");
    if ([...text].length > MAX_INSERT) return refused("That is too much text to put in at once.");
    const pos = view.state.selection.to;
    if (!view.state.doc.resolve(pos).parent.inlineContent) return refused("Put the cursor in some text first.");
    const lines = text.split("\n");
    // Its own step in the student's undo history too.
    closeEvent(view);
    const tr = view.state.tr;
    try {
      if (lines.length === 1) tr.insertText(text, pos);
      else {
        const paragraphs = lines.map((l) => schema.nodes.paragraph!.create(null, l === "" ? null : schema.text(l)));
        tr.replace(pos, pos, new Slice(Fragment.from(paragraphs), 1, 1));
      }
    } catch {
      return refused("That text can't go there.");
    }
    if (!tr.docChanged) return refused("That text can't go there.");
    const from = tr.mapping.map(pos, -1);
    const to = tr.mapping.map(pos, 1);
    view.dispatch(closeHistory(tr.scrollIntoView()));
    const doc = view.state.doc;
    return done(this.tokens.issue({ kind: "insert", from, to, text: doc.textBetween(from, to, "\n"), gone: false }));
  }

  /** Makes the paragraphs the cursor or selection is in a heading or body text. */
  setStyle(style: Style): VerbResult {
    const view = this.view();
    if (!view) return refused(NOT_READY);
    closeEvent(view);
    const { state } = view;
    const { from, to } = state.selection;
    const before: { pos: number; type: string; attrs: Attrs }[] = [];
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isTextblock) return true;
      before.push({ pos, type: node.type.name, attrs: node.attrs });
      return false;
    });
    const cmd = style === "heading1" ? setHeading(1) : style === "heading2" ? setHeading(2) : setParagraph;
    let applied: Transaction | null = null;
    if (!cmd(state, (tr) => (applied = tr))) return refused("That part of the document can't take that style.");
    const tr = applied as Transaction | null;
    if (!tr) return refused("That part of the document can't take that style.");
    view.dispatch(closeHistory(tr));
    // A type change keeps every position, so the blocks are where they were.
    const doc = view.state.doc;
    const blocks: Block[] = [];
    for (const b of before) {
      const node = doc.nodeAt(b.pos);
      if (!node) continue;
      const now = { type: node.type.name, attrs: node.attrs };
      if (!same(now, b)) blocks.push({ pos: b.pos, was: { type: b.type, attrs: b.attrs }, now });
    }
    // Already that style: done, and nothing to take back.
    return blocks.length ? done(this.tokens.issue({ kind: "style", blocks, gone: false })) : done();
  }

  /** Takes back the change `token` names, if what it did is still there. */
  undo(token: string): VerbResult {
    const view = this.view();
    if (!view) return refused(NOT_READY);
    const c = this.tokens.take(token);
    if (!c) return refused(NO_UNDO);
    if (c.gone) return refused(CHANGED);
    closeEvent(view);
    const doc = view.state.doc;
    const tr = view.state.tr;
    if (c.kind === "insert") {
      if (c.from >= c.to || c.to > doc.content.size || doc.textBetween(c.from, c.to, "\n") !== c.text) return refused(CHANGED);
      tr.delete(c.from, c.to);
    } else {
      for (const b of c.blocks) {
        const node = doc.nodeAt(b.pos);
        if (!node || !same({ type: node.type.name, attrs: node.attrs }, b.now)) return refused(CHANGED);
      }
      for (const b of c.blocks) tr.setNodeMarkup(b.pos, schema.nodes[b.was.type]!, b.was.attrs);
    }
    view.dispatch(closeHistory(tr));
    return done();
  }
}

/** Ends the student's current undo step, so what comes next is a step of its own. */
function closeEvent(view: EditorView): void {
  view.dispatch(closeHistory(view.state.tr));
}
