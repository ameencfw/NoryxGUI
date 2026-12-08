import { useCallback, useEffect, useState } from "react";
import { SiAnthropic } from "react-icons/si";
import { useT } from "@/i18n";
import { isNative, native, type ClaudeUsage } from "@/lib/native";
import { formatDateTime, formatRelative } from "@/lib/format";
import { ExternalLink, RefreshCw } from "@/components/icons";
import { Button, Spinner, cx } from "../ui";

/** Usage windows Anthropic reports, in display order. Unknown or empty ones are skipped. */
const WINDOWS = ["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet"] as const;
const USAGE_PAGE = "https://claude.ai/settings/usage";

interface Window {
  utilization: number;
  resets_at: string | null;
}

function asWindow(v: unknown): Window | null {
  if (!v || typeof v !== "object") return null;
  const w = v as Record<string, unknown>;
  return typeof w.utilization === "number"
    ? { utilization: w.utilization, resets_at: typeof w.resets_at === "string" ? w.resets_at : null }
    : null;
}

function LimitBar({ label, w }: { label: string; w: Window }) {
  const t = useT();
  const used = Math.max(0, Math.min(100, w.utilization));
  const left = Math.round(100 - used);
  const tone = used >= 90 ? "bg-danger" : used >= 70 ? "bg-warning" : "chart-bar";
  const resets = w.resets_at ? Date.parse(w.resets_at) : NaN;
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
        <span>{label}</span>
        <span className={cx("font-medium", used >= 90 ? "text-danger" : "text-fg")}>
          {t("claude.left", { percent: left })}
          <span className="ms-1.5 text-[11.5px] font-normal text-faint">{t("claude.used", { percent: Math.round(used) })}</span>
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-subtle"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(used)}
      >
        <div className={cx("h-full rounded-full transition-[width]", tone)} style={{ width: `${used}%` }} />
      </div>
      {!Number.isNaN(resets) && (
        <div className="mt-1 text-[11px] text-faint" title={formatDateTime(resets)}>
          {t("claude.resets", { time: formatRelative(resets) })}
        </div>
      )}
    </div>
  );
}

/** Claude Pro / Max allowance left, read from the Claude Code sign-in on this computer. */
export function ClaudeLimits() {
  const t = useT();
  const [data, setData] = useState<ClaudeUsage | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [checked, setChecked] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await native.claudeUsage());
      setChecked(Date.now());
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isNative) void load();
    else setLoading(false);
  }, [load]);

  if (!isNative) return null;

  const windows = data
    ? WINDOWS.map((k) => [k, asWindow(data.usage[k])] as const).filter((x): x is [(typeof WINDOWS)[number], Window] => !!x[1])
    : [];
  const errorText =
    error === "not-signed-in"
      ? t("claude.notSignedIn")
      : error === "expired"
        ? t("claude.expired")
        : error.startsWith("http:")
          ? t("claude.httpError", { status: error.slice(5) })
          : error;

  return (
    <section className="mb-6 rounded-xl border border-border p-4">
      <div className="mb-3 flex items-center gap-2">
        <SiAnthropic className="size-4 shrink-0" />
        <h3 className="min-w-0 flex-1 text-[13px] font-semibold">
          {t("claude.title")}
          {data?.plan && <span className="ms-2 rounded bg-subtle px-1.5 py-0.5 text-[10.5px] font-medium text-muted uppercase">{data.plan}</span>}
        </h3>
        <Button size="sm" variant="ghost" onClick={() => void native.openUrl(USAGE_PAGE)}>
          <ExternalLink className="size-3.5" />
          {t("claude.open")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void load()} loading={loading} aria-label={t("usage.refresh")}>
          <RefreshCw className="size-3.5" />
        </Button>
      </div>

      {loading && !data && !error && (
        <div className="flex justify-center py-4">
          <Spinner className="size-4" />
        </div>
      )}
      {error && <p className="text-[13px] text-muted">{errorText}</p>}
      {data && windows.length === 0 && <p className="text-[13px] text-muted">{t("claude.noData")}</p>}
      {data && windows.length > 0 && (
        <div className={cx("space-y-3.5", loading && "opacity-60")}>
          {windows.map(([k, w]) => (
            <LimitBar key={k} label={t(`claude.window.${k}`)} w={w} />
          ))}
        </div>
      )}
      {data && (
        <p className="mt-3 text-[11px] text-faint">
          {t(data.source === "opencode" ? "claude.sourceOpencode" : "claude.sourceClaudeCode")}
          {checked && ` · ${t("claude.checked", { time: formatRelative(checked) })}`}
        </p>
      )}
    </section>
  );
}
