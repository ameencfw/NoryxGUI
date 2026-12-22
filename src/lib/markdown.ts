import { Marked, type Tokens } from "marked";
import DOMPurify from "dompurify";
import { parseFileRef } from "./fileRef";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import ini from "highlight.js/lib/languages/ini";
import dockerfile from "highlight.js/lib/languages/dockerfile";

const languages = {
  bash, c, cpp, csharp, css, diff, go, java, javascript, json, kotlin, markdown, php,
  powershell, python, ruby, rust, sql, swift, typescript, xml, yaml, ini, dockerfile,
};
for (const [name, lang] of Object.entries(languages)) hljs.registerLanguage(name, lang);
hljs.registerAliases(["sh", "shell", "zsh", "console"], { languageName: "bash" });
hljs.registerAliases(["js", "jsx", "mjs", "cjs"], { languageName: "javascript" });
hljs.registerAliases(["ts", "tsx"], { languageName: "typescript" });
hljs.registerAliases(["html", "svg", "vue"], { languageName: "xml" });
hljs.registerAliases(["py"], { languageName: "python" });
hljs.registerAliases(["rs"], { languageName: "rust" });
hljs.registerAliases(["yml"], { languageName: "yaml" });
hljs.registerAliases(["toml"], { languageName: "ini" });
hljs.registerAliases(["cs"], { languageName: "csharp" });
hljs.registerAliases(["ps1", "pwsh"], { languageName: "powershell" });
hljs.registerAliases(["kt"], { languageName: "kotlin" });
hljs.registerAliases(["md"], { languageName: "markdown" });

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Above this size a code block is shown without colors, which keeps long outputs fast. */
const HIGHLIGHT_LIMIT = 40_000;

/** Control-flow and module words, which VS Code colors apart from other keywords. */
const CONTROL =
  /<span class="hljs-keyword">(if|else|elif|for|foreach|while|do|switch|case|default|break|continue|return|try|catch|except|finally|throw|throws|raise|import|export|from|as|await|yield|goto|match|loop|in|of|with|pass|using|package)<\/span>/g;

/** Tags those keywords so the chat can color them like the editor (--syn-control). */
export function markControl(html: string): string {
  return html.replace(CONTROL, '<span class="hljs-keyword hljs-control">$1</span>');
}

export function highlight(code: string, lang?: string): string {
  const name = lang?.toLowerCase().trim();
  if (name && code.length <= HIGHLIGHT_LIMIT && hljs.getLanguage(name)) {
    try {
      return markControl(hljs.highlight(code, { language: name, ignoreIllegals: true }).value);
    } catch {
      /* fall through */
    }
  }
  return escapeHtml(code);
}

const COPY_ICON =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

function createRenderer(copyLabel: string) {
  const m = new Marked({ gfm: true, breaks: false });
  m.use({
    renderer: {
      code({ text, lang }: Tokens.Code) {
        const language = (lang ?? "").split(/\s/)[0];
        return (
          `<div class="code-block"><div class="code-block-head"><span>${escapeHtml(language || "text")}</span>` +
          `<button type="button" class="copy-code" data-copy-code>${COPY_ICON}<span>${escapeHtml(copyLabel)}</span></button></div>` +
          `<pre><code class="hljs">${highlight(text, language)}</code></pre></div>`
        );
      },
      // `src/App.tsx:42` becomes a link that opens the file at that line in the IDE.
      codespan({ text }: Tokens.Codespan) {
        const ref = parseFileRef(text);
        if (!ref) return `<code>${escapeHtml(text)}</code>`;
        const attrs =
          ` data-file="${escapeHtml(ref.path)}"` +
          (ref.line ? ` data-line="${ref.line}"` : "") +
          (ref.col ? ` data-col="${ref.col}"` : "");
        return `<code class="file-ref"${attrs}>${escapeHtml(text)}</code>`;
      },
    },
  });
  return m;
}

let cached: { label: string; m: Marked } | null = null;

/** Renders untrusted Markdown to sanitized HTML. */
export function renderMarkdown(src: string, copyLabel = "Copy"): string {
  if (!cached || cached.label !== copyLabel) cached = { label: copyLabel, m: createRenderer(copyLabel) };
  const html = cached.m.parse(src, { async: false }) as string;
  return DOMPurify.sanitize(html, {
    ADD_ATTR: ["data-copy-code", "target", "data-file", "data-line", "data-col"],
    FORBID_TAGS: ["style", "form", "input", "iframe"],
  });
}

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    node.setAttribute("rel", "noopener noreferrer");
    node.setAttribute("target", "_blank");
  }
  // Only inline images are allowed; no remote requests from rendered content.
  if (node.tagName === "IMG") {
    const src = node.getAttribute("src") ?? "";
    if (!src.startsWith("data:image/")) node.removeAttribute("src");
  }
});
