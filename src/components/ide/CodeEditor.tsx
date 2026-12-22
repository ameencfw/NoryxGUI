// The text editor (CodeMirror 6). One view is reused for every tab; each tab keeps its own
// EditorState so undo history, selection and scroll survive switching tabs. Languages load
// on demand from @codemirror/language-data, so only the ones you open are ever downloaded.

import { useEffect, useRef } from "react";
import { EditorState, Compartment, Prec, type ChangeSpec, type Extension, type Text, type TransactionSpec } from "@codemirror/state";
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightActiveLine,
  highlightWhitespace,
  highlightTrailingWhitespace,
  hoverTooltip,
} from "@codemirror/view";
import { getChunks, getOriginalDoc, unifiedMergeView } from "@codemirror/merge";
import { setDiagnostics, type Diagnostic } from "@codemirror/lint";
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { showMinimap } from "@replit/codemirror-minimap";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
  HighlightStyle,
  LanguageDescription,
  language,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { searchKeymap, highlightSelectionMatches, search } from "@codemirror/search";
import { autocompletion, closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { tags as t } from "@lezer/highlight";
import { useSettings, type SavedPrompt } from "@/store/settings";
import { pendingText, setDocBridge, useEditor } from "@/store/editor";
import { baseName, git } from "@/lib/workspace";
import { renderMarkdown } from "@/lib/markdown";
import { gitBase, gitGutter, setGitBase, stickyScroll } from "./extras";
import { conflictMarkers } from "./conflicts";
import {
  languageOf,
  lspChange,
  lspClose,
  lspComplete,
  lspDefinition,
  lspHover,
  lspOpen,
  lspRename,
  lspSaved,
  onDiagnostics,
  resetLsp,
  setProblems,
  triggerCharacters,
  type LspDiagnostic,
} from "./lsp";
import { toast } from "../feedback";
import { t as tr } from "@/i18n";
import { askAboutSelection, askToFix, runPrompt } from "./ask";
import { aiLightbulb } from "./lightbulb";
import { aiComplete } from "./aiComplete";
import { openInlineAsk } from "./aiEdit";
import { bracketPairColors, indentGuideLines } from "./decorations";

// VS Code's default token colors (Dark+ / Light+), set as CSS variables on .ide-window.
const highlight = HighlightStyle.define([
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "var(--syn-comment)" },
  // Storage and literals: const, function, class, true, null, this
  { tag: [t.keyword, t.definitionKeyword, t.modifier, t.operatorKeyword, t.bool, t.null, t.self, t.atom], color: "var(--syn-keyword)" },
  // Control flow and imports: if, return, import, export
  { tag: [t.controlKeyword, t.moduleKeyword], color: "var(--syn-control)" },
  { tag: [t.string, t.special(t.string), t.character, t.docString], color: "var(--syn-string)" },
  { tag: [t.regexp], color: "var(--syn-regexp)" },
  { tag: [t.escape], color: "var(--syn-escape)" },
  { tag: [t.number, t.integer, t.float, t.unit], color: "var(--syn-number)" },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName)), t.macroName],
    color: "var(--syn-function)",
  },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName), t.definition(t.typeName)], color: "var(--syn-type)" },
  {
    tag: [t.variableName, t.propertyName, t.definition(t.variableName), t.definition(t.propertyName), t.labelName, t.special(t.variableName)],
    color: "var(--syn-variable)",
  },
  { tag: [t.constant(t.variableName), t.standard(t.variableName)], color: "var(--syn-constant)" },
  { tag: [t.tagName], color: "var(--syn-tag)" },
  { tag: [t.angleBracket], color: "var(--syn-punctuation)" },
  { tag: [t.attributeName], color: "var(--syn-attr)" },
  { tag: [t.attributeValue], color: "var(--syn-string)" },
  { tag: [t.operator, t.compareOperator, t.arithmeticOperator, t.logicOperator], color: "var(--syn-operator)" },
  { tag: [t.meta, t.annotation, t.processingInstruction], color: "var(--syn-function)" },
  { tag: [t.heading], color: "var(--syn-keyword)", fontWeight: "bold" },
  { tag: [t.strong], fontWeight: "bold" },
  // Markdown: inline code, list markers, quotes and struck text, as VS Code colors them.
  { tag: [t.monospace], color: "var(--syn-string)" },
  { tag: [t.list], color: "var(--syn-keyword)" },
  { tag: [t.quote], color: "var(--syn-comment)" },
  { tag: [t.strikethrough], textDecoration: "line-through" },
  { tag: [t.emphasis], fontStyle: "italic" },
  { tag: [t.link, t.url], color: "var(--syn-string)", textDecoration: "underline" },
  { tag: [t.inserted], color: "var(--syn-inserted)" },
  { tag: [t.deleted], color: "var(--syn-deleted)" },
  { tag: [t.invalid], color: "var(--syn-invalid)" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "var(--bg)", color: "var(--fg)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono)" },
  ".cm-content": { caretColor: "var(--fg)", paddingBlock: "4px" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--fg)", borderLeftWidth: "2px" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "var(--ide-selection) !important",
  },
  ".cm-activeLine": { backgroundColor: "transparent", boxShadow: "inset 0 0 0 2px var(--ide-line)" },
  ".cm-gutters": { backgroundColor: "var(--bg)", color: "var(--ide-gutter)", border: "none" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--ide-gutter-active)" },
  ".cm-lineNumbers .cm-gutterElement": { paddingInline: "16px 10px", minWidth: "3ch" },
  ".cm-foldGutter .cm-gutterElement": { color: "var(--faint)", paddingInline: "2px" },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
    backgroundColor: "transparent",
    outline: "1px solid var(--faint)",
  },
  ".cm-selectionMatch": { backgroundColor: "color-mix(in srgb, var(--ide-selection) 55%, transparent)" },
  ".cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--ide-find) 45%, transparent)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--ide-find)" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--subtle)", border: "none", color: "var(--muted)" },
  ".cm-panels": { backgroundColor: "var(--panel)", color: "var(--fg)" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--border)" },
  ".cm-panel.cm-search": { padding: "6px 8px", fontSize: "12.5px" },
  ".cm-panel.cm-search input, .cm-panel.cm-search button": {
    fontSize: "12.5px",
    borderRadius: "4px",
    border: "1px solid var(--border)",
    backgroundColor: "var(--bg)",
    color: "var(--fg)",
    backgroundImage: "none",
  },
  ".cm-tooltip": { backgroundColor: "var(--elevated)", border: "1px solid var(--border)", borderRadius: "4px", overflow: "hidden" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "var(--accent-soft)", color: "var(--fg)" },
  ".cm-highlightSpace": { backgroundImage: "radial-gradient(circle at 50% 55%, var(--ide-whitespace) 11%, transparent 5%)" },
  ".cm-highlightTab": { opacity: "0.6" },
  ".cm-trailingSpace": { backgroundColor: "color-mix(in srgb, var(--syn-invalid) 25%, transparent)" },
});

const cursorStyles = {
  line: {},
  block: {
    ".cm-cursor, .cm-dropCursor": {
      borderLeft: "none",
      width: "1ch",
      backgroundColor: "color-mix(in srgb, var(--fg) 55%, transparent)",
    },
  },
  underline: {
    ".cm-cursor, .cm-dropCursor": {
      borderLeft: "none",
      width: "1ch",
      borderBottom: "2px solid var(--fg)",
    },
  },
} as const;

/** The indent for a file: found in its text when that setting is on, otherwise from settings. */
function indentFor(text: string): string {
  const s = useSettings.getState();
  const fallback = s.editorInsertSpaces ? " ".repeat(s.editorTabSize) : "\t";
  if (!s.editorDetectIndent || !/^[ \t]+\S/m.test(text)) return fallback;
  return detectIndent(text, s.editorTabSize);
}

/** Guesses the indent from the file: tabs, or the smallest space indent (2, 4 or 8). */
export function detectIndent(text: string, fallback: number): string {
  let tabs = 0;
  let smallest = 0;
  const lines = text.split("\n", 2000);
  for (const line of lines) {
    if (line.startsWith("\t")) tabs++;
    const m = /^( +)\S/.exec(line);
    if (m && (smallest === 0 || m[1].length < smallest) && m[1].length >= 2) smallest = m[1].length;
  }
  if (tabs > lines.length / 10) return "\t";
  const n = [2, 4, 8].includes(smallest) ? smallest : fallback;
  return " ".repeat(n);
}

/** The editor's look (VS Code colors), for other views such as the diff. */
// Code reads left to right in every app language. Without this, an Arabic UI (dir="rtl")
// laid code out right to left: lines pushed to the right and punctuation at the wrong end.
const codeDirection = EditorView.editorAttributes.of({ dir: "ltr" });

export const editorLook: Extension = [theme, syntaxHighlighting(highlight), codeDirection];

/** Highlighting for a file name, loaded on demand (empty when the language is unknown). */
export async function languageFor(path: string): Promise<Extension> {
  const desc = LanguageDescription.matchFilename(languages, baseName(path));
  return desc ? desc.load().catch(() => []) : [];
}

const states = new Map<string, EditorState>();
const saved = new Map<string, Text>();
const lang = new Compartment();
const options = new Compartment();
/** The diff shown after an outside change (empty when there's nothing to review). */
const review = new Compartment();
const reviewing = new Set<string>();

/** LSP positions are line and UTF-16 column, the same units CodeMirror uses. */
function toLsp(state: EditorState, pos: number) {
  const line = state.doc.lineAt(pos);
  return { line: line.number - 1, character: pos - line.from };
}
function fromLsp(state: EditorState, p: { line: number; character: number }) {
  if (p.line + 1 > state.doc.lines) return state.doc.length;
  const line = state.doc.line(p.line + 1);
  return line.from + Math.min(p.character, line.length);
}

const COMPLETION_KIND: Record<number, string> = {
  2: "method",
  3: "function",
  4: "function",
  5: "property",
  6: "variable",
  7: "class",
  8: "interface",
  9: "namespace",
  10: "property",
  12: "constant",
  13: "enum",
  14: "keyword",
  20: "enum",
  21: "constant",
  22: "class",
  25: "type",
};

async function lspCompletions(ctx: CompletionContext): Promise<CompletionResult | null> {
  const path = ctx.view ? pathOf(ctx.view) : currentPath;
  if (!languageOf(path)) return null;
  const word = ctx.matchBefore(/[\w$]*/);
  const before = ctx.state.sliceDoc(ctx.pos - 1, ctx.pos);
  const trigger = triggerCharacters(path).includes(before) ? before : undefined;
  if (!ctx.explicit && !trigger && (!word || word.from === word.to)) return null;
  const res = await lspComplete(path, toLsp(ctx.state, ctx.pos), () => ctx.state.doc.toString(), trigger);
  if (!res || ctx.aborted) return null;
  const options: Completion[] = res.items.slice(0, 400).map((i) => ({
    label: i.label,
    detail: i.detail,
    type: i.kind ? COMPLETION_KIND[i.kind] : undefined,
    apply: i.textEdit?.newText ?? i.insertText ?? i.label,
    info: typeof i.documentation === "string" ? i.documentation : i.documentation?.value,
  }));
  return { from: word ? word.from : ctx.pos, options, validFor: res.incomplete ? undefined : /^[\w$]*$/ };
}

/** Jumps to where the symbol at `pos` is defined (F12 or Ctrl+click). */
async function goToDefinition(view: EditorView, pos: number) {
  const path = pathOf(view);
  const state = view.state;
  const locs = await lspDefinition(path, toLsp(state, pos), () => state.doc.toString());
  const loc = locs[0];
  if (!loc) return;
  if (loc.path == null) {
    toast(loc.uri.replace(/^file:\/\/\/?/, ""), "info");
    return;
  }
  void useEditor
    .getState()
    .open(loc.path, loc.range.start.line + 1, loc.range.start.character, 0)
    .catch((e) => toast(String(e), "error"));
}

const lspHoverTooltip = hoverTooltip(
  async (view, pos) => {
    const path = pathOf(view);
    const md = await lspHover(path, toLsp(view.state, pos), () => view.state.doc.toString());
    if (!md) return null;
    return {
      pos,
      above: true,
      create() {
        const dom = document.createElement("div");
        dom.className = "cm-lsp-hover markdown";
        dom.innerHTML = renderMarkdown(md);
        return { dom };
      },
    };
  },
  { hoverTime: 350 },
);

/** Language server parts, only for files a server handles. */
function lspFor(path: string): Extension {
  if (!useSettings.getState().editorLanguageServers || !languageOf(path)) return [];
  return [
    lspHoverTooltip,
    EditorState.languageData.of(() => [{ autocomplete: lspCompletions }]),
    keymap.of([{ key: "F12", run: (v) => (void goToDefinition(v, v.state.selection.main.head), true) }]),
    EditorView.domEventHandlers({
      mousedown(e, view) {
        if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos == null) return false;
        e.preventDefault();
        void goToDefinition(view, pos);
        return true;
      },
    }),
  ];
}

// The minimap only redraws when its own config changes (or the text). Languages load a
// moment after a file opens, so the config depends on the language: when it arrives the
// minimap redraws with syntax colors instead of staying in the plain text color.
const minimap = showMinimap.compute([language], () => ({
  create: () => ({ dom: document.createElement("div") }),
  displayText: "characters" as const,
  showOverlay: "always" as const,
}));

const aiCompletion = aiComplete(
  () => useEditor.getState().root,
  (v) => pathOf(v),
);

function optionsFor(readOnly: boolean, indent: string, path: string): Extension {
  const s = useSettings.getState();
  return [
    s.editorGitDecorations ? gitGutter : [],
    s.editorAiComplete && !readOnly ? aiCompletion : [],
    s.editorMinimap ? minimap : [],
    s.editorStickyScroll ? stickyScroll(highlight) : [],
    lspFor(path),
    // Alt+click adds a cursor, as in VS Code (Ctrl+click goes to a definition).
    EditorView.clickAddsSelectionRange.of((e) => e.altKey),
    s.editorWrap ? EditorView.lineWrapping : [],
    s.editorLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : [],
    s.editorFolding ? foldGutter() : [],
    s.editorActiveLine ? highlightActiveLine() : [],
    s.editorWhitespace ? [highlightWhitespace(), highlightTrailingWhitespace()] : [],
    s.editorIndentGuides ? indentGuideLines : [],
    s.editorBracketColors ? bracketPairColors : [],
    s.editorAutoClose ? [closeBrackets(), Prec.high(keymap.of(closeBracketsKeymap))] : [],
    s.editorAutocomplete ? autocompletion() : [],
    drawSelection({ cursorBlinkRate: s.editorCursorBlink ? 1200 : 0 }),
    EditorView.editable.of(!readOnly),
    EditorState.readOnly.of(readOnly),
    indentUnit.of(indent),
    EditorState.tabSize.of(indent === "\t" ? s.editorTabSize : indent.length),
    EditorView.theme({ ".cm-scroller": { fontSize: `${s.editorFontSize}px`, lineHeight: String(s.editorLineHeight) } }),
    EditorView.theme(cursorStyles[s.editorCursorStyle]),
  ];
}

async function loadLanguage(path: string) {
  const desc = LanguageDescription.matchFilename(languages, baseName(path));
  if (!desc) {
    // No language for this name (renamed to .txt, say): drop the old colors.
    if (stateOf(path)) apply(path, { effects: lang.reconfigure([]) });
    return;
  }
  try {
    const support = await desc.load();
    // Applied to the file's current state: the text may have been clicked, edited or
    // updated (errors, a jump to a line) while the language was loading.
    if (stateOf(path)) apply(path, { effects: lang.reconfigure(support) });
  } catch {
    // No highlighting for this file; it still opens.
  }
}

// The visible editor and the tab it shows. Kept at module level so the documents and the
// store bridge outlive the component: switching to Chat and back keeps undo history, and
// files changed on disk meanwhile (or saved from the close prompt) still reach them.
let activeView: EditorView | null = null;
let currentPath = "";
let autoSaveTimer: ReturnType<typeof setTimeout> | undefined;
/** The view shows a tab's state (false for a brand-new, empty view). */
let showing = false;

// The right half of a split editor: a second view with its own file. A file lives in one
// view at a time; when it moves, the view giving it up stores its state first (handOver).
let sideView: EditorView | null = null;
let sidePath = "";
let sideShowing = false;

/** The view showing a file right now, if any. */
function viewFor(p: string): EditorView | null {
  if (activeView && p === currentPath) return activeView;
  if (sideView && sideShowing && p === sidePath) return sideView;
  return null;
}

/** The file a view is showing. */
const pathOf = (v: EditorView) => (v === sideView ? sidePath : currentPath);

/** The other view gives up `p` before this one shows it: its newest state is stored. */
function handOver(p: string, to: "main" | "side") {
  if (to === "main" && sideView && sideShowing && sidePath === p) {
    if (states.has(p)) states.set(p, sideView.state);
    sideShowing = false;
  }
  if (to === "side" && activeView && showing && currentPath === p) {
    if (states.has(p)) states.set(p, activeView.state);
    showing = false;
    currentPath = "";
  }
}

/** The live state of a tab: the view's if it's showing, otherwise the stored one. */
const stateOf = (p: string) => viewFor(p)?.state ?? states.get(p);

/** Applies a change to a tab's state, through the view when it's the one showing. */
function apply(p: string, spec: TransactionSpec) {
  const v = viewFor(p);
  if (v) v.dispatch(spec);
  else {
    const st = states.get(p);
    if (st) states.set(p, st.update(spec).state);
  }
}

// Listeners for a file's text (the Markdown preview).
const docListeners = new Map<string, Set<(text: string) => void>>();
function notifyDoc(p: string) {
  const set = docListeners.get(p);
  if (!set?.size) return;
  const text = stateOf(p)?.doc.toString() ?? "";
  for (const fn of set) fn(text);
}
/** Calls `fn` with the file's text now and whenever it changes. Returns a function to stop. */
export function watchDoc(p: string, fn: (text: string) => void): () => void {
  let set = docListeners.get(p);
  if (!set) docListeners.set(p, (set = new Set()));
  set.add(fn);
  const st = stateOf(p);
  if (st) fn(st.doc.toString());
  return () => set.delete(fn);
}

/** Loads the committed text of a file for the git marks. */
async function loadGitBase(p: string) {
  const root = useEditor.getState().root;
  if (!useSettings.getState().editorGitDecorations || !root) return;
  const text = await git.head(root, p);
  const st = stateOf(p);
  if (st && st.field(gitBase, false) !== text) apply(p, { effects: setGitBase.of(text) });
}

function endReview(p: string) {
  if (!reviewing.delete(p)) return;
  apply(p, { effects: review.reconfigure([]) });
}

// Errors and warnings from a language server.
onDiagnostics((p, list: LspDiagnostic[]) => {
  const st = stateOf(p);
  if (!st) return;
  const diags: Diagnostic[] = list.map((d) => {
    const from = fromLsp(st, d.range.start);
    const to = Math.max(from, fromLsp(st, d.range.end));
    const severity = d.severity === 1 ? "error" : d.severity === 2 ? "warning" : d.severity === 3 ? "info" : "hint";
    const code = d.code != null ? ` (${d.code})` : "";
    const problem = { line: d.range.start.line + 1, col: d.range.start.character + 1, message: d.message, source: d.source };
    // The hover on a squiggle gets a "Fix with AI" button too.
    const actions = severity === "error" || severity === "warning" ? [{ name: tr("ide.fixAi"), apply: () => askToFix(p, [problem]) }] : undefined;
    return { from, to, severity, message: d.message + code, source: d.source, actions };
  });
  apply(p, setDiagnostics(st, diags));
  setProblems(
    p,
    list.map((d, i) => ({
      line: d.range.start.line + 1,
      col: d.range.start.character + 1,
      severity: diags[i].severity,
      message: d.message,
      source: d.source,
    })),
  );
});

setDocBridge({
  getText: (p) => stateOf(p)?.doc.toString() ?? null,
  reset: (p, text) => {
    const st = stateOf(p);
    if (!st) return;
    const next = st.update({ changes: { from: 0, to: st.doc.length, insert: text } }).state;
    states.set(p, next);
    saved.set(p, next.doc);
    viewFor(p)?.setState(next);
    useEditor.getState().setDirty(p, false);
  },
  markSaved: (p) => {
    const st = stateOf(p);
    if (st) saved.set(p, st.doc);
    lspSaved(p);
  },
  rename: (from, to) => {
    // The file on screen keeps its newest text in the view, not in `states` (that copy is
    // only updated on tab switches). Store it first, or the rename would carry the old copy
    // and unsaved typing would be lost.
    if (from === currentPath && showing && activeView && states.has(from)) states.set(from, activeView.state);
    if (from === sidePath && sideShowing && sideView && states.has(from)) states.set(from, sideView.state);
    const text = stateOf(from)?.doc.toString() ?? "";
    lspRename(from, to, text);
    if (reviewing.delete(from)) reviewing.add(to);
    for (const m of [states, saved] as Map<string, unknown>[]) {
      if (m.has(from)) {
        m.set(to, m.get(from));
        m.delete(from);
      }
    }
    if (currentPath === from) currentPath = to;
    if (sidePath === from) sidePath = to;
    // A new extension (index.js → index.ts) means a new language for the colors.
    if (states.has(to)) void loadLanguage(to);
  },
  drop: (p) => {
    states.delete(p);
    saved.delete(p);
    reviewing.delete(p);
    lspClose(p);
  },
  review: (p, original) => {
    // A second change while reviewing keeps comparing with the first original.
    if (reviewing.has(p)) return;
    reviewing.add(p);
    apply(p, {
      effects: review.reconfigure(
        unifiedMergeView({ original, mergeControls: true, gutter: true, highlightChanges: true, syntaxHighlightDeletions: true }),
      ),
    });
  },
  endReview,
  selection: () => selectedText(),
  aiReplace: (p, from, to, text) => {
    const st = stateOf(p);
    if (!st || reviewing.has(p)) return;
    const original = st.doc.toString();
    const end = Math.min(to, st.doc.length);
    apply(p, { changes: { from: Math.min(from, end), to: end, insert: text } });
    reviewing.add(p);
    apply(p, {
      effects: review.reconfigure(
        unifiedMergeView({ original, mergeControls: true, gutter: true, highlightChanges: true, syntaxHighlightDeletions: true }),
      ),
    });
  },
  revertReview: (p) => {
    const st = stateOf(p);
    if (!st || !reviewing.has(p)) return;
    const original = getOriginalDoc(st).toString();
    endReview(p);
    const now = stateOf(p)!;
    apply(p, { changes: { from: 0, to: now.doc.length, insert: original } });
  },
  beforeSave: (p) => {
    const s = useSettings.getState();
    const st = stateOf(p);
    if (!st || (!s.editorTrimWhitespace && !s.editorFinalNewline)) return;
    const changes: ChangeSpec[] = [];
    // Two spaces at the end of a Markdown line are a line break, so leave those files alone.
    if (s.editorTrimWhitespace && !/\.(md|markdown|mdx)$/i.test(p)) {
      for (let n = 1; n <= st.doc.lines; n++) {
        const line = st.doc.line(n);
        const m = /[ \t]+$/.exec(line.text);
        if (m) changes.push({ from: line.from + m.index, to: line.to });
      }
    }
    const doc = st.doc;
    if (s.editorFinalNewline && doc.length > 0 && doc.sliceString(doc.length - 1) !== "\n") {
      changes.push({ from: doc.length, insert: "\n" });
    }
    if (!changes.length) return;
    apply(p, { changes });
  },
});

/** Any editor setting changed (the auto save ones are read when used, so they don't matter here). */
const useSettingsKey = () =>
  useSettings((s) =>
    Object.entries(s)
      .filter(([k]) => k.startsWith("editor") && !k.startsWith("editorAutoSave"))
      .map(([, v]) => String(v))
      .join("|"),
  );

/** Builds the state for a tab the first time it's shown. */
function stateFor(p: string, ro: boolean): EditorState {
  const existing = states.get(p);
  if (existing) return existing;
  const text = pendingText.get(p) ?? "";
  pendingText.delete(p);
  const indent = indentFor(text);
  const state = EditorState.create({
    doc: text,
    extensions: [
      theme,
      syntaxHighlighting(highlight),
      codeDirection,
      highlightSpecialChars(),
      history(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching(),
      rectangularSelection(),
      crosshairCursor(),
      highlightSelectionMatches(),
      search({ top: true }),
      keymap.of([
        {
          key: "Mod-s",
          preventDefault: true,
          run: (v) => (void saveTab(pathOf(v)), true),
        },
        {
          key: "Mod-l",
          preventDefault: true,
          run: (v) => (askAboutSelection(pathOf(v), v), true),
        },
        {
          // Edit with AI: a prompt box under the selection (or the cursor). The box belongs
          // to the left side, so a file on the right moves there first.
          key: "Mod-k",
          preventDefault: true,
          run: (v) => {
            if (v === sideView) {
              useEditor.getState().activate(sidePath);
              requestAnimationFrame(() => activeView && openAskAt(activeView));
            } else openAskAt(v);
            return true;
          },
        },
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        indentWithTab,
      ]),
      lang.of([]),
      // Labels of the Keep and Undo buttons on each change after an outside edit.
      EditorState.phrases.of({ Accept: tr("ide.keepChunk"), Reject: tr("ide.undoChunk") }),
      gitBase,
      conflictMarkers,
      aiLightbulb((v) => (problems) => askToFix(pathOf(v), problems)),
      review.of([]),
      options.of(optionsFor(ro, indent, p)),
      EditorView.updateListener.of((u) => {
        if (u.selectionSet || u.docChanged || u.viewportChanged) reportCursor(u.state);
        const p = pathOf(u.view);
        // Every change kept or undone: the review is over.
        if (reviewing.has(p) && (u.docChanged || u.transactions.length) && getChunks(u.state)?.chunks.length === 0) {
          setTimeout(() => useEditor.getState().keepChanges(p), 0);
        }
        if (!u.docChanged) return;
        lspChange(p, () => stateOf(p)?.doc.toString() ?? "");
        notifyDoc(p);
        const base = saved.get(p);
        useEditor.getState().setDirty(p, !base || !u.state.doc.eq(base));
        if (useSettings.getState().editorAutoSave === "delay") {
          clearTimeout(autoSaveTimer);
          autoSaveTimer = setTimeout(() => void saveTab(p, true), useSettings.getState().editorAutoSaveDelay);
        }
      }),
    ],
  });
  states.set(p, state);
  saved.set(p, state.doc);
  void lspOpen(p, text);
  void loadGitBase(p);
  return state;
}

export default function CodeEditor({ path, readOnly }: { path: string; readOnly: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const settingsKey = useSettingsKey();

  // Create the view once.
  useEffect(() => {
    const v = new EditorView({ parent: host.current! });
    activeView = v;
    showing = false;
    // Save when the window loses focus ("on focus change" auto save).
    const onBlur = () => {
      if (useSettings.getState().editorAutoSave === "focus")
        void useEditor
          .getState()
          .saveAll()
          .catch(() => {});
    };
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("blur", onBlur);
      // Keep the latest state of the open tab for when the editor comes back.
      if (showing && states.has(currentPath)) states.set(currentPath, v.state);
      showing = false;
      activeView = null;
      v.destroy();
    };
  }, []);

  // Switch tabs: keep the old state, show the new one.
  useEffect(() => {
    const v = activeView;
    if (!v) return;
    const prev = currentPath;
    // A new view starts empty; only store its state once it has shown a tab.
    if (prev !== path && showing && states.has(prev)) states.set(prev, v.state);
    if (prev !== path && useSettings.getState().editorAutoSave === "focus") void saveTab(prev, true);
    handOver(path, "main");
    currentPath = path;
    const fresh = !states.has(path);
    v.setState(stateFor(path, readOnly));
    showing = true;
    reportCursor(v.state);
    if (fresh) void loadLanguage(path);
    notifyDoc(path);
    jumpIfAsked();
    v.focus();
    // stateFor only reads refs and module maps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  // Jump requests for the file that's already showing (search results, definitions).
  const goto = useEditor((s) => s.goto);
  useEffect(() => {
    if (goto?.path === currentPath && showing) jumpIfAsked();
  }, [goto]);

  // New git info (a commit, a checkout): reload the committed text of open files.
  const gitEpoch = useEditor((s) => s.gitEpoch);
  const gitOn = useSettings((s) => s.editorGitDecorations);
  useEffect(() => {
    for (const p of states.keys()) void loadGitBase(p);
  }, [gitEpoch, gitOn]);

  // Language servers follow the project and the setting.
  const root = useEditor((s) => s.root);
  const lspOn = useSettings((s) => s.editorLanguageServers);
  useEffect(() => {
    resetLsp(root);
    for (const p of states.keys()) {
      const st = stateOf(p)!;
      apply(p, setDiagnostics(st, []));
      if (lspOn) void lspOpen(p, st.doc.toString());
    }
  }, [root, lspOn]);

  // Settings or read-only changed: reconfigure every open document.
  useEffect(() => {
    if (!activeView) return;
    for (const [p, st] of states) {
      const view = viewFor(p);
      const cur = view?.state ?? st;
      const indent = cur.facet(indentUnit);
      const ro = p === currentPath ? readOnly : cur.readOnly;
      const next = cur.update({ effects: options.reconfigure(optionsFor(ro, indent, p)) }).state;
      states.set(p, next);
      view?.setState(next);
    }
  }, [settingsKey, readOnly]);

  return <div ref={host} className="ide-editor h-full min-h-0" />;
}

/** The right half of a split editor. Shares documents, history and settings with the left. */
export function SideEditor({ path, readOnly }: { path: string; readOnly: boolean }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const v = new EditorView({ parent: host.current! });
    sideView = v;
    sideShowing = false;
    sidePath = "";
    return () => {
      if (sideShowing && states.has(sidePath)) states.set(sidePath, v.state);
      sideShowing = false;
      sideView = null;
      sidePath = "";
      v.destroy();
    };
  }, []);

  useEffect(() => {
    const v = sideView;
    if (!v) return;
    const prev = sidePath;
    if (prev !== path && sideShowing && states.has(prev)) states.set(prev, v.state);
    handOver(path, "side");
    sidePath = path;
    const fresh = !states.has(path);
    v.setState(stateFor(path, readOnly));
    sideShowing = true;
    if (fresh) void loadLanguage(path);
    notifyDoc(path);
    // stateFor only reads module maps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  return <div ref={host} className="ide-editor h-full min-h-0" />;
}

/** The selected text in the editor that's showing ("" when nothing is selected). */
function selectedText(): string {
  const v = activeView;
  if (!v || !showing) return "";
  const { from, to } = v.state.selection.main;
  return v.state.sliceDoc(from, to);
}

/** Opens the Ctrl+K prompt just under the selection's first line. */
function openAskAt(v: EditorView) {
  const sel = v.state.selection.main;
  const coords = v.coordsAtPos(sel.from);
  const box = v.dom.getBoundingClientRect();
  const top = coords ? coords.bottom - box.top + 6 : 40;
  const left = coords ? Math.max(8, Math.min(coords.left - box.left, box.width - 420)) : 40;
  openInlineAsk({ path: currentPath, from: sel.from, to: sel.to, top, left });
}

/** Ctrl+L for the editor that's showing (from the command palette). */
export function askAboutActive() {
  if (activeView && showing) askAboutSelection(currentPath, activeView);
}

/** Runs a saved prompt with the file and selection that are showing. */
export function runPromptOnActive(prompt: SavedPrompt) {
  runPrompt(prompt, showing ? currentPath : null, showing ? activeView : null);
}

/** Opens the Ctrl+K prompt for the editor that's showing (from the command palette). */
export function editWithAi() {
  if (activeView && showing) openAskAt(activeView);
}

/** Moves to the place asked for by quick open, search or go to definition. */
function jumpIfAsked() {
  const v = activeView;
  const goto = useEditor.getState().goto;
  if (!v || goto?.path !== currentPath) return;
  const doc = v.state.doc;
  const line = doc.line(Math.min(Math.max(goto.line, 1), doc.lines));
  const anchor = line.from + Math.min(goto.col ?? 0, line.length);
  const head = Math.min(line.to, anchor + (goto.len ?? 0));
  v.dispatch({
    selection: { anchor, head },
    effects: EditorView.scrollIntoView(anchor, { y: "center" }),
  });
  useEditor.setState({ goto: null });
  v.focus();
  // A file that just opened has no measured layout yet, so the scroll above can land
  // short. Scroll again once it has been drawn.
  requestAnimationFrame(() => {
    if (activeView === v && v.state.doc.length >= anchor) v.dispatch({ effects: EditorView.scrollIntoView(anchor, { y: "center" }) });
  });
}

function reportCursor(state: EditorState) {
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.head);
  const selected = state.selection.ranges.reduce((n, r) => n + (r.to - r.from), 0);
  const { cursor: cur, indent } = useEditor.getState();
  const next = { line: line.number, col: sel.head - line.from + 1, selected };
  if (cur.line !== next.line || cur.col !== next.col || cur.selected !== next.selected) useEditor.setState({ cursor: next });
  const unit = state.facet(indentUnit);
  const nextIndent = unit.includes("\t") ? "tab" : unit.length;
  if (nextIndent !== indent) useEditor.setState({ indent: nextIndent });
}

async function saveTab(path: string, quiet = false) {
  try {
    await useEditor.getState().save(path);
  } catch (e) {
    if (!quiet || !String(e).includes("conflict")) toast(String(e), "error");
  }
}
