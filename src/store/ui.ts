import { create } from "zustand";

export type SettingsTab =
  | "general"
  | "customize"
  | "opencode"
  | "providers"
  | "local"
  | "extensions"
  | "usage"
  | "chat"
  | "editor"
  | "discord"
  | "performance"
  | "privacy"
  | "shortcuts"
  | "about"
  | "account";

interface UiStore {
  settingsTab: SettingsTab | null;
  /** True while the Settings shortcut recorder is listening for keys. */
  recordingShortcut: boolean;
  searchOpen: boolean;
  /** Text to find in the conversation that opens next (search across conversations). */
  chatFind: string | null;
  sidebarOpen: boolean;
  sidebarView: "recent" | "favorites" | "archived";
  openSettings: (tab?: SettingsTab) => void;
  closeSettings: () => void;
  setSearch: (open: boolean) => void;
  toggleSidebar: () => void;
  setSidebarView: (v: UiStore["sidebarView"]) => void;
}

export const useUi = create<UiStore>((set) => ({
  settingsTab: null,
  searchOpen: false,
  chatFind: null,
  recordingShortcut: false,
  sidebarOpen: true,
  sidebarView: "recent",
  openSettings: (tab = "general") => set({ settingsTab: tab, searchOpen: false }),
  closeSettings: () => set({ settingsTab: null }),
  setSearch: (open) => set({ searchOpen: open }),
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  setSidebarView: (sidebarView) => set({ sidebarView }),
}));

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const modKey = isMac ? "⌘" : "Ctrl";
