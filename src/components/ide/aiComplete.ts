// AI suggestions while typing: after a short pause, the AI's guess for the rest of the line
// (or a few lines) shows in gray after the cursor. Tab accepts it, Esc or typing on dismisses
// it, Alt+\ asks right away. The request goes through the main window's AI connection.

import { Prec, StateEffect, StateField, type Extension, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, type ViewUpdate } from "@codemirror/view";
import { emitTo, listen } from "@tauri-apps/api/event";

interface Suggestion {
  pos: number;
  text: string;
}

const setSuggestion = StateEffect.define<Suggestion | null>();

const suggestionField = StateField.define<Suggestion | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setSuggestion)) return e.value;
    if (tr.docChanged || tr.selection) return null;
    return v;
  },
});

class Ghost extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(o: Ghost) {
    return o.text === this.text;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-ai-ghost";
    s.textContent = this.text;
    return s;
  }
}

const ghostDecorations = EditorView.decorations.compute([suggestionField], (state) => {
  const s = state.field(suggestionField);
  if (!s || s.pos > state.doc.length) return Decoration.none;
  return Decoration.set(Decoration.widget({ widget: new Ghost(s.text), side: 1 }).range(s.pos));
});

// ── Talking to the main window ──

const pending = new Map<string, (r: { text?: string; error?: string }) => void>();
let listening: Promise<unknown> | null = null;

function ensureListener() {
  listening ??= listen<{ id: string; text?: string; error?: string }>("ide-complete-result", (e) => {
    const done = pending.get(e.payload?.id);
    if (done) {
      pending.delete(e.payload.id);
      done(e.payload);
    }
  }).catch(() => (listening = null));
  return listening;
}

function request(root: string, path: string, before: string, after: string): Promise<string> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("timeout"));
    }, 60_000);
    pending.set(id, (r) => {
      clearTimeout(timer);
      if (r.error) reject(new Error(r.error));
      else resolve(r.text ?? "");
    });
    void ensureListener().then(() => emitTo("main", "ide-complete", { id, root, path, before, after }).catch(() => {}));
  });
}

/** Only ask when the cursor is at the end of the line's text (or before closing brackets). */
export function goodSpot(doc: Text, pos: number): boolean {
  const line = doc.lineAt(pos);
  const rest = line.text.slice(pos - line.from);
  const before = line.text.slice(0, pos - line.from);
  return /^[\s)\]}>;,'"`]*$/.test(rest) && (before.trim().length > 0 || line.number > 1);
}

/** The AI's answer cleaned up: no fences, and not repeating what's already before the cursor. */
export function cleanCompletion(answer: string, lineBefore: string): string {
  let text = answer.replace(/^\s*```[\w.+-]*\n?/, "").replace(/\n?```\s*$/, "");
  const prefix = lineBefore.trimStart();
  if (prefix && text.trimStart().startsWith(prefix)) text = text.trimStart().slice(prefix.length);
  text = text.replace(/\s+$/, "");
  const lines = text.split("\n");
  return lines.slice(0, 8).join("\n");
}

const DELAY = 1200;

export function aiComplete(getRoot: () => string, getPath: (v: EditorView) => string): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | undefined;
      busy = false;
      constructor(readonly view: EditorView) {}
      update(u: ViewUpdate) {
        if (!u.docChanged) return;
        // Only typing schedules a suggestion, not undo, paste or the AI's own edits.
        if (!u.transactions.some((tr) => tr.isUserEvent("input.type") || tr.isUserEvent("delete"))) return;
        this.schedule(DELAY);
      }
      schedule(ms: number) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.ask(), ms);
      }
      async ask(force = false) {
        const { state } = this.view;
        const sel = state.selection.main;
        if (this.busy || !sel.empty || !this.view.hasFocus) return;
        if (!force && !goodSpot(state.doc, sel.head)) return;
        const root = getRoot();
        if (!root) return;
        const doc = state.doc;
        const pos = sel.head;
        const before = doc.sliceString(Math.max(0, pos - 4000), pos);
        const after = doc.sliceString(pos, Math.min(doc.length, pos + 1500));
        this.busy = true;
        try {
          const answer = await request(root, getPath(this.view), before, after);
          // Something changed while waiting: the answer no longer fits.
          if (this.view.state.doc !== doc || this.view.state.selection.main.head !== pos) return;
          const line = doc.lineAt(pos);
          const text = cleanCompletion(answer, doc.sliceString(line.from, pos));
          if (text.trim()) this.view.dispatch({ effects: setSuggestion.of({ pos, text }) });
        } catch {
          /* no suggestion this time */
        } finally {
          this.busy = false;
        }
      }
      destroy() {
        clearTimeout(this.timer);
      }
    },
  );

  const accept = (view: EditorView) => {
    const s = view.state.field(suggestionField, false);
    if (!s) return false;
    view.dispatch({
      changes: { from: s.pos, insert: s.text },
      selection: { anchor: s.pos + s.text.length },
      effects: setSuggestion.of(null),
      userEvent: "input.complete",
      scrollIntoView: true,
    });
    return true;
  };

  return [
    suggestionField,
    ghostDecorations,
    plugin,
    Prec.highest(
      keymap.of([
        { key: "Tab", run: accept },
        {
          key: "Escape",
          run: (view) => {
            if (!view.state.field(suggestionField, false)) return false;
            view.dispatch({ effects: setSuggestion.of(null) });
            return true;
          },
        },
        {
          key: "Alt-\\",
          run: (view) => {
            void view.plugin(plugin)?.ask(true);
            return true;
          },
        },
      ]),
    ),
  ];
}
