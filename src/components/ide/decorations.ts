// VS Code style extras for CodeMirror: indent guides and bracket pair colors. Both only
// look at the lines on screen (bracket depth before the screen is cached), so big files
// stay fast.

import { RangeSetBuilder, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { getIndentUnit, syntaxTree } from "@codemirror/language";

// ── Indent guides ──

/** Columns of leading whitespace (tabs count as the tab size). */
function leadingColumns(text: string, tabSize: number): number | null {
  let col = 0;
  for (const ch of text) {
    if (ch === " ") col++;
    else if (ch === "\t") col += tabSize - (col % tabSize);
    else return col;
  }
  return null; // blank line
}

const guideCache = new Map<string, Decoration>();
function guideLine(levels: number, unit: number) {
  const key = `${levels}:${unit}`;
  let deco = guideCache.get(key);
  if (!deco) {
    deco = Decoration.line({ attributes: { class: "cm-guides", style: `--guide-levels:${levels};--guide-unit:${unit}` } });
    guideCache.set(key, deco);
  }
  return deco;
}

function buildGuides(view: EditorView): DecorationSet {
  const { state } = view;
  const unit = Math.max(1, getIndentUnit(state));
  const tab = state.tabSize;
  const builder = new RangeSetBuilder<Decoration>();
  const levelOf = (n: number) => {
    const c = leadingColumns(state.doc.line(n).text, tab);
    return c === null ? null : Math.floor(c / unit);
  };
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = state.doc.lineAt(pos);
      let levels = levelOf(line.number);
      if (levels === null) {
        // Blank lines carry the guides of the code around them.
        let before = 0;
        let after = 0;
        for (let n = line.number - 1, i = 0; n >= 1 && i < 200; n--, i++) {
          const l = levelOf(n);
          if (l !== null) {
            before = l;
            break;
          }
        }
        for (let n = line.number + 1, i = 0; n <= state.doc.lines && i < 200; n++, i++) {
          const l = levelOf(n);
          if (l !== null) {
            after = l;
            break;
          }
        }
        levels = Math.min(before, after);
      }
      if (levels > 0) builder.add(line.from, line.from, guideLine(levels, unit));
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

const indentGuides = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildGuides(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || getIndentUnit(u.startState) !== getIndentUnit(u.state)) {
        this.decorations = buildGuides(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

// ── Bracket pair colors ──

const OPEN = "([{";
const CLOSE = ")]}";
const SKIP = /string|comment|regexp|template|character|escape/i;
/** Files bigger than this keep plain brackets. */
const MAX_DOC = 2_000_000;
const CHECKPOINT = 4096;
const colors = [0, 1, 2].map((i) => Decoration.mark({ class: `cm-bracket-${i + 1}` }));

function isCode(state: EditorState, pos: number) {
  const node = syntaxTree(state).resolveInner(pos, 1);
  return !SKIP.test(node.name) && !(node.parent && SKIP.test(node.parent.name));
}

class BracketColors {
  decorations: DecorationSet;
  /** depth at position, every CHECKPOINT characters from the start of the file */
  checkpoints: number[] = [0];

  constructor(view: EditorView) {
    this.decorations = this.build(view);
  }

  update(u: ViewUpdate) {
    const treeChanged = syntaxTree(u.startState) !== syntaxTree(u.state);
    if (u.docChanged) {
      let first = u.state.doc.length;
      u.changes.iterChangedRanges((fromA) => (first = Math.min(first, fromA)));
      this.checkpoints.length = Math.max(1, Math.floor(first / CHECKPOINT) + 1);
    }
    if (treeChanged) this.checkpoints = [0];
    if (u.docChanged || u.viewportChanged || treeChanged) this.decorations = this.build(u.view);
  }

  /** Bracket depth at `pos`, scanning from the nearest cached checkpoint. */
  depthAt(state: EditorState, pos: number): number {
    const i = Math.min(this.checkpoints.length - 1, Math.floor(pos / CHECKPOINT));
    let depth = this.checkpoints[i];
    let at = i * CHECKPOINT;
    while (at < pos) {
      const end = Math.min(pos, at + CHECKPOINT);
      const text = state.sliceDoc(at, end);
      for (let k = 0; k < text.length; k++) {
        const ch = text[k];
        if ((OPEN.includes(ch) || CLOSE.includes(ch)) && isCode(state, at + k)) {
          depth = OPEN.includes(ch) ? depth + 1 : Math.max(0, depth - 1);
        }
      }
      at = end;
      if (at % CHECKPOINT === 0 && Math.floor(at / CHECKPOINT) === this.checkpoints.length) {
        this.checkpoints.push(depth);
      }
    }
    return depth;
  }

  build(view: EditorView): DecorationSet {
    const { state } = view;
    const builder = new RangeSetBuilder<Decoration>();
    if (state.doc.length > MAX_DOC) return builder.finish();
    for (const { from, to } of view.visibleRanges) {
      let depth = this.depthAt(state, from);
      const text = state.sliceDoc(from, to);
      for (let k = 0; k < text.length; k++) {
        const ch = text[k];
        const open = OPEN.includes(ch);
        if (!open && !CLOSE.includes(ch)) continue;
        const pos = from + k;
        if (!isCode(state, pos)) continue;
        if (open) {
          builder.add(pos, pos + 1, colors[depth % 3]);
          depth++;
        } else {
          depth = Math.max(0, depth - 1);
          builder.add(pos, pos + 1, colors[depth % 3]);
        }
      }
    }
    return builder.finish();
  }
}

const bracketColors = ViewPlugin.fromClass(BracketColors, { decorations: (v) => v.decorations });

export const indentGuideLines: Extension = indentGuides;
export const bracketPairColors: Extension = bracketColors;
