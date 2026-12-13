import { describe, expect, it } from "vitest";
import { RELEASE_NOTES, notesKey, notesVersion, shouldShowNotes } from "./releaseNotes";
import en from "../../locales/en/translation.json";
import pkg from "../../package.json";

type Dict = { [k: string]: string | Dict };
const lookup = (key: string) => key.split(".").reduce<string | Dict | undefined>((n, p) => (typeof n === "object" ? n[p] : undefined), en as Dict);

describe("what's new", () => {
  it("has notes, with text, for the version being released", () => {
    const v = notesVersion(pkg.version);
    expect(v, `RELEASE_NOTES has nothing for ${pkg.version}`).not.toBeNull();
    for (const item of RELEASE_NOTES[v!].items) {
      expect(typeof lookup(`${notesKey(v!)}.${item.id}.title`)).toBe("string");
      expect(typeof lookup(`${notesKey(v!)}.${item.id}.body`)).toBe("string");
    }
  });

  it("opens once a day for 7 days after an update", () => {
    const day = 24 * 60 * 60 * 1000;
    const since = new Date(2026, 11, 13, 9).getTime();
    const base = { version: "0.4.0", onboarded: true, auto: true, hidden: "", since, lastShown: 0, now: since };
    expect(shouldShowNotes(base)).toBe(true);
    // Already shown today, then again the next day.
    expect(shouldShowNotes({ ...base, lastShown: since, now: since + 3 * 60 * 60 * 1000 })).toBe(false);
    expect(shouldShowNotes({ ...base, lastShown: since, now: since + day })).toBe(true);
    // Not after 7 days.
    expect(shouldShowNotes({ ...base, now: since + 7 * day })).toBe(false);
    // "Don't show this again", the setting, a fresh install, versions without notes.
    expect(shouldShowNotes({ ...base, hidden: "0.4.0" })).toBe(false);
    expect(shouldShowNotes({ ...base, hidden: "0.3.0" })).toBe(true);
    expect(shouldShowNotes({ ...base, auto: false })).toBe(false);
    expect(shouldShowNotes({ ...base, onboarded: false })).toBe(false);
    expect(shouldShowNotes({ ...base, version: "9.9.9" })).toBe(false);
    expect(notesKey("0.4.0")).toBe("whatsNew.v040");
    // A fix release shows the notes of the release it fixes, and "Don't show" for those counts.
    expect(notesVersion("0.4.3")).toBe("0.4.0");
    expect(notesVersion("9.9.9")).toBeNull();
    expect(shouldShowNotes({ ...base, version: "0.4.2" })).toBe(true);
    expect(shouldShowNotes({ ...base, version: "0.4.2", hidden: "0.4.0" })).toBe(false);
  });
});
