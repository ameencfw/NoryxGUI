// Find in the conversation (Ctrl+F). The list is virtualized, so the browser's own find
// can't see messages off screen: this searches the messages' text, scrolls to each match
// and marks the words with the CSS Custom Highlight API (no change to the rendered markup).

import { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/i18n";
import type { Message } from "@/lib/opencode/types";
import { ChevronDown, ChevronUp, Search, X } from "@/components/icons";

/** The searchable text of a message: what the user wrote, or the AI's answer text. */
export function messageText(m: Message): string {
  if (m.type === "user") return m.text ?? "";
  if (m.type === "assistant")
    return m.content
      .filter((b) => b.type === "text")
      .map((b) => (b as { text: string }).text)
      .join("\n");
  return "";
}

/** Indexes of the rows whose text contains `query` (case-insensitive). */
export function findRows(rows: Message[], query: string): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: number[] = [];
  rows.forEach((m, i) => {
    if (messageText(m).toLowerCase().includes(q)) out.push(i);
  });
  return out;
}

const supported = typeof CSS !== "undefined" && "highlights" in CSS;

/** Marks every occurrence of `query` inside `root`; the ones in `current` get the strong color. */
function paint(root: HTMLElement | null, query: string, current: number | null) {
  if (!supported) return;
  CSS.highlights.delete("chat-find");
  CSS.highlights.delete("chat-find-current");
  const q = query.trim().toLowerCase();
  if (!root || !q) return;
  const all: Range[] = [];
  const cur: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue?.toLowerCase() ?? "";
    if (!text.includes(q)) continue;
    const row = (node.parentElement?.closest("[data-index]") as HTMLElement | null)?.dataset.index;
    for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + q.length)) {
      const r = new Range();
      r.setStart(node, at);
      r.setEnd(node, at + q.length);
      (row !== undefined && Number(row) === current ? cur : all).push(r);
    }
  }
  CSS.highlights.set("chat-find", new Highlight(...all));
  CSS.highlights.set("chat-find-current", new Highlight(...cur));
}

export function ChatFind({
  rows,
  scrollRoot,
  scrollTo,
  visibleKey,
  initial,
  onClose,
}: {
  rows: Message[];
  scrollRoot: React.RefObject<HTMLDivElement | null>;
  scrollTo: (index: number) => void;
  /** Changes whenever other rows are drawn, so the marks are redrawn. */
  visibleKey: string;
  initial: string;
  onClose: () => void;
}) {
  const t = useT();
  const [query, setQuery] = useState(initial);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => findRows(rows, query), [rows, query]);
  const current = hits.length ? hits[Math.min(at, hits.length - 1)] : null;

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  // A new search starts at the newest match, like reading back from the end.
  useEffect(() => setAt(Math.max(0, hits.length - 1)), [query]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (current !== null) scrollTo(current);
  }, [current, scrollTo]);

  // Redraw the marks after the rows render (and when other rows scroll into view).
  useEffect(() => {
    const id = requestAnimationFrame(() => paint(scrollRoot.current, query, current));
    return () => cancelAnimationFrame(id);
  }, [query, current, visibleKey, scrollRoot]);

  useEffect(() => () => paint(null, "", null), []);

  const step = (d: number) => hits.length && setAt((i) => (i + d + hits.length) % hits.length);

  return (
    <div
      role="search"
      className="absolute end-4 top-2 z-20 flex items-center gap-1 rounded-lg border border-border bg-elevated py-1 ps-2.5 pe-1 shadow-lg"
    >
      <Search className="size-3.5 shrink-0 text-faint" />
      <input
        ref={input}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey ? 1 : -1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
        placeholder={t("chatFind.placeholder")}
        aria-label={t("chatFind.placeholder")}
        className="w-48 bg-transparent text-[13px] outline-none"
      />
      <span className="min-w-14 text-center text-[11.5px] text-faint tabular-nums" aria-live="polite">
        {query.trim() ? (hits.length ? t("chatFind.count", { n: Math.min(at, hits.length - 1) + 1, total: hits.length }) : t("chatFind.none")) : ""}
      </span>
      {(
        [
          ["prev", ChevronUp, -1],
          ["next", ChevronDown, 1],
        ] as const
      ).map(([k, Icon, d]) => (
        <button
          key={k}
          type="button"
          title={t(`chatFind.${k}`)}
          aria-label={t(`chatFind.${k}`)}
          disabled={!hits.length}
          onClick={() => step(d)}
          className="grid size-6 place-items-center rounded text-muted hover:bg-hover hover:text-fg disabled:opacity-40"
        >
          <Icon className="size-3.5" />
        </button>
      ))}
      <button
        type="button"
        title={t("common.close")}
        aria-label={t("common.close")}
        onClick={onClose}
        className="grid size-6 place-items-center rounded text-muted hover:bg-hover hover:text-fg"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
