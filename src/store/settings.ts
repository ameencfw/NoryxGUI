import { create } from "zustand";
import { isLanguage, setLanguage, type Language } from "@/i18n";
import { DEFAULT_DETAILS, DEFAULT_STATE } from "@/lib/presence";
import { native } from "@/lib/native";
import type { ModelRef } from "@/lib/opencode/types";

export type Theme = "system" | "light" | "dark";

/** Accent colors the user can pick in Settings → General. Values live in styles.css. */
export const ACCENTS = ["violet", "blue", "teal", "green", "amber", "orange", "rose", "red"] as const;
export type Accent = (typeof ACCENTS)[number];

/**
 * The app's colors: NoryxGUI's own, or VS Code's built-in themes (Light/Dark Modern, as in
 * Antigravity, and Light/Dark 2026, as in VS Code). The VS Code ones bring their own accent.
 */
export const PALETTES = ["noryx", "modern", "vscode2026"] as const;
export type Palette = (typeof PALETTES)[number];

export interface Project {
  path: string;
  name: string;
  favorite: boolean;
  lastOpened: number;
}

/** Files and a note sent with the first message of each new conversation in a project. */
export interface PinnedContext {
  on: boolean;
  /** Project-relative paths. */
  files: string[];
  note: string;
}

/** A named set of preferences the user can switch to (see settingsTransfer.ts). */
/** A saved prompt for the "/" menu and the IDE command palette. */
export interface SavedPrompt {
  id: string;
  name: string;
  /** May hold placeholders like {{file}}, {{selection}}, {{project}}. */
  text: string;
}

export interface SettingsProfile {
  name: string;
  /** Portable settings only; cleaned again when the profile is applied. */
  values: Record<string, unknown>;
  saved: number;
}

export interface Settings {
  language: Language;
  theme: Theme;
  onboarded: boolean;
  /** App version whose "What's new" notes were last shown ("" = never). */
  lastSeenVersion: string;
  /** Open "What's new" by itself after an update (once a day for 7 days). */
  notesAuto: boolean;
  /** Version whose "What's new" the user asked not to see again ("" = none). */
  notesHidden: string;
  /** When "What's new" last opened by itself (ms), so it opens at most once a day. */
  notesLastShown: number;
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
  palette: Palette;
  /** Essential members: keep settings in sync between computers. */
  cloudSync: boolean;
  /** Automatic Google Drive backups on this computer. */
  driveAuto: "off" | "daily" | "weekly";
  /** How many automatic backups to keep in Drive. */
  driveAutoKeep: number;
  /** Whether automatic backups include conversations (settings and skills always are). */
  driveAutoChats: boolean;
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
  /** Code editor. */
  editorFontSize: number;
  editorWrap: boolean;
  editorLineNumbers: boolean;
  /** Indent for new files and the width of a tab character. Files keep their own indent. */
  editorTabSize: number;
  editorAutoSave: "off" | "delay" | "focus";
  /** Milliseconds to wait before an auto save in "delay" mode. */
  editorAutoSaveDelay: number;
  editorLineHeight: number;
  editorLigatures: boolean;
  editorCursorStyle: "line" | "block" | "underline";
  editorCursorBlink: boolean;
  editorIndentGuides: boolean;
  editorBracketColors: boolean;
  editorActiveLine: boolean;
  editorWhitespace: boolean;
  editorFolding: boolean;
  editorAutoClose: boolean;
  editorAutocomplete: boolean;
  /** Use the indent found in each file instead of the indent size above. */
  editorDetectIndent: boolean;
  editorInsertSpaces: boolean;
  editorTrimWhitespace: boolean;
  editorFinalNewline: boolean;
  editorConfirmDelete: boolean;
  /** Show files and folders whose name starts with a dot. */
  editorHiddenFiles: boolean;
  /** OpenCode asks before editing files; the chat and the IDE show the change with Allow / Reject. */
  aiAskBeforeEdits: boolean;
  /** Show changes the AI or another program made to an open file, with Keep and Undo. */
  editorReviewChanges: boolean;
  /** Git colors in the Explorer and change marks next to the line numbers. */
  editorGitDecorations: boolean;
  editorMinimap: boolean;
  editorStickyScroll: boolean;
  /** IDE background: none, the chat's image, or its own image (editorBgImage). */
  editorBgMode: "none" | "chat" | "custom";
  /** The IDE's own background image in the assets folder ("" = none). */
  editorBgImage: string;
  /** How much the IDE's colors cover the image, in percent (higher = easier to read). */
  editorBgOpacity: number;
  /** Blur on the IDE's background image, in px. */
  editorBgBlur: number;
  /** Today's AI spending in the IDE's status bar. */
  editorStatusUsage: boolean;
  /** Errors, hover info and go to definition from a language server, when one is installed. */
  editorLanguageServers: boolean;
  /** Shell for new terminals in the IDE (an id from term_shells; "" = the first one found). */
  terminalShell: string;
  terminalFontSize: number;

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
  /** Warn when this month's spending passes this many US dollars (0 = off). */
  budgetMonth: number;
  /** Ask before sending once a daily or monthly limit is used up. */
  budgetBlock: boolean;
  /** Saved prompts. */
  prompts: SavedPrompt[];
  /** Pinned context per project folder. */
  pinned: Record<string, PinnedContext>;
  /** Gray AI suggestions while typing in the code editor (Tab accepts). */
  editorAiComplete: boolean;
  /** Send usage counts (tokens per model, feature use) to the NoryxGUI account. Opt-in. */
  cloudStats: boolean;
  /** Custom keyboard shortcuts by action id, e.g. { search: "Mod+P" }. Missing = default. */
  shortcuts: Record<string, string>;
  /** Saved profiles, and the name of the one applied last ("" = none). */
  profiles: SettingsProfile[];
  activeProfile: string;
}

export const DEFAULT_SETTINGS: Settings = {
  language: "en",
  theme: "system",
  onboarded: false,
  lastSeenVersion: "",
  notesAuto: true,
  notesHidden: "",
  notesLastShown: 0,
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
  palette: "noryx",
  cloudSync: true,
  driveAuto: "off",
  driveAutoKeep: 5,
  driveAutoChats: true,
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
  editorFontSize: 13,
  editorWrap: false,
  editorLineNumbers: true,
  editorTabSize: 2,
  editorAutoSave: "off",
  editorAutoSaveDelay: 1000,
  editorLineHeight: 1.5,
  editorLigatures: false,
  editorCursorStyle: "line",
  editorCursorBlink: true,
  editorIndentGuides: true,
  editorBracketColors: true,
  editorActiveLine: true,
  editorWhitespace: false,
  editorFolding: true,
  editorAutoClose: true,
  editorAutocomplete: true,
  editorDetectIndent: true,
  editorInsertSpaces: true,
  editorTrimWhitespace: false,
  editorFinalNewline: false,
  editorConfirmDelete: true,
  editorHiddenFiles: true,
  aiAskBeforeEdits: true,
  editorReviewChanges: true,
  editorGitDecorations: true,
  editorMinimap: true,
  editorStickyScroll: true,
  editorStatusUsage: true,
  editorBgMode: "none",
  editorBgImage: "",
  editorBgOpacity: 85,
  editorBgBlur: 0,
  editorLanguageServers: true,
  terminalShell: "",
  terminalFontSize: 13,

  linkCheck: true,
  trustedHosts: [],
  exportRedact: true,
  localSkills: "hide",
  localSkillsKeep: [],
  budgetChat: 0,
  budgetDay: 0,
  budgetMonth: 0,
  budgetBlock: false,
  prompts: [],
  pinned: {},
  editorAiComplete: false,
  cloudStats: false,
  shortcuts: {},
  profiles: [],
  activeProfile: "",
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
let readOnly = false;

/**
 * For the IDE window: settings are read but never saved there, so two windows can't
 * overwrite each other's changes. The main window owns the settings file.
 */
export function makeSettingsReadOnly() {
  readOnly = true;
}

function persist(state: Settings) {
  if (readOnly) return;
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
  if (!(PALETTES as readonly string[]).includes(s.palette)) s.palette = "noryx";
  if (!["cover", "contain", "tile"].includes(s.bgFit)) s.bgFit = "cover";
  s.bgBlur = Math.min(30, Math.max(0, s.bgBlur));
  s.overlayOpacity = Math.min(100, Math.max(0, s.overlayOpacity));
  if (!["auto", "on", "off"].includes(s.liteMode)) s.liteMode = "auto";
  s.editorFontSize = Math.min(28, Math.max(9, Math.round(s.editorFontSize) || 13));
  if (![2, 4, 8].includes(s.editorTabSize)) s.editorTabSize = 2;
  if (!["off", "delay", "focus"].includes(s.editorAutoSave)) s.editorAutoSave = "off";
  if (![500, 1000, 2000, 5000].includes(s.editorAutoSaveDelay)) s.editorAutoSaveDelay = 1000;
  if (![1.3, 1.4, 1.5, 1.6, 1.8].includes(s.editorLineHeight)) s.editorLineHeight = 1.5;
  if (!["line", "block", "underline"].includes(s.editorCursorStyle)) s.editorCursorStyle = "line";
  if (!/^[a-z0-9]{0,20}$/.test(s.terminalShell)) s.terminalShell = "";
  if (!["none", "chat", "custom"].includes(s.editorBgMode)) s.editorBgMode = "none";
  s.editorBgOpacity = Math.min(100, Math.max(40, Math.round(s.editorBgOpacity) || 85));
  s.editorBgBlur = Math.min(30, Math.max(0, Math.round(s.editorBgBlur) || 0));
  s.terminalFontSize = Math.min(28, Math.max(9, Math.round(s.terminalFontSize) || 13));
  if (!["hide", "all"].includes(s.localSkills)) s.localSkills = "hide";
  s.localSkillsKeep = [...new Set(s.localSkillsKeep.filter((id) => typeof id === "string" && /^[\w.:/@-]{1,120}$/.test(id)))].slice(0, 200);
  s.trustedHosts = [...new Set(s.trustedHosts.filter(isHostName).map((h) => h.toLowerCase()))].slice(0, 200);
  s.budgetChat = cleanBudget(s.budgetChat);
  s.budgetDay = cleanBudget(s.budgetDay);
  s.budgetMonth = cleanBudget(s.budgetMonth);
  s.budgetBlock = s.budgetBlock === true;
  s.prompts = cleanPrompts(s.prompts);
  s.pinned = cleanPinned(s.pinned);
  s.editorAiComplete = s.editorAiComplete === true;
  s.cloudStats = s.cloudStats === true;
  s.cloudSync = s.cloudSync !== false;
  if (!["off", "daily", "weekly"].includes(s.driveAuto)) s.driveAuto = "off";
  s.driveAutoKeep = [3, 5, 10, 20].includes(s.driveAutoKeep) ? s.driveAutoKeep : 5;
  s.driveAutoChats = s.driveAutoChats !== false;
  if (s.overlayColor && !/^#[0-9a-f]{6}$/i.test(s.overlayColor)) s.overlayColor = "";
  s.shortcuts =
    s.shortcuts && typeof s.shortcuts === "object"
      ? Object.fromEntries(
          Object.entries(s.shortcuts)
            .filter(([k, v]) => /^[\w.-]{1,60}$/.test(k) && typeof v === "string" && v.length <= 60)
            .slice(0, 200),
        )
      : {};
  if (s.defaultModel && !(typeof s.defaultModel.id === "string" && typeof s.defaultModel.providerID === "string")) {
    s.defaultModel = null;
  }
  s.profiles = cleanProfiles(s.profiles);
  if (!s.profiles.some((p) => p.name === s.activeProfile)) s.activeProfile = "";
  s.projects = s.projects.filter((p) => p && typeof p.path === "string" && typeof p.name === "string");
  return s;
}

/** Most saved prompts kept, and their longest name and text. */
export const MAX_PROMPTS = 100;
export const MAX_PROMPT_NAME = 60;
export const MAX_PROMPT_TEXT = 8000;

export function cleanPrompts(list: unknown): SavedPrompt[] {
  if (!Array.isArray(list)) return [];
  const ids = new Set<string>();
  const out: SavedPrompt[] = [];
  for (const p of list) {
    if (!p || typeof p !== "object") continue;
    const { id, name, text } = p as Record<string, unknown>;
    if (typeof id !== "string" || !/^[\w-]{1,40}$/.test(id) || ids.has(id)) continue;
    if (typeof name !== "string" || typeof text !== "string") continue;
    const n = name.trim().slice(0, MAX_PROMPT_NAME);
    if (!n) continue;
    ids.add(id);
    out.push({ id, name: n, text: text.slice(0, MAX_PROMPT_TEXT) });
    if (out.length >= MAX_PROMPTS) break;
  }
  return out;
}

/** Longest profile name and most profiles kept. */
export const PROFILE_NAME_MAX = 40;
export const PROFILES_MAX = 20;

function cleanProfiles(list: unknown[]): SettingsProfile[] {
  const seen = new Set<string>();
  const out: SettingsProfile[] = [];
  for (const p of list) {
    if (!p || typeof p !== "object") continue;
    const { name, values, saved } = p as Record<string, unknown>;
    if (typeof name !== "string" || !values || typeof values !== "object" || Array.isArray(values)) continue;
    const clean = name.trim().slice(0, PROFILE_NAME_MAX);
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push({ name: clean, values: values as Record<string, unknown>, saved: typeof saved === "number" ? saved : 0 });
    if (out.length >= PROFILES_MAX) break;
  }
  return out;
}

export function applyAccent(accent: Accent) {
  document.documentElement.dataset.accent = accent;
  try {
    localStorage.setItem("noryx.accent", accent);
  } catch {
    /* storage unavailable */
  }
}

export function applyPalette(palette: Palette) {
  document.documentElement.dataset.palette = palette;
  try {
    localStorage.setItem("noryx.palette", palette);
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
    if (patch.palette) applyPalette(patch.palette);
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
    applyPalette(s.palette);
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

function cleanPinned(v: unknown): Record<string, PinnedContext> {
  if (!v || typeof v !== "object") return {};
  const out: Record<string, PinnedContext> = {};
  for (const [project, p] of Object.entries(v as Record<string, Partial<PinnedContext>>).slice(0, 200)) {
    if (!p || typeof p !== "object") continue;
    const files = Array.isArray(p.files) ? p.files.filter((f): f is string => typeof f === "string" && f.length < 500).slice(0, 30) : [];
    const note = typeof p.note === "string" ? p.note.slice(0, 20_000) : "";
    out[project] = { on: p.on !== false, files, note };
  }
  return out;
}
