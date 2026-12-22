// Sends code from the IDE window to the chat in the main window and brings it forward.

import type { EditorView } from "@codemirror/view";
import { emitTo } from "@tauri-apps/api/event";
import { docText, useEditor } from "@/store/editor";
import { ws, textAttachment, baseName } from "@/lib/workspace";
import { native } from "@/lib/native";
import type { IdeAsk } from "@/lib/ideBridge";
import { t } from "@/i18n";
import { fillPrompt } from "@/lib/slash";
import { ideTrack } from "@/lib/ideTrack";
import type { SavedPrompt } from "@/store/settings";
import { toast } from "../feedback";

/** Longest selection pasted into the message box; longer code is attached as a file. */
const MAX_INLINE = 12_000;

async function send(ask: IdeAsk) {
  try {
    await emitTo("main", "ide-ask", ask);
    await native.focusMainWindow();
  } catch (e) {
    toast(String(e), "error");
  }
}

/** Puts the selected lines (or the file's name) into the chat with their location. */
export function askAboutSelection(path: string, view: Pick<EditorView, "state">) {
  const { state } = view;
  const sel = state.selection.main;
  const lang = path.includes(".") ? path.slice(path.lastIndexOf(".") + 1) : "";
  if (sel.empty) {
    void send({ text: t("ide.askFile", { path }) + "\n\n", attachments: [] });
    return;
  }
  const code = state.sliceDoc(sel.from, sel.to);
  const from = state.doc.lineAt(sel.from).number;
  const to = state.doc.lineAt(sel.to).number;
  const where = from === to ? t("ide.askLine", { path, line: from }) : t("ide.askLines", { path, from, to });
  if (code.length > MAX_INLINE) {
    void send({ text: where + "\n\n", attachments: [textAttachment(baseName(path), code)] });
  } else {
    void send({ text: `${where}\n\n\`\`\`${lang}\n${code}\n\`\`\`\n\n`, attachments: [] });
  }
}

/**
 * Runs a saved prompt from the command palette: fills {{file}}, {{selection}}, {{language}},
 * {{project}} and {{date}} from the editor, then puts it in the chat. With nothing selected,
 * {{selection}} becomes the whole file (attached when it's long).
 */
export function runPrompt(prompt: SavedPrompt, path: string | null, view: Pick<EditorView, "state"> | null) {
  const root = useEditor.getState().root;
  const project = root ? baseName(root.replace(/[\\/]+$/, "").replace(/\\/g, "/")) : "";
  const lang = path && path.includes(".") ? path.slice(path.lastIndexOf(".") + 1) : "";
  const attachments: IdeAsk["attachments"] = [];
  let selection: string | undefined;
  if (/\{\{\s*selection\s*\}\}/i.test(prompt.text) && view) {
    const sel = view.state.selection.main;
    const code = sel.empty ? view.state.doc.toString() : view.state.sliceDoc(sel.from, sel.to);
    if (code.length > MAX_INLINE) {
      attachments.push(textAttachment(baseName(path ?? "selection.txt"), code));
      selection = t("prompts.attached", { name: baseName(path ?? "selection.txt") });
    } else {
      selection = `\n\`\`\`${lang}\n${code}\n\`\`\`\n`;
    }
  }
  const text = fillPrompt(prompt.text, {
    file: path ?? undefined,
    selection,
    language: lang || undefined,
    project: project || undefined,
    date: new Date().toLocaleDateString(),
  });
  ideTrack("prompt");
  void send({ text: text + "\n\n", attachments });
}

/** Attaches a whole file from the tree to the next message. */
export async function attachFile(path: string) {
  try {
    const f = await ws.read(useEditor.getState().root, path);
    if (f.kind !== "text" || f.text == null) {
      toast(t("ide.cantAttach"), "error");
      return;
    }
    await send({ text: t("ide.askFile", { path }) + "\n\n", attachments: [textAttachment(baseName(path), f.text)] });
  } catch (e) {
    toast(String(e), "error");
  }
}

/** Sends text selected in the terminal (an error, a log) to the chat. */
export function askAboutTerminal(text: string) {
  const out = text.replace(/\s+$/, "");
  if (!out) return;
  if (out.length > MAX_INLINE) {
    void send({ text: t("ide.askTerminal") + "\n\n", attachments: [textAttachment("terminal.txt", out)] });
  } else {
    void send({ text: `${t("ide.askTerminal")}\n\n\`\`\`\n${out}\n\`\`\`\n\n`, attachments: [] });
  }
}

/** Sends errors in a file, with the code around them, to the chat to be fixed. */
export function askToFix(path: string, problems: { line: number; col: number; message: string; source?: string }[]) {
  if (!problems.length) return;
  const text = docText(path);
  const lines = text?.split("\n") ?? [];
  const lang = path.includes(".") ? path.slice(path.lastIndexOf(".") + 1) : "";
  const parts = [t("ide.askFix", { path })];
  for (const p of problems.slice(0, 20)) {
    parts.push(`- ${t("ide.askLine", { path, line: p.line })} ${p.message}${p.source ? ` (${p.source})` : ""}`);
  }
  // The code around the first problems, so the AI sees what's wrong without opening the file.
  const first = Math.max(1, Math.min(...problems.map((p) => p.line)) - 4);
  const last = Math.min(lines.length, Math.max(...problems.map((p) => p.line)) + 4);
  if (lines.length && last - first < 200) {
    parts.push("", "```" + lang, ...lines.slice(first - 1, last).map((l, i) => `${String(first + i).padStart(4)}  ${l}`), "```");
  }
  void send({ text: parts.join("\n") + "\n\n", attachments: [] });
}
