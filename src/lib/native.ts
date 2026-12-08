// Bridge to the Rust backend. When the UI runs in a plain browser (`npm run dev` without
// Tauri) a development fallback connects to an already running `opencode serve`
// configured via VITE_OPENCODE_URL / VITE_OPENCODE_PASSWORD, so the UI can be worked on
// without a native build. Installing and managing the server needs the desktop app.

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export const isNative = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export interface Installation {
  path: string;
  version: string;
  source: "custom" | "managed" | "npm" | "path" | "common";
  supported: boolean;
}

export interface DetectResult {
  os: string;
  arch: string;
  installation: Installation | null;
  problems: string[];
}

export interface ServerInfo {
  url: string;
  username: string;
  password: string;
  pid: number;
  version: string;
  executable: string;
}

export interface ClaudeUsage {
  source: "claude-code" | "opencode";
  plan: string | null;
  usage: Record<string, unknown>;
}

export interface ReleaseInfo {
  package: string;
  version: string;
  tarball: string;
  integrity: string;
  size?: number;
}

export interface InstallProgress {
  phase: "resolving" | "downloading" | "verifying" | "extracting" | "checking" | "done";
  downloaded: number;
  total?: number;
}

const devUrl = import.meta.env.VITE_OPENCODE_URL as string | undefined;
const devPassword = import.meta.env.VITE_OPENCODE_PASSWORD as string | undefined;

function devServer(): ServerInfo | null {
  if (!devUrl) return null;
  return {
    url: devUrl,
    username: "opencode",
    password: devPassword ?? "",
    pid: 0,
    version: "dev",
    executable: "(external)",
  };
}

const unavailable = () => Promise.reject(new Error("This action requires the desktop app."));

export const native = {
  detect: (customPath?: string): Promise<DetectResult> =>
    isNative
      ? invoke("detect_opencode", { customPath: customPath ?? null })
      : Promise.resolve({
          os: "browser",
          arch: "",
          installation: devUrl ? { path: "(external)", version: "dev", source: "custom", supported: true } : null,
          problems: [],
        }),

  checkPath: (path: string): Promise<Installation> =>
    isNative ? invoke("check_opencode_path", { path }) : unavailable(),

  latestRelease: (): Promise<ReleaseInfo> => (isNative ? invoke("latest_release") : unavailable()),

  install: (): Promise<Installation> => (isNative ? invoke("install_opencode") : unavailable()),

  startServer: (executable: string, workingDir?: string): Promise<ServerInfo> => {
    if (isNative) return invoke("start_server", { executable, workingDir: workingDir ?? null });
    const dev = devServer();
    return dev ? Promise.resolve(dev) : unavailable();
  },

  stopServer: (): Promise<void> => (isNative ? invoke("stop_server") : Promise.resolve()),

  serverLogs: (): Promise<string[]> =>
    isNative ? invoke("server_logs") : Promise.resolve(["Server logs are only available in the desktop app."]),

  loadSettings: async (): Promise<Record<string, unknown>> => {
    if (isNative) return invoke("load_settings");
    try {
      return JSON.parse(localStorage.getItem("noryx.settings") || "{}");
    } catch {
      return {};
    }
  },

  saveSettings: (value: Record<string, unknown>): Promise<void> => {
    if (isNative) return invoke("save_settings", { value });
    localStorage.setItem("noryx.settings", JSON.stringify(value));
    return Promise.resolve();
  },

  validateDirectory: (path: string): Promise<string> =>
    isNative ? invoke("validate_directory", { path }) : Promise.resolve(path),

  homeDirectory: (): Promise<string> => (isNative ? invoke("home_directory") : Promise.resolve("")),

  onInstallProgress: (cb: (p: InstallProgress) => void): Promise<UnlistenFn> =>
    isNative ? listen<InstallProgress>("install-progress", (e) => cb(e.payload)) : Promise.resolve(() => {}),

  /** Claude plan limits from the local Claude Code sign-in. Errors: "not-signed-in", "expired", "http:<status>". */
  claudeUsage: (): Promise<ClaudeUsage> => (isNative ? invoke("claude_usage") : unavailable()),

  /** Folder the app was launched with ("Open with NoryxGUI"); returned only once. */
  takeLaunchPath: (): Promise<string | null> => (isNative ? invoke("take_launch_path") : Promise.resolve(null)),

  /** Folder opened from Explorer while the app was already running. */
  onOpenPath: (cb: (path: string) => void): Promise<UnlistenFn> =>
    isNative ? listen<string>("open-path", (e) => cb(e.payload)) : Promise.resolve(() => {}),

  onServerExited: (cb: (code: number | null) => void): Promise<UnlistenFn> =>
    isNative ? listen<number | null>("server-exited", (e) => cb(e.payload)) : Promise.resolve(() => {}),

  async pickFolder(title: string, defaultPath?: string): Promise<string | null> {
    if (!isNative) {
      const p = window.prompt(title, defaultPath ?? "");
      return p?.trim() || null;
    }
    const { open } = await import("@tauri-apps/plugin-dialog");
    const res = await open({ directory: true, multiple: false, title, defaultPath });
    return typeof res === "string" ? res : null;
  },

  async pickFile(title: string): Promise<string | null> {
    if (!isNative) return null;
    const { open } = await import("@tauri-apps/plugin-dialog");
    const res = await open({ directory: false, multiple: false, title });
    return typeof res === "string" ? res : null;
  },

  async openUrl(url: string) {
    if (!/^https?:\/\//i.test(url)) return;
    if (!isNative) {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  },
};
