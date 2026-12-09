import { useEffect, useState } from "react";
import { Check, Clock, Cpu, WifiOff } from "@/components/icons";
import { useT } from "@/i18n";
import { useConnection } from "@/store/connection";
import { useChat } from "@/store/chat";
import { useUi } from "@/store/ui";
import { isLocalProvider, pickLocalModel, useOnline } from "@/lib/local";
import { Button } from "../ui";
import { toast } from "../feedback";
import { useCurrentModel } from "./Pickers";

/**
 * Shown above the message box when there's no internet and the chosen model runs in the
 * cloud: offers a local model (Ollama, LM Studio) that keeps working offline.
 */
export function OfflineHint() {
  const t = useT();
  const online = useOnline();
  const models = useConnection((s) => s.models);
  const { ref } = useCurrentModel();
  if (online || !ref || isLocalProvider(ref.providerID)) return null;
  const local = pickLocalModel(models);

  return (
    <div className="mx-auto mb-2 flex w-full max-w-3xl items-center gap-3 px-5">
      <div className="flex flex-1 items-center gap-2.5 rounded-xl bg-warning-soft px-3.5 py-2 text-[12.5px] text-warning">
        <WifiOff className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">{local ? t("local.offlineSwitch") : t("local.offlineNoLocal")}</span>
        {local ? (
          <Button
            size="sm"
            variant="primary"
            onClick={() =>
              useChat
                .getState()
                .setModel({ id: local.id, providerID: local.providerID })
                .then(() => toast(t("local.using", { name: local.name }), "success"))
                .catch((e) => toast(String(e), "error"))
            }
          >
            <Check className="size-3.5" />
            {t("local.useName", { name: local.name })}
          </Button>
        ) : (
          <Button size="sm" onClick={() => useUi.getState().openSettings("local")}>
            <Cpu className="size-3.5" />
            {t("local.setUp")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** How long a local model may stay silent before we explain why. */
const SLOW_AFTER_MS = 15_000;

/**
 * Shown while a local model has been working for a while without writing anything yet.
 * On computers without a graphics card, reading OpenCode's long instructions takes minutes,
 * and without this the app looks frozen.
 */
export function LocalSlowHint() {
  const t = useT();
  const { ref } = useCurrentModel();
  const activeId = useChat((s) => s.activeId);
  const busy = useChat((s) => (s.activeId ? !!s.busy[s.activeId] : false));
  // Text from the model in the newest reply; empty while it's still reading.
  const started = useChat((s) => {
    const msgs = s.activeId ? (s.threads[s.activeId]?.messages ?? []) : [];
    const last = msgs[msgs.length - 1];
    return last?.type === "assistant" && last.content.some((b) => (b.type === "text" || b.type === "reasoning") && b.text.length > 0);
  });
  const [slow, setSlow] = useState(false);
  const local = isLocalProvider(ref?.providerID);

  useEffect(() => {
    setSlow(false);
    if (!busy || !local) return;
    const id = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(id);
  }, [busy, local, activeId]);

  if (!slow || !busy || !local || started) return null;
  return (
    <div className="mx-auto mb-2 flex w-full max-w-3xl px-5">
      <div className="flex flex-1 items-start gap-2.5 rounded-xl bg-subtle px-3.5 py-2 text-[12.5px] text-muted">
        <Clock className="mt-0.5 size-4 shrink-0 text-accent" />
        <span className="min-w-0 flex-1">{t("local.slowHint")}</span>
        <Button size="sm" variant="ghost" onClick={() => useUi.getState().openSettings("local")}>
          {t("local.speedUp")}
        </Button>
      </div>
    </div>
  );
}
