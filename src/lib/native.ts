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

export type AssetSlot = "background" | "ide-background" | "font-ui" | "font-code";

export interface ClaudeUsage {
  source: "claude-code" | "opencode";
  plan: string | null;
  usage: Record<string, unknown>;
}

export interface SkillHit {
  id: string;
  name: string;
  source: string;
  installs: number;
  installable: boolean;
}

export interface RemoteSkill {
  name: string;
  description?: string | null;
  dir: string;
  files: string[];
  size: number;
}

export interface RepoScan {
  owner: string;
  repo: string;
  gitRef: string;
  skills: RemoteSkill[];
  tooLarge: string[];
}

export interface PluginHit {
  name: string;
  version: string;
  description?: string | null;
  weeklyDownloads: number;
  homepage?: string | null;
}

export interface LocalModel {
  name: string;
  size: number;
  parameters?: string | null;
  quantization?: string | null;
  family?: string | null;
  /** "completion", "tools", "vision", "thinking". Empty when unknown (LM Studio). */
  capabilities: string[];
  context?: number | null;
}

export interface LocalRuntime {
  running: boolean;
  installed: boolean;
  version?: string | null;
  models: LocalModel[];
  /** OLLAMA_CONTEXT_LENGTH saved for this user; null = Ollama's default. */
  contextSetting?: number | null;
  /** Context window of the model Ollama has loaded now, if any. */
  loadedContext?: number | null;
}

export interface LocalStatus {
  ollama: LocalRuntime;
  lmstudio: LocalRuntime;
}

export interface PullProgress {
  model: string;
  status: string;
  completed: number;
  total: number;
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

  /**
   * Uses a typed path as OpenCode. Paths outside the standard install locations are
   * confirmed in a native dialog; resolves to null if the user declines.
   */
  checkPath: (path: string): Promise<Installation | null> =>
    isNative ? invoke("check_opencode_path", { path }) : unavailable(),

  /** Native picker for the OpenCode program; the chosen file is approved. Null if cancelled. */
  pickExecutable: (): Promise<Installation | null> => (isNative ? invoke("pick_opencode_executable") : unavailable()),

  /** Ollama and LM Studio on this computer. */
  localStatus: (): Promise<LocalStatus> =>
    isNative
      ? invoke("local_status")
      : Promise.resolve({
          ollama: { running: false, installed: false, models: [] },
          lmstudio: { running: false, installed: false, models: [] },
        }),
  /** Starts Ollama in the background if it's installed. Rejects with "not-installed". */
  startOllama: (): Promise<void> => (isNative ? invoke("start_ollama") : unavailable()),
  /** Downloads an Ollama model. Progress arrives through onPullProgress. */
  ollamaPull: (model: string): Promise<void> => (isNative ? invoke("ollama_pull", { model }) : unavailable()),
  ollamaCancelPull: (): Promise<void> => (isNative ? invoke("ollama_cancel_pull") : Promise.resolve()),
  /** Deletes an Ollama model after a native confirmation. False if cancelled. */
  ollamaDelete: (model: string): Promise<boolean> => (isNative ? invoke("ollama_delete", { model }) : unavailable()),
  /** Saves Ollama's context window and restarts Ollama, after a native confirmation. False if cancelled. */
  ollamaSetContext: (tokens: number): Promise<boolean> =>
    isNative ? invoke("ollama_set_context", { tokens }) : unavailable(),
  onPullProgress: (cb: (p: PullProgress) => void): Promise<UnlistenFn> =>
    isNative ? listen<PullProgress>("ollama-pull", (e) => cb(e.payload)) : Promise.resolve(() => {}),

  /** Opens the code editor in its own window (or brings it to the front). */
  openIde: (): Promise<void> => (isNative ? invoke("open_ide") : Promise.reject(new Error("The IDE needs the desktop app."))),
  focusMainWindow: (): Promise<void> => (isNative ? invoke("focus_main_window") : Promise.resolve()),
  ideCloseCancelled: (): Promise<void> => (isNative ? invoke("ide_close_cancelled") : Promise.resolve()),

  /** Writes NoryxGUI's light agent: Build with only the skills in `keep`, for local models. */
  writeLightAgent: (keep: string[]): Promise<void> => (isNative ? invoke("write_light_agent", { keep }) : Promise.resolve()),
  removeLightAgent: (): Promise<void> => (isNative ? invoke("remove_light_agent") : Promise.resolve()),

  /** Forgets OpenCode programs approved earlier (they must be chosen again). */
  forgetApprovals: (): Promise<void> => (isNative ? invoke("forget_approvals") : Promise.resolve()),

  /** Language for native confirmation dialogs. */
  setDialogLanguage: (lang: string): Promise<void> =>
    isNative ? invoke("set_dialog_language", { lang }) : Promise.resolve(),

  latestRelease: (): Promise<ReleaseInfo> => (isNative ? invoke("latest_release") : unavailable()),

  install: (): Promise<Installation> => (isNative ? invoke("install_opencode") : unavailable()),

  /** `askEdits`: OpenCode asks before editing files (Allow / Always allow / Reject). */
  startServer: (executable: string, workingDir?: string, askEdits = false): Promise<ServerInfo> => {
    if (isNative) return invoke("start_server", { executable, workingDir: workingDir ?? null, askEdits });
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

  /**
   * Opens a native file picker and copies the chosen file into the app's assets folder.
   * Returns the stored name, e.g. "background.png", or null if cancelled.
   */
  importAsset: (slot: AssetSlot): Promise<string | null> => (isNative ? invoke("import_asset", { slot }) : unavailable()),
  readAsset: (file: string): Promise<ArrayBuffer> => (isNative ? invoke("read_asset", { file }) : unavailable()),
  removeAsset: (slot: AssetSlot): Promise<void> => (isNative ? invoke("remove_asset", { slot }) : Promise.resolve()),
  searchSkills: (query: string): Promise<SkillHit[]> => (isNative ? invoke("search_skills", { query }) : unavailable()),
  /** Lists the skills in a GitHub repository, link or skills.sh id. */
  scanSkills: (source: string): Promise<RepoScan> => (isNative ? invoke("scan_skills", { source }) : unavailable()),
  /**
   * Copies skills into OpenCode's skills folder after a native confirmation.
   * `target` is "global" or a project folder. Resolves to [] if the user cancels.
   */
  installSkills: (scan: RepoScan, skills: RemoteSkill[], target: string): Promise<string[]> =>
    isNative
      ? invoke("install_skills", {
          request: { owner: scan.owner, repo: scan.repo, gitRef: scan.gitRef, skills, target },
        })
      : unavailable(),
  removableSkills: (paths: string[]): Promise<boolean[]> =>
    isNative ? invoke("removable_skills", { paths }) : Promise.resolve(paths.map(() => false)),
  /** Deletes an installed skill after a native confirmation. False if the user cancels. */
  removeSkill: (path: string): Promise<boolean> => (isNative ? invoke("remove_skill", { path }) : unavailable()),
  /** Asks where to save (native dialog) and writes a .md or .html export. False if cancelled. */
  saveExport: (kind: "md" | "html", fileName: string, contents: string): Promise<boolean> =>
    isNative ? invoke("save_export", { kind, fileName, contents }) : unavailable(),
  /** Opens an HTML export in the default browser (written to a temporary file). */
  previewExport: (contents: string): Promise<void> =>
    isNative ? invoke("preview_export", { contents }) : unavailable(),
  /** Asks where to save a settings backup (.json) and writes it. False if cancelled. */
  exportSettings: (fileName: string, contents: string): Promise<boolean> =>
    isNative ? invoke("settings_export", { fileName, contents }) : unavailable(),
  /** Lets the user pick a settings backup and returns its text. Null if cancelled. */
  importSettings: (): Promise<string | null> => (isNative ? invoke("settings_import") : unavailable()),
  /** Stack tags (react, rust, python…) read from the project's files. */
  projectStack: (project: string): Promise<string[]> =>
    isNative ? invoke("project_stack", { project }) : Promise.resolve([]),
  searchPlugins: (query: string): Promise<PluginHit[]> => (isNative ? invoke("search_plugins", { query }) : unavailable()),
  /** Runs `opencode plugin add|remove <package>` after a native confirmation. False if cancelled. */
  pluginCommand: (executable: string, action: "add" | "remove", pkg: string): Promise<boolean> =>
    isNative ? invoke("plugin_command", { executable, action, package: pkg }) : unavailable(),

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
