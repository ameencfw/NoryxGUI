import { useEffect, useState } from "react";
import { useLanguage } from "@/i18n";
import type { TFunction } from "@/i18n";

export function Block({
  icon,
  title,
  hint,
  action,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  hint?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-7">
      <div className="mb-2 flex items-center gap-2">
        <span className="text-accent [&>svg]:size-4">{icon}</span>
        <h3 className="flex-1 text-[14px] font-semibold">{title}</h3>
        {action}
      </div>
      {hint && <p className="mb-3 text-[13px] text-muted">{hint}</p>}
      {children}
    </section>
  );
}

export function Empty({ text }: { text: string }) {
  return <div className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-[13px] text-faint">{text}</div>;
}

export function errorText(e: unknown) {
  return String((e as Error)?.message ?? e);
}

/** Turns the error codes from the install commands into a sentence. */
export function marketError(t: TFunction, e: unknown): string {
  const code = errorText(e);
  switch (code) {
    case "not-found":
      return t("ext.err.notFound");
    case "rate-limited":
      return t("ext.err.rateLimited");
    case "search-limited":
      return t("ext.err.searchLimited");
    case "bad-link":
      return t("ext.err.badLink");
    case "not-a-skill":
      return t("ext.err.notASkill");
    case "too-large":
      return t("ext.err.tooLarge");
    case "bad-package":
      return t("ext.err.badPackage");
    case "not-removable":
      return t("ext.err.notRemovable");
    default:
      if (/^http:/.test(code) || /error sending request|dns|connect/i.test(code)) return t("ext.err.network");
      return code;
  }
}

/** Short number like "12K" in the app language. */
export function useCompact() {
  const lang = useLanguage((s) => s.lang);
  const fmt = new Intl.NumberFormat(lang, { notation: "compact", maximumFractionDigits: 1 });
  return (n: number) => fmt.format(n);
}

/** `value`, updated only after it stops changing for `ms`. */
export function useDebounced<T>(value: T, ms = 350): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/**
 * Remembers results for a while so typing the same query again, reopening the tab or
 * clicking Install doesn't call the server again. Failed calls aren't kept.
 */
export function cached<T>(fn: (key: string) => Promise<T>, ttlMs = 10 * 60_000): (key: string) => Promise<T> {
  const store = new Map<string, { at: number; value: Promise<T> }>();
  return (key: string) => {
    const hit = store.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const value = fn(key);
    store.set(key, { at: Date.now(), value });
    value.catch(() => store.delete(key));
    if (store.size > 200) store.delete(store.keys().next().value as string);
    return value;
  };
}
