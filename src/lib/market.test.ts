import { describe, expect, it } from "vitest";
import { looksLikeSource } from "@/components/settings/SkillsPanel";
import { looksLikePackage, packageBase } from "@/components/settings/PluginsPanel";
import { GENERAL_SKILLS, STACKS, pickProjectSkills, rankStacks } from "@/lib/suggestions";

describe("skill sources", () => {
  it("treats links and owner/repo as something to look up", () => {
    for (const s of [
      "vercel-labs/agent-skills",
      "anthropics/skills/pdf",
      "https://github.com/anthropics/skills",
      "github.com/a/b/tree/main/x",
      "https://skills.sh/a/b/c",
    ]) {
      expect(looksLikeSource(s), s).toBe(true);
    }
  });

  it("treats plain words as a search", () => {
    for (const s of ["react", "pdf tools", "next.js", ""]) expect(looksLikeSource(s), s).toBe(false);
  });
});

describe("suggestions", () => {
  const hit = (id: string, installs: number, installable = true) => ({
    id,
    name: id.split("/").pop()!,
    source: id.split("/").slice(0, 2).join("/"),
    installs,
    installable,
  });

  it("orders stacks from most to least specific and drops unknown tags", () => {
    expect(rankStacks(["node", "typescript", "react", "nextjs", "rust"])).toEqual(["nextjs", "react", "typescript", "rust"]);
  });

  it("picks popular, installable skills that aren't installed or already suggested", () => {
    const picks = pickProjectSkills(
      [
        {
          tag: "react",
          hits: [
            hit("a/b/low", 10),
            hit("a/b/top", 9000),
            hit("x/y/web-only", 9999, false),
            hit("a/b/mine", 8000),
            hit(GENERAL_SKILLS[0].id, 99999),
            hit("a/b/second", 700),
            hit("a/b/third", 600),
          ],
        },
        { tag: "rust", hits: [hit("a/b/top", 9000), hit("r/s/rusty", 5000)] },
      ],
      (name) => name === "mine",
    );
    expect(picks.map((p) => `${p.tag}:${p.name}`)).toEqual(["react:top", "react:second", "rust:rusty"]);
  });

  it("only suggests real stacks it knows how to search", () => {
    for (const s of GENERAL_SKILLS) expect(s.id.split("/")).toHaveLength(3);
    expect(Object.values(STACKS).every((s) => s.query && s.label)).toBe(true);
  });
});

describe("plugin packages", () => {
  it("strips the version from a specifier", () => {
    expect(packageBase("opencode-wakatime@1.2.0")).toBe("opencode-wakatime");
    expect(packageBase("@scope/pkg@latest")).toBe("@scope/pkg");
    expect(packageBase("@scope/pkg")).toBe("@scope/pkg");
  });

  it("recognises package names and Git links", () => {
    for (const s of ["opencode-wakatime", "@scope/pkg@^1.0.0", "github:user/repo", "https://github.com/user/repo"]) {
      expect(looksLikePackage(s), s).toBe(true);
    }
    for (const s of ["two words", "--global", "a;b", ""]) expect(looksLikePackage(s), s).toBe(false);
  });
});
