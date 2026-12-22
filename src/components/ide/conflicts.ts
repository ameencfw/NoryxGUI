// Merge conflicts in the editor: the <<<<<<< / ======= / >>>>>>> blocks git leaves in a file
// get colored, with Keep current, Keep incoming and Keep both buttons above each one (like
// VS Code's). Resolving the last one says what to do next.

import { RangeSetBuilder, StateField, type EditorState, type Extension, type Text } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { t as tr } from "@/i18n";
import { toast } from "../feedback";

export interface Conflict {
  /** Start of the <<<<<<< line and end of the >>>>>>> line. */
  from: number;
  to: number;
  /** Line numbers (1-based) of each marker; `base` is the ||||||| line of diff3 style, if any. */
  start: number;
  base: number | null;
  middle: number;
  end: number;
  /** Text after the markers: usually "HEAD" and the incoming branch or commit. */
  oursLabel: string;
  theirsLabel: string;
}

/** Bigger files aren't scanned (git writes markers in source files, rarely in huge ones). */
const MAX_SCAN = 3_000_000;

const marker = (text: string, ch: string) => text.startsWith(ch.repeat(7)) && (text.length === 7 || text[7] === " ");

/** Finds complete conflict blocks. Unfinished or nested ones are skipped. */
export function findConflicts(doc: Text): Conflict[] {
  const out: Conflict[] = [];
  if (doc.length > MAX_SCAN) return out;
  let cur: Partial<Conflict> | null = null;
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const text = line.text;
    if (text.charCodeAt(0) !== 60 && text.charCodeAt(0) !== 124 && text.charCodeAt(0) !== 61 && text.charCodeAt(0) !== 62) continue;
    if (marker(text, "<")) {
      cur = { from: line.from, start: n, base: null, oursLabel: text.slice(8).trim() };
    } else if (cur && cur.middle === undefined && cur.base === null && marker(text, "|")) {
      cur.base = n;
    } else if (cur && cur.middle === undefined && marker(text, "=") && text.trim() === "=======") {
      cur.middle = n;
    } else if (cur && cur.middle !== undefined && marker(text, ">")) {
      out.push({ ...(cur as Conflict), end: n, to: line.to, theirsLabel: text.slice(8).trim() });
      cur = null;
    }
  }
  return out;
}

/** The lines between two marker lines (exclusive), as text without the final line break. */
function between(doc: Text, after: number, before: number): string {
  if (before - after <= 1) return "";
  return doc.sliceString(doc.line(after + 1).from, doc.line(before - 1).to);
}

export type Side = "ours" | "theirs" | "both";

/** The text that replaces a conflict when keeping one side, or both (current first). */
export function resolvedText(doc: Text, c: Conflict, side: Side): string {
  const ours = between(doc, c.start, c.base ?? c.middle);
  const theirs = between(doc, c.middle, c.end);
  if (side === "ours") return ours;
  if (side === "theirs") return theirs;
  return [ours, theirs].filter((s) => s !== "").join("\n");
}

function resolve(view: EditorView, c: Conflict, side: Side) {
  const { doc } = view.state;
  const text = resolvedText(doc, c, side);
  let from = c.from;
  let to = c.to;
  // Nothing kept: remove the whole lines, including one line break.
  if (text === "") {
    if (to < doc.length) to += 1;
    else if (from > 0) from -= 1;
  }
  view.dispatch({ changes: { from, to, insert: text }, userEvent: "input.resolve", scrollIntoView: true });
  if (!view.state.field(conflictField).length) toast(tr("merge.fileDone"), "success");
}

class ActionsWidget extends WidgetType {
  constructor(
    readonly c: Conflict,
    readonly index: number,
    readonly total: number,
  ) {
    super();
  }
  eq(o: ActionsWidget) {
    return o.c.from === this.c.from && o.c.to === this.c.to && o.index === this.index && o.total === this.total;
  }
  toDOM(view: EditorView) {
    const root = document.createElement("div");
    root.className = "cm-conflict-actions";
    const add = (label: string, title: string, side: Side) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.title = title;
      b.addEventListener("mousedown", (e) => e.preventDefault());
      b.addEventListener("click", () => {
        // Positions may have moved since this widget was drawn; use the current block.
        const now = view.state.field(conflictField)[this.index];
        if (now) resolve(view, now, side);
      });
      root.append(b);
    };
    const c = this.c;
    add(tr("merge.keepOurs"), c.oursLabel ? tr("merge.keepFrom", { name: c.oursLabel }) : tr("merge.keepOurs"), "ours");
    add(tr("merge.keepTheirs"), c.theirsLabel ? tr("merge.keepFrom", { name: c.theirsLabel }) : tr("merge.keepTheirs"), "theirs");
    add(tr("merge.keepBoth"), tr("merge.keepBothHint"), "both");
    const count = document.createElement("span");
    count.className = "cm-conflict-count";
    count.textContent = tr("merge.conflictOf", { n: this.index + 1, total: this.total });
    root.append(count);
    return root;
  }
  ignoreEvent() {
    return true;
  }
}

const lineDeco = {
  marker: Decoration.line({ class: "cm-conflict-marker" }),
  ours: Decoration.line({ class: "cm-conflict-ours" }),
  base: Decoration.line({ class: "cm-conflict-base" }),
  theirs: Decoration.line({ class: "cm-conflict-theirs" }),
};

function decorate(state: EditorState, list: Conflict[]): DecorationSet {
  if (!list.length) return Decoration.none;
  const doc = state.doc;
  const b = new RangeSetBuilder<Decoration>();
  list.forEach((c, i) => {
    b.add(c.from, c.from, Decoration.widget({ widget: new ActionsWidget(c, i, list.length), block: true, side: -1 }));
    for (let n = c.start; n <= c.end; n++) {
      const isMarker = n === c.start || n === c.base || n === c.middle || n === c.end;
      const kind = isMarker ? "marker" : n < (c.base ?? c.middle) ? "ours" : n < c.middle ? "base" : "theirs";
      const from = doc.line(n).from;
      b.add(from, from, lineDeco[kind]);
    }
  });
  return b.finish();
}

const conflictField = StateField.define<Conflict[]>({
  create: (state) => findConflicts(state.doc),
  update(v, tr) {
    if (!tr.docChanged) return v;
    // Typing in a file without conflicts: only pasted or reloaded marker text can add one.
    if (!v.length) {
      let marks = false;
      tr.changes.iterChanges((_a, _b, _c, _d, text) => {
        if (!marks && /^(<{7}|>{7})/m.test(text.toString())) marks = true;
      });
      if (!marks) return v;
    }
    return findConflicts(tr.state.doc);
  },
});

const conflictDecorations = EditorView.decorations.compute([conflictField], (state) => decorate(state, state.field(conflictField)));

export const conflictMarkers: Extension = [conflictField, conflictDecorations];
