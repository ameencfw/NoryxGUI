import { describe, expect, it } from "vitest";
import { conversationHtml, conversationMarkdown, exportFileName, type ExportInput } from "./exportChat";
import { budgetLevel, startOfDay } from "@/store/budget";
import { cleanBudget } from "@/store/settings";
import type { Message } from "./opencode/types";

const messages: Message[] = [
  { id: "1", type: "user", text: "Fix the <bug> please", time: { created: 1 }, files: [{ data: "", mime: "image/png", name: "shot.png", source: { type: "inline" } }] },
  {
    id: "2",
    type: "assistant",
    agent: "build",
    model: { id: "claude-opus", providerID: "anthropic" },
    time: { created: 2 },
    content: [
      { type: "reasoning", text: "secret thoughts" },
      {
        type: "tool",
        id: "t",
        name: "bash",
        time: { created: 2 },
        state: { status: "completed", input: { command: "ls" }, content: [{ type: "text", text: "a.txt\n```\nb" }] },
      },
      { type: "text", text: "Done. Here is `code`." },
    ],
  },
  { id: "3", type: "idle", outcome: "interrupted", time: { created: 3 } },
];

const input = (reasoning = false, tools = false): ExportInput => ({
  session: { title: "My chat", cost: 0.5, tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: 0, updated: 0 } },
  messages,
  options: { reasoning, tools },
  date: (ts) => `D${ts}`,
  cost: (c) => `$${c}`,
  appName: "NoryxGUI",
  labels: {
    you: "You",
    assistant: "Assistant",
    thinking: "Thinking",
    tool: "Tool",
    input: "Input",
    output: "Output",
    error: "Error",
    attachments: "Attachments",
    exported: "Exported from",
    modelSwitched: (n) => `Switched to ${n}`,
    compacted: "Summarized",
    stopped: "Stopped",
  },
});

describe("conversation export", () => {
  it("writes Markdown with speakers, attachments and notes", () => {
    const md = conversationMarkdown(input());
    expect(md).toContain("# My chat");
    expect(md).toContain("### You · D1");
    expect(md).toContain("Fix the <bug> please");
    expect(md).toContain("Attachments: shot.png");
    expect(md).toContain("### Assistant · claude-opus");
    expect(md).toContain("Done. Here is `code`.");
    expect(md).toContain("_Stopped_");
    expect(md).toContain("$0.5");
  });

  it("leaves out thinking and tools unless asked", () => {
    const plain = conversationMarkdown(input());
    expect(plain).not.toContain("secret thoughts");
    expect(plain).not.toContain("a.txt");
    const full = conversationMarkdown(input(true, true));
    expect(full).toContain("secret thoughts");
    expect(full).toContain("Tool: bash");
    // Tool output containing ``` is wrapped in a longer fence so it can't break out.
    expect(full).toContain("````\na.txt\n```\nb\n````");
  });

  it("writes a self-contained, escaped HTML page", () => {
    const html = conversationHtml(input(), "ar", "rtl");
    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).toContain("Fix the &lt;bug&gt; please");
    expect(html).not.toContain("<script");
    expect(html).toContain("default-src 'none'");
    expect(html).not.toContain("data-copy-code");
  });

  it("makes safe file names", () => {
    expect(exportFileName('Fix: "bug" in a/b?', "md")).toBe("Fix bug in ab.md");
    expect(exportFileName("", "html")).toBe("conversation.html");
    expect(exportFileName("  dots... ", "md")).toBe("dots.md");
  });
});

describe("spending alerts", () => {
  it("warns at 80% and again when over the limit", () => {
    expect(budgetLevel(5, 10)).toBeNull();
    expect(budgetLevel(8, 10)).toBe("near");
    expect(budgetLevel(10, 10)).toBe("over");
    expect(budgetLevel(50, 0)).toBeNull();
    expect(budgetLevel(0, 10)).toBeNull();
  });

  it("cleans limits typed by the user", () => {
    expect(cleanBudget(2.345)).toBe(2.35);
    expect(cleanBudget(-3)).toBe(0);
    expect(cleanBudget(Number.NaN)).toBe(0);
    expect(cleanBudget(1e9)).toBe(100_000);
  });

  it("counts the day from local midnight", () => {
    const d = new Date(2026, 11, 9, 15, 30);
    expect(startOfDay(d)).toBe(new Date(2026, 11, 9).getTime());
  });
});
