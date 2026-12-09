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
  /** App version whose "What's new" notes were last shown ("" = never). */
  lastSeenVersion: string;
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
  /** Background image stored in the assets folder ("" = none). */
  bgImage: string;
  bgFit: "cover" | "contain" | "tile";
  /** Blur on the background image, in px. */
  bgBlur: number;
  /** Overlay drawn over the background. "" = the theme's background color. */
  overlayColor: string;
  /** Overlay strength in percent (0 = image fully visible). */
  overlayOpacity: number;
  /** Font family for the app ("" = built-in). */
  fontUi: string;
  /** Font family for code ("" = built-in). */
  fontCode: string;
  /** Font files imported by the user ("" = none). Used instead of fontUi / fontCode when set. */
  fontUiFile: string;
  fontCodeFile: string;
  /** Lighter rendering for slow computers. "auto" turns it on for low-end hardware. */
  liteMode: "auto" | "on" | "off";
  /** Show where a link from a chat goes before opening it. */
  linkCheck: boolean;
  /** Sites whose links open without asking (lower-case host names). */
  trustedHosts: string[];
  /** Hide API keys and passwords in exported conversations. */
  exportRedact: boolean;
  /** Local models only see the skills in localSkillsKeep ("hide"), or every skill ("all"). */
  localSkills: "hide" | "all";
  /** Skill IDs local models still get when localSkills is "hide". */
  localSkillsKeep: string[];
  /** Warn when one conversation costs more than this many US dollars (0 = off). */
  budgetChat: number;
  /** Warn when today's spending passes this many US dollars (0 = off). */
  budgetDay: number;
  /** Custom keyboard shortcuts by action id, e.g. { search: "Mod+P" }. Missing = default. */
  shortcuts: Record<string, string>;
}

export const DEFAULT_SETTINGS: Settings = {
  language: "en",
  theme: "system",
  onboarded: false,
  lastSeenVersion: "",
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
  bgImage: "",
  bgFit: "cover",
  bgBlur: 0,
  overlayColor: "",
  overlayOpacity: 70,
  fontUi: "",
  fontCode: "",
  fontUiFile: "",
  fontCodeFile: "",
  liteMode: "auto",
  linkCheck: true,
  trustedHosts: [],
  exportRedact: true,
  localSkills: "hide",
  localSkillsKeep: [],
  budgetChat: 0,
  budgetDay: 0,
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
/** A bare host name such as "github.com" (no scheme, path or port). */
export function isHostName(v: unknown): v is string {
  return typeof v === "string" && v.length <= 253 && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(v);
}

/** A spending limit in dollars: finite, not negative, at most $100,000, rounded to cents. */
export function cleanBudget(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.round(Math.min(v, 100_000) * 100) / 100;
}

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
  if (!["cover", "contain", "tile"].includes(s.bgFit)) s.bgFit = "cover";
  s.bgBlur = Math.min(30, Math.max(0, s.bgBlur));
  s.overlayOpacity = Math.min(100, Math.max(0, s.overlayOpacity));
  if (!["auto", "on", "off"].includes(s.liteMode)) s.liteMode = "auto";
  if (!["hide", "all"].includes(s.localSkills)) s.localSkills = "hide";
  s.localSkillsKeep = [...new Set(s.localSkillsKeep.filter((id) => typeof id === "string" && /^[\w.:/@-]{1,120}$/.test(id)))].slice(0, 200);
  s.trustedHosts = [...new Set(s.trustedHosts.filter(isHostName).map((h) => h.toLowerCase()))].slice(0, 200);
  s.budgetChat = cleanBudget(s.budgetChat);
  s.budgetDay = cleanBudget(s.budgetDay);
  if (s.overlayColor && !/^#[0-9a-f]{6}$/i.test(s.overlayColor)) s.overlayColor = "";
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
    if (patch.language) void setLanguage(patch.language);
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
    void setLanguage(s.language);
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
