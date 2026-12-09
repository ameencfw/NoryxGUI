import { memo, useEffect, useMemo, useRef, useState } from "react";
import { renderMarkdown } from "@/lib/markdown";
import { openChatLink } from "@/lib/links";
import { useLite } from "@/lib/lite";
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
    void openChatLink(link.getAttribute("href") ?? "", link.textContent ?? "");
  }
}

/**
 * While a reply streams in, re-render at most every `ms` instead of on every token.
 * Formatting a long reply on each token is the main CPU cost on slow machines.
 */
function useThrottled(value: string, ms: number, active: boolean): string {
  const [shown, setShown] = useState(value);
  const last = useRef(0);
  useEffect(() => {
    if (!active) {
      setShown(value);
      return;
    }
    const wait = Math.max(0, last.current + ms - Date.now());
    const id = setTimeout(() => {
      last.current = Date.now();
      setShown(value);
    }, wait);
    return () => clearTimeout(id);
  }, [value, ms, active]);
  return active ? shown : value;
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
  const lite = useLite();
  const shown = useThrottled(text, lite ? 300 : 80, !!streaming);
  const html = useMemo(() => renderMarkdown(shown, translate("common.copy")), [shown, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div
      className={cx("prose-chat selectable", streaming && "[&>*:last-child]:caret", className)}
      onClick={onProseClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

export { copyText };
