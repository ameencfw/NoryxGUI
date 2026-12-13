import { describe, expect, it } from "vitest";
import { countChanges, diffFromInput, filesFromMetadata, parsePatch } from "./DiffBlock";

describe("diffs", () => {
  it("numbers old and new lines in a unified diff", () => {
    const lines = parsePatch("@@ -3,3 +3,3 @@\n a\n-b\n+B\n c\n");
    expect(lines.map((l) => [l.kind, l.oldNo, l.newNo, l.text])).toEqual([
      ["hunk", undefined, undefined, "@@ -3,3 +3,3 @@"],
      ["ctx", 3, 3, "a"],
      ["del", 4, undefined, "b"],
      ["add", undefined, 4, "B"],
      ["ctx", 5, 5, "c"],
    ]);
  });

  it("reads files from tool and permission metadata", () => {
    const files = filesFromMetadata({ files: [{ file: "src/a.ts", status: "modified", patch: "@@ -1 +1 @@\n-x\n+y", additions: 1, deletions: 1 }, { nope: 1 }] });
    expect(files).toHaveLength(1);
    expect(countChanges(files[0])).toEqual({ add: 1, del: 1 });
    expect(filesFromMetadata(undefined)).toEqual([]);
  });

  it("builds a diff from an edit tool's input", () => {
    const d = diffFromInput({ filePath: "a.ts", oldString: "one\ntwo", newString: "one\n2\nthree" });
    expect(countChanges(d!)).toEqual({ add: 3, del: 2 });
    const w = diffFromInput({ filePath: "b.ts", content: "x\ny\n" });
    expect(countChanges(w!)).toEqual({ add: 2, del: 0 });
    expect(diffFromInput({ command: "ls" })).toBeNull();
  });
});
