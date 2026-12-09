import { describe, expect, it } from "vitest";
import { RELEASE_NOTES, notesKey, shouldShowNotes } from "./releaseNotes";
import en from "../../locales/en/translation.json";
import pkg from "../../package.json";

type Dict = { [k: string]: string | Dict };
const lookup = (key: string) => key.split(".").reduce<string | Dict | undefined>((n, p) => (typeof n === "object" ? n[p] : undefined), en as Dict);

describe("what's new", () => {
  it("has notes, with text, for the version being released", () => {
    const release = RELEASE_NOTES[pkg.version];
    expect(release, `RELEASE_NOTES is missing ${pkg.version}`).toBeDefined();
    for (const item of release.items) {
      expect(typeof lookup(`${notesKey(pkg.version)}.${item.id}.title`)).toBe("string");
      expect(typeof lookup(`${notesKey(pkg.version)}.${item.id}.body`)).toBe("string");
    }
  });

  it("shows once after an update, never on a fresh install", () => {
    expect(shouldShowNotes("0.4.0", "0.3.0", true)).toBe(true);
    expect(shouldShowNotes("0.4.0", "", true)).toBe(true);
    expect(shouldShowNotes("0.4.0", "0.4.0", true)).toBe(false);
    expect(shouldShowNotes("0.4.0", "", false)).toBe(false);
    expect(shouldShowNotes("9.9.9", "0.4.0", true)).toBe(false);
    expect(notesKey("0.4.0")).toBe("whatsNew.v040");
  });
});
