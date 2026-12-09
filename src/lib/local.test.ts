import { describe, expect, it } from "vitest";
import { LIGHT_AGENT, SUGGESTED_MODELS, agentFor, estimatePromptTokens, formatGB, formatTokens, isLocalProvider, pickLocalModel, recommendedContext } from "./local";
import type { ModelInfo } from "./opencode/types";

const model = (providerID: string, id: string, tools: boolean, enabled = true): ModelInfo => ({
  id,
  modelID: id,
  providerID,
  name: id,
  status: "active",
  enabled,
  capabilities: { tools, input: ["text"], output: ["text"] },
  variants: [],
  limit: { context: 8192, output: 4096 },
  cost: [],
});

describe("local models", () => {
  it("knows which providers run on this computer", () => {
    expect(isLocalProvider("ollama")).toBe(true);
    expect(isLocalProvider("lmstudio")).toBe(true);
    expect(isLocalProvider("anthropic")).toBe(false);
    expect(isLocalProvider(undefined)).toBe(false);
  });

  it("prefers an enabled local model that can use tools", () => {
    const list = [
      model("anthropic", "claude", true),
      model("ollama", "chatty", false),
      model("ollama", "off", true, false),
      model("lmstudio", "coder", true),
    ];
    expect(pickLocalModel(list)?.id).toBe("coder");
    expect(pickLocalModel([model("ollama", "chatty", false)])?.id).toBe("chatty");
    expect(pickLocalModel([model("openai", "gpt", true)])).toBeNull();
  });

  it("suggests valid Ollama names, smallest first", () => {
    for (const s of SUGGESTED_MODELS) expect(s.name).toMatch(/^[a-z0-9.-]+:[a-z0-9.]+$/);
    const sizes = SUGGESTED_MODELS.map((s) => s.ram);
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
    expect(formatGB(5.2 * 1024 ** 3)).toBe("5.2 GB");
    expect(formatGB(19 * 1024 ** 3)).toBe("19 GB");
  });
});

describe("context window", () => {
  it("estimates OpenCode's prompt from installed skills", () => {
    expect(estimatePromptTokens([])).toBe(8000);
    const many = Array.from({ length: 477 }, (_, i) => ({ name: `skill-${i}`, description: "x".repeat(300) }));
    // 477 skills with ~300-character descriptions add about 40K tokens.
    expect(estimatePromptTokens(many)).toBeGreaterThan(45_000);
  });

  it("recommends a window twice the prompt, capped at the largest choice", () => {
    expect(recommendedContext(8000)).toBe(16384);
    expect(recommendedContext(12000)).toBe(32768);
    expect(recommendedContext(53000)).toBe(131072);
    expect(recommendedContext(500000)).toBe(131072);
    expect(formatTokens(16384)).toBe("16K");
  });
});

describe("light agent for local models", () => {
  it("uses the light agent for local models when skills are hidden", () => {
    expect(agentFor("ollama", "build", "hide")).toBe(LIGHT_AGENT);
    expect(agentFor("ollama", undefined, "hide")).toBe(LIGHT_AGENT);
    expect(agentFor("lmstudio", "build", "hide")).toBe(LIGHT_AGENT);
  });

  it("leaves agents the user picked on purpose alone", () => {
    expect(agentFor("ollama", "plan", "hide")).toBe("plan");
    expect(agentFor("anthropic", "plan", "hide")).toBe("plan");
  });

  it("goes back to Build for cloud models or when all skills are sent", () => {
    expect(agentFor("anthropic", LIGHT_AGENT, "hide")).toBe("build");
    expect(agentFor("ollama", LIGHT_AGENT, "all")).toBe("build");
    expect(agentFor("anthropic", "build", "hide")).toBe("build");
    expect(agentFor("ollama", "build", "all")).toBe("build");
  });
});
