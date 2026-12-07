import { intlLocale, t } from "@/i18n";

export function formatBytes(bytes: number) {
  const units = ["B", "KB", "MB", "GB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: i === 0 ? 0 : 1 }).format(v)} ${units[i]}`;
}

export function formatNumber(n: number) {
  return new Intl.NumberFormat(intlLocale(), { notation: n >= 100_000 ? "compact" : "standard" }).format(n);
}

export function formatCost(usd: number) {
  return new Intl.NumberFormat(intlLocale(), {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: usd < 1 ? 4 : 2,
  }).format(usd);
}

/** Short elapsed time: "850 ms", "12 s", "2 min 5 s". */
export function formatDuration(ms: number) {
  const nf = (style: "millisecond" | "second" | "minute", v: number) =>
    new Intl.NumberFormat(intlLocale(), { style: "unit", unit: style, unitDisplay: "narrow" }).format(v);
  if (ms < 1000) return nf("millisecond", Math.max(0, Math.round(ms)));
  const s = Math.round(ms / 1000);
  if (s < 60) return nf("second", s);
  const m = Math.floor(s / 60);
  return s % 60 ? `${nf("minute", m)} ${nf("second", s % 60)}` : nf("minute", m);
}

export function formatTime(ts: number) {
  return new Intl.DateTimeFormat(intlLocale(), { hour: "numeric", minute: "2-digit" }).format(ts);
}

export function formatDateTime(ts: number) {
  return new Intl.DateTimeFormat(intlLocale(), { dateStyle: "medium", timeStyle: "short" }).format(ts);
}

export function formatRelative(ts: number, now = Date.now()) {
  const diff = (ts - now) / 1000;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(intlLocale(), { numeric: "auto", style: "short" });
  if (abs < 45) return t("time.justNow");
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), "day");
  return new Intl.DateTimeFormat(intlLocale(), { month: "short", day: "numeric" }).format(ts);
}

/** Groups a timestamp into a sidebar bucket. */
export function dateBucket(ts: number, now = new Date()): "today" | "yesterday" | "week" | "older" {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= start) return "today";
  if (ts >= start - 86400_000) return "yesterday";
  if (ts >= start - 6 * 86400_000) return "week";
  return "older";
}
