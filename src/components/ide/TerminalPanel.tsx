// The terminal panel under the editor, like VS Code's. Each terminal is an xterm.js view
// connected to a shell that Rust runs in a pseudo console in the project folder. The
// xterm instances are kept here at module level, so hiding the panel doesn't end them.

import { useEffect, useRef, useState } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import { Channel, invoke } from "@tauri-apps/api/core";
import { useT } from "@/i18n";
import { useEditor } from "@/store/editor";
import { useSettings } from "@/store/settings";
import { setTerminalDisposer, useTerminal, type TermTab } from "@/store/terminal";
import { native } from "@/lib/native";
import { askAboutTerminal } from "./ask";
import { PanelTabs } from "./ProblemsPanel";
import { IconButton, cx } from "../ui";
import { ChevronDown, ChevronUp, Plus, Sparkles, Terminal as TerminalIcon, Trash2, X } from "../icons";
import { toast } from "../feedback";

type TermEvent = { kind: "data"; data: string } | { kind: "exit"; code: number | null };

interface Live {
  term: Terminal;
  fit: FitAddon;
  el: HTMLDivElement;
  /** Id of the shell process in Rust, once it started. */
  pid: number | null;
  exited: boolean;
  /** Starts the shell; called once the view has its size. */
  start: () => void;
}

const live = new Map<number, Live>();

const ANSI = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;

/** VS Code's terminal colors, read from the CSS variables of the IDE window. */
function themeFromCss(): ITheme {
  const host = document.querySelector(".ide-window") ?? document.documentElement;
  const css = getComputedStyle(host);
  const v = (name: string) => css.getPropertyValue(name).trim();
  const theme: ITheme = {
    background: v("--ide-panel-bg"),
    foreground: v("--ide-term-fg"),
    cursor: v("--ide-term-fg"),
    cursorAccent: v("--ide-panel-bg"),
    selectionBackground: v("--ide-term-selection"),
  };
  for (const name of ANSI) {
    (theme as Record<string, string>)[name] = v(`--ide-term-${name.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}`);
  }
  return theme;
}

function monoFont() {
  return getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim() || "Consolas, monospace";
}

const isMod = (e: KeyboardEvent) => e.ctrlKey || e.metaKey;

function create(tab: TermTab, t: ReturnType<typeof useT>): Live {
  const s = useSettings.getState();
  const el = document.createElement("div");
  el.className = "h-full w-full";
  const term = new Terminal({
    fontFamily: monoFont(),
    fontSize: s.terminalFontSize,
    lineHeight: 1.2,
    cursorBlink: s.editorCursorBlink,
    cursorStyle: s.editorCursorStyle === "line" ? "bar" : s.editorCursorStyle,
    // Like VS Code: 1000 lines of history per terminal keeps memory low.
    scrollback: 1000,
    allowProposedApi: false,
    theme: themeFromCss(),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  // Ctrl+click opens a link, like VS Code.
  term.loadAddon(
    new WebLinksAddon((e, uri) => {
      if ((e.ctrlKey || e.metaKey) && /^https?:\/\//i.test(uri)) void native.openUrl(uri).catch(() => {});
    }),
  );
  const entry: Live = { term, fit, el, pid: null, exited: false, start: () => {} };

  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== "keydown") return true;
    const k = e.key.toLowerCase();
    // Copy the selection with Ctrl+C (without one, Ctrl+C stops the running command).
    if (isMod(e) && k === "c" && (e.shiftKey || term.hasSelection())) {
      void navigator.clipboard.writeText(term.getSelection()).catch(() => {});
      term.clearSelection();
      return false;
    }
    // Ctrl+L with a selection sends it to the chat (without one, Ctrl+L clears the screen).
    if (isMod(e) && k === "l" && term.hasSelection()) {
      askAboutTerminal(term.getSelection());
      return false;
    }
    // Let the browser paste, which xterm then sends to the shell.
    if (isMod(e) && k === "v") return false;
    // IDE shortcuts that should work while typing in the terminal.
    if (isMod(e) && (k === "p" || k === "b" || k === "j" || e.code === "Backquote")) return false;
    if (e.key === "F1") return false;
    return true;
  });

  term.onData((data) => {
    if (entry.exited) {
      // "Press any key to close", like VS Code.
      useTerminal.getState().remove(tab.key);
      return;
    }
    if (entry.pid != null) void invoke("term_write", { id: entry.pid, data }).catch(() => {});
  });
  term.onResize(({ cols, rows }) => {
    if (entry.pid != null) void invoke("term_resize", { id: entry.pid, cols, rows }).catch(() => {});
  });

  el.addEventListener("contextmenu", (e) => {
    // Right click copies the selection or pastes, as in Windows terminals.
    e.preventDefault();
    if (term.hasSelection()) {
      void navigator.clipboard.writeText(term.getSelection()).catch(() => {});
      term.clearSelection();
    } else {
      void navigator.clipboard
        .readText()
        .then((text) => text && term.paste(text))
        .catch(() => {});
    }
  });

  live.set(tab.key, entry);

  const root = useEditor.getState().root;
  const channel = new Channel<TermEvent>();
  channel.onmessage = (ev) => {
    if (ev.kind === "data") term.write(ev.data);
    else {
      entry.exited = true;
      entry.pid = null;
      useTerminal.getState().setExited(tab.key);
      const code = ev.code == null ? "?" : String(ev.code);
      term.write(`\r\n\x1b[2m${t("terminal.exited", { code })} ${t("terminal.pressKey")}\x1b[0m\r\n`);
    }
  };
  entry.start = () => {
    void invoke<number>("term_spawn", { root, shell: tab.shell, cols: term.cols, rows: term.rows, onEvent: channel })
      .then((pid) => {
        if (live.get(tab.key) === entry) {
          entry.pid = pid;
          // A script: type its command once the shell is up.
          if (tab.command) void invoke("term_write", { id: pid, data: tab.command + "\r" }).catch(() => {});
          // The size may have changed while it started.
          void invoke("term_resize", { id: pid, cols: term.cols, rows: term.rows }).catch(() => {});
        } else void invoke("term_kill", { id: pid });
      })
      .catch((e) => {
        entry.exited = true;
        useTerminal.getState().setExited(tab.key);
        term.write(`\x1b[31m${t("terminal.failed", { error: String(e) })}\x1b[0m\r\n`);
      });
  };
  return entry;
}

function dispose(key: number) {
  const entry = live.get(key);
  if (!entry) return;
  live.delete(key);
  if (entry.pid != null) void invoke("term_kill", { id: entry.pid }).catch(() => {});
  entry.term.dispose();
  entry.el.remove();
}

setTerminalDisposer(dispose);

/** Shows one terminal: puts its element in the panel and keeps it sized to fit. */
function TerminalView({ tab }: { tab: TermTab }) {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = host.current!;
    let entry = live.get(tab.key);
    const fresh = !entry;
    if (!entry) entry = create(tab, t);
    box.appendChild(entry.el);
    if (fresh) entry.term.open(entry.el);
    const fitNow = () => {
      if (box.clientWidth > 0 && box.clientHeight > 0) {
        try {
          entry.fit.fit();
        } catch {
          // Not laid out yet.
        }
      }
    };
    fitNow();
    if (fresh) entry.start();
    entry.term.focus();
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fitNow);
    });
    ro.observe(box);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
      entry.el.remove();
    };
    // One effect per terminal; tab.key never changes for a mounted view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.key]);

  return <div ref={host} className="ide-terminal h-full min-h-0 w-full" />;
}

function ShellMenu({ onClose }: { onClose: () => void }) {
  const shells = useTerminal((s) => s.shells);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [onClose]);
  return (
    <div
      ref={ref}
      role="menu"
      className="absolute end-0 top-full z-30 mt-1 min-w-44 rounded-md border border-border bg-elevated py-1 text-[13px] shadow-lg"
    >
      {(shells ?? []).map((s) => (
        <button
          key={s.id}
          type="button"
          role="menuitem"
          className="block w-full px-3 py-1 text-start hover:bg-accent-soft"
          onClick={() => {
            onClose();
            void useTerminal.getState().add(s.id);
          }}
        >
          {s.name}
        </button>
      ))}
    </div>
  );
}

export default function TerminalPanel() {
  const t = useT();
  const terms = useTerminal((s) => s.terms);
  const active = useTerminal((s) => s.active);
  const maximized = useTerminal((s) => s.maximized);
  const fontSize = useSettings((s) => s.terminalFontSize);
  const theme = useSettings((s) => s.theme);
  const cursorBlink = useSettings((s) => s.editorCursorBlink);
  const cursorStyle = useSettings((s) => s.editorCursorStyle);
  const [menu, setMenu] = useState(false);
  const tab = terms.find((x) => x.key === active);

  // Settings and the light or dark theme apply to every open terminal.
  useEffect(() => {
    // The theme class changes a frame after the setting.
    const id = requestAnimationFrame(() => {
      const colors = themeFromCss();
      for (const { term, fit } of live.values()) {
        term.options.fontSize = fontSize;
        term.options.fontFamily = monoFont();
        term.options.cursorBlink = cursorBlink;
        term.options.cursorStyle = cursorStyle === "line" ? "bar" : cursorStyle;
        term.options.theme = colors;
        try {
          fit.fit();
        } catch {
          // Hidden terminal; it fits when shown.
        }
      }
    });
    return () => cancelAnimationFrame(id);
  }, [fontSize, theme, cursorBlink, cursorStyle]);

  // The system theme can switch while the setting stays "system".
  useEffect(() => {
    const mo = new MutationObserver(() => {
      const colors = themeFromCss();
      for (const { term } of live.values()) term.options.theme = colors;
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);

  return (
    <div className="ide-panel flex h-full min-h-0 flex-col" aria-label={t("terminal.title")}>
      <div className="flex h-[35px] shrink-0 items-center gap-1 ps-4 pe-2">
        <PanelTabs />
        <div role="tablist" className="ms-3 flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {terms.length > 1 &&
            terms.map((x, i) => (
              <div
                key={x.key}
                role="tab"
                aria-selected={x.key === active}
                tabIndex={0}
                onClick={() => useTerminal.setState({ active: x.key })}
                onKeyDown={(e) => e.key === "Enter" && useTerminal.setState({ active: x.key })}
                className={cx(
                  "group flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded px-2 text-[12px]",
                  x.key === active ? "bg-hover text-fg" : "text-muted hover:bg-hover",
                  x.exited && "opacity-60",
                )}
              >
                <TerminalIcon className="size-3.5" />
                <span>
                  {i + 1}: {x.name}
                </span>
                <button
                  type="button"
                  aria-label={t("terminal.kill")}
                  className="invisible rounded p-0.5 group-hover:visible hover:bg-hover"
                  onClick={(e) => {
                    e.stopPropagation();
                    useTerminal.getState().remove(x.key);
                  }}
                >
                  <X className="size-3" />
                </button>
              </div>
            ))}
        </div>
        {terms.length === 1 && tab && <span className="me-1 truncate text-[12px] text-muted">{tab.name}</span>}
        <div className="relative flex items-center">
          <IconButton size="sm" label={`${t("terminal.new")} (Ctrl+Shift+\`)`} onClick={() => void useTerminal.getState().add("")}>
            <Plus className="size-3.5" />
          </IconButton>
          <IconButton
            size="sm"
            label={t("terminal.chooseShell")}
            onClick={() => {
              void useTerminal.getState().loadShells();
              setMenu((v) => !v);
            }}
          >
            <ChevronDown className="size-3.5" />
          </IconButton>
          {menu && <ShellMenu onClose={() => setMenu(false)} />}
        </div>
        <IconButton
          size="sm"
          label={`${t("terminal.askAi")} (Ctrl+L)`}
          disabled={!tab}
          onClick={() => {
            const term = tab ? live.get(tab.key)?.term : undefined;
            if (term?.hasSelection()) askAboutTerminal(term.getSelection());
            else toast(t("terminal.selectFirst"), "info");
          }}
        >
          <Sparkles className="size-3.5" />
        </IconButton>
        <IconButton size="sm" label={t("terminal.kill")} disabled={!tab} onClick={() => tab && useTerminal.getState().remove(tab.key)}>
          <Trash2 className="size-3.5" />
        </IconButton>
        <IconButton
          size="sm"
          label={maximized ? t("terminal.restore") : t("terminal.maximize")}
          onClick={() => useTerminal.setState({ maximized: !maximized })}
        >
          {maximized ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
        </IconButton>
        <IconButton size="sm" label={`${t("terminal.hide")} (Ctrl+\`)`} onClick={() => useTerminal.setState({ open: false })}>
          <X className="size-3.5" />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 ps-4 pb-1">{tab && <TerminalView key={tab.key} tab={tab} />}</div>
    </div>
  );
}
