// Highlights shown in the "What's new" window after an update. Each item is a short,
// specific sentence about something the user can try, with a link to where it lives.
// The full list of changes stays in CHANGELOG.md.

import type { SettingsTab } from "@/store/ui";

export type NoteIcon =
  | "offline"
  | "shield"
  | "puzzle"
  | "export"
  | "brush"
  | "language"
  | "gauge"
  | "code"
  | "diff"
  | "git"
  | "terminal"
  | "server"
  | "wand"
  | "command"
  | "layers"
  | "link"
  | "image"
  | "coin"
  | "cloud"
  | "restore"
  | "at"
  | "prompt"
  | "columns"
  | "replace"
  | "tasks"
  | "share"
  | "push"
  | "history"
  | "drive"
  | "sync"
  | "chart";

/** A drawn preview of the feature in the "What's new" tour (components/whatsnew/Previews.tsx). */
export type NotePreview =
  | "ide"
  | "inline"
  | "review"
  | "git"
  | "run"
  | "remote"
  | "palette"
  | "profiles"
  | "lighter"
  | "links"
  | "ideBg"
  | "spending"
  | "account"
  | "checkpoint"
  | "mentions"
  | "prompts"
  | "split"
  | "replace"
  | "tasks"
  | "limits"
  | "share"
  | "push"
  | "history"
  | "conflicts"
  | "peek"
  | "drive"
  | "sync"
  | "trend"
  | "colors";

export interface ReleaseItem {
  /** Key under whatsNew.v<version>.<id> (title and body). */
  id: string;
  icon: NoteIcon;
  /** Settings tab the "Try it" button goes to. */
  tab?: SettingsTab;
  /** The "Try it" button opens the IDE instead. */
  ide?: boolean;
  /** Keys shown next to the title, e.g. ["Ctrl", "K"]. "editor" means the user's Open IDE shortcut. */
  keys?: string[][];
  preview?: NotePreview;
}

export interface Release {
  /** Long-term support release. */
  lts?: boolean;
  items: ReleaseItem[];
}

export const RELEASE_NOTES: Record<string, Release> = {
  "0.6.0": {
    lts: true,
    items: [
      { id: "account", icon: "cloud", tab: "account", preview: "account" },
      { id: "drive", icon: "drive", tab: "account", preview: "drive" },
      { id: "sync", icon: "sync", tab: "account", preview: "sync" },
      { id: "push", icon: "push", ide: true, keys: [["Ctrl", "Shift", "G"]], preview: "push" },
      { id: "history", icon: "history", ide: true, preview: "history" },
      { id: "conflicts", icon: "git", ide: true, preview: "conflicts" },
      { id: "peek", icon: "diff", ide: true, keys: [["Alt", "F5"]], preview: "peek" },
      { id: "checkpoint", icon: "restore", preview: "checkpoint" },
      { id: "mentions", icon: "at", keys: [["@"]], preview: "mentions" },
      { id: "prompts", icon: "prompt", tab: "chat", keys: [["/"]], preview: "prompts" },
      { id: "split", icon: "columns", ide: true, keys: [["Ctrl", "\\"]], preview: "split" },
      { id: "replace", icon: "replace", ide: true, keys: [["Ctrl", "Shift", "F"]], preview: "replace" },
      { id: "tasks", icon: "tasks", ide: true, keys: [["Ctrl", "Shift", "G"]], preview: "tasks" },
      { id: "limits", icon: "coin", tab: "usage", preview: "limits" },
      { id: "trend", icon: "chart", tab: "usage", preview: "trend" },
      { id: "colors", icon: "brush", tab: "customize", preview: "colors" },
      { id: "share", icon: "share", preview: "share" },
    ],
  },
  "0.5.0": {
    lts: true,
    items: [
      { id: "ide", icon: "code", ide: true, keys: [["editor"]], preview: "ide" },
      { id: "inline", icon: "wand", ide: true, keys: [["Ctrl", "K"]], preview: "inline" },
      { id: "review", icon: "diff", tab: "editor", preview: "review" },
      { id: "git", icon: "git", ide: true, keys: [["Ctrl", "Shift", "G"]], preview: "git" },
      { id: "run", icon: "terminal", ide: true, keys: [["Ctrl", "`"], ["Ctrl", "L"]], preview: "run" },
      { id: "remote", icon: "server", ide: true, preview: "remote" },
      { id: "palette", icon: "command", ide: true, keys: [["Ctrl", "Shift", "P"]], preview: "palette" },
      { id: "links", icon: "link", ide: true, preview: "links" },
      { id: "ideBg", icon: "image", tab: "editor", preview: "ideBg" },
      { id: "spending", icon: "coin", tab: "editor", preview: "spending" },
      { id: "profiles", icon: "layers", tab: "general", preview: "profiles" },
      { id: "lighter", icon: "gauge", tab: "performance", preview: "lighter" },
    ],
  },
  "0.4.0": {
    lts: true,
    items: [
      { id: "local", icon: "offline", tab: "local" },
      { id: "security", icon: "shield", tab: "privacy" },
      { id: "skills", icon: "puzzle", tab: "extensions" },
      { id: "export", icon: "export", tab: "usage" },
      { id: "customize", icon: "brush", tab: "customize" },
      { id: "languages", icon: "language", tab: "general" },
      { id: "lite", icon: "gauge", tab: "performance" },
    ],
  },
};

/**
 * The notes to show for a version: its own, or for a fix release (0.5.1) the notes of the
 * release it fixes (0.5.0). Null when there are none.
 */
export function notesVersion(version: string): string | null {
  if (version in RELEASE_NOTES) return version;
  const base = version.split(".").slice(0, 2).join(".") + ".0";
  return base in RELEASE_NOTES ? base : null;
}

/** i18n key prefix for a version: "0.4.0" → "whatsNew.v040". */
export function notesKey(version: string): string {
  return `whatsNew.v${version.replace(/\D/g, "")}`;
}

/** How long after an update "What's new" keeps opening by itself. */
export const NOTES_FOR_MS = 7 * 24 * 60 * 60 * 1000;

export interface NotesState {
  version: string;
  onboarded: boolean;
  /** The user's "Show what's new after updates" setting. */
  auto: boolean;
  /** Version the user said "Don't show this again" for (set at setup for fresh installs). */
  hidden: string;
  /** When this version was first launched (ms). */
  since: number;
  /** When it last opened by itself (ms, 0 = never). */
  lastShown: number;
  now: number;
}

function sameDay(a: number, b: number): boolean {
  const x = new Date(a);
  const y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

/**
 * Whether to open "What's new" now: once a day for 7 days after an update, unless the user
 * turned it off or said not to show this version again. Never right after a fresh install.
 */
export function shouldShowNotes(s: NotesState): boolean {
  return (
    s.onboarded &&
    s.auto &&
    s.hidden !== s.version &&
    s.hidden !== notesVersion(s.version) &&
    notesVersion(s.version) !== null &&
    s.now - s.since < NOTES_FOR_MS &&
    !(s.lastShown && sameDay(s.lastShown, s.now))
  );
}
