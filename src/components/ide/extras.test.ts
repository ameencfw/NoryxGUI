import { describe, expect, it } from "vitest";
import { scopeLines } from "./extras";
import { fromUri, languageOf, resetLsp, runnableInstall } from "./lsp";
import { npmScripts, packageManager } from "./RunScripts";

describe("sticky scroll", () => {
  const code = ["class A {", "  run() {", "    if (x) {", "      go();", "", "      stop();", "    }", "  }", "}"];
  const line = (n: number) => code[n - 1];

  it("finds the lines that open the blocks around a line", () => {
    expect(scopeLines(line, 4, 4)).toEqual([1, 2, 3]);
    // A blank line counts as part of the block below it.
    expect(scopeLines(line, 5, 4)).toEqual([1, 2, 3]);
    expect(scopeLines(line, 2, 4)).toEqual([1]);
    expect(scopeLines(line, 1, 4)).toEqual([]);
  });
});

describe("language server paths", () => {
  it("maps file URIs back to project paths", () => {
    resetLsp("D:/Work/My App");
    expect(fromUri("file:///D:/Work/My%20App/src/a.ts")).toBe("src/a.ts");
    expect(fromUri("file:///d%3A/Work/My%20App/b.ts")).toBe("b.ts");
    expect(fromUri("file:///D:/Other/c.ts")).toBeNull();
    expect(fromUri("https://example.com/a.ts")).toBeNull();
  });

  it("picks a server by file type", () => {
    expect(languageOf("src/App.tsx")).toEqual(["typescript", "typescriptreact"]);
    expect(languageOf("main.rs")?.[0]).toBe("rust");
    expect(languageOf("notes.txt")).toBeNull();
  });
});

describe("run scripts", () => {
  it("picks the package manager from the lock file", () => {
    expect(packageManager(["package.json", "pnpm-lock.yaml"])).toBe("pnpm");
    expect(packageManager(["yarn.lock"])).toBe("yarn");
    expect(packageManager(["bun.lock"])).toBe("bun");
    expect(packageManager(["package.json"])).toBe("npm");
  });

  it("reads scripts from package.json", () => {
    const list = npmScripts('{"scripts":{"dev":"vite","build":"tsc && vite build","bad":3}}', "pnpm");
    expect(list.map((s) => s.command)).toEqual(["pnpm run dev", "pnpm run build"]);
    expect(npmScripts("not json", "npm")).toEqual([]);
  });
});

describe("edit with AI", () => {
  it("takes the code out of the AI's answer", async () => {
    const { cleanAnswer } = await import("./aiEdit");
    expect(cleanAnswer("```ts\nconst a = 1;\n```")).toBe("const a = 1;");
    expect(cleanAnswer("Here you go:\n```\nx();\n```\nDone.")).toBe("x();");
    expect(cleanAnswer("  return 2;\n")).toBe("  return 2;");
    expect(cleanAnswer("<<<SELECTION>>>y()<<<END>>>")).toBe("y()");
  });

  it("marks the selection or the cursor in the question", async () => {
    const { buildPrompt } = await import("./aiEdit");
    const text = "a\nb\nc\n";
    expect(buildPrompt("x.ts", text, 2, 4, "rename")).toContain("a\n<<<SELECTION>>>b\n<<<END>>>c");
    expect(buildPrompt("x.ts", text, 2, 2, "add")).toContain("a\n<<<CURSOR>>>b");
  });

  it("only runs install commands that are package manager commands", () => {
    expect(runnableInstall("npm i -g pyright")).toBe(true);
    expect(runnableInstall("rustup component add rust-analyzer")).toBe(true);
    expect(runnableInstall("Install clangd from LLVM")).toBe(false);
    expect(runnableInstall(undefined)).toBe(false);
  });
});
