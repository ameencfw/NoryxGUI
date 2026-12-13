// File and folder icons from the BeSimple CodeEditor icon theme. Matching works like a
// VS Code icon theme: exact file name first, then the longest extension ("test.ts" before
// "ts"), then the default icon. Light themes use the theme's light overrides.

import { useSyncExternalStore } from "react";
import {
  FILE,
  FILE_EXTENSIONS,
  FILE_NAMES,
  FOLDER,
  FOLDER_NAMES,
  ICON_DEFS,
  LIGHT_FILE_EXTENSIONS,
  LIGHT_FOLDER_NAMES,
} from "./iconTheme";

const BASE = "/ide-icons/";

function subscribeDark(cb: () => void) {
  const obs = new MutationObserver(cb);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => obs.disconnect();
}
const isDark = () => document.documentElement.classList.contains("dark");
const useDark = () => useSyncExternalStore(subscribeDark, isDark, () => true);

export function fileIconPath(name: string, light = false): string {
  const lower = name.toLowerCase();
  const byName = FILE_NAMES[lower];
  if (byName && ICON_DEFS[byName]) return BASE + ICON_DEFS[byName];
  // "a.test.ts" tries "test.ts", then "ts".
  const parts = lower.split(".");
  for (let i = 1; i < parts.length; i++) {
    const ext = parts.slice(i).join(".");
    const id = (light && LIGHT_FILE_EXTENSIONS[ext]) || FILE_EXTENSIONS[ext];
    if (id && ICON_DEFS[id]) return BASE + ICON_DEFS[id];
  }
  return BASE + ICON_DEFS[FILE];
}

export function folderIconPath(name: string, light = false): string {
  const lower = name.toLowerCase();
  const id = (light && LIGHT_FOLDER_NAMES[lower]) || FOLDER_NAMES[lower] || FOLDER;
  return BASE + (ICON_DEFS[id] ?? ICON_DEFS[FOLDER]);
}

export function FileIcon({ name, className = "size-4" }: { name: string; className?: string }) {
  const dark = useDark();
  return <img src={fileIconPath(name, !dark)} alt="" draggable={false} className={`${className} shrink-0`} aria-hidden />;
}

export function FolderIcon({ name, className = "size-4" }: { name: string; className?: string }) {
  const dark = useDark();
  return <img src={folderIconPath(name, !dark)} alt="" draggable={false} className={`${className} shrink-0`} aria-hidden />;
}
