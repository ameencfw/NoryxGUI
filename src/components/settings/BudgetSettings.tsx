import { useEffect, useState } from "react";
import { Cost } from "@/components/icons";
import { useT } from "@/i18n";
import { formatCost } from "@/lib/format";
import { refreshToday, useBudget } from "@/store/budget";
import { cleanBudget, useSettings } from "@/store/settings";
import { Switch, cx } from "../ui";
import { limitTone } from "./ClaudeLimits";

/** Dollar amount field. Empty or 0 turns the alert off. Saved when the field loses focus. */
function MoneyInput({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const [text, setText] = useState(value ? String(value) : "");
  useEffect(() => setText(value ? String(value) : ""), [value]);
  const commit = () => {
    const v = cleanBudget(Number(text.replace(",", ".")));
    onChange(v);
    setText(v ? String(v) : "");
  };
  return (
    <div className="relative w-32 shrink-0">
      <span className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-sm text-faint">$</span>
      <input
        type="number"
        inputMode="decimal"
        min={0}
        step={0.5}
        value={text}
        aria-label={label}
        placeholder="0"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
        className="h-9 w-full rounded-lg border border-border bg-elevated ps-7 pe-2 text-sm text-fg tabular-nums outline-none hover:border-border-strong focus:border-accent"
      />
    </div>
  );
}

function Row({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium">{title}</div>
        <p className="mt-0.5 text-[12px] text-muted">{hint}</p>
      </div>
      {children}
    </div>
  );
}

function Meter({ label, spent, limit }: { label: string; spent: number; limit: number }) {
  const t = useT();
  const used = limit > 0 ? Math.min(100, (spent / limit) * 100) : 0;
  const tone = limitTone(used);
  return (
    <div className="mt-4">
      <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
        <span>{label}</span>
        <span className={cx("font-medium tabular-nums", limit > 0 ? tone.text : "text-fg")}>
          {limit > 0 ? t("budget.ofLimit", { spent: formatCost(spent), limit: formatCost(limit) }) : formatCost(spent)}
        </span>
      </div>
      {limit > 0 && (
        <div
          className="h-2 overflow-hidden rounded-full bg-subtle"
          role="meter"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(used)}
        >
          <div className={cx("h-full rounded-full transition-[width]", tone.bar)} style={{ width: `${used}%` }} />
        </div>
      )}
    </div>
  );
}

/** Settings → Usage: warn when a conversation or today's spending gets expensive. */
export function BudgetSettings() {
  const t = useT();
  const budgetChat = useSettings((s) => s.budgetChat);
  const budgetDay = useSettings((s) => s.budgetDay);
  const budgetMonth = useSettings((s) => s.budgetMonth);
  const budgetBlock = useSettings((s) => s.budgetBlock);
  const month = useBudget((s) => s.month);
  const set = useSettings((s) => s.set);
  const today = useBudget((s) => s.today);

  useEffect(() => {
    void refreshToday();
  }, []);

  const used = budgetDay > 0 && today !== null ? Math.min(100, (today / budgetDay) * 100) : 0;
  const tone = limitTone(used);

  return (
    <section className="mb-6 rounded-xl border border-border p-4">
      <div className="mb-1 flex items-center gap-2">
        <Cost className="size-4 shrink-0 text-warning" />
        <h3 className="flex-1 text-[13px] font-semibold">{t("budget.title")}</h3>
      </div>
      <p className="mb-4 text-[12px] text-muted">{t("budget.hint")}</p>

      <div className="space-y-4">
        <Row title={t("budget.chatLimit")} hint={t("budget.chatLimitHint")}>
          <MoneyInput value={budgetChat} onChange={(v) => set({ budgetChat: v })} label={t("budget.chatLimit")} />
        </Row>
        <Row title={t("budget.dayLimit")} hint={t("budget.dayLimitHint")}>
          <MoneyInput value={budgetDay} onChange={(v) => set({ budgetDay: v })} label={t("budget.dayLimit")} />
        </Row>
        <Row title={t("budget.monthLimit")} hint={t("budget.monthLimitHint")}>
          <MoneyInput value={budgetMonth} onChange={(v) => set({ budgetMonth: v })} label={t("budget.monthLimit")} />
        </Row>
        <Row title={t("budget.block")} hint={t("budget.blockHint")}>
          <Switch checked={budgetBlock} onChange={(v) => set({ budgetBlock: v })} label={t("budget.block")} />
        </Row>
      </div>
      {month !== null && (
        <Meter label={t("budget.thisMonth")} spent={month} limit={budgetMonth} />
      )}

      {today !== null && (
        <div className="mt-4">
          <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
            <span>{t("budget.today")}</span>
            <span className={cx("font-medium tabular-nums", budgetDay > 0 ? tone.text : "text-fg")}>
              {budgetDay > 0
                ? t("budget.ofLimit", { spent: formatCost(today), limit: formatCost(budgetDay) })
                : formatCost(today)}
            </span>
          </div>
          {budgetDay > 0 && (
            <div
              className="h-2 overflow-hidden rounded-full bg-subtle"
              role="meter"
              aria-label={t("budget.today")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(used)}
            >
              <div className={cx("h-full rounded-full transition-[width]", tone.bar)} style={{ width: `${used}%` }} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
