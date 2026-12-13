import { describe, expect, it } from "vitest";
import { firstChangedLine, parseFileRef, toProjectPath } from "./fileRef";
import { renderMarkdown } from "./markdown";
import { usageLevel } from "@/components/ide/UsageStatus";

describe("file references in chat", () => {
  it("reads paths with lines and columns", () => {
    expect(parseFileRef("src/App.tsx")).toEqual({ path: "src/App.tsx", line: undefined, col: undefined });
    expect(parseFileRef("src/App.tsx:42")).toEqual({ path: "src/App.tsx", line: 42, col: undefined });
    expect(parseFileRef("src-tauri/src/lib.rs:10:5")).toEqual({ path: "src-tauri/src/lib.rs", line: 10, col: 5 });
    expect(parseFileRef("src/App.tsx#L7")).toEqual({ path: "src/App.tsx", line: 7, col: undefined });
    expect(parseFileRef("C:\\code\\app\\main.py:3")?.line).toBe(3);
    expect(parseFileRef("package.json")?.path).toBe("package.json");
    expect(parseFileRef(".env")?.path).toBe(".env");
    expect(parseFileRef("docker/Dockerfile")?.path).toBe("docker/Dockerfile");
  });

  it("leaves code that only looks like a file alone", () => {
    for (const s of ["console.log", "e.target", "process.env", "array.map", ".map", "https://x.dev/a.ts", "npm run dev", "a.b.c.d.ts", "Dockerfile", "v1.2.3"]) {
      expect(parseFileRef(s), s).toBeNull();
    }
  });

  it("keeps paths inside the project", () => {
    expect(toProjectPath("D:\\code\\app", "src/App.tsx")).toBe("src/App.tsx");
    expect(toProjectPath("D:\\code\\app", "./src/../src/App.tsx")).toBe("src/App.tsx");
    expect(toProjectPath("D:\\code\\app", "d:\\Code\\App\\src\\main.ts")).toBe("src/main.ts");
    expect(toProjectPath("/home/me/app", "/home/me/app/lib/x.rs")).toBe("lib/x.rs");
    expect(toProjectPath("D:\\code\\app", "../secret.txt")).toBeNull();
    expect(toProjectPath("D:\\code\\app", "D:\\code\\other\\x.ts")).toBeNull();
    expect(toProjectPath("D:\\code\\app", "D:\\code\\app-old\\x.ts")).toBeNull();
    expect(toProjectPath("", "C:\\x.ts")).toBeNull();
  });

  it("finds where a change starts", () => {
    expect(firstChangedLine("@@ -10,3 +12,4 @@\n-a\n+b")).toBe(12);
    expect(firstChangedLine("@@ -0,0 +1 @@\n+new")).toBe(1);
    expect(firstChangedLine("no hunk")).toBeUndefined();
  });

  it("turns references into links, and nothing else", () => {
    const html = renderMarkdown("See `src/App.tsx:42` and `console.log`.");
    expect(html).toContain('class="file-ref" data-file="src/App.tsx" data-line="42"');
    expect(html).toContain("<code>console.log</code>");
    // Odd text in backticks stays text: escaped, never a tag or an attribute.
    const odd = renderMarkdown('`src/<b onclick="x">.ts`');
    expect(odd).not.toContain("<b");
    expect(odd).not.toContain("data-file");
  });
});

describe("spending in the IDE status bar", () => {
  it("warns near the daily limit and past it", () => {
    expect(usageLevel(1, 0)).toBe("ok");
    expect(usageLevel(3, 5)).toBe("ok");
    expect(usageLevel(4, 5)).toBe("near");
    expect(usageLevel(5, 5)).toBe("over");
  });
});
