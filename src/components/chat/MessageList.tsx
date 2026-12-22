import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown } from "@/components/icons";
import { useT } from "@/i18n";
import type { AssistantMessage, Message, UserMessage } from "@/lib/opencode/types";
import { Dialog, Spinner } from "../ui";
import { MessageRow, isVisible } from "./MessageItem";
import { editedFiles } from "./ToolCall";
import { ChatFind } from "./ChatFind";
import { useUi } from "@/store/ui";

/**
 * For each user message: the files the AI changed from that message to the end of the
 * conversation. Restoring that checkpoint undoes exactly these changes.
 */
export function checkpointFiles(rows: Message[]): (string[] | undefined)[] {
  const out: (string[] | undefined)[] = new Array(rows.length);
  const seen = new Set<string>();
  for (let i = rows.length - 1; i >= 0; i--) {
    const m = rows[i];
    if (m.type === "assistant") {
      for (const b of m.content) if (b.type === "tool") for (const f of editedFiles(b)) seen.add(f);
    } else if (m.type === "user" && seen.size) {
      out[i] = [...seen];
    }
  }
  return out;
}

function turnTextFor(rows: Message[], i: number): string | undefined {
  const next = rows[i + 1];
  if (rows[i].type !== "assistant" || next?.type === "assistant") return undefined;
  const parts: string[] = [];
  for (let k = i; k >= 0 && rows[k].type === "assistant"; k--) {
    const text = (rows[k] as AssistantMessage).content
      .filter((b) => b.type === "text")
      .map((b) => (b as { text: string }).text)
      .join("\n\n");
    if (text) parts.unshift(text);
  }
  return parts.join("\n\n");
}

export function MessageList({
  messages,
  busy,
  hasOlder,
  loadingOlder,
  onLoadOlder,
  onEdit,
  onRestore,
  onRetry,
  footer,
  sessionKey,
}: {
  messages: Message[];
  busy: boolean;
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onEdit: (m: UserMessage) => void;
  onRestore: (m: UserMessage, files: string[]) => void;
  onRetry: () => void;
  footer?: React.ReactNode;
  sessionKey: string;
}) {
  const t = useT();
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const rows = useMemo(() => messages.filter(isVisible), [messages]);
  const checkpoints = useMemo(() => checkpointFiles(rows), [rows]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rows[i]?.type === "user" ? 80 : 160),
    overscan: 6,
    getItemKey: (i) => rows[i].id,
  });

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  // New conversation opened: jump to the end.
  useLayoutEffect(() => {
    atBottom.current = true;
    setShowJump(false);
    scrollToBottom();
    // Measured sizes settle over the next frames.
    const id = requestAnimationFrame(scrollToBottom);
    return () => cancelAnimationFrame(id);
  }, [sessionKey, scrollToBottom]);

  // Follow streaming output only while the user is at the bottom.
  const totalSize = virtualizer.getTotalSize();
  useLayoutEffect(() => {
    if (atBottom.current) scrollToBottom();
  }, [totalSize, rows, scrollToBottom]);

  // Keep the viewport anchored when older messages are prepended.
  const firstId = rows[0]?.id;
  const prevFirst = useRef<{ id?: string; height: number }>({ height: 0 });
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (prevFirst.current.id && firstId !== prevFirst.current.id && !atBottom.current) {
      el.scrollTop += el.scrollHeight - prevFirst.current.height;
    }
    prevFirst.current = { id: firstId, height: el.scrollHeight };
  }, [firstId]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    atBottom.current = bottom;
    setShowJump(!bottom);
    if (el.scrollTop < 200 && hasOlder && !loadingOlder) onLoadOlder();
  };

  const items = virtualizer.getVirtualItems();

  // Find in the conversation: Ctrl+F, or a search across conversations that opened this one.
  const [find, setFind] = useState<string | null>(null);
  const seed = useUi((s) => s.chatFind);
  useEffect(() => {
    if (seed === null) return;
    setFind(seed);
    useUi.setState({ chatFind: null });
  }, [seed, sessionKey]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        const picked = window.getSelection()?.toString().trim() ?? "";
        setFind(picked && picked.length < 80 && !/\n/.test(picked) ? picked : (f) => f ?? "");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const scrollToRow = useCallback(
    (i: number) => {
      atBottom.current = false;
      virtualizer.scrollToIndex(i, { align: "center" });
    },
    [virtualizer],
  );
  const visibleKey = items.map((x) => x.key).join(",");

  return (
    <div className="relative min-h-0 flex-1">
      {find !== null && (
        <ChatFind
          key={sessionKey}
          rows={rows}
          scrollRoot={scrollRef}
          scrollTo={scrollToRow}
          visibleKey={visibleKey}
          initial={find}
          onClose={() => setFind(null)}
        />
      )}
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="h-full overflow-y-auto"
        role="log"
        aria-live="polite"
        aria-busy={busy}
        aria-label={t("chat.messages")}
      >
        <div className="mx-auto w-full max-w-3xl px-5 pt-6">
          {loadingOlder && (
            <div className="flex justify-center py-3">
              <Spinner />
            </div>
          )}
          <div style={{ height: totalSize, position: "relative" }}>
            {items.map((item) => {
              const i = item.index;
              return (
                <div
                  key={item.key}
                  data-index={i}
                  ref={virtualizer.measureElement}
                  style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${item.start}px)` }}
                >
                  <MessageRow
                    msg={rows[i]}
                    prev={rows[i - 1]}
                    isLast={i === rows.length - 1}
                    busy={busy}
                    turnText={turnTextFor(rows, i)}
                    onEdit={onEdit}
                    checkpoint={checkpoints[i]}
                    onRestore={onRestore}
                    onRetry={onRetry}
                    onImage={setLightbox}
                  />
                </div>
              );
            })}
          </div>
          {footer}
          <div className="h-6" />
        </div>
      </div>
      {showJump && (
        <button
          type="button"
          onClick={() => {
            atBottom.current = true;
            scrollToBottom();
          }}
          aria-label={t("chat.jumpToLatest")}
          className="absolute bottom-3 left-1/2 flex size-8 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-elevated text-muted shadow-md hover:text-fg"
        >
          <ArrowDown className="size-4" />
        </button>
      )}
      <Dialog open={!!lightbox} onClose={() => setLightbox(null)} size="xl" title={t("chat.imagePreview")}>
        {lightbox && <img src={lightbox} alt="" className="mx-auto max-h-[75vh] object-contain p-4" />}
      </Dialog>
    </div>
  );
}
