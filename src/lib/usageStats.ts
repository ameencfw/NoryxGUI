// Opt-in usage stats for signed-in users: tokens and cost per model, and how often features
// are used. Only counts are kept and sent, never message text, code or file names. Nothing
// is collected unless Settings → Account → "Share usage stats" is on.

import { useAccount, call } from "./cloud";
import { useSettings } from "@/store/settings";
import { useChat } from "@/store/chat";
import type { AssistantMessage } from "./opencode/types";

interface ModelCounts {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
  messages: number;
}

interface Day {
  models: Record<string, ModelCounts>;
  features: Record<string, number>;
}

const QUEUE_KEY = "noryx.statsQueue";
const SEEN_KEY = "noryx.statsSeen";
const FLUSH_MS = 15 * 60 * 1000;

const on = () => useSettings.getState().cloudStats && !!useAccount.getState().user;

function load<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: the counts are simply lost */
  }
}

const today = () => new Date().toISOString().slice(0, 10);

function withDay(fn: (d: Day) => void) {
  const q = load<Record<string, Day>>(QUEUE_KEY, {});
  const key = today();
  const d = (q[key] ??= { models: {}, features: {} });
  fn(d);
  // Keep at most two weeks waiting, in case the server can't be reached for a while.
  const days = Object.keys(q).sort();
  for (const old of days.slice(0, Math.max(0, days.length - 14))) delete q[old];
  save(QUEUE_KEY, q);
}

/** Counts one use of a feature ("mention", "checkpoint.restore", ...). */
export function trackFeature(name: string) {
  if (!on() || !/^[a-z0-9.-]{1,40}$/.test(name)) return;
  withDay((d) => {
    d.features[name] = (d.features[name] ?? 0) + 1;
  });
}

/** Adds a finished AI reply's tokens and cost to its model. */
export function trackReply(msg: AssistantMessage) {
  if (!on() || !msg.tokens) return;
  const model = `${msg.model.providerID}/${msg.model.id}`.slice(0, 120);
  withDay((d) => {
    const m = (d.models[model] ??= { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, cost: 0, messages: 0 });
    m.input += msg.tokens!.input || 0;
    m.output += msg.tokens!.output || 0;
    m.reasoning += msg.tokens!.reasoning || 0;
    m.cacheRead += msg.tokens!.cache?.read || 0;
    m.cacheWrite += msg.tokens!.cache?.write || 0;
    m.cost += msg.cost || 0;
    m.messages += 1;
  });
}

/** Sends what's waiting. Counts stay queued if the server can't be reached. */
export async function flushStats() {
  if (!on()) return;
  const q = load<Record<string, Day>>(QUEUE_KEY, {});
  const days = Object.entries(q).map(([day, d]) => ({ day, ...d }));
  if (!days.length) return;
  try {
    await call("stats-add", { days });
    save(QUEUE_KEY, {});
  } catch {
    /* try again next time */
  }
}

/** Drops anything collected but not sent (when sharing is turned off). */
export function clearQueuedStats() {
  save(QUEUE_KEY, {});
}

let started = false;

/** Watches finished replies and sends the counts every 15 minutes. Call once at start. */
export function startUsageStats() {
  if (started) return;
  started = true;
  const seen = new Set(load<string[]>(SEEN_KEY, []));
  useChat.subscribe((s, prev) => {
    if (s.threads === prev.threads || !on()) return;
    const id = s.activeId;
    const msgs = id ? s.threads[id]?.messages : undefined;
    if (!msgs) return;
    let added = false;
    for (const m of msgs.slice(-8)) {
      if (m.type !== "assistant" || !m.time.completed || seen.has(m.id)) continue;
      // Replies finished before stats were turned on (old history) don't count.
      if (Date.now() - m.time.completed > 10 * 60 * 1000) {
        seen.add(m.id);
        continue;
      }
      seen.add(m.id);
      trackReply(m);
      added = true;
    }
    if (added) save(SEEN_KEY, [...seen].slice(-2000));
  });
  setInterval(() => void flushStats(), FLUSH_MS);
  setTimeout(() => void flushStats(), 30_000);
}
