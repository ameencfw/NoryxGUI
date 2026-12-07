import { create } from "zustand";

export type SettingsTab =
  | "general"
  | "opencode"
  | "providers"
  | "extensions"
  | "chat"
  | "discord"
  | "performance"
  | "shortcuts"
  | "about";

interface UiStore {
  settingsTab: SettingsTab | null;
  searchOpen: boolean;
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
