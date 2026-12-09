// Lite mode: lighter rendering for slow computers (no blur or animations, slower
// re-rendering while a reply streams in). "auto" turns it on for low-end hardware.

import { useEffect } from "react";
import { useSettings } from "@/store/settings";

/** Few CPU cores or little memory. `navigator.deviceMemory` is rounded and capped at 8 by browsers. */
export function isLowEndDevice(nav: { hardwareConcurrency?: number; deviceMemory?: number } = navigator as never): boolean {
  const cores = nav.hardwareConcurrency || 8;
  const memory = nav.deviceMemory ?? 8;
  return cores <= 2 || memory <= 4;
}

export function liteActive(mode: "auto" | "on" | "off", lowEnd = isLowEndDevice()): boolean {
  return mode === "on" || (mode === "auto" && lowEnd);
}

export function useLite(): boolean {
  return useSettings((s) => liteActive(s.liteMode));
}

/** Puts the `lite` class on <html> so CSS can drop expensive effects. */
export function useLiteClass() {
  const lite = useLite();
  useEffect(() => {
    document.documentElement.classList.toggle("lite", lite);
  }, [lite]);
}
