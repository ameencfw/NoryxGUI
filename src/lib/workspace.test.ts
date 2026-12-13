import { describe, expect, it } from "vitest";
import { fuzzyScore, isWithin, joinRel, parentOf, baseName, textAttachment } from "./workspace";
import { detectIndent } from "@/components/ide/CodeEditor";

describe("workspace paths", () => {
  it("splits and joins relative paths", () => {
    expect(parentOf("src/lib/a.ts")).toBe("src/lib");
    expect(parentOf("a.ts")).toBe("");
    expect(baseName("src/lib/a.ts")).toBe("a.ts");
    expect(joinRel("", "a.ts")).toBe("a.ts");
    expect(joinRel("src", "a.ts")).toBe("src/a.ts");
  });

  it("knows what is inside a folder", () => {
    expect(isWithin("src/a.ts", "src")).toBe(true);
    expect(isWithin("src", "src")).toBe(true);
    expect(isWithin("srcx/a.ts", "src")).toBe(false);
    expect(isWithin("anything", "")).toBe(true);
  });
});

describe("quick open", () => {
  it("needs every typed letter in order", () => {
    expect(fuzzyScore("src/components/Sidebar.tsx", "sbar")).toBeGreaterThan(0);
    expect(fuzzyScore("src/components/Sidebar.tsx", "zzz")).toBe(0);
  });

  it("prefers matches in the file name", () => {
    const files = ["src/app/settings/index.ts", "src/store/settings.ts"];
    const best = [...files].sort((a, b) => fuzzyScore(b, "settings.ts") - fuzzyScore(a, "settings.ts"))[0];
    expect(best).toBe("src/store/settings.ts");
  });
});

describe("editor", () => {
  it("keeps the file's own indent", () => {
    expect(detectIndent("a\n    b\n        c\n", 2)).toBe("    ");
    expect(detectIndent("a\n\tb\n\tc\n", 2)).toBe("\t");
    expect(detectIndent("no indent here", 4)).toBe("    ");
    expect(detectIndent("x\n  y\n", 4)).toBe("  ");
  });

  it("attaches text with non-English letters intact", () => {
    const a = textAttachment("a.txt", "مرحبا ✓");
    const bytes = Uint8Array.from(atob(a.dataUrl.split(",")[1]), (c) => c.charCodeAt(0));
    expect(new TextDecoder().decode(bytes)).toBe("مرحبا ✓");
    expect(a.size).toBe(bytes.length);
  });
});

describe("file icons", async () => {
  const { fileIconPath, folderIconPath } = await import("@/components/ide/FileIcon");
  it("uses the old editor's icon theme", () => {
    expect(fileIconPath("tsconfig.json")).toMatch(/^\/ide-icons\/files\/.+\.svg$/);
    expect(fileIconPath("tsconfig.json")).not.toBe(fileIconPath("data.json"));
    expect(fileIconPath("Main.TS")).toBe(fileIconPath("main.ts"));
    expect(fileIconPath("strange.zzz")).toBe("/ide-icons/files/file.svg");
    expect(folderIconPath("src")).not.toBe(folderIconPath("random-folder"));
  });
});
