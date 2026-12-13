// Live preview of a Markdown file beside its editor (Ctrl+Shift+V). Uses the same
// sanitized renderer as the chat, so scripts and remote images never load.

import { useEffect, useState } from "react";
import { useT } from "@/i18n";
import { renderMarkdown } from "@/lib/markdown";
import { native } from "@/lib/native";
import { watchDoc } from "./CodeEditor";

export default function MarkdownPreview({ path }: { path: string }) {
  const t = useT();
  const [html, setHtml] = useState("");

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Rendering waits for a short pause in typing.
    const stop = watchDoc(path, (text) => {
      clearTimeout(timer);
      timer = setTimeout(() => setHtml(renderMarkdown(text, t("common.copy"))), 150);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [path, t]);

  return (
    <article
      className="markdown mx-auto max-w-3xl px-6 py-5 text-[14px]"
      // Links open in the browser instead of inside the IDE window.
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest("a");
        const href = a?.getAttribute("href") ?? "";
        if (!a) return;
        e.preventDefault();
        if (/^https?:\/\//i.test(href)) void native.openUrl(href).catch(() => {});
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
