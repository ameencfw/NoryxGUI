import { describe, expect, it } from "vitest";
import { GENERAL_IDEAS, STACK_IDEAS, TITLES, pickIdeas, pickTitle, timeOfDay } from "./welcome";
import en from "../../locales/en/translation.json";

/** Deterministic stand-in for Math.random. */
function seeded(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

describe("welcome screen", () => {
  it("has text for every headline and idea", () => {
    const w = en.welcome as unknown as { titles: Record<string, string>; ideas: Record<string, string> };
    for (const t of TITLES) expect(w.titles[t.key], t.key).toBeTruthy();
    const ideas = [...GENERAL_IDEAS, ...Object.values(STACK_IDEAS).flat()];
    for (const [k] of ideas) expect(w.ideas[k], k).toBeTruthy();
  });

  it("only greets at the right time and names a project when there is one", () => {
    expect(timeOfDay(8)).toBe("morning");
    expect(timeOfDay(21)).toBe("evening");
    expect(timeOfDay(14)).toBe("day");
    const r = seeded(7);
    for (let i = 0; i < 200; i++) {
      const key = pickTitle(false, 14, r);
      expect(["next", "improve", "morning", "evening"]).not.toContain(key);
    }
  });

  it("picks four different ideas, at most two for the project stack", () => {
    const stackKeys = new Set(STACK_IDEAS.rust.map(([k]) => k));
    const r = seeded(42);
    for (let i = 0; i < 100; i++) {
      const ideas = pickIdeas(["rust"], 4, r);
      expect(ideas).toHaveLength(4);
      expect(new Set(ideas.map(([k]) => k)).size).toBe(4);
      expect(ideas.filter(([k]) => stackKeys.has(k)).length).toBeLessThanOrEqual(2);
    }
  });

  it("changes between picks", () => {
    const r = seeded(3);
    const seen = new Set(Array.from({ length: 20 }, () => pickIdeas([], 4, r).map(([k]) => k).join()));
    expect(seen.size).toBeGreaterThan(10);
  });
});
