import { useT } from "@/i18n";
import { formatRelative } from "@/lib/format";
import { tightestWindow, useClaude } from "@/store/claude";
import { useUi } from "@/store/ui";
import { cx } from "../ui";
import { useCurrentModel } from "./Pickers";

/** Small ring that fills up as a limit is used. */
function Ring({ used, className }: { used: number; className?: string }) {
  const r = 6;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 16 16" className={className} aria-hidden="true">
      <circle cx="8" cy="8" r={r} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth="2.5" />
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={`${(used / 100) * c} ${c}`}
        transform="rotate(-90 8 8)"
      />
    </svg>
  );
}

/**
 * "62% left" next to the model picker while a Claude model from the Anthropic provider is
 * selected, which is the one that counts against a Pro / Max plan. Click opens Settings → Usage.
 */
export function ClaudeBadge() {
  const t = useT();
  const { ref } = useCurrentModel();
  const windows = useClaude((s) => s.windows);
  const tight = tightestWindow(windows);
  if (!tight || ref?.providerID !== "anthropic") return null;

  const left = Math.round(100 - tight.used);
  const tone = tight.used >= 90 ? "text-danger" : tight.used >= 70 ? "text-warning" : "text-muted";
  const details = windows
    .map((w) => {
      const reset = w.resetsAt !== null ? ` · ${t("claude.resets", { time: formatRelative(w.resetsAt) })}` : "";
      return `${t(`claude.window.${w.id}`)}: ${t("claude.left", { percent: Math.round(100 - w.used) })}${reset}`;
    })
    .join("\n");

  return (
    <button
      type="button"
      onClick={() => useUi.getState().openSettings("usage")}
      title={`${t("claude.title")}\n${details}`}
      aria-label={`${t("claude.title")}: ${t("claude.left", { percent: left })}`}
      className={cx("flex h-7 items-center gap-1.5 rounded-lg px-2 text-[12px] hover:bg-hover", tone)}
    >
      <Ring used={tight.used} className="size-3.5" />
      <span className="tabular-nums">{t("claude.left", { percent: left })}</span>
    </button>
  );
}
