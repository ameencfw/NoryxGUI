import type { ComponentType } from "react";
import { RiOpenaiFill } from "react-icons/ri";
import {
  SiAnthropic,
  SiDeepseek,
  SiGithubcopilot,
  SiGooglegemini,
  SiHuggingface,
  SiMeta,
  SiMistralai,
  SiNvidia,
  SiOllama,
  SiOpencode,
  SiOpenrouter,
  SiPerplexity,
  SiQwen,
  SiX,
  SiXiaomi,
} from "react-icons/si";
import { Cpu } from "./icons";

type Glyph = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

// Matched against the model id, family and name (lower-case). First match wins.
const BY_MODEL: [RegExp, Glyph][] = [
  [/claude|anthropic/, SiAnthropic],
  [/\bgpt|chatgpt|codex|openai|(^|[^a-z])o[1-9]([^a-z]|$)/, RiOpenaiFill],
  [/gemini|gemma/, SiGooglegemini],
  [/deepseek/, SiDeepseek],
  [/mistral|codestral|devstral|magistral|ministral|pixtral/, SiMistralai],
  [/grok|xai/, SiX],
  [/llama/, SiMeta],
  [/qwen|qwq/, SiQwen],
  [/nemotron|nvidia/, SiNvidia],
  [/mimo|xiaomi/, SiXiaomi],
  [/sonar|perplexity/, SiPerplexity],
];

// Fallback by provider when the model itself isn't recognised.
const BY_PROVIDER: Record<string, Glyph> = {
  anthropic: SiAnthropic,
  openai: RiOpenaiFill,
  google: SiGooglegemini,
  "google-vertex": SiGooglegemini,
  deepseek: SiDeepseek,
  mistral: SiMistralai,
  xai: SiX,
  "github-copilot": SiGithubcopilot,
  openrouter: SiOpenrouter,
  ollama: SiOllama,
  huggingface: SiHuggingface,
  perplexity: SiPerplexity,
  opencode: SiOpencode,
};

export function modelGlyph(model: { id: string; providerID: string; family?: string; name?: string }): Glyph {
  const text = `${model.id} ${model.family ?? ""} ${model.name ?? ""}`.toLowerCase();
  for (const [re, glyph] of BY_MODEL) if (re.test(text)) return glyph;
  return BY_PROVIDER[model.providerID.toLowerCase()] ?? (Cpu as unknown as Glyph);
}

/** Brand logo for a model (OpenAI, Anthropic, Gemini, ...), or a generic chip icon. */
export function ModelIcon({
  model,
  className = "size-4",
}: {
  model: { id: string; providerID: string; family?: string; name?: string } | null | undefined;
  className?: string;
}) {
  const Glyph = model ? modelGlyph(model) : (Cpu as unknown as Glyph);
  return <Glyph className={className} aria-hidden />;
}
