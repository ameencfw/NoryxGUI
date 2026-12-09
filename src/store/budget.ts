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

function dayKey(now = new Date()): string {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

export const useBudget = create<{ today: number | null; loading: boolean }>(() => ({ today: null, loading: false }));

// Warnings already shown, so each one appears once. Daily ones survive restarts.
const STORE_KEY = "noryx.budgetWarned";
function loadWarned(): Set<string> {
  try {
    const list = JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]") as string[];
    const today = dayKey();
    return new Set(list.filter((k) => k.includes(today)));
  } catch {
    return new Set();
  }
}
const warned = loadWarned();
function warnOnce(key: string, text: string, level: BudgetLevel) {
  if (warned.has(key)) return;
  warned.add(key);
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify([...warned].filter((k) => k.startsWith("day:"))));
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
    const stats = await client.sessionStats(startOfDay());
    useBudget.setState({ today: stats.cost });
    const limit = useSettings.getState().budgetDay;
    const level = budgetLevel(stats.cost, limit);
    if (level) {
      warnOnce(
        `day:${dayKey()}:${level}:${limit}`,
        t(`budget.day.${level}`, { spent: formatCost(stats.cost), limit: formatCost(limit) }),
        level,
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
    if (s.budgetDay !== prev.budgetDay) refreshSoon();
  });
  if (useConnection.getState().client) refreshSoon();
}
