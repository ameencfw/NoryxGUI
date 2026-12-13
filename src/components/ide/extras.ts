// More VS Code style editor parts: git change marks next to the line numbers, and sticky
// scroll (the lines that open the blocks you're inside stay at the top while scrolling).

import { RangeSet, RangeSetBuilder, StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, GutterMarker, ViewPlugin, gutter, type ViewUpdate } from "@codemirror/view";
import { diff } from "@codemirror/merge";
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
  timer: ReturnType<typeof setTimeout> | undefined;

  constructor(readonly view: EditorView) {
    this.schedule(0);
  }

  update(u: ViewUpdate) {
    const baseChanged = u.startState.field(gitBase) !== u.state.field(gitBase);
    if (u.docChanged || baseChanged) {
      // Keep old marks lined up with the text until they're recomputed.
      if (u.docChanged) this.markers = this.markers.map(u.changes);
      this.schedule(baseChanged ? 0 : 300);
    }
  }

  schedule(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.compute(), ms);
  }

  compute() {
    const { state } = this.view;
    const base = state.field(gitBase, false);
    const builder = new RangeSetBuilder<GutterMarker>();
    if (base != null && state.doc.length <= MAX_DIFF && base.length <= MAX_DIFF) {
      const doc = state.doc;
      const changes = diff(base, doc.toString(), { scanLimit: 500, timeout: 50 });
      let last = -1;
      const mark = (pos: number, m: ChangeMark) => {
        if (pos > last) builder.add(pos, pos, m);
        last = Math.max(last, pos);
      };
      for (const c of changes) {
        if (c.fromB === c.toB) {
          // Deleted lines: a mark where they were.
          mark(doc.lineAt(Math.min(c.fromB, doc.length)).from, marks.deleted);
          continue;
        }
        const kind = c.fromA === c.toA ? "added" : "modified";
        const first = doc.lineAt(c.fromB).number;
        // A change ending right after a line break doesn't touch the next line.
        const endPos = c.toB > c.fromB && doc.sliceString(c.toB - 1, c.toB) === "\n" ? c.toB - 1 : c.toB;
        const lastLine = doc.lineAt(Math.max(c.fromB, endPos)).number;
        for (let n = first; n <= lastLine; n++) mark(doc.line(n).from, marks[kind]);
      }
    }
    this.markers = builder.finish();
    this.view.dispatch({ effects: redraw.of(null) });
  }

  destroy() {
    clearTimeout(this.timer);
  }
}

const gitMarksPlugin = ViewPlugin.fromClass(GitMarks);

export const gitGutter: Extension = [
  gitMarksPlugin,
  gutter({
    class: "cm-git-gutter",
    markers: (v) => v.plugin(gitMarksPlugin)?.markers ?? RangeSet.empty,
  }),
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
