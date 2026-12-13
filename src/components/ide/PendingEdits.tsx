// Edits the AI is waiting to make, shown above the editor like Antigravity: each file's
// change as a diff, with Allow, Always allow and Reject. The answer goes back to the chat
// in the main window, which owns the AI session.

import { useEffect, useState } from "react";
import { create } from "zustand";
import { emitTo, listen } from "@tauri-apps/api/event";
import { useT } from "@/i18n";
import { trustNextChange, useEditor } from "@/store/editor";
import { Button } from "../ui";
import { Check, ShieldCheck, Sparkles, X } from "../icons";
import { DiffBlock, countChanges, filesFromMetadata, type FileDiff } from "../DiffBlock";

interface Pending {
  id: string;
  sessionID: string;
  resources: string[];
  metadata?: Record<string, unknown>;
  message?: string;
}

const usePending = create<{ list: Pending[] }>(() => ({ list: [] }));

/** Keeps the list in step with the main window. Mount once in the IDE. */
export function usePendingEditsSync() {
  useEffect(() => {
    let off: (() => void) | undefined;
    let live = true;
    void listen<Pending[]>("ide-permissions", (e) => {
      usePending.setState({ list: Array.isArray(e.payload) ? e.payload : [] });
    }).then((u) => {
      if (live) off = u;
      else u();
      void emitTo("main", "ide-permissions-request").catch(() => {});
    });
    return () => {
      live = false;
      off?.();
    };
  }, []);
}

/** A project path for a file the AI named (absolute or relative), or null when it's outside. */
function projectPath(root: string, file: string): string | null {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const f = norm(file);
  const r = norm(root);
  if (!/^([a-zA-Z]:)?\//.test(f)) return f.replace(/^\.\//, "");
  return f.toLowerCase().startsWith(r.toLowerCase() + "/") ? f.slice(r.length + 1) : null;
}

export default function PendingEdits() {
  const t = useT();
  const list = usePending((s) => s.list);
  const root = useEditor((s) => s.root);
  const [busy, setBusy] = useState<string | null>(null);
  const req = list[0];
  if (!req) return null;
  const diffs: FileDiff[] = filesFromMetadata(req.metadata);
  const total = diffs.reduce(
    (n, d) => {
      const c = countChanges(d);
      return { add: n.add + c.add, del: n.del + c.del };
    },
    { add: 0, del: 0 },
  );

  const reply = async (decision: "once" | "always" | "reject") => {
    setBusy(decision);
    // Already approved here: don't ask again with the "changed outside the editor" review.
    if (decision !== "reject") {
      trustNextChange(diffs.map((d) => projectPath(root, d.file)).filter((p): p is string => p !== null));
    }
    try {
      await emitTo("main", "ide-permission-reply", { id: req.id, decision });
      // The main window sends the new list; drop this one now so the bar responds at once.
      usePending.setState((s) => ({ list: s.list.filter((p) => p.id !== req.id) }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="ide-pending shrink-0 border-b border-border" role="alertdialog" aria-label={t("pending.title")}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-[12.5px]">
        <Sparkles className="size-4 shrink-0 text-accent" />
        <span className="font-medium">{t("pending.title")}</span>
        <span className="font-mono text-[12px]">
          <span className="diff-sign-add">+{total.add}</span> <span className="diff-sign-del">-{total.del}</span>
        </span>
        {list.length > 1 && <span className="text-muted">{t("pending.of", { n: 1, total: list.length })}</span>}
        <span className="flex-1" />
        <Button size="sm" variant="primary" loading={busy === "once"} disabled={!!busy} onClick={() => void reply("once")}>
          <Check className="size-3.5" />
          {t("pending.allow")}
        </Button>
        <Button size="sm" loading={busy === "always"} disabled={!!busy} onClick={() => void reply("always")}>
          <ShieldCheck className="size-3.5" />
          {t("pending.always")}
        </Button>
        <Button size="sm" variant="ghost" loading={busy === "reject"} disabled={!!busy} onClick={() => void reply("reject")}>
          <X className="size-3.5" />
          {t("pending.reject")}
        </Button>
      </div>
      <div className="max-h-[45vh] space-y-2 overflow-y-auto px-3 pb-3">
        {diffs.length === 0 && (
          <p className="font-mono text-[12px] text-muted" dir="ltr">
            {req.message || req.resources.join("\n")}
          </p>
        )}
        {diffs.map((d, i) => {
          const rel = projectPath(root, d.file);
          return (
            <DiffBlock
              key={`${req.id}:${i}`}
              diff={d}
              maxLines={60}
              defaultOpen={i < 3}
              onOpenFile={
                rel
                  ? () =>
                      void useEditor
                        .getState()
                        .open(rel)
                        .catch(() => {})
                  : undefined
              }
            />
          );
        })}
      </div>
    </div>
  );
}
