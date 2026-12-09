// Claude plan limits, shared by the Usage page and the badge in the message box.
// Refreshed every few minutes while the app is open (skipped while the window is hidden),
// with a one-time warning per limit window once 90% is used.

import { create } from "zustand";
import { isNative, native, type ClaudeUsage } from "@/lib/native";
import { toast } from "@/components/feedback";
import { t } from "@/i18n";

/** Windows Anthropic reports, in display order. */
export const CLAUDE_WINDOWS = ["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet"] as const;
export type ClaudeWindowId = (typeof CLAUDE_WINDOWS)[number];

export interface ClaudeWindow {
  id: ClaudeWindowId;
  /** Percent used, 0 to 100. */
  used: number;
  resetsAt: number | null;
}

const REFRESH_MS = 5 * 60_000;
const WARN_AT = 90;

interface ClaudeState {
  data: ClaudeUsage | null;
  windows: ClaudeWindow[];
  /** Error code from the backend ("not-signed-in", "expired", "http:<status>") or a message. */
  error: string;
  loading: boolean;
  checked: number | null;
}

export const useClaude = create<ClaudeState>(() => ({ data: null, windows: [], error: "", loading: false, checked: null }));

export function parseWindows(usage: Record<string, unknown>): ClaudeWindow[] {
  const out: ClaudeWindow[] = [];
  for (const id of CLAUDE_WINDOWS) {
    const w = usage[id] as Record<string, unknown> | null | undefined;
    if (!w || typeof w !== "object" || typeof w.utilization !== "number") continue;
    const resets = typeof w.resets_at === "string" ? Date.parse(w.resets_at) : NaN;
    out.push({ id, used: Math.max(0, Math.min(100, w.utilization)), resetsAt: Number.isNaN(resets) ? null : resets });
  }
  return out;
}

/** The window closest to its limit, which is what the badge shows. */
export function tightestWindow(windows: ClaudeWindow[]): ClaudeWindow | null {
  return windows.reduce<ClaudeWindow | null>((a, w) => (!a || w.used > a.used ? w : a), null);
}

const warned = new Set<string>();

function warnIfHigh(windows: ClaudeWindow[]) {
  for (const w of windows) {
    const key = `${w.id}:${w.resetsAt ?? ""}`;
    if (w.used >= WARN_AT && !warned.has(key)) {
      warned.add(key);
      toast(t("claude.warn", { percent: Math.round(100 - w.used), window: t(`claude.window.${w.id}`) }), "error");
    }
  }
}

export async function refreshClaude() {
  if (!isNative || useClaude.getState().loading) return;
  useClaude.setState({ loading: true });
  try {
    const data = await native.claudeUsage();
    const windows = parseWindows(data.usage);
    useClaude.setState({ data, windows, error: "", checked: Date.now() });
    warnIfHigh(windows);
  } catch (e) {
    useClaude.setState({ data: null, windows: [], error: String((e as Error)?.message ?? e), checked: Date.now() });
  } finally {
    useClaude.setState({ loading: false });
  }
}

/** Starts the background refresh. Returns a stop function. */
export function startClaudeWatch(): () => void {
  if (!isNative) return () => {};
  void refreshClaude();
  const id = setInterval(() => {
    if (document.visibilityState === "visible") void refreshClaude();
  }, REFRESH_MS);
  // Catch up when the window comes back after being hidden for a while.
  const onVisible = () => {
    const last = useClaude.getState().checked ?? 0;
    if (document.visibilityState === "visible" && Date.now() - last > REFRESH_MS) void refreshClaude();
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    clearInterval(id);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
