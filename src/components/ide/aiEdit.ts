// Edit with AI in place (Ctrl+K): a small prompt under the selection; the AI rewrites the
// selected code (or writes code at the cursor) and the change shows as a diff to keep or undo.

import { create } from "zustand";
import { emitTo, listen } from "@tauri-apps/api/event";
import { applyAiEdit, docText, isReviewing, useEditor } from "@/store/editor";
import { t } from "@/i18n";

interface InlineAsk {
  open: boolean;
  path: string;
  /** Selection in the document when the prompt opened (from === to: insert at the cursor). */
  from: number;
  to: number;
  /** Where to show the box, relative to the editor. */
  top: number;
  left: number;
  busy: boolean;
  error: string;
}

export const useInlineAsk = create<InlineAsk>(() => ({ open: false, path: "", from: 0, to: 0, top: 0, left: 0, busy: false, error: "" }));

export function openInlineAsk(a: { path: string; from: number; to: number; top: number; left: number }) {
  if (isReviewing(a.path)) {
    useInlineAsk.setState({ ...a, open: true, busy: false, error: t("ai.reviewFirst") });
    return;
  }
  useInlineAsk.setState({ ...a, open: true, busy: false, error: "" });
}

export function closeInlineAsk() {
  useInlineAsk.setState({ open: false, busy: false, error: "" });
}

/** Asks the main window's AI; it answers with an "ide-ai-result" event carrying the same id. */
export function requestAi(root: string, prompt: string, timeoutMs = 120_000): Promise<string> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve, reject) => {
    let done = false;
    let off: (() => void) | undefined;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      off?.();
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error("timeout"))), timeoutMs);
    void listen<{ id: string; text?: string; error?: string }>("ide-ai-result", (e) => {
      if (e.payload?.id !== id) return;
      finish(() => (e.payload.error ? reject(new Error(e.payload.error)) : resolve(e.payload.text ?? "")));
    }).then((u) => {
      off = u;
      if (done) u();
      void emitTo("main", "ide-ai-request", { id, root, prompt }).catch((err) => finish(() => reject(err)));
    });
  });
}

/** The question for the AI: the instruction, the selected code, and some code around it. */
export function buildPrompt(path: string, text: string, from: number, to: number, instruction: string): string {
  const lang = path.includes(".") ? path.slice(path.lastIndexOf(".") + 1) : "";
  const before = text.slice(0, from).split("\n").slice(-80).join("\n");
  const after = text.slice(to).split("\n").slice(0, 40).join("\n");
  const selected = text.slice(from, to);
  const task = selected
    ? "Rewrite the code between <<<SELECTION>>> and <<<END>>> as the instruction says."
    : "Write the code to insert at <<<CURSOR>>> as the instruction says.";
  return [
    `You are editing the file \`${path}\`${lang ? ` (${lang})` : ""}.`,
    `Instruction: ${instruction}`,
    "",
    task,
    "Reply with only the new code for that part: no explanation, no code fences, and keep the indentation of the code around it. Don't use any tools.",
    "",
    "```" + lang,
    selected ? `${before}<<<SELECTION>>>${selected}<<<END>>>${after}` : `${before}<<<CURSOR>>>${after}`,
    "```",
  ].join("\n");
}

/** The code from the AI's answer: what's inside a ``` block if it used one, without markers. */
export function cleanAnswer(answer: string): string {
  let out = answer;
  const fenced = /```[\w.+-]*[^\n]*\n([\s\S]*?)\n?```/.exec(out);
  if (fenced) out = fenced[1];
  return out.replace(/<<<(SELECTION|END|CURSOR)>>>/g, "").replace(/^\n+|\s+$/g, "");
}

export async function runInlineEdit(instruction: string) {
  const s = useInlineAsk.getState();
  const root = useEditor.getState().root;
  const text = docText(s.path);
  if (!instruction.trim() || text == null || s.busy) return;
  useInlineAsk.setState({ busy: true, error: "" });
  try {
    const answer = cleanAnswer(await requestAi(root, buildPrompt(s.path, text, s.from, s.to, instruction.trim())));
    if (!useInlineAsk.getState().open) return; // cancelled while waiting
    if (docText(s.path) !== text) throw new Error(t("ai.changedMeanwhile"));
    if (!answer) throw new Error(t("ai.empty"));
    // Keep the selection's final line break if the answer dropped it.
    const selected = text.slice(s.from, s.to);
    const replacement = selected.endsWith("\n") && !answer.endsWith("\n") ? answer + "\n" : answer;
    applyAiEdit(s.path, s.from, s.to, replacement);
    closeInlineAsk();
  } catch (e) {
    useInlineAsk.setState({ busy: false, error: String((e as Error).message ?? e) });
  }
}
