// Code mode: tabs and the editor, with the chat docked beside it. Loaded only when the user
// switches to Code, so the chat-only app doesn't carry the editor.

import { UsageStatus } from "./UsageStatus";
import { BlameStatus, BranchStatus } from "./GitStatus";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useTerminal } from "@/store/terminal";
import { LanguageDescription } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { languages } from "@codemirror/language-data";
import { t, useT } from "@/i18n";
import { useEditor, type Tab } from "@/store/editor";
import { useSettings } from "@/store/settings";
import { ws, baseName, parentOf, fuzzyScore } from "@/lib/workspace";
import { formatBytes } from "@/lib/format";
import { native } from "@/lib/native";
import { confirmDialog, toast } from "../feedback";
import { Button, IconButton, Kbd, Spinner, cx } from "../ui";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronRight,
  Columns,
  Eye,
  ExternalLink,
  FilePen,
  Loader2,
  MessageSquare,
  RotateCcw,
  Search,
  Server,
  Sparkles,
  X,
} from "../icons";
import { useLsp, languageOf } from "./lsp";
import PendingEdits from "./PendingEdits";
import InlineAsk from "./InlineAsk";
import CommandPalette, { openPalette } from "./CommandPalette";
import { installServer, restartServer } from "./installServer";
import { FileIcon } from "./FileIcon";
import { startCreate } from "./Explorer";
import { askAboutSelection } from "./ask";

import { ideTrack } from "@/lib/ideTrack";
import { NewBadge } from "../NewBadge";

const CodeEditor = lazy(() => import("./CodeEditor"));
const SideEditor = lazy(() => import("./CodeEditor").then((m) => ({ default: m.SideEditor })));

/** Ctrl+\ or the toolbar: split the editor (or close the split). */
function toggleSplit() {
  const ed = useEditor.getState();
  if (ed.split) {
    ed.closeSplit();
    return;
  }
  const other = ed.tabs.find((x) => x.path !== ed.active && x.kind === "text");
  if (other) {
    ideTrack("split");
    void ed.openToSide(other.path);
  }
  else toast(t("split.needTwo"), "info");
}

/** The right half of a split editor: the file's name, a close button and the editor. */
function SidePane({ path }: { path: string }) {
  const tr = useT();
  const tab = useEditor((s) => s.tabs.find((x) => x.path === path));
  if (!tab || tab.kind !== "text") return null;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col border-s border-border">
      <div className="ide-breadcrumbs flex h-[22px] shrink-0 items-center gap-1.5 px-3 text-[12px]">
        <FileIcon name={baseName(path)} />
        <button
          type="button"
          className="min-w-0 truncate hover:underline"
          title={tr("split.moveLeft")}
          onClick={() => useEditor.getState().activate(path)}
          dir="auto"
        >
          {path}
        </button>
        {tab.dirty && <span className="size-2 shrink-0 rounded-full bg-current opacity-70" aria-label={tr("ide.unsaved")} />}
        <span className="flex-1" />
        <button
          type="button"
          aria-label={tr("split.close")}
          title={tr("split.close")}
          onClick={() => useEditor.getState().closeSplit()}
          className="grid size-5 place-items-center rounded hover:bg-hover"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        <SideEditor path={path} readOnly={tab.readOnly} />
      </div>
    </div>
  );
}

/** "app.ts", or "src/app.ts" when another open tab has the same name. */
function tabLabel(tab: Tab, tabs: Tab[]) {
  const name = baseName(tab.path);
  const twin = tabs.some((x) => x !== tab && baseName(x.path) === name);
  return twin ? `${baseName(parentOf(tab.path)) || "."}/${name}` : name;
}

export async function closeTab(path: string, t: ReturnType<typeof useT>) {
  const tab = useEditor.getState().tabs.find((x) => x.path === path);
  if (tab?.dirty) {
    const { ok } = await confirmDialog({
      title: t("ide.unsavedTitle", { name: baseName(path) }),
      body: t("ide.unsavedBody"),
      confirmLabel: t("ide.dontSave"),
      danger: true,
    });
    if (!ok) return;
  }
  useEditor.getState().close(path);
}

function Tabs() {
  const t = useT();
  const tabs = useEditor((s) => s.tabs);
  const active = useEditor((s) => s.active);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bar.current?.querySelector<HTMLElement>("[data-active=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  return (
    <div ref={bar} role="tablist" className="ide-tabs flex h-[35px] min-w-0 flex-1 items-stretch overflow-x-auto">
      {tabs.map((tab) => {
        const on = tab.path === active;
        return (
          <div
            key={tab.path}
            role="tab"
            aria-selected={on}
            data-active={on}
            title={tab.path}
            onClick={(e) => {
              if (e.altKey) void useEditor.getState().openToSide(tab.path);
              else useEditor.getState().activate(tab.path);
            }}
            onAuxClick={(e) => e.button === 1 && void closeTab(tab.path, t)}
            className={cx("ide-tab group relative flex shrink-0 cursor-pointer items-center gap-1.5 ps-2.5 pe-1 text-[13px] select-none", on && "ide-tab-active")}
          >
            <FileIcon name={baseName(tab.path)} />
            <span className={cx("max-w-48 truncate", tab.missing && "line-through opacity-70")} dir="auto">
              {tabLabel(tab, tabs)}
            </span>
            <button
              type="button"
              aria-label={t("ide.closeTab")}
              onClick={(e) => {
                e.stopPropagation();
                void closeTab(tab.path, t);
              }}
              className="ms-1 grid size-5 place-items-center rounded-[5px] hover:bg-hover"
            >
              {tab.dirty ? (
                <>
                  <span className="size-2 rounded-full bg-current group-hover:hidden" />
                  <X className="hidden size-4 group-hover:block" />
                </>
              ) : (
                <X className={cx("size-4", !on && "invisible group-hover:visible")} />
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** Path of the open file under the tabs: src-tauri > src > lib.rs */
function Breadcrumbs({ tab }: { tab: Tab }) {
  const parts = tab.path.split("/");
  return (
    <div className="flex h-[22px] shrink-0 items-center gap-0.5 overflow-hidden ps-4 text-[13px] text-muted" dir="ltr">
      {parts.map((part, i) => {
        const last = i === parts.length - 1;
        return (
          <span key={i} className="flex shrink-0 items-center gap-0.5">
            {last && <FileIcon name={part} className="me-1 size-4" />}
            <span className={cx(last && "text-fg/90")}>{part}</span>
            {!last && <ChevronRight className="size-4 opacity-70" />}
          </span>
        );
      })}
    </div>
  );
}

function Banner({ tab }: { tab: Tab }) {
  const t = useT();
  const ed = useEditor.getState;
  if (tab.review) {
    // The AI or another program changed this file: the diff shows in the editor.
    return (
      <div className="ide-review-banner flex items-center gap-2 border-b border-border px-3 py-1.5 text-[12.5px]">
        <Sparkles className="size-4 text-accent" />
        <span className="flex-1">{tab.reviewKind === "ai" ? t("ai.review") : t("ide.reviewChanges")}</span>
        <Button size="sm" onClick={() => ed().keepChanges(tab.path)}>
          <Check className="size-3.5" />
          {t("ide.keepChanges")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            void ed()
              .undoChanges(tab.path)
              .catch((e) => toast(String(e), "error"))
          }
        >
          <RotateCcw className="size-3.5" />
          {t("ide.undoChanges")}
        </Button>
      </div>
    );
  }
  if (tab.missing) {
    return (
      <div className="flex items-center gap-2 border-b border-border bg-warning-soft px-3 py-1.5 text-[12.5px]">
        <AlertTriangle className="size-4 text-warning" />
        <span className="flex-1">{t("ide.missing")}</span>
        {tab.kind === "text" && (
          <Button
            size="sm"
            onClick={() =>
              void ed()
                .save(tab.path, true)
                .catch((e) => toast(String(e), "error"))
            }
          >
            {t("ide.saveAgain")}
          </Button>
        )}
      </div>
    );
  }
  if (tab.diskChanged) {
    return (
      <div className="flex items-center gap-2 border-b border-border bg-warning-soft px-3 py-1.5 text-[12.5px]">
        <AlertTriangle className="size-4 text-warning" />
        <span className="flex-1">{t("ide.changedOnDisk")}</span>
        <Button size="sm" onClick={() => void ed().reload(tab.path)}>
          {t("ide.reload")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            void ed()
              .save(tab.path, true)
              .catch((e) => toast(String(e), "error"))
          }
        >
          {t("ide.keepMine")}
        </Button>
      </div>
    );
  }
  if (tab.readOnly) {
    return <div className="border-b border-border bg-subtle px-3 py-1.5 text-[12.5px] text-muted">{t("ide.readOnly")}</div>;
  }
  return null;
}

function Preview({ tab }: { tab: Tab }) {
  const t = useT();
  const root = useEditor((s) => s.root);
  if (tab.kind === "image" && tab.dataUrl) {
    return (
      <div className="ide-checker grid h-full place-items-center overflow-auto p-6">
        <img src={tab.dataUrl} alt={baseName(tab.path)} className="max-h-full max-w-full object-contain shadow" />
      </div>
    );
  }
  return (
    <div className="grid h-full place-items-center p-6 text-center">
      <div>
        <FileIcon name={baseName(tab.path)} className="mx-auto mb-3 size-8" />
        <p className="text-[13.5px] font-medium">{t(tab.kind === "large" ? "ide.tooLarge" : "ide.binary")}</p>
        <p className="mt-1 text-[12.5px] text-muted">{formatBytes(tab.size)}</p>
        <Button size="sm" className="mt-4" onClick={() => void ws.reveal(root, tab.path).catch((e) => toast(String(e), "error"))}>
          <ExternalLink className="size-3.5" />
          {t("ide.reveal")}
        </Button>
      </div>
    </div>
  );
}

function Welcome() {
  const t = useT();
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="w-full max-w-xs space-y-1.5">
        <p className="mb-4 text-center text-[13px] text-muted">{t("ide.welcome")}</p>
        {[
          {
            icon: Search,
            label: t("ide.quickOpen"),
            keys: "Ctrl+P",
            run: () => useEditor.setState({ quickOpen: true }),
          },
          {
            icon: FilePen,
            label: t("ide.newFile"),
            keys: "",
            run: () => startCreate(false),
          },
          {
            icon: MessageSquare,
            label: t("ide.askAi"),
            keys: "Ctrl+L",
            run: () => void native.focusMainWindow(),
          },
        ].map((a) => (
          <button
            key={a.label}
            type="button"
            onClick={a.run}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-start text-[13px] text-muted hover:bg-hover hover:text-fg"
          >
            <a.icon className="size-4" />
            <span className="flex-1">{a.label}</span>
            {a.keys && <Kbd>{a.keys}</Kbd>}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Errors and warnings in open files, and the language server for this file. */
function Problems({ tab }: { tab: Tab | undefined }) {
  const t = useT();
  const counts = useLsp((s) => s.counts);
  const servers = useLsp((s) => s.servers);
  const enabled = useSettings((s) => s.editorLanguageServers);
  if (!enabled) return null;
  let errors = 0;
  let warnings = 0;
  for (const c of Object.values(counts)) {
    errors += c.errors;
    warnings += c.warnings;
  }
  const lang = tab ? languageOf(tab.path) : null;
  const server = lang ? servers[lang[0]] : undefined;
  const item = "flex h-full items-center gap-1 px-[5px] hover:bg-hover";
  return (
    <>
      <button
        type="button"
        className={item}
        title={`${t("ide.problems", { errors, warnings })} (Ctrl+Shift+M)`}
        onClick={() => useTerminal.getState().showProblems()}
      >
        <AlertCircle className="size-3.5" />
        {errors}
        <AlertTriangle className="ms-1 size-3.5" />
        {warnings}
      </button>
      {server && lang && (
        <button
          type="button"
          className={item}
          // Missing: install it. Stopped: start it again. Running: restart it.
          onClick={() => (server.state === "missing" ? void installServer(lang[0]) : restartServer(lang[0]))}
          title={
            server.state === "missing"
              ? `${t("ide.lspMissing", { name: server.name, command: server.install ?? "" })} ${t("lspInstall.click")}`
              : server.state === "failed"
                ? `${t("ide.lspFailed", { name: server.name })} ${t("lspInstall.clickRestart")}`
                : `${t("ide.lspRunning", { name: server.name })} ${t("lspInstall.clickRestart")}`
          }
        >
          {server.state === "starting" ? (
            <Loader2 className="size-3 animate-spin" />
          ) : server.state === "ready" ? (
            <Check className="size-3" />
          ) : (
            <X className="size-3" />
          )}
          {server.name}
        </button>
      )}
    </>
  );
}

/** "SSH: server" at the left of the status bar while the project is on a server. */
function RemoteBadge() {
  const t = useT();
  const server = useEditor((s) => s.remote);
  if (!server) return null;
  return (
    <button
      type="button"
      className="ide-remote-badge -ms-2 me-1 flex h-full items-center gap-1 px-2.5"
      title={`${t("remote.title")}: ${server.id}`}
      onClick={() => useEditor.setState({ sideView: "remote" })}
    >
      <Server className="size-3.5" />
      SSH: {server.name}
    </button>
  );
}

function StatusBar({ tab }: { tab: Tab | undefined }) {
  const t = useT();
  const cursor = useEditor((s) => s.cursor);
  const indent = useEditor((s) => s.indent);
  const language = useMemo(
    () => (tab ? LanguageDescription.matchFilename(languages, baseName(tab.path))?.name : undefined),
    [tab],
  );
  const item = "flex h-full items-center px-[5px] hover:bg-hover";
  return (
    <div className="ide-status flex h-[22px] shrink-0 items-center px-2 text-[12px] tabular-nums">
      <RemoteBadge />
      <BranchStatus />
      {tab?.saving && (
        <span className={item}>
          <Spinner className="size-3" />
        </span>
      )}
      <Problems tab={tab} />
      <span className="flex-1" />
      <UsageStatus />
      {tab?.kind === "text" && (
        <>
          <BlameStatus tab={tab} />
          <span className={item}>
            {t("ide.position", { line: cursor.line, col: cursor.col })}
            {cursor.selected > 0 && ` (${t("ide.selected", { count: cursor.selected })})`}
          </span>
          <span className={item}>{indent === "tab" ? t("ide.tabSize") : t("ide.spaces", { count: indent })}</span>
          <span className={item}>{tab.bom ? "UTF-8 with BOM" : "UTF-8"}</span>
          <span className={item}>{tab.crlf ? "CRLF" : "LF"}</span>
          <span className={item}>
            <span className="me-1 font-mono opacity-80">{"{}"}</span>
            {language ?? t("ide.plainText")}
          </span>
        </>
      )}
    </div>
  );
}

function QuickOpen() {
  const t = useT();
  const root = useEditor((s) => s.root);
  const [files, setFiles] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    ws.files(root)
      .then((f) => live && setFiles(f))
      .catch((e) => {
        toast(String(e), "error");
        if (live) setFiles([]);
      });
    return () => {
      live = false;
    };
  }, [root]);

  // "app.ts:42" jumps to line 42.
  const m = /^(.*?)(?::(\d+))?$/.exec(query.trim())!;
  const q = m[1];
  const line = m[2] ? Number(m[2]) : undefined;
  const results = useMemo(() => {
    if (!files) return [];
    const shown = useSettings.getState().editorHiddenFiles ? files : files.filter((f) => !/(^|\/)\./.test(f));
    if (!q) return shown.slice(0, 60);
    return shown
      .map((f) => [f, fuzzyScore(f, q)] as const)
      .filter(([, s]) => s > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 60)
      .map(([f]) => f);
  }, [files, q]);

  const close = () => useEditor.setState({ quickOpen: false });
  const pick = (path: string | undefined) => {
    if (!path) return;
    close();
    void useEditor
      .getState()
      .open(path, line)
      .catch((e) => toast(String(e), "error"));
  };

  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index]);

  return (
    <div className="fixed inset-0 z-40 flex justify-center bg-black/20 pt-[12vh]" onMouseDown={close}>
      <div
        className="anim-pop flex h-fit max-h-[60vh] w-[min(560px,92vw)] flex-col overflow-hidden rounded-xl border border-border bg-elevated shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="size-4 text-faint" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("ide.quickOpenHint")}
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
              } else if (e.key === "Enter") pick(results[index]);
            }}
          />
        </div>
        <div ref={list} className="overflow-y-auto p-1">
          {files === null && (
            <div className="flex justify-center py-6">
              <Spinner className="size-4" />
            </div>
          )}
          {files && results.length === 0 && <p className="py-6 text-center text-[12.5px] text-faint">{t("ide.noFiles")}</p>}
          {results.map((f, i) => (
            <button
              key={f}
              type="button"
              onMouseEnter={() => setIndex(i)}
              onClick={() => pick(f)}
              className={cx("flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start", i === index && "bg-hover")}
            >
              <FileIcon name={baseName(f)} />
              <span className="text-[13px]" dir="auto">
                {baseName(f)}
              </span>
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-faint" dir="ltr">
                {parentOf(f)}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const TerminalPanel = lazy(() => import("./TerminalPanel"));
const ProblemsPanel = lazy(() => import("./ProblemsPanel"));
const DiffView = lazy(() => import("./DiffView"));

/** The terminal panel and the bar above it that changes its height. */
function PanelArea({ boxRef }: { boxRef: React.RefObject<HTMLDivElement | null> }) {
  const open = useTerminal((s) => s.open);
  const tab = useTerminal((s) => s.tab);
  const used = useTerminal((s) => s.terms.length > 0 || s.tab === "problems");
  const height = useTerminal((s) => s.height);
  const maximized = useTerminal((s) => s.maximized);
  // Stays mounted once used; terminals keep running while it's hidden.
  if (!used) return null;
  return (
    <div
      className={cx("flex min-h-0 flex-col", !open && "hidden", maximized ? "flex-1" : "shrink-0")}
      style={maximized ? undefined : { height }}
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        className="ide-panel-sash h-px shrink-0 cursor-row-resize"
        onPointerDown={(e) => {
          e.preventDefault();
          const total = boxRef.current?.clientHeight ?? 800;
          const start = e.clientY;
          const base = useTerminal.getState().height;
          let next = base;
          const move = (ev: PointerEvent) => {
            next = Math.min(total - 80, Math.max(100, base + start - ev.clientY));
            useTerminal.getState().setHeight(next);
          };
          const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            document.body.style.cursor = "";
            useTerminal.getState().setHeight(next, true);
          };
          useTerminal.setState({ maximized: false });
          document.body.style.cursor = "row-resize";
          window.addEventListener("pointermove", move);
          window.addEventListener("pointerup", up);
        }}
      />
      <div className="min-h-0 flex-1">
        <Suspense
          fallback={
            <div className="grid h-full place-items-center">
              <Spinner className="size-4" />
            </div>
          }
        >
          {tab === "problems" ? <ProblemsPanel /> : <TerminalPanel />}
        </Suspense>
      </div>
    </div>
  );
}

const MarkdownPreview = lazy(() => import("./MarkdownPreview"));
const isMarkdown = (path: string) => /\.(md|markdown|mdx)$/i.test(path);

export default function IdeView() {
  const t = useT();
  const tabs = useEditor((s) => s.tabs);
  const active = useEditor((s) => s.active);
  const quickOpen = useEditor((s) => s.quickOpen);
  const tab = tabs.find((x) => x.path === active);
  const boxRef = useRef<HTMLDivElement>(null);
  const termMax = useTerminal((s) => s.open && s.maximized);
  const diff = useEditor((s) => s.diff);
  const split = useEditor((s) => s.split);
  // Files whose Markdown preview is open beside them.
  const [previews, setPreviews] = useState<Set<string>>(new Set());
  const preview = !!tab && tab.kind === "text" && isMarkdown(tab.path) && previews.has(tab.path);
  const togglePreview = (path: string) =>
    setPreviews((p) => {
      const n = new Set(p);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });

  // Editor shortcuts that work anywhere in the IDE window.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // F1 or Ctrl+Shift+P: the command palette.
      if (e.key === "F1" || ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "p")) {
        e.preventDefault();
        openPalette();
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      const ed = useEditor.getState();
      // Ctrl+` shows or hides the terminal, Ctrl+Shift+` opens a new one.
      if (e.code === "Backquote") {
        e.preventDefault();
        if (e.shiftKey) void useTerminal.getState().add("");
        else useTerminal.getState().toggle();
        return;
      }
      // Ctrl+J shows or hides the bottom panel (terminal or problems), like VS Code.
      if (k === "j" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        const term = useTerminal.getState();
        if (term.open) useTerminal.setState({ open: false });
        else if (term.tab === "problems" || term.terms.length) useTerminal.setState({ open: true });
        else void term.add("");
        return;
      }
      // Other keys typed in a terminal belong to the shell (Ctrl+W deletes a word there).
      if ((e.target as Element | null)?.closest?.(".xterm") && k !== "p") return;
      if (k === "p" && !e.shiftKey) {
        e.preventDefault();
        useEditor.setState({ quickOpen: !ed.quickOpen });
      } else if (k === "w" && ed.active) {
        e.preventDefault();
        void closeTab(ed.active, t);
      } else if (k === "m" && e.shiftKey) {
        e.preventDefault();
        const term = useTerminal.getState();
        if (term.open && term.tab === "problems") useTerminal.setState({ open: false });
        else term.showProblems();
      } else if (k === "v" && e.shiftKey && ed.active && isMarkdown(ed.active)) {
        e.preventDefault();
        togglePreview(ed.active);
      } else if (e.key === "\\" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        toggleSplit();
      } else if (k === "s" && e.altKey) {
        e.preventDefault();
        void ed.saveAll().catch((err) => toast(String(err), "error"));
      } else if (e.key === "Tab" && ed.tabs.length > 1) {
        e.preventDefault();
        const i = ed.tabs.findIndex((x) => x.path === ed.active);
        const next = ed.tabs[(i + (e.shiftKey ? -1 : 1) + ed.tabs.length) % ed.tabs.length];
        ed.activate(next.path);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [t]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col" aria-label={t("ide.editor")}>
        <div className="ide-tabbar flex h-[35px] shrink-0 items-stretch">
          {tabs.length > 0 ? <Tabs /> : <div className="flex-1" />}
          <div className="flex items-center gap-0.5 px-1.5">
            {tab?.kind === "text" && isMarkdown(tab.path) && (
              <IconButton
                size="sm"
                label={`${t("ide.preview")} (Ctrl+Shift+V)`}
                aria-pressed={preview}
                onClick={() => togglePreview(tab.path)}
              >
                <Eye className="size-3.5" />
              </IconButton>
            )}
            <span className="relative">
              <IconButton
                size="sm"
                label={`${split ? t("split.close") : t("split.open")} (Ctrl+\\)`}
                aria-pressed={!!split}
                disabled={!split && tabs.filter((x) => x.kind === "text").length < 2}
                onClick={toggleSplit}
              >
                <Columns className="size-3.5" />
              </IconButton>
              <NewBadge id="ide.split" corner />
            </span>
            <IconButton
              size="sm"
              label={`${t("ide.askAi")} (Ctrl+L)`}
              disabled={tab?.kind !== "text"}
              onClick={() => tab && askFromEditor(tab.path)}
            >
              <Sparkles className="size-3.5" />
            </IconButton>
            <IconButton size="sm" label={t("ide.openChat")} onClick={() => void native.focusMainWindow()}>
              <MessageSquare className="size-3.5" />
            </IconButton>
          </div>
        </div>
        <PendingEdits />
        <div ref={boxRef} className="flex min-h-0 flex-1 flex-col">
        {tab && !termMax && !diff && <Breadcrumbs tab={tab} />}
        {tab && !termMax && !diff && <Banner tab={tab} />}
        <div className={cx("min-h-0 flex-1", termMax && "hidden")}>
          {diff ? (
            <Suspense
              fallback={
                <div className="grid h-full place-items-center">
                  <Spinner className="size-4" />
                </div>
              }
            >
              <DiffView key={`${diff.path}:${diff.staged}:${diff.commit?.hash ?? ""}`} path={diff.path} staged={diff.staged} commit={diff.commit} />
            </Suspense>
          ) : !tab ? (
            <Welcome />
          ) : tab.kind === "text" ? (
            <Suspense
              fallback={
                <div className="grid h-full place-items-center">
                  <Spinner className="size-4" />
                </div>
              }
            >
              <div className="flex h-full min-h-0">
                <div className={cx("relative min-h-0 min-w-0", preview ? "w-1/2" : "flex-1")}>
                  <CodeEditor path={tab.path} readOnly={tab.readOnly} />
                  <InlineAsk path={tab.path} />
                </div>
                {split && !preview && split !== tab.path && <SidePane path={split} />}
                {preview && (
                  <div className="ide-md-preview min-h-0 w-1/2 overflow-y-auto border-s border-border">
                    <MarkdownPreview path={tab.path} />
                  </div>
                )}
              </div>
            </Suspense>
          ) : (
            <Preview tab={tab} />
          )}
        </div>
        <PanelArea boxRef={boxRef} />
        </div>
        <StatusBar tab={tab} />
      </section>

      {quickOpen && <QuickOpen />}
      <CommandPalette />
    </div>
  );
}

/** Ctrl+L from the toolbar: uses the selection in the visible editor. */
function askFromEditor(path: string) {
  const el = document.querySelector<HTMLElement>(".ide-editor .cm-editor");
  const view = el && EditorView.findFromDOM(el);
  if (view) askAboutSelection(path, view);
}
