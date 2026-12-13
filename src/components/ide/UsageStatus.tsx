// Today's AI spending in the IDE status bar. The main window owns the numbers (they come
// from OpenCode) and sends them here as "ide-usage"; clicking opens Settings → Usage.

import { useEffect } from "react";
import { create } from "zustand";
import { emitTo, listen } from "@tauri-apps/api/event";
import { useT } from "@/i18n";
import { formatCost } from "@/lib/format";
import { native } from "@/lib/native";
import { useSettings } from "@/store/settings";
import { Cost } from "../icons";
import { cx } from "../ui";

interface Usage {
  /** Dollars spent today, or null until the main window has read it. */
  today: number | null;
  /** Daily limit in dollars (0 = none). */
  limit: number;
}

const useUsage = create<Usage>(() => ({ today: null, limit: 0 }));

/** How close to the daily limit: shown in the status bar's colors. */
export function usageLevel(today: number, limit: number): "ok" | "near" | "over" {
  if (!(limit > 0)) return "ok";
  if (today >= limit) return "over";
  return today >= limit * 0.8 ? "near" : "ok";
}

/** Keeps `useUsage` in step with the main window while the IDE is open. */
function useUsageFeed(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let off: (() => void) | undefined;
    let live = true;
    void listen<Partial<Usage>>("ide-usage", (e) => {
      const { today, limit } = e.payload ?? {};
      useUsage.setState({
        today: typeof today === "number" && Number.isFinite(today) && today >= 0 ? today : null,
        limit: typeof limit === "number" && Number.isFinite(limit) && limit > 0 ? limit : 0,
      });
    }).then((u) => {
      if (!live) return u();
      off = u;
      void emitTo("main", "ide-usage-request").catch(() => {});
    });
    return () => {
      live = false;
      off?.();
    };
  }, [enabled]);
}

export function UsageStatus() {
  const t = useT();
  const enabled = useSettings((s) => s.editorStatusUsage);
  useUsageFeed(enabled);
  const { today, limit } = useUsage();
  // Nothing to say: not read yet, or free models with no limit set.
  if (!enabled || today === null || (today === 0 && !limit)) return null;
  const level = usageLevel(today, limit);
  const text = limit ? t("ideUsage.ofLimit", { spent: formatCost(today), limit: formatCost(limit) }) : t("ideUsage.today", { spent: formatCost(today) });
  return (
    <button
      type="button"
      title={t("ideUsage.hint")}
      onClick={() => void emitTo("main", "ide-open-settings", "usage").then(() => native.focusMainWindow())}
      className={cx(
        "flex h-full items-center gap-1 px-[5px] hover:bg-hover",
        level === "near" && "ide-usage-near",
        level === "over" && "ide-usage-over",
      )}
    >
      <Cost className="size-3.5 opacity-80" />
      {text}
    </button>
  );
}
