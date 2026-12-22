// Command palette (Ctrl+Shift+P or F1), like VS Code's: every IDE action in one list you
// can search, with its shortcut. Recently used commands come first.

import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { emitTo } from "@tauri-apps/api/event";
import { useT } from "@/i18n";
import { useEditor } from "@/store/editor";
import { useSettings, type Settings } from "@/store/settings";
import { useTerminal } from "@/store/terminal";
import { ws, fuzzyScore } from "@/lib/workspace";
import { native } from "@/lib/native";
import { toast } from "../feedback";
import { Kbd, cx } from "../ui";
import { ChevronRight } from "../icons";
import { focusSearch } from "./SearchView";
import { startCreate } from "./Explorer";
import { npmScripts, packageManager } from "./RunScripts";
import { languageOf } from "./lsp";
import { installServer, restartServer } from "./installServer";
import { disconnectRemote } from "./RemoteView";

export const usePalette = create<{ open: boolean }>(() => ({ open: false }));
export const openPalette = () => usePalette.setState({ open: true });

interface Command {
  id: string;
  title: string;
  /** Shown on the right, e.g. "Ctrl+Shift+F". */
  keys?: string;
  /** Group label shown before the title, e.g. "View". */
  group: string;
  run: () => void;
}

const RECENT_KEY = "noryx-ide-palette-recent";

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
}

function remember(id: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter((x) => x !== id)].slice(0, 8)));
  } catch {
    // Not saved; the order just won't change.
  }
}

/** Settings live in the main window; the IDE asks it to change them. */
function setSetting(patch: Partial<Settings>) {
  void emitTo("main", "ide-set-settings", patch).catch(() => {});
}

/** Sends a shortcut to the IDE's own key handler (for actions that live in a component). */
function press(key: string, opts: { shift?: boolean; code?: string } = {}) {
  window.dispatchEvent(new KeyboardEvent("keydown", { key, code: opts.code, ctrlKey: true, shiftKey: !!opts.shift, bubbles: true }));
}

const editorModule = () => import("./CodeEditor");

function useCommands(): Command[] {
  const t = useT();
  const s = useSettings();
  const active = useEditor((st) => st.active);
  const root = useEditor((st) => st.root);
  const top = useEditor((st) => st.tree[""]);
  const [scripts, setScripts] = useState<{ name: string; command: string }[]>([]);

  // The project's scripts, so "Run: dev" is a command too.
  useEffect(() => {
    let live = true;
    const names = (top ?? []).map((e) => e.name);
    if (!names.includes("package.json")) {
      setScripts([]);
      return;
    }
    void ws
      .read(root, "package.json")
      .then((f) => live && f.kind === "text" && setScripts(npmScripts(f.text ?? "", packageManager(names))))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [root, top]);

  return useMemo(() => {
    const g = {
      file: t("palette.groupFile"),
      view: t("palette.groupView"),
      ai: t("palette.groupAi"),
      term: t("palette.groupTerminal"),
      git: "Git",
      set: t("palette.groupSettings"),
      lang: t("palette.groupLanguage"),
      run: t("palette.groupRun"),
      prompts: t("prompts.title"),
    };
    const toggle = (key: keyof Settings, label: string): Command => ({
      id: `toggle.${key}`,
      group: g.set,
      title: `${label}: ${s[key] ? t("palette.on") : t("palette.off")}`,
      run: () => setSetting({ [key]: !s[key] } as Partial<Settings>),
    });
    const lang = active ? languageOf(active) : null;
    const list: Command[] = [
      { id: "file.goto", group: g.file, title: t("palette.gotoFile"), keys: "Ctrl+P", run: () => useEditor.setState({ quickOpen: true }) },
      { id: "file.newFile", group: g.file, title: t("ide.newFile"), run: () => (useEditor.setState({ sideView: "explorer" }), startCreate(false)) },
      { id: "file.newFolder", group: g.file, title: t("ide.newFolder"), run: () => (useEditor.setState({ sideView: "explorer" }), startCreate(true)) },
      {
        id: "file.saveAll",
        group: g.file,
        title: t("palette.saveAll"),
        keys: "Ctrl+Alt+S",
        run: () =>
          void useEditor
            .getState()
            .saveAll()
            .catch((e) => toast(String(e), "error")),
      },
      { id: "view.search", group: g.view, title: t("find.title"), keys: "Ctrl+Shift+F", run: () => (useEditor.setState({ sideView: "search" }), focusSearch()) },
      { id: "view.explorer", group: g.view, title: t("ide.explorer"), keys: "Ctrl+Shift+E", run: () => useEditor.setState({ sideView: "explorer" }) },
      { id: "view.scm", group: g.view, title: t("scm.title"), keys: "Ctrl+Shift+G", run: () => useEditor.setState({ sideView: "scm" }) },
      {
        id: "view.sidebar",
        group: g.view,
        title: t("palette.toggleSidebar"),
        keys: "Ctrl+B",
        run: () => press("b", { code: "KeyB" }),
      },
      { id: "view.problems", group: g.view, title: t("ide.problemsTitle"), keys: "Ctrl+Shift+M", run: () => useTerminal.getState().showProblems() },
      { id: "view.panel", group: g.view, title: t("palette.togglePanel"), keys: "Ctrl+J", run: () => press("j", { code: "KeyJ" }) },
      { id: "term.toggle", group: g.term, title: t("palette.toggleTerminal"), keys: "Ctrl+`", run: () => useTerminal.getState().toggle() },
      { id: "term.new", group: g.term, title: t("terminal.new"), keys: "Ctrl+Shift+`", run: () => void useTerminal.getState().add("") },
      { id: "chat.open", group: g.ai, title: t("ide.openChat"), run: () => void native.focusMainWindow() },
      { id: "git.refresh", group: g.git, title: t("palette.gitRefresh"), run: () => void useEditor.getState().refreshGit() },
      { id: "remote.open", group: g.view, title: t("palette.remoteConnect"), run: () => useEditor.setState({ sideView: "remote" }) },
      {
        id: "settings.open",
        group: g.set,
        title: t("palette.openSettings"),
        run: () => void emitTo("main", "ide-open-settings").then(() => native.focusMainWindow()),
      },
      {
        id: "settings.theme",
        group: g.set,
        title: t("palette.toggleTheme"),
        run: () => setSetting({ theme: document.documentElement.classList.contains("dark") ? "light" : "dark" }),
      },
      toggle("editorWrap", t("editor.wrap")),
      toggle("editorMinimap", t("editor.minimap")),
      toggle("editorStickyScroll", t("editor.stickyScroll")),
      toggle("editorLineNumbers", t("editor.lineNumbers")),
      toggle("editorWhitespace", t("editor.whitespace")),
      toggle("editorIndentGuides", t("editor.indentGuides")),
      toggle("editorBracketColors", t("editor.bracketColors")),
      toggle("editorGitDecorations", t("editor.gitDecorations")),
      toggle("editorLanguageServers", t("editor.languageServers")),
      toggle("editorReviewChanges", t("editor.reviewChanges")),
    ];
    if (active) {
      list.push(
        {
          id: "file.save",
          group: g.file,
          title: t("palette.save"),
          keys: "Ctrl+S",
          run: () =>
            void useEditor
              .getState()
              .save(active)
              .catch((e) => toast(String(e), "error")),
        },
        { id: "file.close", group: g.file, title: t("palette.closeEditor"), keys: "Ctrl+W", run: () => press("w", { code: "KeyW" }) },
        {
          id: "file.copyPath",
          group: g.file,
          title: t("ide.copyPath"),
          run: () => void navigator.clipboard.writeText(active).catch(() => {}),
        },
        { id: "file.reveal", group: g.file, title: t("ide.reveal"), run: () => void ws.reveal(root, active).catch(() => {}) },
        { id: "ai.edit", group: g.ai, title: t("ai.title"), keys: "Ctrl+K", run: () => void editorModule().then((m) => m.editWithAi()) },
        { id: "ai.ask", group: g.ai, title: t("ide.askAi"), keys: "Ctrl+L", run: () => void editorModule().then((m) => m.askAboutActive()) },
      );
      if (/\.(md|markdown|mdx)$/i.test(active)) {
        list.push({ id: "view.preview", group: g.view, title: t("ide.preview"), keys: "Ctrl+Shift+V", run: () => press("V", { shift: true, code: "KeyV" }) });
      }
      if (lang) {
        list.push(
          { id: "lang.restart", group: g.lang, title: t("palette.restartServer"), run: () => restartServer(lang[0]) },
          { id: "lang.install", group: g.lang, title: t("palette.installServer"), run: () => void installServer(lang[0]) },
        );
      }
    }
    for (const p of s.prompts) {
      list.push({ id: `prompt.${p.id}`, group: g.prompts, title: p.name, run: () => void editorModule().then((m) => m.runPromptOnActive(p)) });
    }
    if (useEditor.getState().remote) {
      list.push({ id: "remote.disconnect", group: g.view, title: t("palette.remoteDisconnect"), run: () => void disconnectRemote() });
    }
    for (const sc of scripts) {
      list.push({
        id: `run.${sc.name}`,
        group: g.run,
        title: sc.name,
        run: () => void useTerminal.getState().add("", { name: sc.name, command: sc.command }),
      });
    }
    return list;
  }, [t, s, active, root, scripts]);
}

export default function CommandPalette() {
  const t = useT();
  const open = usePalette((st) => st.open);
  const commands = useCommands();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const q = query.trim();
    if (!q) {
      // Recently used first, then the rest in their usual order.
      const recent = readRecent();
      const byId = new Map(commands.map((c) => [c.id, c]));
      const first = recent.map((id) => byId.get(id)).filter((c): c is Command => !!c);
      return [...first, ...commands.filter((c) => !recent.includes(c.id))];
    }
    return commands
      .map((c) => [c, Math.max(fuzzyScore(`${c.group}: ${c.title}`, q), fuzzyScore(c.title, q) * 1.1)] as const)
      .filter(([, sc]) => sc > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([c]) => c);
    // `open` resets the order each time the palette opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commands, query, open]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setIndex(0);
    }
  }, [open]);
  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index]);

  if (!open) return null;
  const close = () => usePalette.setState({ open: false });
  const run = (c: Command | undefined) => {
    if (!c) return;
    close();
    remember(c.id);
    // After the palette closes, so focus goes back to the editor first.
    setTimeout(c.run, 0);
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-center bg-black/20 pt-[12vh]" onMouseDown={close}>
      <div
        className="anim-pop flex h-fit max-h-[60vh] w-[min(600px,92vw)] flex-col overflow-hidden rounded-xl border border-border bg-elevated shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={t("palette.title")}
      >
        <div className="flex items-center gap-2 border-b border-border px-3">
          <ChevronRight className="size-4 text-faint" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("palette.placeholder")}
            spellCheck={false}
            className="h-11 flex-1 bg-transparent text-[13.5px] outline-none"
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setIndex((i) => Math.min(results.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setIndex((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") run(results[index]);
            }}
          />
        </div>
        <div ref={list} className="overflow-y-auto p-1" role="listbox">
          {results.length === 0 && <p className="py-6 text-center text-[12.5px] text-faint">{t("palette.none")}</p>}
          {results.map((c, i) => (
            <button
              key={c.id}
              type="button"
              role="option"
              aria-selected={i === index}
              onMouseEnter={() => setIndex(i)}
              onClick={() => run(c)}
              className={cx("flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-[13px]", i === index && "bg-hover")}
            >
              <span className="shrink-0 text-faint">{c.group}:</span>
              <span className="min-w-0 flex-1 truncate">{c.title}</span>
              {c.keys && <Kbd>{c.keys}</Kbd>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
