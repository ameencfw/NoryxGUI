import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, sanitize, type Settings } from "@/store/settings";
import { PORTABLE_KEYS, backupFileName, changedKeys, exportText, parseImport, portablePatch } from "./settingsTransfer";

const mine: Settings = {
  ...DEFAULT_SETTINGS,
  theme: "dark",
  accent: "teal",
  editorFontSize: 16,
  opencodePath: "C:/tools/opencode.exe",
  bgImage: "background.png",
  projects: [{ path: "D:/code/app", name: "app", favorite: false, lastOpened: 1 }],
  profiles: [{ name: "Work", values: { theme: "light" }, saved: 1 }],
  activeProfile: "Work",
};

describe("settings backup", () => {
  it("leaves out what belongs to this computer", () => {
    const file = JSON.parse(exportText(mine, "0.5.0", new Date("2026-12-13T10:00:00Z")));
    expect(file).toMatchObject({ format: "noryx-settings", version: 1, app: "0.5.0" });
    expect(file.settings).toMatchObject({ theme: "dark", accent: "teal", editorFontSize: 16 });
    for (const k of ["opencodePath", "bgImage", "projects", "profiles", "activeProfile", "onboarded"]) {
      expect(file.settings).not.toHaveProperty(k);
    }
  });

  it("reads its own export back", () => {
    const res = parseImport(exportText(mine, "0.5.0"), DEFAULT_SETTINGS);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.count).toBe(PORTABLE_KEYS.length);
    expect(res.patch).toMatchObject({ theme: "dark", accent: "teal", editorFontSize: 16 });
    expect(res.patch).not.toHaveProperty("opencodePath");
  });

  it("refuses files that aren't backups", () => {
    expect(parseImport("not json", DEFAULT_SETTINGS).ok).toBe(false);
    expect(parseImport("[]", DEFAULT_SETTINGS).ok).toBe(false);
    expect(parseImport(JSON.stringify({ theme: "dark" }), DEFAULT_SETTINGS).ok).toBe(false);
    expect(parseImport(JSON.stringify({ format: "noryx-settings", settings: [] }), DEFAULT_SETTINGS).ok).toBe(false);
    expect(parseImport(JSON.stringify({ format: "noryx-settings", settings: { nothing: 1 } }), DEFAULT_SETTINGS).ok).toBe(false);
  });

  it("cleans bad values and never touches local-only settings", () => {
    const text = JSON.stringify({
      format: "noryx-settings",
      settings: {
        theme: "neon",
        editorFontSize: 500,
        accent: "blue",
        opencodePath: "C:/evil.exe",
        projects: [],
        shortcuts: { search: "Mod+P", bad: 5, "x y": "Mod+K" },
      },
    });
    const res = parseImport(text, mine);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.patch.theme).toBe("system");
    expect(res.patch.editorFontSize).toBe(28);
    expect(res.patch.accent).toBe("blue");
    expect(res.patch.shortcuts).toEqual({ search: "Mod+P" });
    expect(res.patch).not.toHaveProperty("opencodePath");
    expect(res.patch).not.toHaveProperty("projects");
  });
});

describe("profiles", () => {
  it("applies only what the profile has and lists what differs", () => {
    const patch = portablePatch(mine, { theme: "light", editorFontSize: 12 });
    expect(patch).toMatchObject({ theme: "light", editorFontSize: 12, accent: "teal" });
    expect(changedKeys(mine, { theme: "light", editorFontSize: 12 }).sort()).toEqual(["editorFontSize", "theme"]);
    expect(changedKeys(mine, { theme: "dark" })).toEqual([]);
  });

  it("are cleaned when loaded", () => {
    const s = sanitize({
      profiles: [
        { name: " Work ", values: {}, saved: 1 },
        { name: "work", values: {} },
        { name: "", values: {} },
        { name: "Bad", values: [] },
        "nope",
      ],
      activeProfile: "Gone",
    });
    expect(s.profiles.map((p) => p.name)).toEqual(["Work"]);
    expect(s.activeProfile).toBe("");
  });

  it("names backups by date", () => {
    expect(backupFileName(new Date(2026, 11, 3))).toBe("noryx-settings-2026-12-03.json");
  });
});
