import { describe, expect, it } from "vitest";
import { parseWindows, tightestWindow } from "@/store/claude";
import { assetFile, cssFamily } from "@/components/AppBackground";
import { sanitize } from "@/store/settings";
import { SHORTCUT_ACTIONS, validateCombo } from "@/lib/shortcuts";

describe("Claude limits", () => {
  const usage = {
    five_hour: { utilization: 38, resets_at: "2026-12-08T18:00:00Z" },
    seven_day: { utilization: 71.5, resets_at: null },
    seven_day_opus: null,
    extra_usage: { is_enabled: false },
  };

  it("keeps known windows with a number and skips empty ones", () => {
    const w = parseWindows(usage);
    expect(w.map((x) => x.id)).toEqual(["five_hour", "seven_day"]);
    expect(w[0].resetsAt).toBe(Date.parse("2026-12-08T18:00:00Z"));
    expect(w[1].resetsAt).toBeNull();
  });

  it("clamps out-of-range values", () => {
    expect(parseWindows({ five_hour: { utilization: 140 } })[0].used).toBe(100);
    expect(parseWindows({ five_hour: { utilization: -5 } })[0].used).toBe(0);
  });

  it("picks the window closest to its limit", () => {
    expect(tightestWindow(parseWindows(usage))?.id).toBe("seven_day");
    expect(tightestWindow([])).toBeNull();
  });
});

describe("customization", () => {
  it("strips the import stamp from asset settings", () => {
    expect(assetFile("background.png#1733650000000")).toBe("background.png");
    expect(assetFile("font-ui.ttf")).toBe("font-ui.ttf");
  });

  it("quotes font names without letting them break the CSS value", () => {
    expect(cssFamily("Segoe UI")).toBe('"Segoe UI"');
    expect(cssFamily('Bad"; color: red; {')).toBe('"Bad color: red"');
  });

  it("repairs out-of-range appearance settings", () => {
    const s = sanitize({ bgFit: "stretch", bgBlur: 99, overlayOpacity: -3, overlayColor: "red" });
    expect(s.bgFit).toBe("cover");
    expect(s.bgBlur).toBe(30);
    expect(s.overlayOpacity).toBe(0);
    expect(s.overlayColor).toBe("");
    expect(sanitize({ overlayColor: "#1a2B3c" }).overlayColor).toBe("#1a2B3c");
  });

  it("has a valid default shortcut for switching variants", () => {
    const variant = SHORTCUT_ACTIONS.find((a) => a.id === "variant");
    expect(variant).toBeDefined();
    expect(validateCombo(variant!.default)).toBeNull();
    const defaults = SHORTCUT_ACTIONS.map((a) => a.default);
    expect(new Set(defaults).size).toBe(defaults.length);
  });
});
