// "Fix with AI" right on the line: when the cursor is on a line with an error or warning, a
// small lightbulb shows at the end of the line. Click it (or press Ctrl+.) to send the
// problem and the code around it to the chat.

import { RangeSetBuilder, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { forEachDiagnostic, type Diagnostic } from "@codemirror/lint";
import { t as tr } from "@/i18n";

export type FixRequest = (problems: { line: number; col: number; message: string; source?: string }[]) => void;

/** Errors and warnings on the cursor's line, as 1-based line and column. */
export function problemsOnCursorLine(state: EditorState) {
  const line = state.doc.lineAt(state.selection.main.head);
  const out: { line: number; col: number; message: string; source?: string }[] = [];
  forEachDiagnostic(state, (d: Diagnostic, from, to) => {
    if (d.severity !== "error" && d.severity !== "warning") return;
    if (to < line.from || from > line.to) return;
    const at = state.doc.lineAt(Math.min(from, state.doc.length));
    out.push({ line: at.number, col: from - at.from + 1, message: d.message, source: d.source });
  });
  return out;
}

class Bulb extends WidgetType {
  constructor(
    readonly count: number,
    readonly fix: () => void,
  ) {
    super();
  }
  eq(o: Bulb) {
    return o.count === this.count;
  }
  toDOM() {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cm-ai-bulb";
    b.textContent = `✦ ${tr("ide.fixAi")}`;
    b.title = `${tr("ide.fixAi")} (Ctrl+.)`;
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", () => this.fix());
    return b;
  }
  ignoreEvent() {
    return true;
  }
}

export function aiLightbulb(fix: (view: EditorView) => FixRequest): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(readonly view: EditorView) {
        this.decorations = this.build();
      }
      update(u: ViewUpdate) {
        // Diagnostics arrive as their own transactions, so any update may change them.
        if (u.selectionSet || u.docChanged || u.focusChanged || u.transactions.length) this.decorations = this.build();
      }
      build(): DecorationSet {
        const state = this.view.state;
        const found = problemsOnCursorLine(state);
        if (!found.length || !this.view.hasFocus) return Decoration.none;
        const line = state.doc.lineAt(state.selection.main.head);
        const b = new RangeSetBuilder<Decoration>();
        b.add(line.to, line.to, Decoration.widget({ widget: new Bulb(found.length, () => fix(this.view)(found)), side: 1 }));
        return b.finish();
      }
    },
    { decorations: (v) => v.decorations },
  );
  return [
    plugin,
    keymap.of([
      {
        key: "Mod-.",
        run: (view) => {
          const found = problemsOnCursorLine(view.state);
          if (!found.length) return false;
          fix(view)(found);
          return true;
        },
      },
    ]),
  ];
}
