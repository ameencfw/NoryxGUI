import { useEffect, useState } from "react";
import { useT } from "@/i18n";
import { BRAND } from "@/config/brand";
import { native } from "@/lib/native";
import { comboLabels, shortcutFor } from "@/lib/shortcuts";
import { useSettings } from "@/store/settings";
import { cx } from "./ui";

/** Startup stages in order. Each screen shows how far along the app is, not a looping bar. */
export type LoadingStage = "settings" | "detect" | "start" | "connect";
const STAGES: LoadingStage[] = ["settings", "detect", "start", "connect"];

/** After this long on one step, explain what's going on. */
const SLOW_MS = 12_000;
/** After this long, offer the OpenCode log so a stuck start isn't a mystery. */
const STUCK_MS = 30_000;
const TIP_MS = 6_000;

// When each step started and ended, kept outside React: the screen is mounted again
// between steps (and once more for the fade out), and the times must carry over.
const times: Partial<Record<LoadingStage, { start: number; end?: number }>> = {};

function track(stage: LoadingStage, done: boolean) {
  const now = performance.now();
  const index = done ? STAGES.length : STAGES.indexOf(stage);
  STAGES.forEach((s, i) => {
    if (i < index) {
      times[s] ??= { start: now };
      times[s]!.end ??= now;
    } else if (i === index) {
      // Running again (OpenCode restarted later on): time it, and what follows, afresh.
      if (times[s]?.end !== undefined) STAGES.slice(i).forEach((x) => delete times[x]);
      times[s] ??= { start: now };
    }
  });
}

// The entrance plays once per launch. Later mounts (the fade out over the app, a restart
// of OpenCode) show the screen as it is, without replaying it.
let introPlayed = false;
/** The tip on screen, kept so the fade out shows the same one. */
let lastTip = -1;

/** Re-renders a few times a second while a step runs, for its live timer. */
function useTick(active: boolean) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setN((n) => n + 1), 250);
    return () => clearInterval(id);
  }, [active]);
}

function formatMs(ms: number): string {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))} ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

/** Short tips that are true for this install (shortcuts use the user's own key bindings). */
function useTips(): string[] {
  const t = useT();
  const custom = useSettings((s) => s.shortcuts);
  const keys = (id: Parameters<typeof shortcutFor>[0]) => comboLabels(shortcutFor(id, custom)).join("+");
  return [
    t("loading.tips.search", { keys: keys("search") }),
    t("loading.tips.slash"),
    t("loading.tips.drop"),
    t("loading.tips.variant", { keys: keys("variant") }),
    t("loading.tips.offline"),
    t("loading.tips.export"),
    t("loading.tips.ide", { keys: keys("editor") }),
  ];
}

/**
 * The logo with its rings: real progress on the inner ring, a slow orbit outside it, and
 * pulses going out while it works. It sits exactly where the very first frame (index.html,
 * boot.css) draws the logo, so the hand-over doesn't jump.
 */
function Emblem({ progress, done }: { progress: number; done?: boolean }) {
  const r = 46;
  const c = 2 * Math.PI * r;
  return (
    <div className={cx("ld-emblem", done && "ld-emblem-done")} aria-hidden>
      {!done && (
        <>
          <span className="ld-pulse" />
          <span className="ld-pulse" style={{ animationDelay: "1.2s" }} />
        </>
      )}
      <svg viewBox="0 0 100 100" className="ld-orbit">
        <circle cx="50" cy="50" r="49" fill="none" strokeWidth="0.6" strokeDasharray="1.5 3.5" className="stroke-border-strong" />
        <circle cx="50" cy="1" r="1.6" className="fill-accent" />
      </svg>
      <svg viewBox="0 0 100 100" className="ld-ring">
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="2.2" className="stroke-border" />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          strokeWidth="2.2"
          strokeLinecap="round"
          className="ld-progress stroke-accent"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - progress)}
        />
      </svg>
      <img src="/logo.png" alt="" className="ld-logo" draggable={false} />
    </div>
  );
}

/** The app name, one letter after another. */
function Wordmark() {
  return (
    <div className="flex items-baseline justify-center gap-2.5">
      <span className="text-[22px] font-semibold tracking-tight" aria-label={BRAND.name}>
        {[...BRAND.name].map((ch, i) => (
          <span key={i} className="ld-letter" style={{ animationDelay: `${140 + i * 38}ms` }} aria-hidden>
            {ch}
          </span>
        ))}
      </span>
      <span className="ld-fade rounded-md border border-border px-1.5 py-px font-mono text-[11px] text-faint tabular-nums" style={{ animationDelay: "480ms" }}>
        {BRAND.version}
      </span>
    </div>
  );
}

/** Full-window startup screen: real steps, real timing, and help if something takes too long. */
export function LoadingScreen({ stage, detail, done }: { stage: LoadingStage; detail?: string; done?: boolean }) {
  const t = useT();
  const tips = useTips();
  track(stage, !!done);
  const [intro] = useState(() => !introPlayed);
  useEffect(() => {
    introPlayed = true;
  }, []);
  const index = done ? STAGES.length : STAGES.indexOf(stage);
  useTick(!done);
  const [tip, setTip] = useState(() => (lastTip >= 0 ? lastTip : Math.floor(Math.random() * tips.length)) % tips.length);
  useEffect(() => {
    lastTip = tip;
  }, [tip]);
  const [log, setLog] = useState<string[] | null>(null);

  useEffect(() => {
    const id = setInterval(() => setTip((n) => (n + 1) % tips.length), TIP_MS);
    return () => clearInterval(id);
  }, [tips.length]);

  const now = performance.now();
  const elapsed = done ? 0 : now - (times[stage]?.start ?? now);
  // Done steps count fully; the current one a little, so the ring never sits still.
  const progress = done ? 1 : Math.min(1, (index + Math.min(0.85, elapsed / 20_000)) / STAGES.length);
  const slow = !done && elapsed > SLOW_MS && (stage === "start" || stage === "detect");
  const stuck = !done && elapsed > STUCK_MS && stage === "start";

  return (
    <div className={cx("ld-root relative h-full overflow-hidden bg-bg", !intro && "ld-static")} role="status" aria-live="polite">
      <div className="ld-grid" aria-hidden />
      <Emblem progress={progress} done={done} />

      <div className="ld-content absolute inset-x-0 flex flex-col items-center px-6">
        <Wordmark />

        <ol className="ld-log ld-fade mt-6 w-full max-w-[340px] rounded-xl border border-border px-3.5 py-3 font-mono text-[12px]" style={{ animationDelay: "380ms" }} aria-label={t("loading.steps")}>
          {STAGES.map((s, i) => {
            const state = i < index ? "done" : i === index ? "active" : "todo";
            const tm = times[s];
            const ms = tm ? (tm.end ?? now) - tm.start : 0;
            return (
              <li key={s} className={cx("ld-row flex items-center gap-2.5 py-[3px]", `ld-${state}`)}>
                <span className="ld-mark" />
                <span className={cx("min-w-0 flex-1 truncate font-sans text-[12.5px]", state === "active" && "ld-shimmer font-medium")}>
                  {t(`loading.stage.${s}`)}
                </span>
                <span className="text-[11px] tabular-nums">{state === "todo" ? "" : formatMs(ms)}</span>
              </li>
            );
          })}
          {detail && <li className="mt-1.5 truncate border-t border-border pt-2 text-[11px] text-faint">{detail}</li>}
        </ol>

        <div className="mt-4 min-h-10 max-w-sm text-center">
          {slow && <p className="ld-fade text-[12px] text-muted">{t(stage === "start" ? "loading.slowStart" : "loading.slowDetect")}</p>}
          {stuck && !log && (
            <button
              type="button"
              className="mt-2 text-[12px] font-medium text-accent hover:underline"
              onClick={() => void native.serverLogs().then((l) => setLog(l.slice(-8)))}
            >
              {t("loading.showLog")}
            </button>
          )}
          {log && (
            <pre className="selectable mt-2 max-h-40 w-[min(32rem,90vw)] overflow-auto rounded-lg border border-border bg-subtle p-3 text-start text-[11px] leading-relaxed whitespace-pre-wrap text-muted">
              {log.length ? log.join("\n") : t("opencode.noLogs")}
            </pre>
          )}
        </div>
      </div>

      <p key={tip} className="ld-tip absolute inset-x-0 bottom-7 mx-auto max-w-md px-6 text-center text-[12px] text-faint">
        {tips[tip]}
      </p>
    </div>
  );
}
