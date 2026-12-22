// Zoom like VS Code: Ctrl+= (or Ctrl++) zooms in, Ctrl+- zooms out, Ctrl+0 resets.
// Each step is 20% of the previous size, as in VS Code. Every window (the app and the code
// editor) keeps its own zoom, remembered for next time.

import { getCurrentWebview } from "@tauri-apps/api/webview";
import { isNative } from "./native";

const MIN = -5;
const MAX = 8;

/** The size for a zoom level (0 is 100%). */
export const zoomFactor = (level: number) => Math.round(Math.pow(1.2, level) * 1000) / 1000;

/** Which zoom a key press asks for, or null for other keys. */
export function zoomKey(e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey">): "in" | "out" | "reset" | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  if (e.key === "=" || e.key === "+" || e.code === "NumpadAdd") return "in";
  if (e.key === "-" || e.key === "_" || e.code === "NumpadSubtract") return "out";
  if (e.key === "0" || e.code === "Numpad0") return "reset";
  return null;
}

export function startZoom(windowLabel: string, onChange?: (percent: number) => void) {
  if (!isNative) return;
  const key = `noryx.zoom.${windowLabel}`;
  let level = 0;
  try {
    level = Math.min(MAX, Math.max(MIN, Math.round(Number(localStorage.getItem(key)) || 0)));
  } catch {
    /* storage blocked: start at 100% */
  }
  const apply = (notify: boolean) => {
    void getCurrentWebview()
      .setZoom(zoomFactor(level))
      .catch(() => {});
    try {
      localStorage.setItem(key, String(level));
    } catch {
      /* not remembered */
    }
    if (notify) onChange?.(Math.round(zoomFactor(level) * 100));
  };
  if (level !== 0) apply(false);

  // Capture phase, so the code editor and text boxes don't get the keys first.
  window.addEventListener(
    "keydown",
    (e) => {
      const what = zoomKey(e);
      if (!what) return;
      e.preventDefault();
      e.stopPropagation();
      const next = what === "reset" ? 0 : Math.min(MAX, Math.max(MIN, level + (what === "in" ? 1 : -1)));
      if (next === level && what !== "reset") return;
      level = next;
      apply(true);
    },
    true,
  );
}
