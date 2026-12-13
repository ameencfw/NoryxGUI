// The Ctrl+K prompt box, shown under the selection in the editor.

import { useEffect, useRef, useState } from "react";
import { useT } from "@/i18n";
import { Spinner } from "../ui";
import { Sparkles, X } from "../icons";
import { closeInlineAsk, runInlineEdit, useInlineAsk } from "./aiEdit";

export default function InlineAsk({ path }: { path: string }) {
  const t = useT();
  const s = useInlineAsk();
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (s.open) {
      setText("");
      requestAnimationFrame(() => input.current?.focus());
    }
  }, [s.open, s.from, s.to]);

  if (!s.open || s.path !== path) return null;
  const selected = s.from !== s.to;

  return (
    <div
      className="ide-inline-ask anim-pop absolute z-20 w-[min(420px,calc(100%-16px))] rounded-lg border border-border bg-elevated shadow-xl"
      style={{ top: s.top, left: s.left }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-2 px-2.5">
        {s.busy ? <Spinner className="size-3.5 shrink-0 text-accent" /> : <Sparkles className="size-3.5 shrink-0 text-accent" />}
        <input
          ref={input}
          value={text}
          disabled={s.busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void runInlineEdit(text);
            } else if (e.key === "Escape") {
              e.preventDefault();
              closeInlineAsk();
            }
          }}
          placeholder={selected ? t("ai.placeholderEdit") : t("ai.placeholderInsert")}
          aria-label={t("ai.title")}
          spellCheck={false}
          className="h-9 min-w-0 flex-1 bg-transparent text-[13px] outline-none disabled:opacity-60"
        />
        <button type="button" aria-label={t("common.close")} className="grid size-6 place-items-center rounded hover:bg-hover" onClick={closeInlineAsk}>
          <X className="size-3.5" />
        </button>
      </div>
      {(s.busy || s.error) && (
        <p className={s.error ? "border-t border-border px-3 py-1.5 text-[12px] text-danger" : "border-t border-border px-3 py-1.5 text-[12px] text-muted"}>
          {s.error || t("ai.writing")}
        </p>
      )}
    </div>
  );
}
