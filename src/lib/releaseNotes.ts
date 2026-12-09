// Highlights shown in the "What's new" window after an update. Each item is a short,
// specific sentence about something the user can try, with a link to where it lives.
// The full list of changes stays in CHANGELOG.md.

import type { SettingsTab } from "@/store/ui";

export type NoteIcon = "offline" | "shield" | "puzzle" | "export" | "brush" | "language" | "gauge";

export interface ReleaseItem {
  /** Key under whatsNew.v<version>.<id> (title and body). */
  id: string;
  icon: NoteIcon;
  /** Settings tab the "Open" button goes to. */
  tab?: SettingsTab;
}

export interface Release {
  /** Long-term support release. */
  lts?: boolean;
  items: ReleaseItem[];
}

export const RELEASE_NOTES: Record<string, Release> = {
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

/** i18n key prefix for a version: "0.4.0" → "whatsNew.v040". */
export function notesKey(version: string): string {
  return `whatsNew.v${version.replace(/\D/g, "")}`;
}

/**
 * Whether to open "What's new" now: the user finished setup before, hasn't seen this
 * version's notes, and there are notes for it.
 */
export function shouldShowNotes(version: string, lastSeen: string, onboarded: boolean): boolean {
  return onboarded && lastSeen !== version && version in RELEASE_NOTES;
}
