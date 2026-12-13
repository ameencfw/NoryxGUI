// Customisable keyboard shortcuts. A combo is stored as text like "Mod+Shift+K", where
// "Mod" means Ctrl on Windows/Linux and Cmd on macOS, so a saved setting works on both.

export type ShortcutAction = "newChat" | "search" | "settings" | "sidebar" | "usage" | "send" | "variant" | "editor";

export const SHORTCUT_ACTIONS: { id: ShortcutAction; labelKey: string; default: string }[] = [
  { id: "newChat", labelKey: "shortcuts.new", default: "Mod+N" },
  { id: "search", labelKey: "shortcuts.search", default: "Mod+K" },
  { id: "send", labelKey: "shortcuts.send", default: "Mod+Enter" },
  { id: "settings", labelKey: "shortcuts.settings", default: "Mod+," },
  { id: "sidebar", labelKey: "shortcuts.sidebar", default: "Mod+B" },
  { id: "usage", labelKey: "shortcuts.usage", default: "Mod+Shift+U" },
  { id: "variant", labelKey: "shortcuts.variant", default: "Mod+Shift+E" },
  { id: "editor", labelKey: "shortcuts.editor", default: "Mod+E" },
];

export const isMacPlatform = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

const MODIFIER_KEYS = new Set(["Control", "Meta", "Shift", "Alt", "AltGraph", "CapsLock", "OS"]);

// Combos the app shouldn't take over: text editing and things the OS/WebView relies on.
const RESERVED = new Set(["Mod+C", "Mod+V", "Mod+X", "Mod+A", "Mod+Z", "Mod+Y", "Mod+Shift+Z", "Alt+F4", "Mod+W", "Mod+Q", "Mod+S", "Mod+P", "Mod+L", "Mod+F"]);

function normalizeKey(key: string): string {
  if (key === " ") return "Space";
  if (key === "Esc") return "Escape";
  return key.length === 1 ? key.toUpperCase() : key;
}

/** Builds a combo string from a key event, or null for a lone modifier key. */
export function comboFromEvent(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">, mac = isMacPlatform) {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const parts: string[] = [];
  if (mac ? e.metaKey : e.ctrlKey) parts.push("Mod");
  if (mac && e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  parts.push(normalizeKey(e.key));
  return parts.join("+");
}

export function matchesCombo(e: KeyboardEvent, combo: string | undefined, mac = isMacPlatform) {
  if (!combo) return false;
  return comboFromEvent(e, mac) === combo;
}

export type ComboProblem = "needs-modifier" | "reserved";

/** Explains why a combo can't be used, or returns null if it's fine. */
export function validateCombo(combo: string): ComboProblem | null {
  const parts = combo.split("+");
  const key = parts[parts.length - 1];
  const hasModifier = parts.length > 1 && parts.slice(0, -1).some((p) => p === "Mod" || p === "Alt" || p === "Ctrl");
  const isFunctionKey = /^F([1-9]|1[0-2])$/.test(key);
  if (!hasModifier && !isFunctionKey) return "needs-modifier";
  if (RESERVED.has(combo)) return "reserved";
  return null;
}

const MAC_LABELS: Record<string, string> = { Mod: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Enter: "↩", Escape: "Esc" };
const PC_LABELS: Record<string, string> = { Mod: "Ctrl", Escape: "Esc" };

/** Splits a combo into the labels to show on keycaps for this OS. */
export function comboLabels(combo: string, mac = isMacPlatform): string[] {
  const labels = mac ? MAC_LABELS : PC_LABELS;
  return combo.split("+").map((p) => labels[p] ?? (p.startsWith("Arrow") ? p.replace("Arrow", "") : p));
}

/** The combo in effect for an action: the user's choice, or the default. */
export function shortcutFor(action: ShortcutAction, overrides: Record<string, string>): string {
  return overrides[action] ?? SHORTCUT_ACTIONS.find((a) => a.id === action)!.default;
}

/** Returns the other action already using this combo, if any. */
export function conflictFor(action: ShortcutAction, combo: string, overrides: Record<string, string>): ShortcutAction | null {
  for (const a of SHORTCUT_ACTIONS) {
    if (a.id !== action && shortcutFor(a.id, overrides) === combo) return a.id;
  }
  return null;
}
