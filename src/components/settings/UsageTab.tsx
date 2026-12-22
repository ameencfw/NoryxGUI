import { useCallback, useEffect, useMemo, useState } from "react";
import { useT } from "@/i18n";
import { useConnection } from "@/store/connection";
import type { SessionStats, UsageLimits } from "@/lib/opencode/types";
import { formatCost, formatDateTime, formatNumber } from "@/lib/format";
import { intlLocale } from "@/i18n";
import { native } from "@/lib/native";
import {
  Clock,
  Cost,
  ExternalLink,
  MessageSquare,
  Pulse,
  RefreshCw,
  SendIcon,
  Startup,
  Tokens,
  Wrench,
} from "@/components/icons";
import { Button, EmptyState, Spinner, cx } from "../ui";
import { ModelIcon } from "../ModelIcon";
import { ClaudeLimits } from "./ClaudeLimits";
import { BudgetSettings } from "./BudgetSettings";
import { ModelTrend } from "./ModelTrend";

type Range = "7" | "30" | "all";
const DAY = 86_400_000;

function totalTokens(t: SessionStats["tokens"]) {
  return t.input + t.output + t.reasoning;
}

function Tile({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-border bg-panel/60 p-3.5">
      <div className="flex items-center gap-1.5 text-[12px] text-muted">
        <span className="text-accent [&>svg]:size-3.5">{icon}</span>
        {label}
      </div>
      <div className="mt-1.5 text-[22px] leading-none font-semibold tracking-tight">{value}</div>
      {sub && <div className="mt-1 truncate text-[11.5px] text-faint">{sub}</div>}
    </div>
  );
}

/** Fills in days without activity so the chart has one bar per day. */
function dailySeries(stats: SessionStats, range: Range) {
  const byDate = new Map(stats.activity.map((a) => [a.date, a.steps]));
  const days = range === "all" ? Math.min(90, Math.max(7, Math.ceil((stats.range.to - stats.range.from) / DAY))) : Number(range);
  const out: { date: string; steps: number }[] = [];
  const end = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(end.getFullYear(), end.getMonth(), end.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    out.push({ date: key, steps: byDate.get(key) ?? 0 });
  }
  return out;
}

function shortDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat(intlLocale(), { month: "short", day: "numeric" }).format(new Date(y, m - 1, d));
}

function ActivityChart({ series }: { series: { date: string; steps: number }[] }) {
  const t = useT();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...series.map((s) => s.steps));
  const h = hover !== null ? series[hover] : null;

  return (
    <div>
      <div className="relative">
        {/* Single series: the title names it, so there's no legend. */}
        <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-border" />
        <span className="absolute -top-2 end-0 bg-elevated ps-1.5 text-[10.5px] text-faint">{formatNumber(max)}</span>
        <div
          className="flex h-36 items-end gap-[2px] pt-3"
          role="img"
          aria-label={t("usage.chartLabel", { days: series.length })}
          onMouseLeave={() => setHover(null)}
        >
          {series.map((s, i) => (
            <div
              key={s.date}
              className="group relative flex h-full min-w-0 flex-1 items-end"
              onMouseEnter={() => setHover(i)}
            >
              <div
                className={cx(
                  "chart-bar w-full rounded-t-[4px] transition-opacity",
                  hover !== null && hover !== i && "opacity-45",
                )}
                style={{ height: s.steps ? `${Math.max(3, (s.steps / max) * 100)}%` : "2px", opacity: s.steps ? undefined : 0.25 }}
              />
            </div>
          ))}
        </div>
        {h && hover !== null && (
          <div
            className="pointer-events-none absolute -top-9 z-10 -translate-x-1/2 rounded-lg border border-border bg-elevated px-2.5 py-1.5 text-[12px] whitespace-nowrap shadow-lg"
            style={{ left: `${((hover + 0.5) / series.length) * 100}%` }}
          >
            <span className="text-muted">{shortDate(h.date)}</span> ·{" "}
            <span className="font-medium">{t("usage.steps", { count: h.steps })}</span>
          </div>
        )}
      </div>
      <div className="mt-1.5 flex justify-between border-t border-border pt-1.5 text-[11px] text-faint">
        <span>{shortDate(series[0].date)}</span>
        <span>{shortDate(series[series.length - 1].date)}</span>
      </div>
      <details className="mt-2 text-[12px] text-muted">
        <summary className="cursor-pointer select-none">{t("usage.showTable")}</summary>
        <table className="mt-2 w-full text-start">
          <thead>
            <tr className="text-faint">
              <th className="py-1 text-start font-medium">{t("usage.date")}</th>
              <th className="py-1 text-end font-medium">{t("usage.stepsHeader")}</th>
            </tr>
          </thead>
          <tbody>
            {series
              .filter((s) => s.steps > 0)
              .map((s) => (
                <tr key={s.date} className="border-t border-border">
                  <td className="py-1">{shortDate(s.date)}</td>
                  <td className="py-1 text-end">{formatNumber(s.steps)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function Meter({ label, percent, resetsAt, limited }: { label: string; percent: number; resetsAt: number; limited: boolean }) {
  const t = useT();
  return (
    <div>
      <div className="mb-1 flex justify-between text-[12.5px]">
        <span>{label}</span>
        <span className={cx("font-medium", limited ? "text-danger" : "text-muted")}>{Math.round(percent)}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-subtle">
        <div
          className={cx("h-full rounded-full", limited ? "bg-danger" : "chart-bar")}
          style={{ width: `${Math.min(100, percent)}%` }}
        />
      </div>
      <div className="mt-1 text-[11px] text-faint">{t("usage.resets", { time: formatDateTime(resetsAt) })}</div>
    </div>
  );
}

export default function UsageTab() {
  const t = useT();
  const client = useConnection((s) => s.client);
  const models = useConnection((s) => s.models);
  const [range, setRange] = useState<Range>("30");
  const [stats, setStats] = useState<SessionStats | null>(null);
  const [limits, setLimits] = useState<UsageLimits | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  const load = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    setError("");
    try {
      const from = range === "all" ? undefined : Date.now() - Number(range) * DAY;
      const [s, l] = await Promise.all([client.sessionStats(from), client.usageLimits().catch(() => null)]);
      setStats(s);
      setLimits(l);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setLoading(false);
    }
  }, [client, range]);

  useEffect(() => {
    void load();
  }, [load]);

  const series = useMemo(() => (stats ? dailySeries(stats, range) : []), [stats, range]);
  const modelRows = useMemo(() => {
    if (!stats) return [];
    const total = Math.max(1, ...stats.models.map((m) => totalTokens(m.tokens)));
    return [...stats.models]
      .sort((a, b) => totalTokens(b.tokens) - totalTokens(a.tokens))
      .map((m) => {
        const info = models.find((x) => x.id === m.model.id && x.providerID === m.model.providerID);
        return { ...m, name: info?.name ?? m.model.id, share: totalTokens(m.tokens) / total };
      });
  }, [stats, models]);

  const tools = stats && stats.tools.mode !== "none" ? stats.tools.totals : null;
  const successRate = tools && tools.calls ? Math.round((tools.succeeded / tools.calls) * 100) : null;
  const ranges: { id: Range; label: string }[] = [
    { id: "7", label: t("usage.range7") },
    { id: "30", label: t("usage.range30") },
    { id: "all", label: t("usage.rangeAll") },
  ];

  return (
    <>
      <ClaudeLimits />
      <BudgetSettings />
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-border p-0.5" role="tablist" aria-label={t("usage.range")}>
          {ranges.map((r) => (
            <button
              key={r.id}
              type="button"
              role="tab"
              aria-selected={range === r.id}
              onClick={() => setRange(r.id)}
              className={cx(
                "rounded-md px-3 py-1 text-[12.5px] font-medium transition-colors",
                range === r.id ? "bg-accent text-accent-fg" : "text-muted hover:text-fg",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => (void load(), setReload((n) => n + 1))} loading={loading}>
          <RefreshCw className="size-3.5" />
          {t("usage.refresh")}
        </Button>
      </div>

      {error && <div className="mb-4 rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger">{error}</div>}
      {loading && !stats && (
        <div className="flex justify-center py-10">
          <Spinner className="size-5" />
        </div>
      )}

      {stats && stats.sessions === 0 && (
        <EmptyState icon={<Pulse />} title={t("usage.emptyTitle")} body={t("usage.emptyBody")} />
      )}

      {stats && stats.sessions > 0 && (
        <div className={cx("space-y-6 transition-opacity", loading && "opacity-60")}>
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <Tile icon={<MessageSquare />} label={t("usage.conversations")} value={formatNumber(stats.sessions)} />
            <Tile icon={<SendIcon />} label={t("usage.prompts")} value={formatNumber(stats.prompts)} />
            <Tile
              icon={<Tokens />}
              label={t("usage.tokens")}
              value={formatNumber(totalTokens(stats.tokens))}
              sub={t("usage.tokenSplit", {
                input: formatNumber(stats.tokens.input),
                output: formatNumber(stats.tokens.output),
              })}
            />
            <Tile
              icon={<Cost />}
              label={t("usage.cost")}
              value={stats.cost > 0 ? formatCost(stats.cost) : t("chat.free")}
              sub={stats.cost > 0 ? undefined : t("usage.freeHint")}
            />
            <Tile icon={<Clock />} label={t("usage.activeDays")} value={formatNumber(stats.activeDays)} />
            <Tile icon={<Startup />} label={t("usage.streak")} value={t("usage.days", { count: stats.streak })} />
            <Tile icon={<Pulse />} label={t("usage.stepsTile")} value={formatNumber(stats.steps)} />
            <Tile
              icon={<Wrench />}
              label={t("usage.toolCalls")}
              value={formatNumber(tools ? tools.calls : 0)}
              sub={successRate !== null ? t("usage.successRate", { rate: successRate }) : undefined}
            />
          </div>

          <section>
            <h3 className="mb-3 text-[13px] font-semibold">{t("usage.activity")}</h3>
            <ActivityChart series={series} />
          </section>

          <section>
            <h3 className="mb-3 text-[13px] font-semibold">{t("usage.trend")}</h3>
            <ModelTrend range={range} reload={reload} />
          </section>

          {modelRows.length > 0 && (
            <section>
              <h3 className="mb-3 text-[13px] font-semibold">{t("usage.byModel")}</h3>
              <div className="space-y-3">
                {modelRows.map((m) => (
                  <div key={`${m.model.providerID}/${m.model.id}/${m.model.variant ?? ""}`}>
                    <div className="mb-1 flex items-center gap-2 text-[13px]">
                      <ModelIcon model={{ ...m.model, name: m.name }} className="size-4 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">
                        {m.name}
                        {m.model.variant && m.model.variant !== "default" && (
                          <span className="ms-1.5 text-[11px] text-faint">{m.model.variant}</span>
                        )}
                      </span>
                      <span className="shrink-0 text-[12px] text-muted">
                        {t("chat.tokens", { count: formatNumber(totalTokens(m.tokens)) })}
                        {m.cost > 0 && ` · ${formatCost(m.cost)}`}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-subtle" title={t("usage.steps", { count: m.steps })}>
                      <div className="chart-bar h-full rounded-full" style={{ width: `${Math.max(2, m.share * 100)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {limits && (
        <section className="mt-6 rounded-xl border border-border p-4">
          <div className="mb-3 flex items-center gap-2">
            <h3 className="flex-1 text-[13px] font-semibold">
              {t("usage.limits", { name: limits.workspace.name ?? "OpenCode" })}
            </h3>
            <Button size="sm" variant="ghost" onClick={() => void native.openUrl(limits.workspace.usageURL)}>
              <ExternalLink className="size-3.5" />
              {t("usage.openConsole")}
            </Button>
          </div>
          <div className="space-y-3">
            {limits.go && (
              <>
                <Meter label={t("usage.rolling")} {...limits.go.rolling} />
                <Meter label={t("usage.weekly")} {...limits.go.weekly} />
                <Meter label={t("usage.monthly")} {...limits.go.monthly} />
              </>
            )}
            {limits.budgets.map((b) => (
              <Meter
                key={b.id}
                label={t("usage.budget", { spent: formatCost(b.spent), limit: formatCost(b.limit) })}
                percent={b.limit > 0 ? (b.spent / b.limit) * 100 : 0}
                limited={b.spent >= b.limit}
                resetsAt={b.resetsAt}
              />
            ))}
          </div>
        </section>
      )}

      <p className="mt-6 text-[12px] text-faint">{t("usage.note")}</p>
    </>
  );
}
