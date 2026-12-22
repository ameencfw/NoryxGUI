// Spending alerts: warns when one conversation or today's total passes the limits set in
// Settings → Usage. Costs come from OpenCode (what each provider reported).

import { create } from "zustand";
import { toast } from "@/components/feedback";
import { t } from "@/i18n";
import { formatCost } from "@/lib/format";
import { useChat } from "./chat";
import { useConnection } from "./connection";
import { useSettings } from "./settings";

export type BudgetLevel = "near" | "over";

/** Share of a limit at which the first warning shows. */
export const NEAR_SHARE = 0.8;

export function budgetLevel(spent: number, limit: number): BudgetLevel | null {
  if (!(limit > 0) || !(spent > 0)) return null;
  if (spent >= limit) return "over";
  if (spent >= limit * NEAR_SHARE) return "near";
  return null;
}

/** Local midnight for `now`, in ms. */
export function startOfDay(now = new Date()): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

/** Local midnight on the first day of `now`'s month, in ms. */
export function startOfMonth(now = new Date()): number {
  return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
}

function monthKey(now = new Date()): string {
  return `${now.getFullYear()}-${now.getMonth() + 1}`;
}

/**
 * Which used-up limit should stop a message, if any: "day" or "month". Only when the user
 * turned on "ask before sending" in Settings → Usage.
 */
export function blockingLimit(
  spent: { today: number | null; month: number | null },
  s: { budgetBlock: boolean; budgetDay: number; budgetMonth: number },
): "day" | "month" | null {
  if (!s.budgetBlock) return null;
  if (s.budgetMonth > 0 && spent.month !== null && spent.month >= s.budgetMonth) return "month";
  if (s.budgetDay > 0 && spent.today !== null && spent.today >= s.budgetDay) return "day";
  return null;
}

function dayKey(now = new Date()): string {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

export const useBudget = create<{ today: number | null; month: number | null; loading: boolean }>(() => ({
  today: null,
  month: null,
  loading: false,
}));

// Warnings already shown, so each one appears once. Daily ones survive restarts.
const STORE_KEY = "noryx.budgetWarned";
function loadWarned(): Set<string> {
  try {
    const list = JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]") as string[];
    const today = dayKey();
    const month = `month:${monthKey()}:`;
    return new Set(list.filter((k) => k.includes(today) || k.startsWith(month)));
  } catch {
    return new Set();
  }
}
const warned = loadWarned();
function warnOnce(key: string, text: string, level: BudgetLevel) {
  if (warned.has(key)) return;
  warned.add(key);
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify([...warned].filter((k) => k.startsWith("day:") || k.startsWith("month:"))));
  } catch {
    /* storage unavailable */
  }
  toast(text, level === "over" ? "error" : "info");
}

export async function refreshToday() {
  const client = useConnection.getState().client;
  if (!client) return;
  useBudget.setState({ loading: true });
  try {
    const [stats, monthStats] = await Promise.all([
      client.sessionStats(startOfDay()),
      client.sessionStats(startOfMonth()).catch(() => null),
    ]);
    useBudget.setState({ today: stats.cost, month: monthStats?.cost ?? null });
    const { budgetDay: limit, budgetMonth } = useSettings.getState();
    const level = budgetLevel(stats.cost, limit);
    if (level) {
      warnOnce(
        `day:${dayKey()}:${level}:${limit}`,
        t(`budget.day.${level}`, { spent: formatCost(stats.cost), limit: formatCost(limit) }),
        level,
      );
    }
    const monthLevel = monthStats ? budgetLevel(monthStats.cost, budgetMonth) : null;
    if (monthStats && monthLevel) {
      warnOnce(
        `month:${monthKey()}:${monthLevel}:${budgetMonth}`,
        t(`budget.month.${monthLevel}`, { spent: formatCost(monthStats.cost), limit: formatCost(budgetMonth) }),
        monthLevel,
      );
    }
  } catch (e) {
    console.error("Could not read today's spending", e);
  } finally {
    useBudget.setState({ loading: false });
  }
}

let started = false;

export function startBudgetWatch() {
  if (started) return;
  started = true;

  // Conversation limit: warn when a conversation's cost crosses it while the app is open.
  const lastCost = new Map<string, number>();
  const checkSessions = () => {
    const { sessions } = useChat.getState();
    const limit = useSettings.getState().budgetChat;
    for (const s of sessions) {
      const before = lastCost.get(s.id);
      lastCost.set(s.id, s.cost);
      if (before === undefined || s.cost <= before) continue;
      const level = budgetLevel(s.cost, limit);
      if (level && budgetLevel(before, limit) !== level) {
        warnOnce(
          `chat:${s.id}:${level}:${limit}`,
          t(`budget.chat.${level}`, {
            title: s.title || t("chat.untitled"),
            spent: formatCost(s.cost),
            limit: formatCost(limit),
          }),
          level,
        );
      }
    }
  };
  checkSessions();
  useChat.subscribe((s, prev) => {
    if (s.sessions !== prev.sessions) checkSessions();
  });

  // Daily limit: re-read today's total after each reply finishes.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refreshSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void refreshToday(), 1500);
  };
  useChat.subscribe((s, prev) => {
    if (s.busy === prev.busy) return;
    const finished = Object.keys(prev.busy).some((id) => prev.busy[id] && !s.busy[id]);
    if (finished) refreshSoon();
  });
  useConnection.subscribe((s, prev) => {
    if (s.client && s.client !== prev.client) refreshSoon();
  });
  useSettings.subscribe((s, prev) => {
    if (s.budgetDay !== prev.budgetDay || s.budgetMonth !== prev.budgetMonth) refreshSoon();
  });
  if (useConnection.getState().client) refreshSoon();
}
