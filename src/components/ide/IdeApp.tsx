// Root of the IDE window: the project's files on the left, tabs and the editor on the
// right, in VS Code's default colors. It follows the project open in the main window and
// sends code to that window's chat.

import { IdeBackground, useIdeBackground } from "./IdeBackground";
import type { NewFeature } from "@/lib/newFeatures";
import { NewBadge } from "../NewBadge";
import { useEffect, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useT } from "@/i18n";
import { makeSettingsReadOnly, sanitize, useSettings } from "@/store/settings";
import { selectedText, useEditor } from "@/store/editor";
import { useAppearance } from "@/App";
import { useCustomFonts } from "@/components/AppBackground";
import { useLiteClass } from "@/lib/lite";
import { native } from "@/lib/native";
import { ws, git, baseName } from "@/lib/workspace";
import { BRAND } from "@/config/brand";
import { ConfirmHost, Toaster, confirmDialog, toast } from "../feedback";
import { cx } from "../ui";
import { Copy, GitBranch, MessageSquare, Search, Server, Settings, Terminal } from "../icons";
import { useTerminal } from "@/store/terminal";
import { Explorer } from "./Explorer";
import SearchView, { focusSearch } from "./SearchView";
import SourceControl from "./SourceControl";
import RemoteView from "./RemoteView";
import { usePendingEditsSync } from "./PendingEdits";
import { installServer } from "./installServer";
import type { ServerId } from "./lsp";
import IdeView from "./IdeView";
import IdeSplash from "./IdeSplash";

makeSettingsReadOnly();

const WIDTH_KEY = "noryx-ide-explorer-width";

function readWidth() {
  try {
    const n = Number(localStorage.getItem(WIDTH_KEY));
    return n >= 160 && n <= 600 ? n : 260;
  } catch {
    return 260;
  }
}

const dirtyCount = () => useEditor.getState().tabs.filter((x) => x.dirty).length;

async function confirmDiscard(t: ReturnType<typeof useT>): Promise<boolean> {
  const count = dirtyCount();
  if (!count) return true;
  const { ok } = await confirmDialog({
    title: t("ide.discardTitle", { count }),
    body: t("ide.discardBody"),
    confirmLabel: t("ide.dontSave"),
    danger: true,
  });
  return ok;
}

/** Icon in the bar on the far left, like VS Code's activity bar. */
function ActivityButton({
  label,
  active,
  onClick,
  badge,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  /** Shows a "New" badge for a few days after the update that added it. */
  badge?: NewFeature;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cx("ide-activity-item relative grid h-12 w-12 place-items-center [&>svg]:size-6", active && "ide-activity-active")}
    >
      {children}
      {badge && <NewBadge id={badge} corner />}
    </button>
  );
}

export default function IdeApp() {
  const t = useT();
  const loaded = useSettings((s) => s.loaded);
  const root = useEditor((s) => s.root);
  const active = useEditor((s) => s.active);
  const project = useSettings((s) => s.projects.find((p) => p.path === s.activeProject));
  const [width, setWidth] = useState(readWidth);
  const sideView = useEditor((s) => s.sideView);
  const lastView = useRef<"explorer" | "search" | "scm" | "remote">("explorer");
  const gitOn = useSettings((s) => s.editorGitDecorations);
  const scmOpen = sideView === "scm";
  const ligatures = useSettings((s) => s.editorLigatures);
  const bgUrl = useIdeBackground();
  const terminalOpen = useTerminal((s) => s.open && s.tab === "terminal");
  const changeCount = useEditor((s) => Object.keys(s.git).length);
  const widthRef = useRef(width);

  useAppearance();
  usePendingEditsSync();
  useCustomFonts();
  useLiteClass();

  // Settings come from the main window's file; reload them when this window gets focus.
  useEffect(() => {
    void useSettings
      .getState()
      .load()
      .then(() => useEditor.getState().setRoot(useSettings.getState().activeProject));
    const onFocus = () => {
      void useSettings.getState().load();
      // Files on a server aren't watched: check them again when the window comes back.
      if (useEditor.getState().remote) void useEditor.getState().changed(["*"]);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  // Settings changed in the main window. Only known keys with the right type are taken.
  useEffect(() => {
    let off: (() => void) | undefined;
    let live = true;
    void listen<Record<string, unknown>>("ide-settings", (e) => {
      const cur = useSettings.getState() as unknown as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(e.payload ?? {})) {
        if (k in cur && typeof v === typeof cur[k] && typeof v !== "object") patch[k] = v;
      }
      // sanitize() fixes values out of range, the same as when the file is read.
      const clean = sanitize({ ...cur, ...patch }) as unknown as Record<string, unknown>;
      useSettings.setState(Object.fromEntries(Object.keys(patch).map((k) => [k, clean[k]])));
    }).then((u) => {
      if (live) off = u;
      else u();
    });
    return () => {
      live = false;
      off?.();
    };
  }, []);

  // Settings → Install (in the main window) asks this window to run the install.
  useEffect(() => {
    let off: (() => void) | undefined;
    let live = true;
    // Only the server id is taken; the command comes from Rust's own list.
    void listen<{ id: ServerId; nonce: string }>("ide-install-server", (e) => {
      const { id, nonce } = e.payload ?? {};
      if (typeof id !== "string") return;
      void emitTo("main", "ide-install-ack", { nonce }).catch(() => {});
      void installServer(id);
    }).then((u) => {
      if (live) off = u;
      else u();
    });
    return () => {
      live = false;
      off?.();
    };
  }, []);

  // A file opened from the chat (lib/ideLink.ts). Asks for one waiting since before this
  // window was ready, and confirms each one so it isn't opened twice.
  useEffect(() => {
    if (!root) return;
    let off: (() => void) | undefined;
    let live = true;
    void listen<{ path?: unknown; line?: unknown; col?: unknown }>("ide-open-file", (e) => {
      const { path, line, col } = e.payload ?? {};
      void emitTo("main", "ide-open-file-ack").catch(() => {});
      const num = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined);
      // Only a plain path inside the project: no drive, no leading slash, no "..".
      if (typeof path !== "string" || !path || /^[\\/]|^[A-Za-z]:|(^|[\\/])\.\.([\\/]|$)/.test(path)) return;
      if (useEditor.getState().remote) {
        toast(t("ideLink.remote"), "info");
        return;
      }
      const at = num(line);
      void useEditor
        .getState()
        .open(path, at, at ? num(col) : undefined, 0)
        .then(() => useEditor.setState({ selected: path }))
        .catch(() => toast(t("ideLink.missing", { path }), "error"));
    }).then((u) => {
      if (!live) return u();
      off = u;
      void emitTo("main", "ide-open-file-request").catch(() => {});
    });
    return () => {
      live = false;
      off?.();
    };
  }, [root, t]);

  // Follow the project open in the main window.
  useEffect(() => {
    let off: (() => void) | undefined;
    let live = true;
    void listen<string>("ide-project", async (e) => {
      const next = typeof e.payload === "string" ? e.payload : "";
      // While connected to a server, the IDE stays on it (disconnecting goes back).
      if (useEditor.getState().remote || next === useEditor.getState().root) return;
      await useSettings.getState().load();
      if (await confirmDiscard(t)) useEditor.getState().setRoot(next);
    }).then((u) => {
      if (live) off = u;
      else u();
    });
    return () => {
      live = false;
      off?.();
    };
  }, [t]);

  useEffect(() => {
    if (sideView) lastView.current = sideView;
  }, [sideView]);

  // Git status: when git's own files change (stage, commit, checkout, also from the
  // terminal), after file changes (below), and when the window gets focus. No polling.
  useEffect(() => {
    void useEditor.getState().refreshGit();
    const refresh = () => void useEditor.getState().refreshGit();
    let off: (() => void) | undefined;
    let live = true;
    void git.onChanged(refresh).then((u) => {
      if (live) off = u;
      else u();
    });
    window.addEventListener("focus", refresh);
    return () => {
      live = false;
      off?.();
      window.removeEventListener("focus", refresh);
    };
  }, [root, gitOn, scmOpen]);

  // Files changed on disk (by the AI, git, another editor).
  useEffect(() => {
    let off: (() => void) | undefined;
    let live = true;
    let gitTimer: ReturnType<typeof setTimeout> | undefined;
    void ws
      .onChanged((paths) => {
        void useEditor.getState().changed(paths);
        clearTimeout(gitTimer);
        gitTimer = setTimeout(() => void useEditor.getState().refreshGit(), 400);
      })
      .then((u) => {
        if (live) off = u;
        else u();
      });
    return () => {
      live = false;
      off?.();
      clearTimeout(gitTimer);
      void ws.unwatch();
    };
  }, []);

  // Ask before closing with unsaved files. Closing the main window closes this one first.
  useEffect(() => {
    const win = getCurrentWindow();
    let off: (() => void) | undefined;
    let live = true;
    void win
      .onCloseRequested(async (e) => {
        if (!dirtyCount()) return;
        e.preventDefault();
        if (await confirmDiscard(t)) await win.destroy();
        else void native.ideCloseCancelled();
      })
      .then((u) => {
        if (live) off = u;
        else u();
      });
    return () => {
      live = false;
      off?.();
    };
  }, [t]);

  // Window title like VS Code's: Project - NoryxGUI IDE - file.ts
  const server = useEditor((s) => s.remote);
  useEffect(() => {
    const name = server
      ? `${server.name} [SSH]`
      : (project?.name ?? (root ? baseName(root.replaceAll("\\", "/")) : ""));
    const parts = [name, `${BRAND.name} IDE`, active ? baseName(active) : ""];
    void getCurrentWindow()
      .setTitle(parts.filter(Boolean).join(" - "))
      .catch(() => {});
  }, [active, root, project, server]);

  // Ctrl+B shows or hides the side bar, Ctrl+Shift+F opens search, Ctrl+Shift+E the files.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (!e.shiftKey && k === "b") {
        e.preventDefault();
        const cur = useEditor.getState().sideView;
        useEditor.setState({ sideView: cur ? null : lastView.current });
      } else if (e.shiftKey && k === "f") {
        e.preventDefault();
        useEditor.setState({ sideView: "search" });
        // The selected text (one line) becomes the search, like VS Code.
        const sel = selectedText();
        focusSearch(sel && !sel.includes("\n") ? sel : "");
      } else if (e.shiftKey && k === "e") {
        e.preventDefault();
        useEditor.setState({ sideView: "explorer" });
      } else if (e.shiftKey && k === "g") {
        e.preventDefault();
        useEditor.setState({ sideView: "scm" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!loaded) return <IdeSplash />;

  return (
    <div className={cx("ide-window ide-enter flex h-full bg-bg text-fg", ligatures && "ide-ligatures", bgUrl && "ide-has-bg")}>
      {bgUrl && <IdeBackground url={bgUrl} />}
      <nav className="ide-activity flex w-12 shrink-0 flex-col items-center" aria-label={t("ide.editor")}>
        <ActivityButton
          label={`${t("ide.explorer")} (Ctrl+Shift+E)`}
          active={sideView === "explorer"}
          onClick={() => useEditor.setState({ sideView: sideView === "explorer" ? null : "explorer" })}
        >
          <Copy />
        </ActivityButton>
        <ActivityButton
          label={`${t("find.title")} (Ctrl+Shift+F)`}
          badge="ide.replace"
          active={sideView === "search"}
          onClick={() => {
            useEditor.setState({ sideView: sideView === "search" ? null : "search" });
            if (sideView !== "search") focusSearch();
          }}
        >
          <Search />
        </ActivityButton>
        <ActivityButton
          label={`${t("scm.title")} (Ctrl+Shift+G)`}
          badge="ide.tasks"
          active={sideView === "scm"}
          onClick={() => useEditor.setState({ sideView: sideView === "scm" ? null : "scm" })}
        >
          <GitBranch />
          {changeCount > 0 && <span className="ide-activity-badge">{changeCount}</span>}
        </ActivityButton>
        <ActivityButton
          label={t("remote.title")}
          badge="ide.remote"
          active={sideView === "remote"}
          onClick={() => useEditor.setState({ sideView: sideView === "remote" ? null : "remote" })}
        >
          <Server />
          {server && <span className="ide-activity-dot" aria-hidden />}
        </ActivityButton>
        <ActivityButton label={`${t("terminal.title")} (Ctrl+\`)`} badge="ide.terminal" active={terminalOpen} onClick={() => useTerminal.getState().toggle()}>
          <Terminal />
        </ActivityButton>
        <ActivityButton label={t("ide.openChat")} onClick={() => void native.focusMainWindow()}>
          <MessageSquare />
        </ActivityButton>
        <span className="flex-1" />
        <ActivityButton
          label={t("settings.tab.editor")}
          onClick={() => void emitTo("main", "ide-open-settings").then(() => native.focusMainWindow())}
        >
          <Settings />
        </ActivityButton>
      </nav>
      {sideView && (
        <>
          <aside className="ide-sidebar flex shrink-0 flex-col" style={{ width }} aria-label={t("ide.files")}>
            {sideView === "search" ? (
              <SearchView />
            ) : sideView === "scm" ? (
              <SourceControl />
            ) : sideView === "remote" ? (
              <RemoteView />
            ) : (
              <Explorer />
            )}
          </aside>
          <div
            role="separator"
            aria-orientation="vertical"
            className="w-px shrink-0 cursor-col-resize bg-border transition-colors hover:bg-accent"
            onPointerDown={(e) => {
              e.preventDefault();
              const rtl = document.documentElement.dir === "rtl";
              const start = e.clientX;
              const base = widthRef.current;
              const move = (ev: PointerEvent) => {
                const next = Math.min(600, Math.max(160, base + (rtl ? start - ev.clientX : ev.clientX - start)));
                widthRef.current = next;
                setWidth(next);
              };
              const up = () => {
                window.removeEventListener("pointermove", move);
                window.removeEventListener("pointerup", up);
                document.body.style.cursor = "";
                try {
                  localStorage.setItem(WIDTH_KEY, String(widthRef.current));
                } catch {
                  // Not saved; the default width is used next time.
                }
              };
              document.body.style.cursor = "col-resize";
              window.addEventListener("pointermove", move);
              window.addEventListener("pointerup", up);
            }}
          />
        </>
      )}
      <IdeView />
      <Toaster />
      <ConfirmHost />
    </div>
  );
}
