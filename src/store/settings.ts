import { create } from "zustand";
import { isLanguage, setLanguage, type Language } from "@/i18n";
import { DEFAULT_DETAILS, DEFAULT_STATE } from "@/lib/presence";
import { native } from "@/lib/native";
import type { ModelRef } from "@/lib/opencode/types";

export type Theme = "system" | "light" | "dark";

/** Accent colors the user can pick in Settings → General. Values live in styles.css. */
export const ACCENTS = ["violet", "blue", "teal", "green", "amber", "orange", "rose", "red"] as const;
export type Accent = (typeof ACCENTS)[number];

export interface Project {
  path: string;
  name: string;
  favorite: boolean;
  lastOpened: number;
}

export interface Settings {
  language: Language;
  theme: Theme;
  onboarded: boolean;
  opencodePath: string;
  autoStartServer: boolean;
  restoreLastSession: boolean;
  defaultProjectDir: string;
  defaultModel: ModelRef | null;
  defaultAgent: string;
  fontSize: "sm" | "md" | "lg";
  enterToSend: boolean;
  showReasoning: boolean;
  showToolDetails: boolean;
  wrapCode: boolean;
  compactMessages: boolean;
  maxAttachmentMB: number;
  historyPageSize: number;
  reduceMotion: "system" | "on" | "off";
  liveMarkdown: boolean;
  projects: Project[];
  activeProject: string;
  lastSessionId: string;
  favoriteSessions: string[];
  accent: Accent;
  discordEnabled: boolean;
  discordDetails: string;
  discordState: string;
  discordShowTime: boolean;
  discordShowButton: boolean;
  autoCheckUpdates: boolean;
  /** Custom keyboard shortcuts by action id, e.g. { search: "Mod+P" }. Missing = default. */
  shortcuts: Record<string, string>;
}

export const DEFAULT_SETTINGS: Settings = {
  language: "en",
  theme: "system",
  onboarded: false,
  opencodePath: "",
  autoStartServer: true,
  restoreLastSession: true,
  defaultProjectDir: "",
  defaultModel: null,
  defaultAgent: "build",
  fontSize: "md",
  enterToSend: true,
  showReasoning: true,
  showToolDetails: true,
  wrapCode: false,
  compactMessages: false,
  maxAttachmentMB: 20,
  historyPageSize: 80,
  reduceMotion: "system",
  liveMarkdown: true,
  projects: [],
  activeProject: "",
  lastSessionId: "",
  favoriteSessions: [],
  accent: "violet",
  discordEnabled: true,
  discordDetails: DEFAULT_DETAILS,
  discordState: DEFAULT_STATE,
  discordShowTime: true,
  discordShowButton: true,
  autoCheckUpdates: true,
  shortcuts: {},
};

interface SettingsStore extends Settings {
  loaded: boolean;
  set: (patch: Partial<Settings>) => void;
  load: () => Promise<void>;
  addProject: (path: string) => Project;
  removeProject: (path: string) => void;
  toggleFavoriteProject: (path: string) => void;
  toggleFavoriteSession: (id: string) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

function persist(state: Settings) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) out[k] = state[k];
    native.saveSettings(out).catch((e) => console.error("Failed to save settings", e));
  }, 250);
}

/** Merges stored values over defaults, discarding anything with the wrong type. */
export function sanitize(raw: Record<string, unknown>): Settings {
  const out = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
  for (const [k, def] of Object.entries(DEFAULT_SETTINGS)) {
    const v = raw[k];
    if (v === undefined) continue;
    if (def === null ? typeof v === "object" : typeof v === typeof def && Array.isArray(v) === Array.isArray(def)) {
      out[k] = v;
    }
  }
  const s = out as unknown as Settings;
  if (!isLanguage(s.language)) s.language = "en";
  if (!["system", "light", "dark"].includes(s.theme)) s.theme = "system";
  if (!(ACCENTS as readonly string[]).includes(s.accent)) s.accent = "violet";
  s.projects = s.projects.filter((p) => p && typeof p.path === "string" && typeof p.name === "string");
  return s;
}

export function applyAccent(accent: Accent) {
  document.documentElement.dataset.accent = accent;
  try {
    localStorage.setItem("noryx.accent", accent);
  } catch {
    /* storage unavailable */
  }
}

export function applyTheme(theme: Theme) {
  const dark =
    theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  try {
    localStorage.setItem("noryx.theme", theme);
  } catch {
    /* storage unavailable */
  }
}

export function folderName(path: string) {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] || path;
}

export const useSettings = create<SettingsStore>((set, get) => ({
  ...DEFAULT_SETTINGS,
  loaded: false,

  set(patch) {
    set(patch);
    if (patch.language) setLanguage(patch.language);
    if (patch.theme) applyTheme(patch.theme);
    if (patch.accent) applyAccent(patch.accent);
    if (get().loaded) persist(get());
  },

  async load() {
    let raw: Record<string, unknown> = {};
    try {
      raw = await native.loadSettings();
    } catch (e) {
      console.error("Failed to load settings", e);
    }
    const s = sanitize(raw);
    set({ ...s, loaded: true });
    setLanguage(s.language);
    applyTheme(s.theme);
    applyAccent(s.accent);
  },

  addProject(path) {
    const existing = get().projects.find((p) => p.path === path);
    const project = existing
      ? { ...existing, lastOpened: Date.now() }
      : { path, name: folderName(path), favorite: false, lastOpened: Date.now() };
    get().set({
      projects: [project, ...get().projects.filter((p) => p.path !== path)],
      activeProject: path,
    });
    return project;
  },

  // Only forgets the project in this app. Files on disk are never touched.
  removeProject(path) {
    const projects = get().projects.filter((p) => p.path !== path);
    get().set({
      projects,
      activeProject: get().activeProject === path ? (projects[0]?.path ?? "") : get().activeProject,
    });
  },

  toggleFavoriteProject(path) {
    get().set({ projects: get().projects.map((p) => (p.path === path ? { ...p, favorite: !p.favorite } : p)) });
  },

  toggleFavoriteSession(id) {
    const favs = get().favoriteSessions;
    get().set({ favoriteSessions: favs.includes(id) ? favs.filter((f) => f !== id) : [...favs, id] });
  },
}));
