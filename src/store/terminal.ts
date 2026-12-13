// The IDE's terminal panel: which terminals exist, which one shows, and the panel size.
// The xterm instances themselves live in TerminalPanel (loaded only when the panel opens).

import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { useSettings } from "./settings";
import { useEditor } from "./editor";

export interface Shell {
  id: string;
  name: string;
}

export interface TermTab {
  /** Local id; the shell process has its own id inside TerminalPanel. */
  key: number;
  shell: string;
  name: string;
  exited: boolean;
  /** Typed into the shell once it starts (running a script). */
  command?: string;
}

const HEIGHT_KEY = "noryx-ide-terminal-height";

function readHeight() {
  try {
    const n = Number(localStorage.getItem(HEIGHT_KEY));
    return n >= 100 && n <= 2000 ? n : 260;
  } catch {
    return 260;
  }
}

interface TerminalState {
  open: boolean;
  /** Which tab of the bottom panel shows. */
  tab: "terminal" | "problems";
  maximized: boolean;
  height: number;
  terms: TermTab[];
  active: number | null;
  shells: Shell[] | null;
  loadShells(): Promise<Shell[]>;
  /** Opens a new terminal. `shell` is a shell id; empty uses the one from settings. */
  add(shell: string, run?: { name: string; command: string }): Promise<void>;
  showProblems(): void;
  remove(key: number): void;
  setExited(key: number): void;
  /** Shows the panel (with a terminal in it) or hides it. */
  toggle(): void;
  setHeight(h: number, save?: boolean): void;
}

let nextKey = 1;
/** Ends a terminal's shell and frees its view (set by TerminalPanel when it loads). */
let disposer: ((key: number) => void) | null = null;
export function setTerminalDisposer(fn: (key: number) => void) {
  disposer = fn;
}

export const useTerminal = create<TerminalState>((set, get) => ({
  open: false,
  tab: "terminal",
  maximized: false,
  height: readHeight(),
  terms: [],
  active: null,
  shells: null,

  async loadShells() {
    const cached = get().shells;
    if (cached) return cached;
    const shells = await invoke<Shell[]>("term_shells").catch(() => []);
    set({ shells });
    return shells;
  },

  async add(shell, run) {
    const shells = await get().loadShells();
    const want = shell || useSettings.getState().terminalShell;
    const pick = shells.find((s) => s.id === want) ?? shells[0];
    if (!pick) return;
    const key = nextKey++;
    // In a project on a server, the terminal is an SSH shell there.
    const server = useEditor.getState().remote;
    const name = run?.name ?? (server ? `SSH: ${server.name}` : pick.name);
    const tab: TermTab = { key, shell: pick.id, name, exited: false, command: run?.command };
    set((s) => ({ terms: [...s.terms, tab], active: key, open: true, tab: "terminal" }));
  },

  showProblems() {
    set({ open: true, tab: "problems" });
  },

  remove(key) {
    disposer?.(key);
    set((s) => {
      const terms = s.terms.filter((x) => x.key !== key);
      const i = s.terms.findIndex((x) => x.key === key);
      const active = s.active === key ? (terms[Math.min(i, terms.length - 1)]?.key ?? null) : s.active;
      // Closing the last terminal hides the panel (unless it's showing problems).
      const open = s.open && (terms.length > 0 || s.tab === "problems");
      return { terms, active, open, maximized: open && s.maximized };
    });
  },

  setExited(key) {
    set((s) => ({ terms: s.terms.map((x) => (x.key === key ? { ...x, exited: true } : x)) }));
  },

  toggle() {
    const { open, terms, tab } = get();
    if (open && tab === "terminal") set({ open: false });
    else if (terms.length) set({ open: true, tab: "terminal" });
    else void get().add("");
  },

  setHeight(h, save = false) {
    set({ height: h });
    if (save) {
      try {
        localStorage.setItem(HEIGHT_KEY, String(Math.round(h)));
      } catch {
        // Not saved; the default height is used next time.
      }
    }
  },
}));
