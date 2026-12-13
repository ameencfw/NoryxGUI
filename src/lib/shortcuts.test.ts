import { describe, expect, it } from "vitest";
import { comboFromEvent, comboLabels, conflictFor, shortcutFor, validateCombo } from "./shortcuts";

const ev = (key: string, m: Partial<Record<"ctrlKey" | "metaKey" | "shiftKey" | "altKey", boolean>> = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...m,
});

describe("shortcuts", () => {
  it("reads combos the same way on Windows and macOS", () => {
    expect(comboFromEvent(ev("k", { ctrlKey: true }), false)).toBe("Mod+K");
    expect(comboFromEvent(ev("k", { metaKey: true }), true)).toBe("Mod+K");
    expect(comboFromEvent(ev("U", { ctrlKey: true, shiftKey: true }), false)).toBe("Mod+Shift+U");
    expect(comboFromEvent(ev("Control", { ctrlKey: true }), false)).toBeNull();
  });

  it("rejects combos that would break typing or copy/paste", () => {
    expect(validateCombo("K")).toBe("needs-modifier");
    expect(validateCombo("Shift+K")).toBe("needs-modifier");
    expect(validateCombo("Mod+C")).toBe("reserved");
    expect(validateCombo("Mod+J")).toBeNull();
    // The code editor uses these.
    expect(validateCombo("Mod+P")).toBe("reserved");
    expect(validateCombo("Mod+S")).toBe("reserved");
    expect(validateCombo("F2")).toBeNull();
  });

  it("uses the custom combo and finds conflicts", () => {
    expect(shortcutFor("search", {})).toBe("Mod+K");
    expect(shortcutFor("search", { search: "Mod+P" })).toBe("Mod+P");
    expect(conflictFor("search", "Mod+N", {})).toBe("newChat");
    expect(conflictFor("search", "Mod+N", { newChat: "Mod+J" })).toBeNull();
  });

  it("shows OS-specific key labels", () => {
    expect(comboLabels("Mod+Shift+K", false)).toEqual(["Ctrl", "Shift", "K"]);
    expect(comboLabels("Mod+Shift+K", true)).toEqual(["⌘", "⇧", "K"]);
  });
});
