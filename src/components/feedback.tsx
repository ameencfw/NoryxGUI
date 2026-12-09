import { useState } from "react";
import { create } from "zustand";
import { AlertCircle, CheckCircle2, Info, X } from "@/components/icons";
import { useT } from "@/i18n";
import { Button, Dialog, cx } from "./ui";

// ── Toasts ────────────────────────────────────────────────────────────────
interface Toast {
  id: number;
  kind: "info" | "success" | "error";
  text: string;
}

const useToasts = create<{ items: Toast[] }>(() => ({ items: [] }));
let nextId = 1;

export function toast(text: string, kind: Toast["kind"] = "info") {
  const id = nextId++;
  useToasts.setState((s) => ({ items: [...s.items.slice(-3), { id, kind, text }] }));
  setTimeout(() => dismiss(id), kind === "error" ? 7000 : 3500);
}

function dismiss(id: number) {
  useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) }));
}

export function Toaster() {
  const items = useToasts((s) => s.items);
  const t = useT();
  return (
    <div className="pointer-events-none fixed bottom-4 end-4 z-[60] flex w-80 flex-col gap-2" aria-live="polite">
      {items.map((item) => {
        const Icon = item.kind === "error" ? AlertCircle : item.kind === "success" ? CheckCircle2 : Info;
        return (
          <div
            key={item.id}
            role={item.kind === "error" ? "alert" : "status"}
            className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-border bg-elevated px-3.5 py-3 text-sm shadow-lg anim-toast"
          >
            <Icon
              className={cx(
                "mt-0.5 size-4 shrink-0",
                item.kind === "error" ? "text-danger" : item.kind === "success" ? "text-success" : "text-accent",
              )}
            />
            <span className="selectable min-w-0 flex-1 break-words">{item.text}</span>
            <button
              type="button"
              aria-label={t("common.close")}
              className="text-faint hover:text-fg"
              onClick={() => dismiss(item.id)}
            >
              <X className="size-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

// ── Confirm dialog ────────────────────────────────────────────────────────
interface ConfirmRequest {
  title: string;
  body?: string;
  confirmLabel: string;
  danger?: boolean;
  checkbox?: string;
  resolve: (v: { ok: boolean; checked: boolean }) => void;
}

const useConfirm = create<{ req: ConfirmRequest | null }>(() => ({ req: null }));

export function confirmDialog(opts: Omit<ConfirmRequest, "resolve">): Promise<{ ok: boolean; checked: boolean }> {
  return new Promise((resolve) => useConfirm.setState({ req: { ...opts, resolve } }));
}

export function ConfirmHost() {
  const req = useConfirm((s) => s.req);
  const t = useT();
  const [checked, setChecked] = useState(false);
  const close = (ok: boolean) => {
    req?.resolve({ ok, checked });
    setChecked(false);
    useConfirm.setState({ req: null });
  };
  return (
    <Dialog
      open={!!req}
      onClose={() => close(false)}
      title={req?.title}
      size="sm"
      footer={
        <>
          {/* For risky actions, Enter cancels instead of confirming. */}
          <Button onClick={() => close(false)} data-autofocus={req?.danger ? true : undefined}>
            {t("common.cancel")}
          </Button>
          <Button
            variant={req?.danger ? "danger" : "primary"}
            onClick={() => close(true)}
            data-autofocus={req?.danger ? undefined : true}
          >
            {req?.confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 px-5 py-4 text-sm text-muted">
        {req?.body && <p className="selectable whitespace-pre-line [overflow-wrap:anywhere]">{req.body}</p>}
        {req?.checkbox && (
          <label className="flex items-center gap-2 text-fg">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="accent-[var(--accent)]" />
            {req.checkbox}
          </label>
        )}
      </div>
    </Dialog>
  );
}
