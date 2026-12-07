import { memo, useMemo } from "react";
import { renderMarkdown } from "@/lib/markdown";
import { native } from "@/lib/native";
import { t as translate, useLanguage } from "@/i18n";
import { cx } from "../ui";

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Handles clicks inside rendered Markdown: code copy buttons and external links. */
function onProseClick(e: React.MouseEvent<HTMLDivElement>) {
  const target = e.target as HTMLElement;
  const copyBtn = target.closest<HTMLButtonElement>("[data-copy-code]");
  if (copyBtn) {
    const code = copyBtn.closest(".code-block")?.querySelector("pre")?.textContent ?? "";
    void copyText(code).then((ok) => {
      const label = copyBtn.querySelector("span");
      if (!label || !ok) return;
      const prev = label.textContent;
      label.textContent = translate("common.copied");
      setTimeout(() => (label.textContent = prev), 1500);
    });
    return;
  }
  const link = target.closest<HTMLAnchorElement>("a[href]");
  if (link) {
    e.preventDefault();
    void native.openUrl(link.href);
  }
}

export const Markdown = memo(function Markdown({
  text,
  streaming,
  className,
}: {
  text: string;
  streaming?: boolean;
  className?: string;
}) {
  const lang = useLanguage((s) => s.lang);
  const html = useMemo(() => renderMarkdown(text, translate("common.copy")), [text, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div
      className={cx("prose-chat selectable", streaming && "[&>*:last-child]:caret", className)}
      onClick={onProseClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

export { copyText };
