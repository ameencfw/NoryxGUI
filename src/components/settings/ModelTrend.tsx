// Settings → Usage: cost (or tokens) per day, split by model. One stacked bar per day (per
// week for "All time"); the four most used models get a color each, the rest is "Other".

import { useEffect, useMemo, useState } from "react";
import { useT, intlLocale } from "@/i18n";
import { useConnection } from "@/store/connection";
import type { ModelRef, SessionStats } from "@/lib/opencode/types";
import { formatCost, formatNumber } from "@/lib/format";
import { Spinner, cx } from "../ui";

export type TrendRange = "7" | "30" | "all";
type Metric = "cost" | "tokens";

const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];
const OTHER = "__other__";

interface Bucket {
  from: number;
  to: number;
  /** model key → value */
  cost: Map<string, number>;
  tokens: Map<string, number>;
}

const keyOf = (m: ModelRef) => `${m.providerID}/${m.id}`;
const tokensOf = (t: SessionStats["tokens"]) => t.input + t.output + t.reasoning;

/** Day (or week) boundaries in local time, oldest first; the last one ends now. */
export function bucketEdges(range: TrendRange, now = new Date()): { from: number; to: number }[] {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const week = range === "all";
  const count = week ? 26 : Number(range);
  const out: { from: number; to: number }[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const from = new Date(midnight);
    from.setDate(midnight.getDate() - (week ? i * 7 + 6 : i));
    const to = new Date(midnight);
    to.setDate(midnight.getDate() - (week ? i * 7 : i) + 1);
    out.push({ from: from.getTime(), to: Math.min(to.getTime(), now.getTime()) });
  }
  return out;
}

function perModel(s: SessionStats) {
  const cost = new Map<string, number>();
  const tokens = new Map<string, number>();
  for (const m of s.models) {
    const k = keyOf(m.model);
    cost.set(k, (cost.get(k) ?? 0) + m.cost);
    tokens.set(k, (tokens.get(k) ?? 0) + tokensOf(m.tokens));
  }
  return { cost, tokens };
}

function minus(a: Map<string, number>, b: Map<string, number>) {
  const out = new Map<string, number>();
  for (const [k, v] of a) out.set(k, Math.max(0, v - (b.get(k) ?? 0)));
  return out;
}

/** Runs `fn` over `items` with at most `limit` at a time. */
async function pool<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

export function ModelTrend({ range, reload }: { range: TrendRange; reload: number }) {
  const t = useT();
  const client = useConnection((s) => s.client);
  const models = useConnection((s) => s.models);
  const [buckets, setBuckets] = useState<Bucket[] | null>(null);
  const [metric, setMetric] = useState<Metric | null>(null);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    if (!client) return;
    let live = true;
    const edges = bucketEdges(range);
    (async () => {
      // Ask for each day on its own. An older OpenCode ignores "to"; then take differences
      // of "since this day" totals instead.
      const first = await client.sessionStats(edges[0].from, edges[0].to);
      let out: Bucket[];
      if (Math.abs(first.range.to - edges[0].to) < 60_000) {
        const rest = await pool(edges.slice(1), 6, (e) => client.sessionStats(e.from, e.to));
        out = [first, ...rest].map((s, i) => ({ ...edges[i], ...perModel(s) }));
      } else {
        const since = await pool(edges, 6, (e) => client.sessionStats(e.from).then(perModel));
        out = edges.map((e, i) => {
          const next = since[i + 1];
          return {
            ...e,
            cost: next ? minus(since[i].cost, next.cost) : since[i].cost,
            tokens: next ? minus(since[i].tokens, next.tokens) : since[i].tokens,
          };
        });
      }
      if (live) setBuckets(out);
    })().catch(() => live && setBuckets([]));
    return () => {
      live = false;
    };
  }, [client, range, reload]);

  const anyCost = !!buckets?.some((b) => [...b.cost.values()].some((v) => v > 0));
  const m: Metric = metric ?? (anyCost ? "cost" : "tokens");

  // The four biggest models over the whole range keep their color while you hover or switch.
  const series = useMemo(() => {
    if (!buckets) return [];
    const totals = new Map<string, number>();
    for (const b of buckets) for (const [k, v] of b[m]) totals.set(k, (totals.get(k) ?? 0) + v);
    const ranked = [...totals.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const top = ranked.slice(0, 4).map(([k]) => k);
    const name = (k: string) => {
      const [providerID, ...rest] = k.split("/");
      const id = rest.join("/");
      return models.find((x) => x.providerID === providerID && x.id === id)?.name ?? id;
    };
    const list = top.map((k, i) => ({ key: k, name: name(k), color: SERIES[i] }));
    if (ranked.length > 4) list.push({ key: OTHER, name: t("usage.otherModels"), color: "var(--series-other)" });
    return list;
  }, [buckets, m, models, t]);

  const rows = useMemo(
    () =>
      (buckets ?? []).map((b) => {
        const values = series.map((s) =>
          s.key === OTHER
            ? [...b[m].entries()].filter(([k]) => !series.some((x) => x.key === k)).reduce((a, [, v]) => a + v, 0)
            : (b[m].get(s.key) ?? 0),
        );
        return { from: b.from, values, total: values.reduce((a, v) => a + v, 0) };
      }),
    [buckets, series, m],
  );

  if (!client) return null;
  if (buckets === null)
    return (
      <div className="flex h-36 items-center justify-center">
        <Spinner className="size-4" />
      </div>
    );
  if (!series.length) return <p className="text-[12.5px] text-muted">{t("usage.trendEmpty")}</p>;

  const fmt = (v: number) => (m === "cost" ? formatCost(v) : formatNumber(Math.round(v)));
  const max = Math.max(...rows.map((r) => r.total), m === "cost" ? 0.01 : 1);
  const week = range === "all";
  const label = (from: number) =>
    new Intl.DateTimeFormat(intlLocale(), { month: "short", day: "numeric" }).format(new Date(from));
  const h = hover !== null ? rows[hover] : null;

  return (
    <div>
      <div className="mb-3 flex items-center gap-2">
        <span className="flex-1 text-[12px] text-muted">{week ? t("usage.trendWeekly") : t("usage.trendDaily")}</span>
        <div className="flex rounded-lg border border-border p-0.5" role="tablist" aria-label={t("usage.trendMetric")}>
          {(["cost", "tokens"] as const).map((x) => (
            <button
              key={x}
              type="button"
              role="tab"
              aria-selected={m === x}
              onClick={() => setMetric(x)}
              className={cx("rounded-md px-2.5 py-0.5 text-[12px] font-medium", m === x ? "bg-subtle text-fg" : "text-muted hover:text-fg")}
            >
              {t(x === "cost" ? "usage.cost" : "usage.tokens")}
            </button>
          ))}
        </div>
      </div>

      <div className="relative">
        <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-border" />
        <span className="absolute -top-2 end-0 bg-elevated ps-1.5 text-[10.5px] text-faint">{fmt(max)}</span>
        <div
          className="flex h-40 items-end gap-[2px] pt-3"
          role="img"
          aria-label={t("usage.trendLabel", { count: rows.length })}
          onMouseLeave={() => setHover(null)}
        >
          {rows.map((r, i) => (
            <div key={r.from} className="flex h-full min-w-0 flex-1 flex-col justify-end" onMouseEnter={() => setHover(i)}>
              {r.total === 0 ? (
                <div className="h-[2px] rounded-full bg-subtle" />
              ) : (
                <div
                  className={cx("flex flex-col-reverse gap-[2px] transition-opacity", hover !== null && hover !== i && "opacity-45")}
                  style={{ height: `${Math.max(3, (r.total / max) * 100)}%` }}
                >
                  {r.values.map((v, j) =>
                    v > 0 ? (
                      <div
                        key={series[j].key}
                        className="min-h-[2px] first:rounded-b-[2px] last:rounded-t-[4px]"
                        style={{ flexGrow: v, flexBasis: 0, background: series[j].color }}
                      />
                    ) : null,
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
        {h && hover !== null && (
          <div
            className="pointer-events-none absolute bottom-full z-10 mb-1 min-w-40 -translate-x-1/2 rounded-lg border border-border bg-elevated px-2.5 py-2 text-[12px] shadow-lg"
            style={{ left: `${Math.min(85, Math.max(15, ((hover + 0.5) / rows.length) * 100))}%` }}
          >
            <div className="mb-1 flex justify-between gap-4">
              <span className="text-muted">{week ? t("usage.weekOf", { date: label(h.from) }) : label(h.from)}</span>
              <span className="font-medium">{fmt(h.total)}</span>
            </div>
            {series.map((s, j) =>
              h.values[j] > 0 ? (
                <div key={s.key} className="flex items-center gap-1.5">
                  <span className="size-2 shrink-0 rounded-[2px]" style={{ background: s.color }} />
                  <span className="min-w-0 flex-1 truncate text-muted">{s.name}</span>
                  <span className="tabular-nums">{fmt(h.values[j])}</span>
                </div>
              ) : null,
            )}
          </div>
        )}
      </div>
      <div className="mt-1.5 flex justify-between border-t border-border pt-1.5 text-[11px] text-faint">
        <span>{label(rows[0].from)}</span>
        <span>{label(rows[rows.length - 1].from)}</span>
      </div>

      <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
        {series.map((s) => (
          <span key={s.key} className="flex min-w-0 items-center gap-1.5">
            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: s.color }} />
            <span className="truncate">{s.name}</span>
          </span>
        ))}
      </div>

      <details className="mt-2 text-[12px] text-muted">
        <summary className="cursor-pointer select-none">{t("usage.showTable")}</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-start">
            <thead>
              <tr className="text-faint">
                <th className="py-1 text-start font-medium">{t("usage.date")}</th>
                {series.map((s) => (
                  <th key={s.key} className="max-w-28 truncate py-1 ps-3 text-end font-medium">
                    {s.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows
                .filter((r) => r.total > 0)
                .map((r) => (
                  <tr key={r.from} className="border-t border-border">
                    <td className="py-1">{label(r.from)}</td>
                    {r.values.map((v, j) => (
                      <td key={series[j].key} className="py-1 ps-3 text-end tabular-nums">
                        {v ? fmt(v) : "–"}
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
