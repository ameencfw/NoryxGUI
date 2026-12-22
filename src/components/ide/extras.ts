// More VS Code style editor parts: git change marks next to the line numbers, and sticky
// scroll (the lines that open the blocks you're inside stay at the top while scrolling).

import { RangeSet, RangeSetBuilder, StateEffect, StateField, Text, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, ViewPlugin, WidgetType, gutter, keymap, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { Chunk } from "@codemirror/merge";
import { t as tr } from "@/i18n";
import { highlightTree, type Highlighter } from "@lezer/highlight";
import { syntaxTree } from "@codemirror/language";

// ── Git change marks ──

/** Sets the committed text the marks compare against (null: not in git). */
export const setGitBase = StateEffect.define<string | null>();

/** The committed text; always present so it survives turning the marks off and on. */
export const gitBase = StateField.define<string | null>({
  create: () => null,
  update: (v, tr) => {
    for (const e of tr.effects) if (e.is(setGitBase)) return e.value;
    return v;
  },
});

class ChangeMark extends GutterMarker {
  constructor(readonly kind: "added" | "modified" | "deleted") {
    super();
  }
  eq(other: ChangeMark) {
    return other.kind === this.kind;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = `cm-git-${this.kind}`;
    return el;
  }
}
const marks = { added: new ChangeMark("added"), modified: new ChangeMark("modified"), deleted: new ChangeMark("deleted") };
const redraw = StateEffect.define<null>();
/** Bigger files keep no marks (the diff would be slow). */
const MAX_DIFF = 500_000;

class GitMarks {
  markers: RangeSet<GutterMarker> = RangeSet.empty;
  /** Line-based changes against the committed text, in document order. */
  chunks: readonly Chunk[] = [];
  base: Text = Text.empty;
  timer: ReturnType<typeof setTimeout> | undefined;
  stale = true;

  constructor(readonly view: EditorView) {
    this.schedule(0);
  }

  update(u: ViewUpdate) {
    const baseChanged = u.startState.field(gitBase) !== u.state.field(gitBase);
    if (u.docChanged || baseChanged) {
      // Keep old marks lined up with the text until they're recomputed.
      if (u.docChanged) this.markers = this.markers.map(u.changes);
      this.stale = true;
      this.schedule(baseChanged ? 0 : 300);
    }
  }

  schedule(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.compute(), ms);
  }

  /** The chunks for the text as it is now (computed on the spot if an edit is still pending). */
  current(): readonly Chunk[] {
    if (this.stale) this.compute(false);
    return this.chunks;
  }

  compute(draw = true) {
    clearTimeout(this.timer);
    const { state } = this.view;
    const base = state.field(gitBase, false);
    const builder = new RangeSetBuilder<GutterMarker>();
    this.chunks = [];
    if (base != null && state.doc.length <= MAX_DIFF && base.length <= MAX_DIFF) {
      const doc = state.doc;
      this.base = Text.of(base.split(/\r?\n/));
      this.chunks = Chunk.build(this.base, doc, { scanLimit: 500, timeout: 50 });
      let last = -1;
      const mark = (pos: number, m: ChangeMark) => {
        if (pos > last) builder.add(pos, pos, m);
        last = Math.max(last, pos);
      };
      for (const c of this.chunks) {
        if (c.fromB === c.toB) {
          // Deleted lines: a mark where they were.
          mark(doc.lineAt(Math.min(c.fromB, doc.length)).from, marks.deleted);
          continue;
        }
        const kind = c.fromA === c.toA ? "added" : "modified";
        const first = doc.lineAt(c.fromB).number;
        const lastLine = doc.lineAt(Math.min(c.endB, doc.length)).number;
        for (let n = first; n <= lastLine; n++) mark(doc.line(n).from, marks[kind]);
      }
    }
    this.stale = false;
    this.markers = builder.finish();
    if (draw) this.view.dispatch({ effects: redraw.of(null) });
  }

  destroy() {
    clearTimeout(this.timer);
  }
}

const gitMarksPlugin = ViewPlugin.fromClass(GitMarks);

// ── Change peek: click a mark to see what the lines were before, and undo that change ──

interface Peek {
  chunk: Chunk;
  /** The committed lines this change replaced ("" when lines were only added). */
  old: string;
  index: number;
  total: number;
}

const setPeek = StateEffect.define<Peek | null>();

/** Line range of a chunk in the current text, for matching a clicked line. */
function chunkLines(state: EditorState, c: Chunk) {
  const doc = state.doc;
  const from = doc.lineAt(Math.min(c.fromB, doc.length)).from;
  const to = c.fromB === c.toB ? from : doc.lineAt(Math.min(c.endB, doc.length)).from;
  return { from, to };
}

function peekFor(view: EditorView, index: number): Peek | null {
  const plugin = view.plugin(gitMarksPlugin);
  const chunks = plugin?.current() ?? [];
  const chunk = chunks[index];
  if (!plugin || !chunk) return null;
  const old = chunk.fromA === chunk.toA ? "" : plugin.base.sliceString(chunk.fromA, Math.min(chunk.endA, plugin.base.length));
  return { chunk, old, index, total: chunks.length };
}

function openPeek(view: EditorView, index: number) {
  const peek = peekFor(view, index);
  if (!peek) return false;
  view.dispatch({ effects: [setPeek.of(peek), EditorView.scrollIntoView(peek.chunk.fromB, { y: "center" })] });
  return true;
}

/** Puts the change back to the committed lines, like VS Code's "Revert Change". */
function revertChunk(view: EditorView, peek: Peek) {
  const { state } = view;
  const c = peek.chunk;
  let insert = peek.old;
  if (c.fromA !== c.toA && c.toB <= state.doc.length) insert += state.lineBreak;
  view.dispatch({
    changes: { from: c.fromB, to: Math.min(state.doc.length, c.toB), insert },
    effects: setPeek.of(null),
    userEvent: "revert",
  });
}

/** Moves to the next (or previous) change after the cursor and shows it. */
function stepChange(dir: 1 | -1) {
  return (view: EditorView) => {
    const chunks = view.plugin(gitMarksPlugin)?.current() ?? [];
    if (!chunks.length) return false;
    const open = view.state.field(peekField, false);
    const head = view.state.selection.main.head;
    let index: number;
    if (open) index = (open.index + dir + chunks.length) % chunks.length;
    else if (dir === 1) {
      const next = chunks.findIndex((c) => c.fromB > head);
      index = next < 0 ? 0 : next;
    } else {
      let prev = -1;
      chunks.forEach((c, i) => {
        if (c.fromB < view.state.doc.lineAt(head).from) prev = i;
      });
      index = prev < 0 ? chunks.length - 1 : prev;
    }
    const peek = peekFor(view, index);
    if (!peek) return false;
    view.dispatch({
      selection: { anchor: peek.chunk.fromB },
      effects: [setPeek.of(peek), EditorView.scrollIntoView(peek.chunk.fromB, { y: "center" })],
    });
    return true;
  };
}

function button(label: string, title: string, run: () => void, primary = false) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.title = title;
  b.setAttribute("aria-label", title);
  b.className = primary ? "cm-git-peek-btn cm-git-peek-primary" : "cm-git-peek-btn";
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", run);
  return b;
}

class PeekWidget extends WidgetType {
  constructor(readonly peek: Peek) {
    super();
  }
  eq(other: PeekWidget) {
    const a = this.peek;
    const b = other.peek;
    return a.index === b.index && a.total === b.total && a.old === b.old && a.chunk.fromB === b.chunk.fromB;
  }
  toDOM(view: EditorView) {
    const { peek } = this;
    const root = document.createElement("div");
    root.className = "cm-git-peek";
    const bar = document.createElement("div");
    bar.className = "cm-git-peek-bar";
    const label = document.createElement("span");
    label.className = "cm-git-peek-label";
    label.textContent = tr("peek.count", { n: peek.index + 1, total: peek.total });
    const kind = document.createElement("span");
    kind.className = "cm-git-peek-kind";
    const c = peek.chunk;
    kind.textContent = c.fromA === c.toA ? tr("peek.added") : c.fromB === c.toB ? tr("peek.deleted") : tr("peek.modified");
    const gap = document.createElement("span");
    gap.style.flex = "1";
    bar.append(
      label,
      kind,
      gap,
      button("↑", tr("peek.prev"), () => stepChange(-1)(view)),
      button("↓", tr("peek.next"), () => stepChange(1)(view)),
      button(tr("peek.revert"), tr("peek.revertHint"), () => revertChunk(view, peek), true),
      button("✕", tr("peek.close"), () => view.dispatch({ effects: setPeek.of(null) })),
    );
    root.append(bar);
    if (peek.old) {
      const pre = document.createElement("pre");
      pre.className = "cm-git-peek-old";
      // Long removals are cut so the peek stays readable; Revert still restores all of it.
      const lines = peek.old.split("\n");
      pre.textContent = lines.length > 40 ? [...lines.slice(0, 40), tr("peek.more", { count: lines.length - 40 })].join("\n") : peek.old;
      root.append(pre);
    }
    return root;
  }
  ignoreEvent() {
    return true;
  }
}

const peekField = StateField.define<Peek | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setPeek)) return e.value;
    // Any edit or a new committed version makes the shown change out of date.
    if (tr.docChanged || tr.startState.field(gitBase, false) !== tr.state.field(gitBase, false)) return null;
    return v;
  },
});

/** Block widget under the change (or above the spot where lines were deleted). */
const peekDecorations = EditorView.decorations.compute([peekField], (state): DecorationSet => {
  const peek = state.field(peekField);
  if (!peek) return Decoration.none;
  const c = peek.chunk;
  const doc = state.doc;
  const widget = new PeekWidget(peek);
  if (c.fromB === c.toB) {
    const at = doc.lineAt(Math.min(c.fromB, doc.length));
    // Deleted at the very end: show it after the last line instead.
    if (c.fromB >= doc.length && at.length) return Decoration.set(Decoration.widget({ widget, block: true, side: 1 }).range(at.to));
    return Decoration.set(Decoration.widget({ widget, block: true, side: -1 }).range(at.from));
  }
  const end = doc.lineAt(Math.min(c.endB, doc.length));
  return Decoration.set(Decoration.widget({ widget, block: true, side: 1 }).range(end.to));
});

export const gitGutter: Extension = [
  gitMarksPlugin,
  peekField,
  peekDecorations,
  gutter({
    class: "cm-git-gutter",
    markers: (v) => v.plugin(gitMarksPlugin)?.markers ?? RangeSet.empty,
    domEventHandlers: {
      mousedown(view, line) {
        const chunks = view.plugin(gitMarksPlugin)?.current() ?? [];
        const index = chunks.findIndex((c) => {
          const r = chunkLines(view.state, c);
          return line.from >= r.from && line.from <= r.to;
        });
        if (index < 0) return false;
        const open = view.state.field(peekField, false);
        if (open && open.index === index) view.dispatch({ effects: setPeek.of(null) });
        else openPeek(view, index);
        return true;
      },
    },
  }),
  keymap.of([
    { key: "Alt-F5", run: stepChange(1) },
    { key: "Shift-Alt-F5", run: stepChange(-1) },
    {
      key: "Escape",
      run: (view) => {
        if (!view.state.field(peekField, false)) return false;
        view.dispatch({ effects: setPeek.of(null) });
        return true;
      },
    },
  ]),
  EditorView.theme({ ".cm-git-gutter .cm-gutterElement": { cursor: "pointer" } }),
];

// ── Sticky scroll ──

const MAX_STICKY = 5;

function indentOf(text: string, tab: number): number | null {
  let col = 0;
  for (const ch of text) {
    if (ch === " ") col++;
    else if (ch === "\t") col += tab - (col % tab);
    else return col;
  }
  return null;
}

/** Lines that open the blocks containing `lineNo`, outermost first (found by indentation). */
export function scopeLines(lines: (n: number) => string | undefined, lineNo: number, tab: number): number[] {
  const out: number[] = [];
  let limit: number | null = null;
  // The indent of the first line with text at or after the top line.
  for (let n = lineNo; n < lineNo + 50; n++) {
    const text = lines(n);
    if (text === undefined) break;
    const ind = indentOf(text, tab);
    if (ind !== null) {
      limit = ind;
      break;
    }
  }
  if (limit === null || limit === 0) return out;
  for (let n = lineNo - 1, scanned = 0; n >= 1 && scanned < 3000; n--, scanned++) {
    const ind = indentOf(lines(n) ?? "", tab);
    if (ind === null || ind >= limit) continue;
    out.unshift(n);
    limit = ind;
    if (ind === 0) break;
  }
  return out.slice(-MAX_STICKY);
}

export function stickyScroll(highlighter: Highlighter): Extension {
  return ViewPlugin.fromClass(
    class {
      dom: HTMLDivElement;
      key = "";
      frame = 0;

      constructor(readonly view: EditorView) {
        this.dom = document.createElement("div");
        this.dom.className = "cm-sticky";
        this.dom.setAttribute("aria-hidden", "true");
        view.dom.appendChild(this.dom);
        this.onScroll = this.onScroll.bind(this);
        view.scrollDOM.addEventListener("scroll", this.onScroll, { passive: true });
        // Layout can only be read outside an editor update, so the first render waits a frame.
        this.onScroll();
      }

      onScroll() {
        cancelAnimationFrame(this.frame);
        this.frame = requestAnimationFrame(() => this.render());
      }

      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || u.geometryChanged) this.onScroll();
      }

      render() {
        const { view } = this;
        const { state } = view;
        const top = view.scrollDOM.scrollTop;
        if (top <= 0) return this.show([], 0);
        const block = view.lineBlockAtHeight(top);
        const topLine = state.doc.lineAt(block.from).number;
        const doc = state.doc;
        const lines = scopeLines((n) => (n >= 1 && n <= doc.lines ? doc.line(n).text : undefined), topLine, state.tabSize);
        // Sticky lines cover the top of the text; drop headers that are already on screen.
        const shown: number[] = [];
        for (const n of lines) {
          const lineTop = view.lineBlockAt(doc.line(n).from).top;
          if (lineTop < top + shown.length * view.defaultLineHeight) shown.push(n);
        }
        this.show(shown, topLine);
      }

      show(lines: number[], topLine: number) {
        const gutters = this.view.dom.querySelector<HTMLElement>(".cm-gutters");
        const gutterWidth = gutters?.offsetWidth ?? 0;
        const key = `${lines.join(",")}|${gutterWidth}|${this.view.state.doc.length}|${topLine > 0}`;
        if (key === this.key) return;
        this.key = key;
        this.dom.textContent = "";
        this.dom.style.display = lines.length ? "" : "none";
        const { state } = this.view;
        const tree = syntaxTree(state);
        const lineNumbers = !!this.view.dom.querySelector(".cm-lineNumbers");
        for (const n of lines) {
          const line = state.doc.line(n);
          const row = document.createElement("div");
          row.className = "cm-sticky-line";
          row.style.height = `${this.view.defaultLineHeight}px`;
          const num = document.createElement("span");
          num.className = "cm-sticky-num";
          num.style.width = `${gutterWidth}px`;
          if (lineNumbers) num.textContent = String(n);
          row.appendChild(num);
          const code = document.createElement("span");
          code.className = "cm-sticky-code";
          // Colors from the syntax tree, the same as the code below.
          let pos = line.from;
          const text = (from: number, to: number, cls = "") => {
            if (to <= from) return;
            const span = document.createElement("span");
            if (cls) span.className = cls;
            span.textContent = state.sliceDoc(from, to);
            code.appendChild(span);
          };
          highlightTree(
            tree,
            highlighter,
            (from, to, cls) => {
              text(pos, from);
              text(from, to, cls);
              pos = to;
            },
            line.from,
            line.to,
          );
          text(pos, line.to);
          row.appendChild(code);
          row.addEventListener("mousedown", (e) => {
            e.preventDefault();
            this.view.dispatch({
              selection: { anchor: line.from },
              effects: EditorView.scrollIntoView(line.from, { y: "start" }),
            });
            this.view.focus();
          });
          this.dom.appendChild(row);
        }
      }

      destroy() {
        cancelAnimationFrame(this.frame);
        this.view.scrollDOM.removeEventListener("scroll", this.onScroll);
        this.dom.remove();
      }
    },
  );
}
