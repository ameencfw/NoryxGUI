import { describe, expect, it, vi } from "vitest";
import { Text } from "@codemirror/state";

vi.mock("@tauri-apps/api/event", () => ({ emitTo: vi.fn(), listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const { draftKey, loadDraft, saveDraft } = await import("./drafts");
const { findRows } = await import("@/components/chat/ChatFind");
const { snippetAround } = await import("./chatSearch");
const { cleanPinnedFiles } = await import("./pinned");
const { goodSpot, cleanCompletion } = await import("@/components/ide/aiComplete");

describe("drafts", () => {
  it("keeps text per conversation and drops empty ones", () => {
    const k = draftKey("abc", "/p");
    expect(k).toBe("s:abc");
    expect(draftKey(null, "/p")).toBe("p:/p");
    expect(draftKey(null, null)).toBeNull();
    saveDraft(k, "half a thought");
    expect(loadDraft(k)).toBe("half a thought");
    saveDraft(k, "   ");
    expect(loadDraft(k)).toBe("");
  });

  it("forgets drafts older than 30 days", () => {
    const now = Date.now();
    saveDraft("s:old", "old", now - 40 * 86_400_000);
    saveDraft("s:new", "new", now);
    expect(loadDraft("s:old")).toBe("");
    expect(loadDraft("s:new")).toBe("new");
  });
});

describe("find in the conversation", () => {
  const rows = [
    { id: "1", type: "user", text: "Fix the Login page", time: { created: 1 } },
    { id: "2", type: "assistant", content: [{ type: "text", text: "The login form now works." }], time: { created: 2 } },
    { id: "3", type: "user", text: "thanks", time: { created: 3 } },
  ] as never[];

  it("matches user and AI text, ignoring case", () => {
    expect(findRows(rows, "login")).toEqual([0, 1]);
    expect(findRows(rows, "  ")).toEqual([]);
    expect(findRows(rows, "nothing")).toEqual([]);
  });

  it("cuts a snippet around the match", () => {
    const text = "a ".repeat(100) + "the needle is here " + "b ".repeat(100);
    const s = snippetAround(text, "NEEDLE", 40);
    expect(s).toContain("needle");
    expect(s.startsWith("…") && s.endsWith("…")).toBe(true);
    expect(snippetAround("abc", "x")).toBe("");
  });
});

describe("pinned context", () => {
  it("cleans the typed file list", () => {
    expect(cleanPinnedFiles(" README.md\n./docs\\guide.md\n\n../secret\nREADME.md\n/src/a.ts")).toEqual(["README.md", "docs/guide.md", "src/a.ts"]);
  });
});

describe("inline AI suggestions", () => {
  it("asks only at the end of a line's text", () => {
    const doc = Text.of(["const x = foo(", "  bar", ""]);
    expect(goodSpot(doc, doc.line(1).to)).toBe(true);
    expect(goodSpot(doc, 3)).toBe(false);
    expect(goodSpot(Text.of(["call(a)"]), 6)).toBe(true);
  });

  it("removes fences and a repeated start of the line", () => {
    expect(cleanCompletion("```ts\nreturn a + b;\n```", "  ")).toBe("return a + b;");
    expect(cleanCompletion("const total = a + b;", "const total")).toBe(" = a + b;");
    expect(cleanCompletion(Array.from({ length: 12 }, (_, i) => `l${i}`).join("\n"), "").split("\n")).toHaveLength(8);
  });
});
