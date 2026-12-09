import { useEffect } from "react";
import { SiAnthropic } from "react-icons/si";
import { useT, type TFunction } from "@/i18n";
import { isNative, native } from "@/lib/native";
import { formatDateTime, formatRelative } from "@/lib/format";
import { refreshClaude, useClaude, type ClaudeWindow } from "@/store/claude";
import { ExternalLink, RefreshCw } from "@/components/icons";
import { Button, Spinner, cx } from "../ui";

export const CLAUDE_USAGE_PAGE = "https://claude.ai/settings/usage";

/** Bar color for how much of a limit is used. */
export function limitTone(used: number): { bar: string; text: string } {
  if (used >= 90) return { bar: "bg-danger", text: "text-danger" };
  if (used >= 70) return { bar: "bg-warning", text: "text-warning" };
  return { bar: "chart-bar", text: "text-fg" };
}

export function claudeErrorText(t: TFunction, error: string): string {
  if (error === "not-signed-in") return t("claude.notSignedIn");
  if (error === "expired") return t("claude.expired");
  if (error.startsWith("http:")) return t("claude.httpError", { status: error.slice(5) });
  return error;
}

function LimitBar({ w }: { w: ClaudeWindow }) {
  const t = useT();
  const label = t(`claude.window.${w.id}`);
  const tone = limitTone(w.used);
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
        <span>{label}</span>
        <span className={cx("font-medium", tone.text)}>
          {t("claude.left", { percent: Math.round(100 - w.used) })}
          <span className="ms-1.5 text-[11.5px] font-normal text-faint">{t("claude.used", { percent: Math.round(w.used) })}</span>
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-subtle"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(w.used)}
      >
        <div className={cx("h-full rounded-full transition-[width]", tone.bar)} style={{ width: `${w.used}%` }} />
      </div>
      {w.resetsAt !== null && (
        <div className="mt-1 text-[11px] text-faint" title={formatDateTime(w.resetsAt)}>
          {t("claude.resets", { time: formatRelative(w.resetsAt) })}
        </div>
      )}
    </div>
  );
}

/** Claude Pro / Max allowance left, read from the Claude Code sign-in on this computer. */
export function ClaudeLimits() {
  const t = useT();
  const { data, windows, error, loading, checked } = useClaude();

  // Opening the page always shows fresh numbers.
  useEffect(() => {
    void refreshClaude();
  }, []);

  if (!isNative) return null;

  return (
    <section className="mb-6 rounded-xl border border-border p-4">
      <div className="mb-3 flex items-center gap-2">
        <SiAnthropic className="size-4 shrink-0" />
        <h3 className="min-w-0 flex-1 text-[13px] font-semibold">
          {t("claude.title")}
          {data?.plan && (
            <span className="ms-2 rounded bg-subtle px-1.5 py-0.5 text-[10.5px] font-medium text-muted uppercase">{data.plan}</span>
          )}
        </h3>
        <Button size="sm" variant="ghost" onClick={() => void native.openUrl(CLAUDE_USAGE_PAGE)}>
          <ExternalLink className="size-3.5" />
          {t("claude.open")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void refreshClaude()} loading={loading} aria-label={t("usage.refresh")}>
          <RefreshCw className="size-3.5" />
        </Button>
      </div>

      {loading && !data && !error && (
        <div className="flex justify-center py-4">
          <Spinner className="size-4" />
        </div>
      )}
      {error && <p className="text-[13px] text-muted">{claudeErrorText(t, error)}</p>}
      {data && windows.length === 0 && <p className="text-[13px] text-muted">{t("claude.noData")}</p>}
      {windows.length > 0 && (
        <div className={cx("space-y-3.5", loading && "opacity-60")}>
          {windows.map((w) => (
            <LimitBar key={w.id} w={w} />
          ))}
        </div>
      )}
      {data && (
        <p className="mt-3 text-[11px] text-faint">
          {t(data.source === "opencode" ? "claude.sourceOpencode" : "claude.sourceClaudeCode")}
          {checked && ` · ${t("claude.checked", { time: formatRelative(checked) })} · ${t("claude.auto")}`}
        </p>
      )}
    </section>
  );
}
