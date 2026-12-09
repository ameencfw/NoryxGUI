// Turns a conversation into Markdown or a standalone, printable HTML page.

import type { AssistantMessage, Message, SessionInfo, ToolBlock, UserMessage } from "./opencode/types";
import { renderMarkdown } from "./markdown";
import { redactSecrets } from "./secrets";

export interface ExportOptions {
  /** Include the model's thinking. */
  reasoning: boolean;
  /** Include tool calls (what the AI ran or read, and its output). */
  tools: boolean;
  /** Replace API keys, tokens and passwords with "••••••". */
  redact?: boolean;
}

/** Translated words used in the exported file. */
export interface ExportLabels {
  you: string;
  assistant: string;
  thinking: string;
  tool: string;
  input: string;
  output: string;
  error: string;
  attachments: string;
  exported: string;
  modelSwitched: (name: string) => string;
  compacted: string;
  stopped: string;
}

export interface ExportInput {
  session: Pick<SessionInfo, "title" | "cost" | "tokens" | "time">;
  messages: Message[];
  labels: ExportLabels;
  options: ExportOptions;
  /** Formats a timestamp in the app language. */
  date: (ts: number) => string;
  /** Formats a cost in the app language; omitted from the header when 0. */
  cost: (usd: number) => string;
  appName: string;
}

/** Longest output kept per tool call, so one huge log doesn't swamp the export. */
const TOOL_OUTPUT_LIMIT = 4000;

function fence(text: string, lang = ""): string {
  // A fence longer than any backtick run inside the text, so it can't close early.
  const longest = Math.max(2, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length));
  const ticks = "`".repeat(longest + 1);
  return `${ticks}${lang}\n${text.replace(/\n$/, "")}\n${ticks}`;
}

function clip(text: string, limit = TOOL_OUTPUT_LIMIT): string {
  return text.length > limit ? `${text.slice(0, limit)}\n…` : text;
}

function toolInput(input: unknown): string {
  if (typeof input === "string") return input;
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return String(input);
  }
}

function toolOutput(block: ToolBlock): string {
  const s = block.state;
  if (s.status === "error") return s.error.message;
  if (s.status !== "completed") return "";
  return s.content.map((c) => (c.type === "text" ? c.text : `[${c.name ?? c.uri}]`)).join("\n");
}

function modelName(m: AssistantMessage): string {
  return m.model?.id ?? "";
}

/** Tool input with secrets hidden. Falls back to text if hiding a value breaks its JSON. */
function redactValue(v: unknown): Record<string, unknown> | string {
  if (typeof v === "string") return redactSecrets(v);
  const json = redactSecrets(JSON.stringify(v ?? {}));
  try {
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return json;
  }
}

/** A copy of the messages with secrets hidden in every piece of text. */
export function redactMessages(messages: Message[]): Message[] {
  const r = redactSecrets;
  return messages.map((m): Message => {
    switch (m.type) {
      case "user":
        return { ...m, text: r(m.text) };
      case "assistant":
        return {
          ...m,
          content: m.content.map((b) => {
            if (b.type !== "tool") return { ...b, text: r(b.text) };
            const st = b.state;
            const input = redactValue(st.input);
            if (st.status === "completed" || st.status === "error") {
              const content = st.content?.map((c) => (c.type === "text" ? { ...c, text: r(c.text) } : c));
              return {
                ...b,
                state: st.status === "error" ? { ...st, input, content, error: { ...st.error, message: r(st.error.message) } } : { ...st, input, content: content ?? [] },
              } as ToolBlock;
            }
            return { ...b, state: { ...st, input } } as ToolBlock;
          }),
          error: m.error ? { ...m.error, message: r(m.error.message) } : m.error,
        };
      case "shell":
        return { ...m, command: r(m.command), output: m.output ? { ...m.output, output: r(m.output.output) } : m.output };
      default:
        return m;
    }
  });
}

function prepared(input: ExportInput): Message[] {
  return input.options.redact ? redactMessages(input.messages) : input.messages;
}

/** The conversation as Markdown. */
export function conversationMarkdown(input: ExportInput): string {
  const { session, labels: l, options } = input;
  const messages = prepared(input);
  const title = session.title?.trim() || "Conversation";
  const out: string[] = [`# ${title}`, ""];
  const meta = [`${l.exported} ${input.appName}`, input.date(Date.now())];
  if (session.cost > 0) meta.push(input.cost(session.cost));
  out.push(`_${meta.join(" · ")}_`, "");

  for (const m of messages) {
    switch (m.type) {
      case "user": {
        out.push("---", "", `### ${l.you} · ${input.date(m.time.created)}`, "", m.text.trim(), "");
        const files = (m as UserMessage).files ?? [];
        if (files.length) {
          out.push(`${l.attachments}: ${files.map((f) => f.name ?? f.mime).join(", ")}`, "");
        }
        break;
      }
      case "assistant": {
        const model = modelName(m);
        out.push(`### ${l.assistant}${model ? ` · ${model}` : ""}`, "");
        for (const b of m.content) {
          if (b.type === "text" && b.text.trim()) out.push(b.text.trim(), "");
          else if (b.type === "reasoning" && options.reasoning && b.text.trim()) {
            out.push(`<details><summary>${l.thinking}</summary>`, "", b.text.trim(), "", "</details>", "");
          } else if (b.type === "tool" && options.tools) {
            const result = toolOutput(b);
            const failed = b.state.status === "error";
            out.push(`<details><summary>${l.tool}: ${b.name}${failed ? ` (${l.error})` : ""}</summary>`, "");
            out.push(`**${l.input}**`, "", fence(clip(toolInput(b.state.input)), "json"), "");
            if (result) out.push(`**${l.output}**`, "", fence(clip(result)), "");
            out.push("</details>", "");
          }
        }
        if (m.error) out.push(`> **${l.error}:** ${m.error.message}`, "");
        break;
      }
      case "shell":
        if (options.tools) {
          const body = `$ ${m.command}${m.output?.output ? `\n${clip(m.output.output)}` : ""}`;
          out.push(fence(body, "shell"), "");
        }
        break;
      case "model-switched":
        if (m.model) out.push(`_${l.modelSwitched(m.model.id)}_`, "");
        break;
      case "compaction":
        out.push(`_${l.compacted}_`, "");
        break;
      case "idle":
        if (m.outcome === "interrupted") out.push(`_${l.stopped}_`, "");
        break;
      default:
        break;
    }
  }
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Print-friendly styles, including a light code highlighting theme. */
const PAGE_CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0 auto; max-width: 820px; padding: 40px 28px; font: 15px/1.6 "Segoe UI", system-ui, -apple-system, "Noto Sans", sans-serif; color: #1f2328; background: #fff; }
h1 { font-size: 26px; margin: 0 0 4px; }
h3 { font-size: 15px; margin: 28px 0 8px; color: #57606a; }
.meta { color: #6e7781; font-size: 13px; margin-bottom: 24px; }
.msg { border-top: 1px solid #d0d7de; padding-top: 4px; }
.user .body { background: #f6f8fa; border-radius: 10px; padding: 10px 14px; white-space: pre-wrap; }
.note { color: #6e7781; font-style: italic; font-size: 13px; }
.error { border-left: 3px solid #cf222e; padding-left: 10px; color: #cf222e; }
details { border: 1px solid #d0d7de; border-radius: 8px; padding: 6px 12px; margin: 8px 0; }
details[open] { padding-bottom: 10px; }
summary { cursor: pointer; color: #57606a; font-size: 13px; }
pre { background: #f6f8fa; border-radius: 8px; padding: 12px; overflow-x: auto; white-space: pre-wrap; word-break: break-word; font: 12.5px/1.5 "Cascadia Code", Consolas, "SF Mono", monospace; }
code { font-family: "Cascadia Code", Consolas, "SF Mono", monospace; font-size: 0.92em; }
:not(pre) > code { background: #eff1f3; border-radius: 4px; padding: 1px 5px; }
.code-block-head { font-size: 12px; color: #6e7781; margin-top: 8px; }
table { border-collapse: collapse; } td, th { border: 1px solid #d0d7de; padding: 4px 8px; }
blockquote { margin: 0; padding-left: 12px; border-left: 3px solid #d0d7de; color: #57606a; }
img { max-width: 100%; }
.hljs-keyword, .hljs-selector-tag, .hljs-built_in { color: #cf222e; }
.hljs-string, .hljs-attr { color: #0a3069; }
.hljs-number, .hljs-literal { color: #0550ae; }
.hljs-comment { color: #6e7781; font-style: italic; }
.hljs-title, .hljs-function { color: #8250df; }
.hljs-type, .hljs-class { color: #953800; }
@media print { body { padding: 0; max-width: none; } details { break-inside: avoid; } h3 { break-after: avoid; } }
`;

function md(text: string): string {
  // The export has no copy buttons.
  return renderMarkdown(text, "").replace(/<button[^>]*data-copy-code[^>]*>[\s\S]*?<\/button>/g, "");
}

/** The conversation as a standalone HTML page (no scripts, no remote resources). */
export function conversationHtml(input: ExportInput, lang = "en", dir: "ltr" | "rtl" = "ltr"): string {
  const { session, labels: l, options } = input;
  const messages = prepared(input);
  const title = session.title?.trim() || "Conversation";
  const parts: string[] = [];
  const meta = [`${l.exported} ${input.appName}`, input.date(Date.now())];
  if (session.cost > 0) meta.push(input.cost(session.cost));

  for (const m of messages) {
    if (m.type === "user") {
      const files = m.files ?? [];
      parts.push(
        `<section class="msg user"><h3>${escapeHtml(l.you)} · ${escapeHtml(input.date(m.time.created))}</h3>` +
          `<div class="body">${escapeHtml(m.text.trim())}</div>` +
          (files.length ? `<p class="note">${escapeHtml(l.attachments)}: ${escapeHtml(files.map((f) => f.name ?? f.mime).join(", "))}</p>` : "") +
          `</section>`,
      );
    } else if (m.type === "assistant") {
      const model = modelName(m);
      const body: string[] = [];
      for (const b of m.content) {
        if (b.type === "text" && b.text.trim()) body.push(md(b.text));
        else if (b.type === "reasoning" && options.reasoning && b.text.trim()) {
          body.push(`<details><summary>${escapeHtml(l.thinking)}</summary>${md(b.text)}</details>`);
        } else if (b.type === "tool" && options.tools) {
          const result = toolOutput(b);
          const failed = b.state.status === "error";
          body.push(
            `<details><summary>${escapeHtml(`${l.tool}: ${b.name}${failed ? ` (${l.error})` : ""}`)}</summary>` +
              `<p><strong>${escapeHtml(l.input)}</strong></p><pre>${escapeHtml(clip(toolInput(b.state.input)))}</pre>` +
              (result ? `<p><strong>${escapeHtml(l.output)}</strong></p><pre>${escapeHtml(clip(result))}</pre>` : "") +
              `</details>`,
          );
        }
      }
      if (m.error) body.push(`<p class="error"><strong>${escapeHtml(l.error)}:</strong> ${escapeHtml(m.error.message)}</p>`);
      parts.push(
        `<section class="msg"><h3>${escapeHtml(l.assistant)}${model ? ` · ${escapeHtml(model)}` : ""}</h3>${body.join("")}</section>`,
      );
    } else if (m.type === "shell" && options.tools) {
      parts.push(`<pre>${escapeHtml(`$ ${m.command}${m.output?.output ? `\n${clip(m.output.output)}` : ""}`)}</pre>`);
    } else if (m.type === "model-switched" && m.model) {
      parts.push(`<p class="note">${escapeHtml(l.modelSwitched(m.model.id))}</p>`);
    } else if (m.type === "compaction") {
      parts.push(`<p class="note">${escapeHtml(l.compacted)}</p>`);
    } else if (m.type === "idle" && m.outcome === "interrupted") {
      parts.push(`<p class="note">${escapeHtml(l.stopped)}</p>`);
    }
  }

  return `<!doctype html>
<html lang="${escapeHtml(lang)}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${escapeHtml(title)}</title>
<style>${PAGE_CSS}</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
<div class="meta">${escapeHtml(meta.join(" · "))}</div>
${parts.join("\n")}
</body>
</html>
`;
}

/** A file name from the conversation title: no characters Windows or macOS reject. */
export function exportFileName(title: string | undefined, ext: string): string {
  const base = Array.from(title ?? "")
    .filter((c) => c.charCodeAt(0) >= 32 && !'<>:"/\\|?*'.includes(c))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, "");
  return `${base || "conversation"}.${ext}`;
}
