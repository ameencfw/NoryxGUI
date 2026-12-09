// Local models (Ollama, LM Studio, vLLM): they run on this computer and work offline.

import { useEffect, useState } from "react";
import type { ModelInfo } from "./opencode/types";

/** OpenCode provider ids for runtimes on this computer. */
export const LOCAL_PROVIDERS = ["ollama", "lmstudio", "vllm"] as const;

export function isLocalProvider(providerID: string | undefined | null): boolean {
  return !!providerID && (LOCAL_PROVIDERS as readonly string[]).includes(providerID);
}

/** Best local model to switch to when offline: one that can use tools (edit files) first. */
export function pickLocalModel(models: ModelInfo[]): ModelInfo | null {
  const local = models.filter((m) => m.enabled && isLocalProvider(m.providerID));
  return local.find((m) => m.capabilities.tools) ?? local[0] ?? null;
}

/** Whether the computer has a network connection, updated live. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

export interface Suggested {
  /** Ollama model name to download. */
  name: string;
  /** Approximate download size in GB. */
  gb: number;
  /** Memory it needs to run comfortably, in GB. */
  ram: number;
  /** Key under local.why.* */
  why: string;
}

/** Models that work well with OpenCode (they support tools), smallest first. */
export const SUGGESTED_MODELS: Suggested[] = [
  { name: "qwen3:0.6b", gb: 0.5, ram: 2, why: "tiny" },
  { name: "qwen3:4b", gb: 2.5, ram: 6, why: "small" },
  { name: "qwen3:8b", gb: 5.2, ram: 10, why: "balanced" },
  { name: "qwen2.5-coder:7b", gb: 4.7, ram: 10, why: "coder" },
  { name: "gpt-oss:20b", gb: 14, ram: 16, why: "strong" },
  { name: "qwen3-coder:30b", gb: 19, ram: 32, why: "best" },
];

export function formatGB(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  return gb >= 10 ? `${Math.round(gb)} GB` : `${gb.toFixed(1)} GB`;
}

/** Ollama's built-in context window when nothing is set. */
export const OLLAMA_DEFAULT_CONTEXT = 4096;

/** Context windows offered in settings, with roughly how much memory they add for small models. */
export const CONTEXT_CHOICES: { tokens: number; ramGB: number }[] = [
  { tokens: 8192, ramGB: 1 },
  { tokens: 16384, ramGB: 2 },
  { tokens: 32768, ramGB: 4 },
  { tokens: 65536, ramGB: 8 },
  { tokens: 131072, ramGB: 16 },
];

/** Tokens OpenCode adds to every message before skills (its instructions and tool list). */
export const BASE_PROMPT_TOKENS = 8000;

/**
 * Rough size of OpenCode's instructions for each message: its base prompt plus the
 * name and description of every installed skill (about 4 characters per token).
 */
export function estimatePromptTokens(skills: { name: string; description?: string }[]): number {
  const chars = skills.reduce((n, s) => n + s.name.length + (s.description?.length ?? 0) + 40, 0);
  return BASE_PROMPT_TOKENS + Math.round(chars / 4);
}

/**
 * Smallest offered window that holds the prompt. Ollama keeps about half the window for
 * the prompt, so it needs twice the prompt size.
 */
export function recommendedContext(promptTokens: number): number {
  const need = promptTokens * 2;
  return CONTEXT_CHOICES.find((c) => c.tokens >= need)?.tokens ?? CONTEXT_CHOICES[CONTEXT_CHOICES.length - 1].tokens;
}

export function formatTokens(n: number): string {
  return `${Math.round(n / 1024)}K`;
}

/** OpenCode agent NoryxGUI manages: Build with only the skills you kept, for local models. */
export const LIGHT_AGENT = "noryx-light";

/**
 * The agent a message should use. With "hide", local models use the light agent instead of
 * Build (fewer skills, much shorter prompts); other models switch back to Build. Agents the
 * user picked on purpose, like Plan, are left alone.
 */
export function agentFor(providerID: string | undefined | null, agent: string | undefined, mode: "hide" | "all"): string | undefined {
  const local = isLocalProvider(providerID);
  if (mode === "hide" && local && (!agent || agent === "build")) return LIGHT_AGENT;
  if ((!local || mode === "all") && agent === LIGHT_AGENT) return "build";
  return agent;
}
