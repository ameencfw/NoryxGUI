// Main window side of the IDE window: receives code sent with "Ask AI" (Ctrl+L) and
// tells the IDE when the open project changes.

import { useEffect } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { useChat, type OutgoingAttachment } from "@/store/chat";
import { useSettings } from "@/store/settings";
import { useUi } from "@/store/ui";
import { useConnection } from "@/store/connection";
import { invoke } from "@tauri-apps/api/core";
import { homeDir } from "@tauri-apps/api/path";
import type { AssistantMessage, PermissionRequest } from "./opencode/types";
import { isNative } from "./native";
import { clearPending, takePending } from "./ideLink";
import { refreshToday, useBudget } from "@/store/budget";
import { trackFeature } from "./usageStats";

const COMMIT_PROMPT =
  "Write a git commit message for the changes below. Reply with the message only, no quotes and no code fences: " +
  "a short summary line under 72 characters in the imperative mood, then, if the change needs it, a blank line and a few short bullet points. " +
  "Don't use any tools.\n\n";

const REVIEW_PROMPT =
  "Review the code changes below before they are committed. Look for bugs, mistakes that would break something, " +
  "security problems, leftover debug code (console.log, print, dbg!, TODO hacks), secrets or keys, and changes that look accidental. " +
  "Don't use any tools. Reply in Markdown: start with one line saying whether it looks ready to commit, then a short list of " +
  "findings, most important first, each with the file and line and what to change. If you find nothing worth changing, say so in one line. " +
  "Skip style nitpicks.\n\n";

/** Reviews the changes about to be committed (staged, or all changes when nothing is staged). */
async function reviewChanges(root: string): Promise<string> {
  const diff = await invoke<string>("git_diff", { root });
  if (!diff.trim()) throw new Error("no changes");
  const text = (await askOnce(root, REVIEW_PROMPT + diff)).trim();
  if (!text) throw new Error("the AI sent an empty answer. Try again or pick another model.");
  return text;
}

const COMPLETE_PROMPT =
  "You are a code completion engine. The file is {path}. Write the code that comes right at <CURSOR>. " +
  "Reply with only the text to insert there: no explanation, no code fences, and don't repeat the code before the cursor. " +
  "Finish the current line or statement; at most 8 lines. If nothing fits, reply with an empty message. Don't use any tools.\n\n";

/** One inline suggestion for the code editor. */
async function completeCode(root: string, path: string, before: string, after: string): Promise<string> {
  const prompt = COMPLETE_PROMPT.replace("{path}", path) + before + "<CURSOR>" + after;
  return askOnce(root, prompt, 400);
}

/**
 * Writes a commit message with the connected AI, in a short session that's deleted
 * afterwards so it doesn't show up in the chat list. Uses the read-only "plan" agent
 * when there is one, so the AI can't change files while doing it.
 */
async function writeCommitMessage(root: string): Promise<string> {
  const diff = await invoke<string>("git_diff", { root });
  if (!diff.trim()) throw new Error("no changes");
  const text = stripFences(await askOnce(root, COMMIT_PROMPT + diff));
  if (!text) throw new Error("the AI sent an empty answer. Try again or pick another model.");
  return text;
}

/** The text inside a ``` code block, when the whole answer is one; otherwise the answer. */
export function stripFences(text: string): string {
  const m = /^\s*```[\w.+-]*[^\n]*\n([\s\S]*?)\n?```\s*$/.exec(text);
  return (m ? m[1] : text).trim();
}

/**
 * Asks the connected AI one question and returns its text answer. The session is
 * temporary (deleted afterwards, so it isn't in the chat list) and uses the read-only
 * "plan" agent when there is one, so the AI can't change files while answering.
 */
async function askOnce(root: string, text: string, pollMs = 1200): Promise<string> {
  const client = useConnection.getState().client;
  if (!client) throw new Error("not connected");
  // A project on a server isn't a folder here; the short session runs in the home folder.
  const directory = root.startsWith("ssh://") ? await homeDir() : root;
  const agents = await client.listAgents(directory).catch(() => []);
  const plan = agents.find((a) => a.name === "plan" || a.id === "plan");
  // The same model a new chat would use; without one some setups have nothing to answer with.
  const model = useSettings.getState().defaultModel ?? useConnection.getState().defaultModel ?? undefined;
  const session = await client.createSession({
    directory,
    agent: plan?.name,
    model: model ? { providerID: model.providerID, id: model.id } : undefined,
  });
  try {
    await client.prompt(session.id, { text });
    const started = Date.now();
    while (Date.now() - started < 110_000) {
      await new Promise((r) => setTimeout(r, pollMs));
      const { data } = await client.listMessages(session.id, { limit: 5 });
      const reply = data.find((m): m is AssistantMessage => m.type === "assistant");
      if (reply?.error) throw new Error(reply.error.message ?? "error");
      if (reply?.time.completed) {
        const text = reply.content
          .filter((b) => b.type === "text")
          .map((b) => (b as { text: string }).text)
          .join("\n")
          .trim();
        return text;
      }
    }
    throw new Error("timeout");
  } finally {
    void client.deleteSession(session.id).catch(() => {});
  }
}

/** The settings the IDE window uses: the editor ones plus the look of the app. */
export function editorSettings(s: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) {
    if (k.startsWith("editor") || k.startsWith("terminal") || ["theme", "accent", "palette", "fontCode", "fontCodeFile", "language", "bgImage", "bgFit", "prompts"].includes(k)) out[k] = v;
  }
  return out;
}

export interface IdeAsk {
  text: string;
  attachments: OutgoingAttachment[];
}

/** Attachments from the IDE are text files encoded as data URLs; anything else is dropped. */
function safeAttachments(list: unknown): OutgoingAttachment[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter(
      (a): a is OutgoingAttachment =>
        a &&
        typeof a.name === "string" &&
        typeof a.size === "number" &&
        a.mime === "text/plain" &&
        typeof a.dataUrl === "string" &&
        a.dataUrl.startsWith("data:text/plain;base64,"),
    )
    .slice(0, 10);
}

export function useIdeBridge() {
  const project = useSettings((s) => s.activeProject);

  useEffect(() => {
    if (!isNative) return;
    let off: (() => void) | undefined;
    let live = true;
    void listen<IdeAsk>("ide-ask", (e) => {
      const text = typeof e.payload?.text === "string" ? e.payload.text.slice(0, 200_000) : "";
      useChat.setState({
        composerSeed: { text, attachments: safeAttachments(e.payload?.attachments), append: true, nonce: Date.now() },
      });
      requestAnimationFrame(() => document.getElementById("composer-input")?.focus());
    }).then((u) => {
      if (live) off = u;
      else u();
    });
    return () => {
      live = false;
      off?.();
    };
  }, []);

  useEffect(() => {
    if (isNative) void emitTo("ide", "ide-project", project).catch(() => {});
  }, [project]);

  // Editor settings changed here: send them to the IDE so it updates right away.
  useEffect(() => {
    if (!isNative) return;
    let last = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsub = useSettings.subscribe((s) => {
      const patch = editorSettings(s);
      const key = JSON.stringify(patch);
      if (key === last) return;
      last = key;
      clearTimeout(timer);
      timer = setTimeout(() => void emitTo("ide", "ide-settings", patch).catch(() => {}), 50);
    });
    last = JSON.stringify(editorSettings(useSettings.getState()));
    return () => {
      clearTimeout(timer);
      unsub();
    };
  }, []);

  // The IDE asks for a commit message or a review; the answer goes back to it by request id.
  useEffect(() => {
    if (!isNative) return;
    let off: (() => void) | undefined;
    let live = true;
    void listen<{ id: string; root: string; kind?: string }>("ide-commit-message", (e) => {
      const { id, root, kind } = e.payload ?? {};
      if (typeof id !== "string" || typeof root !== "string") return;
      (kind === "review" ? reviewChanges(root) : writeCommitMessage(root))
        .then((text) => emitTo("ide", "ide-commit-result", { id, text }))
        .catch((err) => emitTo("ide", "ide-commit-result", { id, error: String(err?.message ?? err) }))
        .catch(() => {});
    }).then((u) => {
      if (live) off = u;
      else u();
    });
    return () => {
      live = false;
      off?.();
    };
  }, []);

  // Edit requests waiting for approval also show in the IDE, which can answer them.
  useEffect(() => {
    if (!isNative) return;
    const edits = (list: PermissionRequest[]) =>
      list
        .filter((p) => p.action === "edit")
        .map((p) => ({ id: p.id, sessionID: p.sessionID, resources: p.resources, metadata: p.metadata, message: p.message }));
    const send = () => void emitTo("ide", "ide-permissions", edits(useChat.getState().permissions)).catch(() => {});
    send();
    const unsub = useChat.subscribe((s, prev) => {
      if (s.permissions !== prev.permissions) send();
    });
    const offs: (() => void)[] = [];
    let live = true;
    const keep = (u: () => void) => (live ? offs.push(u) : u());
    // The IDE asks for the list when it opens.
    void listen("ide-permissions-request", send).then(keep);
    void listen<{ id: string; decision: string }>("ide-permission-reply", (e) => {
      const { id, decision } = e.payload ?? {};
      if (decision !== "once" && decision !== "always" && decision !== "reject") return;
      const req = useChat.getState().permissions.find((p) => p.id === id && p.action === "edit");
      if (req) void useChat.getState().replyPermission(req, decision).catch(() => send());
    }).then(keep);
    return () => {
      live = false;
      unsub();
      offs.forEach((u) => u());
    };
  }, []);

  // Edit with AI (Ctrl+K in the IDE): the IDE builds the question, the answer goes back by id.
  useEffect(() => {
    if (!isNative) return;
    let off: (() => void) | undefined;
    let live = true;
    void listen<{ id: string; root: string; prompt: string }>("ide-ai-request", (e) => {
      const { id, root, prompt } = e.payload ?? {};
      if (typeof id !== "string" || typeof root !== "string" || typeof prompt !== "string" || prompt.length > 300_000) return;
      askOnce(root, prompt)
        .then((text) => emitTo("ide", "ide-ai-result", { id, text }))
        .catch((err) => emitTo("ide", "ide-ai-result", { id, error: String(err?.message ?? err) }))
        .catch(() => {});
    }).then((u) => {
      if (live) off = u;
      else u();
    });
    return () => {
      live = false;
      off?.();
    };
  }, []);

  // The IDE only reads settings; changes it asks for (from the command palette) are made
  // here, limited to the editor's own settings, then sent back like any other change.
  useEffect(() => {
    if (!isNative) return;
    let off: (() => void) | undefined;
    let live = true;
    void listen<Record<string, unknown>>("ide-set-settings", (e) => {
      const cur = useSettings.getState() as unknown as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(e.payload ?? {})) {
        const allowed = k.startsWith("editor") || k.startsWith("terminal") || k === "theme";
        if (allowed && k in cur && typeof v === typeof cur[k] && typeof v !== "object") patch[k] = v;
      }
      if (Object.keys(patch).length) useSettings.getState().set(patch as Partial<typeof cur>);
    }).then((u) => {
      if (live) off = u;
      else u();
    });
    return () => {
      live = false;
      off?.();
    };
  }, []);

  // Inline suggestions in the code editor (Settings → Code editor → AI suggestions while typing).
  useEffect(() => {
    if (!isNative) return;
    let off: (() => void) | undefined;
    let live = true;
    void listen<{ id: string; root: string; path: string; before: string; after: string }>("ide-complete", (e) => {
      const { id, root, path, before, after } = e.payload ?? {};
      if (typeof id !== "string" || typeof root !== "string" || typeof before !== "string" || typeof after !== "string") return;
      completeCode(root, String(path ?? ""), before.slice(-4000), after.slice(0, 1500))
        .then((text) => emitTo("ide", "ide-complete-result", { id, text }))
        .catch((err) => emitTo("ide", "ide-complete-result", { id, error: String(err?.message ?? err) }))
        .catch(() => {});
    }).then((u) => {
      if (live) off = u;
      else u();
    });
    return () => {
      live = false;
      off?.();
    };
  }, []);

  // Feature counts from the IDE (kept only when the user shares usage stats).
  useEffect(() => {
    if (!isNative) return;
    let off: (() => void) | undefined;
    let live = true;
    void listen<unknown>("ide-track", (e) => {
      if (typeof e.payload === "string") trackFeature(`ide.${e.payload}`);
    }).then((u) => {
      if (live) off = u;
      else u();
    });
    return () => {
      live = false;
      off?.();
    };
  }, []);

  // Tasks (Source Control in the IDE): switch to a task's folder or back to the main one.
  // A finished task's folder is gone, so it leaves the project list. Only folders inside a
  // "<repo>.tasks" folder can be removed this way.
  useEffect(() => {
    if (!isNative) return;
    let off: (() => void) | undefined;
    let live = true;
    void listen<{ open?: unknown; forget?: unknown }>("ide-task-switch", (e) => {
      const { open, forget } = e.payload ?? {};
      const s = useSettings.getState();
      if (typeof forget === "string" && /\.tasks[\\/][^\\/]+$/.test(forget)) s.removeProject(forget);
      if (typeof open === "string" && open.length < 1000) {
        s.addProject(open);
        useChat.getState().newConversation();
        if (useConnection.getState().phase === "ready") void useConnection.getState().refreshCatalog();
      }
    }).then((u) => {
      if (live) off = u;
      else u();
    });
    return () => {
      live = false;
      off?.();
    };
  }, []);

  // The settings button in the IDE window opens Settings > Editor here.
  useEffect(() => {
    if (!isNative) return;
    let off: (() => void) | undefined;
    let live = true;
    void listen<string | null>("ide-open-settings", (e) => {
      // Only the pages the IDE links to.
      useUi.getState().openSettings(e.payload === "usage" ? "usage" : "editor");
    }).then((u) => {
      if (live) off = u;
      else u();
    });
    return () => {
      live = false;
      off?.();
    };
  }, []);

  // A file opened from the chat: a new IDE window asks for it once it's ready, and
  // confirms when it's open so it isn't opened again later.
  useEffect(() => {
    if (!isNative) return;
    const offs: (() => void)[] = [];
    let live = true;
    const keep = (u: () => void) => (live ? offs.push(u) : u());
    void listen("ide-open-file-request", () => {
      const req = takePending();
      if (req) void emitTo("ide", "ide-open-file", req).catch(() => {});
    }).then(keep);
    void listen("ide-open-file-ack", () => clearPending()).then(keep);
    return () => {
      live = false;
      offs.forEach((u) => u());
    };
  }, []);

  // Today's AI spending for the IDE's status bar, with the daily limit from Settings → Usage.
  useEffect(() => {
    if (!isNative) return;
    const send = () =>
      void emitTo("ide", "ide-usage", { today: useBudget.getState().today, limit: useSettings.getState().budgetDay }).catch(() => {});
    const unBudget = useBudget.subscribe((s, prev) => {
      if (s.today !== prev.today) send();
    });
    const unSettings = useSettings.subscribe((s, prev) => {
      if (s.budgetDay !== prev.budgetDay) send();
    });
    let off: (() => void) | undefined;
    let live = true;
    void listen("ide-usage-request", () => {
      send();
      void refreshToday();
    }).then((u) => {
      if (live) off = u;
      else u();
    });
    return () => {
      live = false;
      off?.();
      unBudget();
      unSettings();
    };
  }, []);
}
